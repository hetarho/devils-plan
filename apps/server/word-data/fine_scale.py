#!/usr/bin/env python3
"""Read a half-point edition in tenths of a point, from the unrounded association behind it (GAMES-30).

Every half-point step of the display curve is cut into five equal parts of the association:

    tenths = 5 x half-point cell + clip(floor(5 x (s - lo) / (hi - lo)), 0, 4)

where `s` is the pair's association and `[lo, hi)` the associations that `word_similarity.scorer.encode` maps to that
cell. The half-point part is the base edition's own cell, so rounding a score down to the half point always gives the
base score; the association only places the pair inside its step. The exact answer stays at 100.0.

    fine_scale.py build --similarity S.npy --table association.json.gz --base EDITION --out WORK
        compare S with the base edition cell by cell, then write WORK/{association.json.gz,scores.bin,scale.json}
    fine_scale.py check --similarity S.npy --base EDITION --edition FINE
        prove a published fine edition against the base edition and the steps in its scale.json
    fine_scale.py counts --edition FINE [--words 고무,안방]
        cells per tenth around 95.0 and the hints above 95.0 per answer (GAMES-22)

`S.npy` is what `build.py --similarity-out` writes: float32, hints x answers, the answer's own cell at -inf.
"""

import argparse
import gzip
import json
import sys
from pathlib import Path

import numpy as np

import library  # noqa: F401  puts word_similarity on the path
import score_shards
from word_similarity.profile import PROFILE, load_profile
from word_similarity.scorer import encode

PARTS = 5  # tenths of a point in a half point
LEVELS = 200  # half-point cells of a non-exact hint, 0.0 to 99.5
EXACT_HALF, EXACT = 200, 1000
GUESS_HALF, GUESS = 190, 950  # 95.0 in half points and in tenths
DEAL_HINTS = 10  # GAMES-22: an answer is dealt with at least this many hints above 95.0
MAX_DIFFERING = 1e-5  # share of cells in which an association may differ from the base edition, one step each
BLOCK = 4096  # rows handled at once
SCALE = "scale.json"


class ScaleError(Exception):
    pass


def ordered(values):
    """float32 values as integers in the same order, so that halving an interval reaches neighbouring floats."""
    bits = np.asarray(values, dtype=np.float32).view(np.int32).astype(np.int64)
    return np.where(bits >= 0, bits, -(bits & 0x7FFFFFFF))


def from_ordered(keys):
    bits = np.where(keys >= 0, keys, -keys | 0x80000000)
    return bits.astype(np.uint32).view(np.float32)


def step_edges(profile, floor, ceiling):
    """`lo, hi` per half-point cell: the float32 associations `lo <= s < hi` that `encode` maps to it.

    `encode` never falls as `s` rises, so each start is found by bisection. The lowest step has no lower edge in the
    profile and the highest no upper edge; they take `floor` and `ceiling`, the smallest and largest finite
    associations of the matrix. A cell that the curve never produces has `lo == hi`."""
    limit = np.finfo(np.float32).max
    bottom, top = (int(encode(profile, np.array([edge], dtype=np.float32))[0]) for edge in (-limit, limit))
    levels = np.arange(LEVELS + 1)
    low = np.full(len(levels), ordered(-limit))
    high = np.full(len(levels), ordered(limit))
    while np.any(high - low > 1):  # encode(low) < level <= encode(high) for every level in (bottom, top]
        middle = (low + high) // 2
        reached = encode(profile, from_ordered(middle)) >= levels
        low, high = np.where(reached, low, middle), np.where(reached, middle, high)
    starts = from_ordered(high).astype(np.float64)
    starts[:bottom + 1], starts[top + 1:] = floor, ceiling
    lo, hi = starts[:-1].copy(), starts[1:].copy()
    hi[:bottom] = lo[:bottom]
    if hi[top] < lo[top]:  # no pair of the matrix reaches the highest step
        hi[top] = lo[top]
    return lo, hi


