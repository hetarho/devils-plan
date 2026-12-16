#!/usr/bin/env python3
"""Extend a 0.1-point edition with new answers and added hint words, leaving every earlier score as it is (GAMES-22, GAMES-30).

    extend_edition.py build --cues FOLDER --out WORK      score everything, write WORK/{association.json.gz,scores.bin,scale.json}
    extend_edition.py check --edition EDITION             prove the published edition against the earlier one, cell by cell
    extend_edition.py report --edition EDITION            the figures of the README

    rows:    the earlier hint words, then the `added` words of the headword list, most frequent first
    columns: the earlier answers, then the new ones of answers.txt

`build` scores the whole matrix through one path: the shipped profile over the evidence folder of `added_cues.py`, read
in tenths with the step edges of the earlier edition. The cells of earlier pairs are then copied from the earlier edition;
the scored ones only show that the new rows and columns are on its scale. README, "The 2,112-answer edition", has the
whole sequence.
"""

import argparse
import gzip
import json
import multiprocessing
import sys
import time
from pathlib import Path
from types import SimpleNamespace
from typing import NamedTuple

import numpy as np

import added_cues
import build as word_build
import fine_scale
import headwords
import presenter_hints
import score_shards
import screen_answers
from association_build import check_work_folder
from bot_clues import BotClues
from fine_scale import BLOCK, DEAL_HINTS, EXACT, EXACT_HALF, GUESS, MAX_DIFFERING
from word_similarity.profile import PROFILE, load_profile
from word_similarity.scorer import Scorer

DATA_DIR = Path(__file__).resolve().parent
# The edition that was extended. It left the tree with T444; README says how to restore it.
BASE = DATA_DIR / "editions" / "expanded-2012-v2-tenths"
# The most that `pnpm stage:data` may put into dist/word-data with this edition as the only one beside the original
# table. README, "The 2,112-answer edition", has the reason for the value.
STAGED_BYTES_LIMIT = 1_200_000_000
STAGED_ORIGINAL = ("association.json.gz", "scores.bin", "LICENSE-MeCab-Ko-Dic", "source-versions.json")
TABLE_ALLOWANCE = 10_000_000  # room for the word table, scale.json and the manifest while the rows are chosen
SHOWN = added_cues.WORDS_SHOWN
SHOWN_ANSWERS = "버스 택시 정류장 운전".split()


class ExtendError(Exception):
    pass


class Added(NamedTuple):
    """What the headword list gives an edition."""
    words: list  # most frequent first, so the everyday ones come first
    everyday: int  # how many of them are everyday
    spaced: dict  # game form -> its fully spaced patterns, for added and supported words


def read_added(path, limit=None):
    """The list's added words, the `limit` most frequent ones when it is given, and the spaced forms that stay."""
    with gzip.open(path, "rt", encoding="utf-8") as stream:
        header, *lines = (line.rstrip("\n").split("\t") for line in stream)
    if tuple(header) != headwords.COLUMNS:
        raise ExtendError(f"{path} is not a headword list")
    rows = [dict(zip(header, line)) for line in lines]
    added = [row for row in rows if row["status"] == "added"][:limit]
    everyday = [row["everyday"] == "1" for row in added]
    if everyday != sorted(everyday, reverse=True):
        raise ExtendError(f"{path}: an everyday word comes after a rarer one")
    kept = {row["form"] for row in added}
    return Added([row["form"] for row in added], sum(everyday),
                 {row["form"]: row["spaced"].split("|") for row in rows
                  if row["spaced"] and (row["status"] == "supported" or row["form"] in kept)})


def other_staged_bytes():
    """What `pnpm stage:data` copies beside the edition folders: the original table and the records in `editions/`."""
    files = [*(DATA_DIR / name for name in STAGED_ORIGINAL), *(DATA_DIR / "editions").iterdir()]
    return sum(path.stat().st_size for path in files if path.is_file())