def split_steps(half, similarity, lo, hi):
    """Tenths for half-point cells and their associations, and the mask of cells whose association lies outside
    their own step. Those take the nearest part of it."""
    exact = half == EXACT_HALF
    cell = np.where(exact, 0, half)
    start, end = lo[cell], hi[cell]
    s = np.where(exact, start, similarity).astype(np.float64)
    width = end - start
    part = np.divide(PARTS * (s - start), width, out=np.zeros(s.shape), where=width > 0)
    tenths = PARTS * cell.astype(np.uint16) + np.clip(np.floor(part), 0, PARTS - 1).astype(np.uint16)
    # The largest association of all closes the highest step, so it is inside it.
    outside = ~exact & ((s < start) | (s > end) | ((s == end) & (end < hi.max())))
    return np.where(exact, EXACT, tenths).astype("<u2"), outside


def read_matrix(edition):
    """The manifest, words, answers (with their hint lists) and whole matrix of an edition folder."""
    edition = Path(edition)
    manifest = score_shards.verify(edition)
    with gzip.open(edition / score_shards.TABLE, "rb") as stream:
        table = json.loads(stream.read())
    dtype = np.dtype("<u2" if score_shards.cell_bytes(manifest) == 2 else np.uint8)
    matrix = np.empty((manifest["rows"], manifest["width"]), dtype)
    for shard in manifest["shards"]:
        first = shard["first"]
        matrix[first:first + shard["rows"]] = np.fromfile(edition / shard["path"], dtype).reshape(-1, matrix.shape[1])
    return manifest, table["words"], table["answers"], matrix


def own_rows(words, answers):
    rows = {word: row for row, word in enumerate(words)}
    return np.array([rows[answer] for answer in answers])


def read_similarity(path, words, answers):
    """The association matrix, its smallest and largest finite value; only the answers' own cells may be -inf."""
    similarity = np.load(path)
    if similarity.dtype != np.float32 or similarity.shape != (len(words), len(answers)):
        raise ScaleError(f"{path} is {similarity.dtype} {similarity.shape}, not float32 {len(words)} x {len(answers)}")
    own, columns = own_rows(words, answers), np.arange(len(answers))
    if not np.all(np.isneginf(similarity[own, columns])) or np.count_nonzero(~np.isfinite(similarity)) != len(columns):
        raise ScaleError(f"{path}: the answers' own cells, and no others, must be -inf")
    finite = np.isfinite(similarity)
    return similarity, float(similarity.min(where=finite, initial=np.inf)), float(similarity.max())


def compare(profile, similarity, base, words, answers):
    """Re-encode every association with the shipped profile and compare it with the base edition's cells."""
    differing, largest, crossing = 0, 0, []
    for first in range(0, len(base), BLOCK):
        half = base[first:first + BLOCK]
        encoded = np.where(half == EXACT_HALF, EXACT_HALF, encode(profile, similarity[first:first + BLOCK]))
        rows, columns = np.nonzero(encoded != half)
        for row, column in zip(rows.tolist(), columns.tolist()):
            old, new = int(half[row, column]), int(encoded[row, column])
            differing, largest = differing + 1, max(largest, abs(new - old))
            if (old >= GUESS_HALF) != (new >= GUESS_HALF):
                crossing.append({"hint": words[first + row], "answer": answers[column], "base": old / 2, "encoded": new / 2})
    return {"cells": base.size, "differing": differing, "largestStep": largest / 2, "crossing95": crossing}


def trusted(comparison):
    return comparison["differing"] <= MAX_DIFFERING * comparison["cells"] and comparison["largestStep"] <= 0.5


def order_nearest(nearest, tenths, similarity):
    """An answer's closest hints by score, then by association, both falling."""
    nearest = np.asarray(nearest)
    return nearest[np.lexsort((-similarity[nearest], -tenths[nearest].astype(int)))].tolist()