def rows_that_fit(reference, width, limit, others):
    """How many added rows a `width`-column edition has room for under the staged limit."""
    return max(0, (limit - others - TABLE_ALLOWANCE) // (2 * width) - reference)


# --- scoring ----------------------------------------------------------------------------------


def reference_clues(sources, groups):
    """`BotClues` over the earlier words alone, so that no presenter shortlist names an added word."""
    size, glosses = sources.reference, sources.glosses
    return BotClues(
        SimpleNamespace(indices={word: row for row, word in enumerate(sources.words[:size])}),
        SimpleNamespace(frequency=sources.articles.frequency[:size]),
        SimpleNamespace(covered=glosses.covered[:size], intended_sense=glosses.intended_sense,
                        similarities=lambda index, sense: glosses.similarities(index, sense)[:size]),
        sources.definitions, sources.categories, sources.compounds, groups)


class OneColumn(presenter_hints.Edition):
    """One column as `presenter_hints.py` sees an edition, for the order of its shortlist."""

    def __init__(self, words, answer, catalogue, tenths, hints):
        self.words, self.answers = words, {**dict.fromkeys(catalogue), answer: {"botHints": hints}}
        self.guess, self.tenths = GUESS, tenths

    def cell(self, hint, answer):
        return self.tenths[hint]


class Extension:
    """Scores one column of the new edition at a time.

    `base` is (words, answers, matrix) of the earlier edition, `edges` the (lo, hi) of its half-point steps, `rows` how
    many of the scorer's words the edition keeps, `names` all its answers and `groups` the lines of the answer list."""

    def __init__(self, scorer, base, edges, rows, names, groups, reviewed):
        self.scorer, self.rows, self.names, self.reviewed = scorer, rows, names, reviewed
        self.words, self.answers, self.matrix = base
        self.reference, self.earlier = len(self.words), list(self.answers)
        self.lo, self.hi = edges
        if scorer.sources.words[:self.reference] != self.words or scorer.sources.reference != self.reference:
            raise ExtendError("the evidence has other earlier words than the edition")
        if names[:len(self.earlier)] != self.earlier:
            raise ExtendError("the answer list does not start with the edition's answers in their order")
        known = set(self.earlier)
        self.clues = reference_clues(scorer.sources, groups)
        # The shortlists of the earlier answers were made before the new answers joined their list.
        self.earlier_clues = reference_clues(
            scorer.sources, [kept for group in groups if (kept := [word for word in group if word in known])])
        self.nearest_count = len(word_build.rank_lookup(rows - 1)[1])

    def shortlist(self, clues, catalogue, answer, column, tenths):
        size = slice(self.reference)
        hints = clues.for_answer(answer, column.scores[size], column.evidence.take(size), self.reviewed.get(answer, []))
        return OneColumn(self.words, answer, catalogue, tenths, hints).presenter_list(answer)

    def column(self, number):
        """One answer's cells in tenths, its table entry and what was found on the way."""
        answer, size = self.names[number], self.reference
        index, column = self.scorer.row(answer), self.scorer.column(answer)
        similarity = column.similarity[:self.rows].astype(np.float32)
        half = np.where(np.arange(self.rows) == index, EXACT_HALF, column.scores[:self.rows])
        similarity[index] = -np.inf
        tenths, outside = fine_scale.split_steps(half, similarity, self.lo, self.hi)
        new = number >= len(self.earlier)
        found = {"differing": [], "shortlist": True}
        if new:
            hints = self.shortlist(self.clues, self.names, answer, column, tenths)
        else:
            shipped, hints = self.matrix[:, number], self.answers[answer]["botHints"]
            found["differing"] = [{"hint": self.words[row], "answer": answer, "shipped": int(shipped[row]) / 10,
                                   "scored": int(tenths[row]) / 10} for row in np.flatnonzero(tenths[:size] != shipped)]
            found["shortlist"] = hints == self.shortlist(self.earlier_clues, self.earlier, answer, column, shipped)
            tenths[:size], outside[:size] = shipped, False
        above = outside & (similarity > self.hi.max())
        found |= {"clippedAbove": int(above.sum()), "clippedElsewhere": int(np.sum(outside & ~above))}
        ranked = np.lexsort((-similarity, -tenths.astype(int)))
        nearest = ranked[ranked != index][:self.nearest_count].tolist()
        return tenths, {"nearest": nearest, "botHints": hints}, found


EXTENSION = None  # what the worker processes inherit


def score_column(number):
    return EXTENSION.column(number)


def score(extension, processes=1, progress=lambda text: None):
    """The whole matrix, answers x hints, the table's answers and the findings."""
    global EXTENSION
    names = extension.names
    matrix, answers, found = np.empty((len(names), extension.rows), "<u2"), {}, []
    EXTENSION, started = extension, time.monotonic()
    try:
        with multiprocessing.get_context("fork").Pool(processes) as pool:
            for number, (tenths, entry, finding) in enumerate(pool.imap(score_column, range(len(names)), chunksize=2)):
                matrix[number], answers[names[number]] = tenths, entry
                found.append(finding)
                if number % 200 == 199:
                    progress(f"scored {number + 1} of {len(names)} answers in {time.monotonic() - started:.0f} s")
    finally:
        EXTENSION = None
    return matrix, answers, found


def comparison(extension, found):
    """The scored cells of earlier pairs against the shipped ones. Raises when they are on another scale."""
    differing = [cell for finding in found for cell in finding["differing"]]
    crossing = [cell for cell in differing if (cell["shipped"] >= GUESS / 10) != (cell["scored"] >= GUESS / 10)
                or (cell["shipped"] > GUESS / 10) != (cell["scored"] > GUESS / 10)]
    cells = extension.reference * len(extension.earlier)
    if crossing or len(differing) > MAX_DIFFERING * cells:
        raise ExtendError(f"the scored cells are on another scale than the shipped ones: {len(differing)} of {cells} "
                          f"differ, {len(crossing)} cross 95.0, such as "
                          f"{json.dumps((crossing or differing)[:5], ensure_ascii=False)}")
    return {"answers": len(extension.earlier), "cells": cells, "differing": differing, "crossing95": crossing,
            "shortlistsMadeAgain": sum(finding["shortlist"] for finding in found[:len(extension.earlier)])}


def dealt(words, answers, tenths):
    """The answers the deal rule admits, with the hints that count."""
    return {answer: hints for answer, hints in fine_scale.qualifying_hints(words, answers, tenths).items()
            if len(hints) >= DEAL_HINTS}


def write(out, extension, added, matrix, answers, facts):
    """The input of `score_shards.py shard`, and scale.json."""
    out.mkdir(parents=True, exist_ok=True)
    words = extension.words + added.words
    with open(out / "scores.bin", "wb") as stream:
        for first in range(0, len(words), BLOCK):
            stream.write(np.ascontiguousarray(matrix[:, first:first + BLOCK].T).tobytes())
    table = {"words": words, "answers": answers, "spaced": added.spaced,
             "added": {"first": extension.reference, "everyday": added.everyday}}
    data = json.dumps(table, ensure_ascii=False, separators=(",", ":")).encode()
    (out / score_shards.TABLE).write_bytes(gzip.compress(data, compresslevel=6, mtime=0))
    (out / fine_scale.SCALE).write_text(json.dumps(facts, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


def origin(base, listed, cues):
    """What the edition was made from, for scale.json."""
    return {"base": score_shards.verify(base)["edition"],
            "baseManifest": score_shards.file_digest(Path(base) / score_shards.MANIFEST),
            "list": score_shards.file_digest(listed), "cues": score_shards.file_digest(Path(cues) / added_cues.MANIFEST),
            "profile": score_shards.file_digest(PROFILE)}


def extend(extension, added, scale, made_from, out, processes=1, progress=lambda text: None):
    """Scores the extension and writes it to `out`. `scale` is the earlier edition's scale.json."""
    matrix, answers, found = score(extension, processes, progress)
    compared = comparison(extension, found)
    words = extension.words + added.words
    facts = {
        **made_from, "comparison": compared,
        "clipped": {"above": sum(finding["clippedAbove"] for finding in found),
                    "elsewhere": sum(finding["clippedElsewhere"] for finding in found)},
        **{name: scale[name] for name in ("partsPerHalfPoint", "smallestAssociation", "largestAssociation", "steps")},
        "dealt": list(dealt(words, answers, matrix.T)),
    }
    write(Path(out), extension, added, matrix, answers, facts)
    return facts


def build(args):
    out, base = check_work_folder(args.out, DATA_DIR), Path(args.base)
    scale = json.loads((base / fine_scale.SCALE).read_text(encoding="utf-8"))
    made_from = origin(base, args.list, args.cues)
    if scale["profile"] != made_from["profile"]:
        raise ExtendError("the earlier edition was made with another profile")
    cues = added_cues.read_json(Path(args.cues) / added_cues.MANIFEST)
    _, words, answers, matrix = fine_scale.read_matrix(base)
    names = word_build.ANSWERS
    if cues["list"]["sha256"] != made_from["list"] or cues["answers"]["sha256"] != score_shards.digest_words(names):
        raise ExtendError(f"{args.cues} was made for another headword list or answer list")
    added = read_added(args.list, rows_that_fit(len(words), len(names), STAGED_BYTES_LIMIT, other_staged_bytes()))
    print(f"{len(added.words)} of {cues['list']['added']} added words fit {STAGED_BYTES_LIMIT} staged bytes", flush=True)
    sources = added_cues.read_sources(args.cues, names)
    rows = len(words) + len(added.words)
    if sources.words[len(words):rows] != added.words:
        raise ExtendError(f"{args.cues} has other added words than the list")
    extension = Extension(Scorer(load_profile(PROFILE), sources), (words, answers, matrix), fine_scale.read_edges(scale),
                          rows, names, word_build.ANSWER_GROUPS, word_build.read_reviewed_clues(sources.signals.indices))
    print("evidence read", flush=True)
    facts = extend(extension, added, scale, made_from, out, args.processes, lambda text: print(text, flush=True))
    compared = facts["comparison"]
    print(f"{out}: {rows} x {len(names)}; {len(compared['differing'])} of {compared['cells']} earlier cells scored "
          f"differently, {compared['shortlistsMadeAgain']} of {compared['answers']} earlier shortlists made again, "
          f"clipped {facts['clipped']}, {len(facts['dealt'])} answers dealt")


# --- checking ---------------------------------------------------------------------------------


def read_edition(path):
    """The whole table beside `fine_scale.read_matrix`."""
    manifest, words, answers, tenths = fine_scale.read_matrix(path)
    table = added_cues.read_json(Path(path) / score_shards.TABLE)
    return manifest, table, words, answers, tenths


def check(edition, base, listed, names, evidence=None):
    """Every promise of the extended edition, over all its cells. Returns what does not hold."""
    edition, problems = Path(edition), []

    def require(holds, problem):
        if not holds:
            problems.append(problem)

    manifest, table, words, answers, tenths = read_edition(edition)
    _, base_words, base_answers, shipped = fine_scale.read_matrix(base)
    scale = json.loads((edition / fine_scale.SCALE).read_text(encoding="utf-8"))
    size, width = len(base_words), len(base_answers)
    added = read_added(listed, len(words) - size)
    require(manifest["version"] == 2, "the edition does not hold tenths")
    require(words == base_words + added.words, "the hint words are not the earlier ones, then the list's added ones")
    require(list(answers) == names and names[:width] == list(base_answers),
            "the answers are not the earlier ones, then the new ones of the answer list")
    for name, path in (("baseManifest", Path(base) / score_shards.MANIFEST), ("list", listed), ("profile", PROFILE)):
        require(scale[name] == score_shards.file_digest(path), f"scale.json names another {name}")
    if problems:
        return problems
    require(table.get("spaced") == added.spaced, "the spaced forms differ from the list")
    require(table.get("added") == {"first": size, "everyday": added.everyday}, "`added` does not describe the rows")

    differing = sum(int(np.count_nonzero(tenths[first:min(first + BLOCK, size), :width] != shipped[first:first + BLOCK]))
                    for first in range(0, size, BLOCK))
    require(differing == 0, f"{differing} cells differ from the earlier edition")
    rows, columns = np.nonzero(tenths >= EXACT)
    order = np.argsort(columns)
    require(np.array_equal(columns[order], np.arange(len(names)))
            and np.array_equal(rows[order], fine_scale.own_rows(words, names)) and tenths.max() == EXACT,
            "100.0 is not exactly each answer's own cell")

    misplaced, moved, lists = [], [], []
    for column, name in enumerate(names):
        scores, nearest, hints = tenths[:, column], answers[name]["nearest"], answers[name]["botHints"]
        best = np.sort(scores)[::-1][1:len(nearest) + 1]  # the closest hints, without the answer itself
        if len(set(nearest)) != len(nearest) or not np.array_equal(scores[nearest], best):
            misplaced.append(name)
        if column < width:
            # Two earlier words with one score and almost one association can change places: reported, not refused.
            pairs = zip((row for row in nearest if row < size), base_answers[name]["nearest"])
            if any(row != before for row, before in pairs):
                moved.append(name)
        expected = base_answers[name]["botHints"] if column < width else [
            row for row in OneColumn(words, name, names, scores, hints).presenter_list(name) if row < size]
        if hints != expected:
            lists.append(name)
    require(not misplaced, f"nearest is not the closest hints in falling order: {' '.join(misplaced)}")
    require(not lists, f"presenter shortlists changed, out of order or with an added word: {' '.join(lists)}")

    admitted, before = dealt(words, answers, tenths), dealt(base_words, base_answers, shipped)
    require(list(admitted) == scale["dealt"], "scale.json lists other dealt answers")
    lost = [name for name in [*before, *names[width:]] if name not in admitted]
    require(not lost, f"not dealt: {' '.join(lost)}")
    with presenter_hints.Edition(edition) as opened:  # the deal rule as the engine reads it, from `nearest`
        unread = [name for name in names if opened.dealable(name) != (name in admitted)]
    require(not unread, f"`nearest` gives another deal for {' '.join(unread)}")
    size_on_disk = sum(path.stat().st_size for path in edition.iterdir())
    staged = other_staged_bytes() + size_on_disk
    require(staged <= STAGED_BYTES_LIMIT, f"{staged} staged bytes are over {STAGED_BYTES_LIMIT}")

    if evidence:
        entries, _ = screen_answers.screen(base_words, set(base_answers), names[width:],
                                           (tenths[:size, column] for column in range(width, len(names))))
        under = [entry["answer"] for entry in entries if entry["group"] != "priority"]
        require(not under, f"under {DEAL_HINTS} everyday hints: {' '.join(under)}")
        mismatched = screen_answers.compare(entries, screen_answers.read_evidence(evidence))
        problems += mismatched
        print(f"{len(entries)} new answers against {Path(evidence).name}: {len(mismatched)} mismatches, "
              f"{min(len(entry['everyday']) for entry in entries)} everyday hints at least")
    print(f"{edition}: {shipped.size} earlier cells, {differing} differ; {len(words) - size} added rows, "
          f"{added.everyday} everyday, {len(added.spaced)} spaced forms; {len(moved)} earlier answers with "
          "equally scored words of `nearest` in another order")
    print(f"{len(admitted)} dealt: {len(before)} earlier, {len(names) - width} new, "
          f"{len(admitted) - len(before) - len(names) + width} through added words; {len(manifest['shards'])} shards, "
          f"{size_on_disk} bytes, {staged} staged of {STAGED_BYTES_LIMIT}")
    return problems


def report(args):
    """The README's figures about the added rows and the newly dealt answers."""
    _, table, words, answers, tenths = read_edition(args.edition)
    first, names = table["added"]["first"], list(answers)
    rows = tenths[first:]
    best = rows.max(axis=1) / 10
    print(f"{len(rows)} added rows, {np.count_nonzero(rows > GUESS)} cells above 95.0 in "
          f"{np.count_nonzero(best > GUESS / 10)} rows")
    print("best score of a row: " + ", ".join(
        f"{label} {value:.1f}" for label, value in zip(
            ("least", "5%", "25%", "median", "75%", "95%", "most"), np.percentile(best, (0, 5, 25, 50, 75, 95, 100)))))
    columns = {name: column for column, name in enumerate(names)}
    shown = [name for name in SHOWN_ANSWERS if name in columns]
    print(f"\n| word | three closest answers | {' | '.join(shown)} |\n|---|---|{'---:|' * len(shown)}")
    for word in SHOWN:
        row = tenths[words.index(word)]
        closest = " · ".join(f"{names[column]} {row[column] / 10:.1f}" for column in np.argsort(-row.astype(int), kind="stable")[:3])
        print(f"| {word} | {closest} | {' | '.join(f'{row[columns[name]] / 10:.1f}' for name in shown)} |")
    admitted = dealt(words, answers, tenths)
    before = dealt(words[:first], answers, tenths[:first])
    fresh = [name for name in admitted if name not in before]
    print(f"\n{len(admitted)} dealt, {len(fresh)} of them only with added words\n\n| answer | hints that count | added words among them |"
          "\n|---|---:|---|")
    places = {word: row for row, word in enumerate(words)}
    for name in fresh:
        print(f"| {name} | {len(admitted[name])} | {' '.join(word for word in admitted[name] if places[word] >= first)} |")
    for answer in args.words:
        hints = fine_scale.qualifying_hints(words, answers, tenths)[answer]
        print(f"\n{answer}: {len(hints)} ({' '.join(hints)})")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    p = commands.add_parser("build")
    p.add_argument("--cues", required=True, help="the work folder of added_cues.py")
    p.add_argument("--out", required=True, help="work folder outside word-data")
    p.add_argument("--processes", type=int, default=6)
    p = commands.add_parser("check")
    p.add_argument("--edition", required=True)
    p.add_argument("--evidence", default=screen_answers.EVIDENCE, help="reviewed counts of the new answers")
    for command in commands.choices.values():
        command.add_argument("--base", default=BASE, help="the earlier edition")
        command.add_argument("--list", default=headwords.OUT, help="the headword list")
    p = commands.add_parser("report")
    p.add_argument("--edition", required=True)
    p.add_argument("--words", nargs="*", default=["버스"], help="answers whose counting hints are listed")
    args = parser.parse_args(argv)
    problems = []
    try:
        if args.command == "check":
            problems = check(args.edition, args.base, args.list, word_build.ANSWERS, args.evidence)
        else:
            {"build": build, "report": report}[args.command](args)
    except (ExtendError, added_cues.CuesError, fine_scale.ScaleError, score_shards.ShardError,
            screen_answers.ScreenError) as error:
        problems = [error]
    for problem in problems:
        print(f"error: {problem}", file=sys.stderr)
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