def build(args):
    out, base = Path(args.out), Path(args.base)
    manifest, words, answers, half = read_matrix(base)
    source_words, source_answers = score_shards.read_table(args.table)
    if (score_shards.digest_words(source_words), score_shards.digest_words(source_answers)) != (
            manifest["vocabulary"], manifest["answers"]):
        raise ScaleError(f"{args.table}: another vocabulary or answer order than {manifest['edition']}")
    names, profile = list(answers), load_profile(PROFILE)
    similarity, floor, ceiling = read_similarity(args.similarity, words, names)
    comparison = compare(profile, similarity, half, words, names)
    print("against the base edition: " + json.dumps(comparison, ensure_ascii=False), flush=True)
    if not trusted(comparison):
        raise ScaleError("this association is not the one behind the base edition; rebuild it with build.py")

    lo, hi = step_edges(profile, floor, ceiling)
    tenths, clipped = np.empty(half.shape, "<u2"), []
    for first in range(0, len(half), BLOCK):
        block = slice(first, first + BLOCK)
        tenths[block], outside = split_steps(half[block], similarity[block], lo, hi)
        clipped += [{"hint": words[first + row], "answer": names[column], "score": int(tenths[first + row, column]) / 10}
                    for row, column in np.argwhere(outside).tolist()]
    lookup = {name: {**entry, "nearest": order_nearest(entry["nearest"], tenths[:, column], similarity[:, column])}
              for column, (name, entry) in enumerate(answers.items())}

    out.mkdir(parents=True, exist_ok=True)
    tenths.tofile(out / "scores.bin")
    data = json.dumps({"words": words, "answers": lookup}, ensure_ascii=False, separators=(",", ":")).encode()
    (out / score_shards.TABLE).write_bytes(gzip.compress(data, compresslevel=6, mtime=0))
    produced = np.flatnonzero(hi > lo).tolist()
    scale = {
        "base": manifest["edition"], "baseManifest": score_shards.file_digest(base / score_shards.MANIFEST),
        "profile": score_shards.file_digest(PROFILE), "similarity": score_shards.file_digest(args.similarity),
        "partsPerHalfPoint": PARTS, "smallestAssociation": floor, "largestAssociation": ceiling,
        "comparison": comparison, "clipped": clipped,
        "steps": [[cell / 2, lo[cell], hi[cell]] for cell in produced],
    }
    (out / SCALE).write_text(json.dumps(scale, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"{out}: {tenths.shape[0]} x {tenths.shape[1]}, {len(produced)} steps, {len(clipped)} cells at a step edge")


def read_edges(scale):
    lo, hi = np.zeros(LEVELS), np.zeros(LEVELS)
    for points, start, end in scale["steps"]:
        lo[int(2 * points)], hi[int(2 * points)] = start, end
    return lo, hi


def falls(tenths, similarity, skip):
    """Whether one column's tenths ever fall as its association rises, leaving out the cells in `skip`."""
    order = np.argsort(similarity, kind="stable")
    return bool(np.any(np.diff(tenths[order][~skip[order]].astype(int)) < 0))


def check(args):
    """Every promise of the fine edition, over all cells and all columns. Returns what does not hold."""
    edition = Path(args.edition)
    manifest, words, answers, tenths = read_matrix(edition)
    base_manifest, base_words, base_answers, half = read_matrix(args.base)
    scale = json.loads((edition / SCALE).read_text(encoding="utf-8"))
    names, problems = list(answers), []

    def require(holds, problem):
        if not holds:
            problems.append(problem)

    require(words == base_words and names == list(base_answers), "words or answers differ from the base edition")
    require(manifest["version"] == 2, "the edition does not hold tenths")
    require(scale["baseManifest"] == score_shards.file_digest(Path(args.base) / score_shards.MANIFEST), "another base")
    require(scale["profile"] == score_shards.file_digest(PROFILE), "another profile")
    require(scale["similarity"] == score_shards.file_digest(args.similarity), "another association matrix")
    if problems:
        return problems
    similarity, floor, ceiling = read_similarity(args.similarity, words, names)
    lo, hi = read_edges(scale)
    for found, stored in zip(step_edges(load_profile(PROFILE), floor, ceiling), (lo, hi)):
        produced = hi > lo
        require(np.array_equal(found[produced], stored[produced]), "step edges differ from the profile's")

    own = own_rows(words, names)
    exact_rows, exact_columns = np.nonzero(tenths == EXACT)
    require(np.array_equal(exact_columns[np.argsort(exact_columns)], np.arange(len(names)))
            and np.array_equal(exact_rows[np.argsort(exact_columns)], own), "100.0 is not exactly each answer's own cell")
    differing = rebuilt = outside_count = 0
    skip = np.empty(half.shape, bool)
    for first in range(0, len(half), BLOCK):
        block = slice(first, first + BLOCK)
        differing += np.count_nonzero(tenths[block] // PARTS != half[block])
        again, skip[block] = split_steps(half[block], similarity[block], lo, hi)
        rebuilt += np.count_nonzero(again != tenths[block])
        outside_count += np.count_nonzero(skip[block])
    require(tenths.max() <= EXACT, "a score above 100.0")
    require(differing == 0, f"{differing} cells do not round down to the base edition")
    require(rebuilt == 0, f"{rebuilt} cells differ from a rebuild")
    require(outside_count == len(scale["clipped"]), f"{outside_count} cells at a step edge, {len(scale['clipped'])} recorded")
    falling, unordered = 0, 0
    for column, name in enumerate(names):
        scores, associations = tenths[:, column].copy(), similarity[:, column].copy()
        leave_out = skip[:, column].copy()
        leave_out[own[column]] = True
        falling += falls(scores, associations, leave_out)
        nearest = answers[name]["nearest"]
        unordered += (nearest != order_nearest(nearest, scores, associations)
                      or set(nearest) != set(base_answers[name]["nearest"])
                      or answers[name]["botHints"] != base_answers[name]["botHints"])
    require(falling == 0, f"tenths fall in {falling} columns")
    require(unordered == 0, f"{unordered} answers with other hint lists than the base edition's, or out of order")
    print(f"{edition}: {half.size} cells, {differing} off the base edition, {rebuilt} off a rebuild, "
          f"{outside_count} at a step edge; {len(names)} columns, {falling} falling, {unordered} unordered")
    return problems


def qualifying_hints(words, answers, tenths):
    """Per answer, the hints above 95.0 that do not contain it (GAMES-22)."""
    return {answer: [words[row] for row in np.flatnonzero(tenths[:, column] > GUESS).tolist() if answer not in words[row]]
            for column, answer in enumerate(answers)}


def counts(args):
    _, words, answers, tenths = read_matrix(args.edition)
    for score in range(GUESS - 10, GUESS + 11):
        print(f"{score / 10:.1f}\t{np.count_nonzero(tenths == score)}")
    above = np.count_nonzero((tenths > GUESS) & (tenths < EXACT), axis=0)
    print(f"hints above 95.0 per answer: least {above.min()}, median {np.median(above):g}, mean {above.mean():.2f}, "
          f"most {above.max()}, answers with none {np.count_nonzero(above == 0)}")
    qualifying = qualifying_hints(words, answers, tenths)
    print(f"answers with {DEAL_HINTS} or more that do not contain them: "
          f"{sum(len(hints) >= DEAL_HINTS for hints in qualifying.values())} of {len(answers)}")
    for answer in filter(None, args.words.split(",")):
        print(f"{answer}: {len(qualifying[answer])} ({' '.join(qualifying[answer])})")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    p = commands.add_parser("build")
    p.add_argument("--similarity", required=True)
    p.add_argument("--table", required=True, help="association.json.gz written with the similarity matrix")
    p.add_argument("--base", required=True, help="the half-point edition")
    p.add_argument("--out", required=True, help="work folder outside the repository")
    p = commands.add_parser("check")
    p.add_argument("--similarity", required=True)
    p.add_argument("--base", required=True)
    p.add_argument("--edition", required=True)
    p = commands.add_parser("counts")
    p.add_argument("--edition", required=True)
    p.add_argument("--words", default="", help="answers whose qualifying hints are listed, comma-separated")
    args = parser.parse_args(argv)
    try:
        problems = {"build": build, "check": check, "counts": counts}[args.command](args) or []
    except (ScaleError, score_shards.ShardError) as error:
        problems = [error]
    for problem in problems:
        print(f"error: {problem}", file=sys.stderr)
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
