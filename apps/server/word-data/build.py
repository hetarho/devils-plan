"""Build the server's hint lookup from Korean language data."""

import argparse
import csv
import gzip
import hashlib
import json
import re
from collections import defaultdict
from pathlib import Path

import numpy as np

from calibration import BASELINE_CURVE, BENCHMARK, half_point_scores, read_benchmark, read_examples, read_orderings
from signals import AssociationSignals, count_sentences, noun_lookup, read_dictionary


DATA_DIR = Path(__file__).parent
ANSWER_GROUPS = [line.split() for line in (DATA_DIR / "answers.txt").read_text(encoding="utf-8").splitlines() if line.strip()]
ANSWERS = [word for group in ANSWER_GROUPS for word in group]
KOREAN_WORD = re.compile(r"[가-힣]{1,15}\Z")
# One pool answer in ten, with the broadcast answers, fixes the global signal transforms and curve knots.
SAMPLE_STEP = 10
# The first 500 answers are the frozen study table; later answers need their own cloze rows.
BASE_ANSWER_COUNT = 500
# Column checks of the acceptance: each row lists words of one answer that must score in this order, closest first.
COLUMN_ORDERS = (("파리", ("프랑스", "영국", "이탈리아")), ("파리", ("런던", "영국")))


def read_nouns(paths):
    nouns = set()
    compounds = defaultdict(set)
    for path in paths:
        with open(path, encoding="utf-8") as source:
            for row in csv.reader(source):
                if len(row) < 5 or row[4] not in {"NNG", "NNP"} or not KOREAN_WORD.fullmatch(row[0]):
                    continue
                nouns.add(row[0])
                if len(row) > 11 and row[8] == "Compound":
                    for part in row[11].split("+"):
                        word, _, _ = part.partition("/")
                        compounds[row[0]].add(word)
    return nouns, compounds


def normalized(vector):
    norm = np.linalg.norm(vector)
    return vector / norm if norm else None


def read_vectors(path, nouns):
    vectors = {}
    opener = gzip.open if path.endswith(".gz") else open
    with opener(path, "rb") as source:
        _, dimensions = map(int, next(source).split())
        for line in source:
            word, _, values = line.partition(b" ")
            word = word.decode("utf-8", errors="replace")
            if word not in nouns or word in vectors:
                continue
            raw = np.fromstring(values.decode("ascii"), sep=" ", dtype=np.float32)
            if raw.size == dimensions:
                vector = normalized(raw)
                if vector is not None:
                    vectors[word] = vector
    return vectors


def add_compound_vectors(vectors, nouns, compounds):
    # Some standalone nouns occur in the corpus only as a part of compounds.
    sources = defaultdict(list)
    for compound, parts in compounds.items():
        if compound in vectors:
            for part in sorted(parts):
                if part in nouns and part not in vectors:
                    sources[part].append(vectors[compound])
    for word, examples in sources.items():
        vector = examples[0] if len(examples) == 1 else normalized(np.mean(examples, axis=0))
        if vector is not None:
            vectors[word] = vector


def rank_lookup(last_rank):
    ranks = np.arange(1, last_rank + 1)
    # Use the original rank buckets further down the list.
    rank_buckets = np.minimum(99, np.rint(100 * (1 - np.sqrt(ranks / last_rank)))).astype(np.uint8)
    # Retain the closest auto hints and clues on both sides of the 95% threshold for bots.
    nearby_count = max(80, int(np.count_nonzero(rank_buckets >= 94)))
    bucket_ranks = np.clip(last_rank * (1 - np.arange(100) / 100) ** 2, 1, last_rank)
    return bucket_ranks[rank_buckets], ranks[:nearby_count]


def build_lookup(vectors):
    """The fastText-only lookup, for a build without the dictionary and corpus."""
    if len(ANSWERS) != len(set(ANSWERS)):
        raise SystemExit("Answer words must be unique")
    missing = set(ANSWERS).difference(vectors)
    if missing:
        raise SystemExit(f"Missing answer vectors: {', '.join(sorted(missing))}")
    words = list(vectors)
    indices = {word: index for index, word in enumerate(words)}
    matrix = np.stack(list(vectors.values()))
    last_rank = len(words) - 1
    bucket_ranks, nearest_ranks = rank_lookup(last_rank)
    bucket_scores = half_point_scores(bucket_ranks, last_rank, BASELINE_CURVE)
    nearest_scores = half_point_scores(nearest_ranks, last_rank, BASELINE_CURVE)
    answers = {}
    scores = np.empty((len(words), len(ANSWERS)), dtype=np.uint8)
    for column, answer in enumerate(ANSWERS):
        index = indices[answer]
        distances = -(matrix @ matrix[index])
        neighbors = np.argsort(distances, kind="stable")
        neighbors = neighbors[neighbors != index]
        distances_in_order = distances[neighbors]
        score_ranks = np.searchsorted(distances_in_order, distances_in_order, side="left")
        nearest = neighbors[:len(nearest_scores)]
        scores[neighbors, column] = bucket_scores[score_ranks]
        scores[nearest, column] = nearest_scores
        scores[index, column] = 200
        answers[answer] = {"nearest": nearest.tolist()}
    return words, answers, scores


def read_reviewed_clues(indices):
    """Familiar clues that raise a computer presenter's relevance. They never raise a score."""
    reviewed = {}
    with (DATA_DIR / "reviewed-clues.tsv").open(encoding="utf-8", newline="") as source:
        for row in csv.DictReader(source, delimiter="\t"):
            answer = row["answer"]
            clues = list(dict.fromkeys(row["opening"].split() + row["decisive"].split()))  # a word in both columns counts once
            if answer not in ANSWERS or answer in reviewed or answer in clues:
                raise ValueError(f"Invalid reviewed clues for {answer}")
            reviewed[answer] = [indices[word] for word in clues]
    return reviewed


def self_check():
    """The gloss of 프랑스 names 파리 with the copula, and the link has to reach both words."""
    from broadcast import definition_mentions

    indices = {"프랑스": 0, "파리": 1, "수도": 2, "나라": 3}
    lookup = noun_lookup(indices)
    for token, noun in (("파리이다", "파리"), ("파리이었다", "파리"), ("파리이자", "파리"), ("파리이라는", "파리"),
                        ("파리인", "파리"), ("수도는", "수도"), ("파리", "파리"), ("이다", None), ("서울이다", None)):
        assert lookup(token) == noun, f"noun_lookup({token}) is {lookup(token)}, not {noun}"
    named, naming = definition_mentions({"프랑스": ["유럽 서부에 있는 나라. 수도는 파리이다."]}, indices)
    assert indices["파리"] in named[indices["프랑스"]][0] and indices["프랑스"] in naming[indices["파리"]]


def fit_similarity(broadcast, examples):
    """Fit the weights and the curve on the broadcast clues, and print how they hold on withheld answers."""
    from broadcast import R33_FIGURES, SIGNALS, collect_samples, evaluate, global_scale, transitions

    chosen = list(dict.fromkeys([answer for answer, _, _ in examples] + ANSWERS[::SAMPLE_STEP]))
    sample = [broadcast.for_answer(answer) for answer in chosen]
    scale = global_scale(sample)
    samples = collect_samples(broadcast, examples)
    model, held_out, fitted = evaluate(scale, sample, samples)
    del sample

    print(f"Fit on {len(samples.expected)} broadcast clues of {len(set(samples.answers))} answers; "
          f"transforms and knots from {len(chosen)} answers.")
    print("Signal weights (each at least 0), value at 1 in 100 hints and at 1 in 10,000 hints:")
    for name, weight, table in zip(SIGNALS, model.weights, model.tables):
        print(f"  {name:17s} {weight:6.3f}   {table[20]:.3f}  {table[40]:.3f}")
    print(f"All weights at least 0: {bool(np.all(model.weights >= 0))}")
    values = np.r_[0, np.cumsum(model.steps)]
    print("Curve, similarity -> percent: "
          + ", ".join(f"{knot:.3f}->{value:.1f}" for knot, value in zip(model.knots, values)))
    print(f"Curve never decreases: {bool(np.all(model.steps >= 0) and np.all(np.diff(model.curve(model.knots)) >= 0))} "
          f"(steps {', '.join(f'{step:.1f}' for step in model.steps)})")

    observed = samples.expected
    print("Broadcast clues (reached 95% of the clues at 95% or more, premature of the others, "
          "mean error below 95% and below 60%):")
    for label, predicted in (("held-out answers", held_out), ("fitted to all clues", fitted)):
        row = transitions(predicted, observed)
        print(f"  {label:20s} reached {row['reached']}/{row['high']} (missed {row['high'] - row['reached']}), "
              f"premature {row['premature']}/{row['early']}, error below 95% {row['ordinary']:.2f}, "
              f"below 60% {row['low']:.2f} ({row['lows']} clues)")
    for label, (reached, premature, ordinary, low) in R33_FIGURES.items():
        print(f"  {label:28s} reached {reached}/21 (missed {21 - reached}), premature {premature}/33, "
              f"error below 95% {ordinary:.2f}, below 60% {low:.2f}")
    return model


def check_orderings(model, broadcast, orderings, total):
    indices = broadcast.signals.indices
    by_answer = defaultdict(list)
    for answer, closer, farther in orderings:
        by_answer[answer].append((closer, farther))
    flipped = []
    for answer, pairs in by_answer.items():
        scores = model.score(broadcast.for_answer(answer))
        flipped.extend((answer, closer, farther, scores[indices[closer]] / 2, scores[indices[farther]] / 2)
                       for closer, farther in pairs if scores[indices[closer]] < scores[indices[farther]])
    print(f"Orderings: {len(orderings)} of {total} pairs scoreable over {len(by_answer)} answers, "
          f"flipped pairs {len(flipped)} (goal 0)")
    for answer, closer, farther, high, low in flipped:
        print(f"  FLIPPED {answer}: {closer} {high:.1f}% < {farther} {low:.1f}%")
    return flipped


def check_columns(model, broadcast):
    indices = broadcast.signals.indices
    for answer, words in COLUMN_ORDERS:
        if answer not in indices or any(word not in indices for word in words):
            print(f"Column {answer}: {' >= '.join(words)} is not scoreable")
            continue
        scores = model.score(broadcast.for_answer(answer)) / 2
        values = [scores[indices[word]] for word in words]
        verdict = "ok" if all(a >= b for a, b in zip(values, values[1:])) else "FAILED"
        print(f"Column {answer}: " + " >= ".join(f"{word} {value:.1f}%" for word, value in zip(words, values))
              + f" {verdict}")


def check_benchmark(model, broadcast, rows, total):
    from scipy.stats import spearmanr

    indices = broadcast.signals.indices
    by_first = defaultdict(list)
    for first, second, human in rows:
        by_first[first].append((second, human))
    similarity, human = [], []
    for first, pairs in by_first.items():
        values = model.similarity(broadcast.for_answer(first))
        similarity.extend(values[indices[second]] for second, _ in pairs)
        human.extend(score for _, score in pairs)
    correlation = spearmanr(similarity, human)[0]
    print(f"WS-353 Korean: Spearman {correlation:.3f} on {len(human)} of {total} pairs "
          f"(fastText 0.631, BGE-M3 0.582, e5-small 0.416 measured 261204)")
    return correlation


def score_answers(model, broadcast, bot_clues, reviewed):
    signals = broadcast.signals
    scores = np.empty((len(signals.words), len(ANSWERS)), dtype=np.uint8)
    answers = {}
    _, nearest = rank_lookup(len(signals.words) - 1)
    for column, answer in enumerate(ANSWERS):
        evidence = broadcast.for_answer(answer)
        similarity = model.similarity(evidence)
        encoded = np.floor(2 * model.curve(similarity) + .5).astype(np.uint8)
        index = signals.indices[answer]
        similarity[index] = -np.inf
        ranked = np.argsort(-similarity, kind="stable")[:len(nearest)]
        answers[answer] = {"nearest": ranked.tolist(),
                           "botHints": bot_clues.for_answer(answer, encoded, evidence, reviewed.get(answer, []))}
        encoded[index] = 200
        scores[:, column] = encoded
        if column % 50 == 49:
            print(f"Scored {column + 1} of {len(ANSWERS)} answers", flush=True)
    close = np.count_nonzero(scores >= 190, axis=0) - 1
    print(f"Hints at 95% or more per answer: least {close.min()}, median {int(np.median(close))}, "
          f"most {close.max()}, answers with none {int(np.sum(close == 0))}")
    return signals.words, answers, scores


def build_broadcast_lookup(signals, articles, glosses, definitions, categories, compounds, examples, checks):
    from bot_clues import BotClues
    from broadcast import BroadcastEvidence

    broadcast = BroadcastEvidence(signals, articles, glosses, definitions)
    bot_clues = BotClues(signals, articles, glosses, definitions, categories, compounds, ANSWER_GROUPS)
    if len(set(ANSWERS)) != len(ANSWERS) or not set(ANSWERS).issubset(signals.indices):
        raise ValueError("Envelope answers must be unique supported nouns")
    model = fit_similarity(broadcast, examples)
    orderings, ordering_total, benchmark, benchmark_total = checks
    check_orderings(model, broadcast, orderings, ordering_total)
    check_columns(model, broadcast)
    if benchmark:
        check_benchmark(model, broadcast, benchmark, benchmark_total)
    else:
        print("WS-353 Korean: no benchmark file given (--benchmark)")
    return score_answers(model, broadcast, bot_clues, read_reviewed_clues(signals.indices))


def verify_cloze_cache(directional, model, inputs, cache, words):
    """Verify the pinned source rows and outputs of an assembled expanded cloze cache."""
    cache = Path(cache) if cache else None
    if cache and len(ANSWERS) > BASE_ANSWER_COUNT:
        manifest_path = cache / "cloze-cache.manifest.json"
        if not manifest_path.is_file():
            raise SystemExit("입력 지문 불일치: expanded cloze cache has no assembly manifest")
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        expected_answers = directional.sha256(DATA_DIR / "answers.txt")
        if (manifest.get("format") != "hidden-word-cloze-cache" or manifest.get("version") != 1
                or manifest.get("answers") != expected_answers
                or manifest.get("association") != directional.sha256(DATA_DIR / "association.json.gz")
                or manifest.get("model") != model["inputs"]["model"]
                or manifest.get("graphs") != model["inputs"]["graphs"]
                or manifest.get("study") != model["inputs"]["cloze"]):
            raise SystemExit("입력 지문 불일치: expanded cloze cache provenance differs from the pinned build")
        partitions = manifest.get("partitions", [])
        if ([part.get("part") for part in partitions] != [f"{index}/13" for index in range(13)]
                or any(len(part.get("sha256", "")) != 64 for part in partitions)):
            raise SystemExit("입력 지문 불일치: expanded cloze cache does not name all 13 partitions")
        directional.verify_inputs(model, inputs, None)
        expected_names = json.loads((cache / "cloze-answers.json").read_text(encoding="utf-8"))
        files = manifest.get("files", {})
        for name in ("cloze-answers.json", "cloze-lp.npy", "cloze-neutral.npy"):
            path = cache / name
            if not path.is_file() or files.get(name) != directional.sha256(path):
                raise SystemExit(f"입력 지문 불일치: expanded cloze cache {name} differs from its manifest")
        if expected_names != ANSWERS:
            raise SystemExit("입력 지문 불일치: expanded cloze answer order differs from answers.txt")
        table = np.load(cache / "cloze-lp.npy", mmap_mode="r")
        neutral = np.load(cache / "cloze-neutral.npy", mmap_mode="r")
        if table.shape != (len(ANSWERS), len(words)) or neutral.shape != (len(ANSWERS),):
            raise SystemExit("입력 지문 불일치: expanded cloze cache has the wrong shape")
        return
    directional.verify_inputs(model, inputs, cache)


def build_directional_lookup(signals, articles, glosses, definitions, categories, compounds, args):
    """Directional scores: the frozen profile, the five channels and the presenters' hints, one path per secret."""
    import directional
    from bot_clues import BotClues
    from broadcast import BroadcastEvidence

    broadcast = BroadcastEvidence(signals, articles, glosses, definitions)
    bot_clues = BotClues(signals, articles, glosses, definitions, categories, compounds, ANSWER_GROUPS)
    if len(set(ANSWERS)) != len(ANSWERS) or not set(ANSWERS).issubset(signals.indices):
        raise ValueError("Envelope answers must be unique supported nouns")
    import sources

    model = directional.load_model()
    spec = sources.manifest()
    sources.verify_inputs(args.directional, spec)
    if signals.words != sources.vocabulary(spec):
        raise SystemExit("the directional graphs and evidence follow the reference vocabulary, which this build does not match")
    verify_cloze_cache(directional, model, args.directional, args.cloze_cache, signals.words)
    channels = directional.Channels(args.directional, cloze=directional.ClozeSource(
        args.cloze_cache, args.cloze_model, signals.words))
    reviewed = read_reviewed_clues(signals.indices)
    _, nearest = rank_lookup(len(signals.words) - 1)
    kept = None
    if args.similarity_out:
        kept = np.lib.format.open_memmap(args.similarity_out, mode="w+", dtype=np.float32,
                                         shape=(len(signals.words), len(ANSWERS)))
    answers, scores = directional.build_columns(
        model, ANSWERS, signals.indices, broadcast.for_answer, channels.rows,
        lambda answer, encoded, evidence: bot_clues.for_answer(answer, encoded, evidence, reviewed.get(answer, [])),
        len(nearest), progress=lambda done, total: print(f"Scored {done} of {total} answers", flush=True),
        keep=None if kept is None else lambda column, sim: kept.__setitem__((slice(None), column), sim))
    if kept is not None:
        kept.flush()
    close = np.count_nonzero(scores >= 190, axis=0) - 1
    print(f"Hints at 95% or more per answer: least {close.min()}, median {int(np.median(close))}, "
          f"most {close.max()}, answers with none {int(np.sum(close == 0))}")
    return signals.words, answers, scores


def merge_study_columns(words, answers, scores, study_scores_path, study_association_path):
    """Restore the 500 original score columns from the pinned study table by answer name."""
    expected = json.loads((DATA_DIR / "directional-model.json").read_text(encoding="utf-8"))
    pins = expected["inputs"]["referenceMatrix"]
    paths = {"scores.bin": Path(study_scores_path), "association.json.gz": Path(study_association_path)}
    for name, path in paths.items():
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        if digest != pins[name]:
            raise SystemExit(f"입력 지문 불일치: pinned study {name}")
    with gzip.open(paths["association.json.gz"], "rt", encoding="utf-8") as stream:
        study = json.load(stream)
    study_answers = list(study["answers"])
    if study["words"] != words or len(study_answers) != BASE_ANSWER_COUNT:
        raise SystemExit("pinned study table does not match the score vocabulary or original answer count")
    if scores.shape != (len(words), len(answers)):
        raise SystemExit("expanded score table has an unexpected shape")
    source_columns = {answer: index for index, answer in enumerate(study_answers)}
    output_columns = {answer: index for index, answer in enumerate(answers)}
    if not set(ANSWERS[:BASE_ANSWER_COUNT]).issubset(source_columns):
        raise SystemExit("pinned study table lacks an original answer")
    source = np.memmap(paths["scores.bin"], dtype=np.uint8, mode="r",
                       shape=(len(words), BASE_ANSWER_COUNT))
    for answer in ANSWERS[:BASE_ANSWER_COUNT]:
        scores[:, output_columns[answer]] = source[:, source_columns[answer]]
    return scores


def write_lookup(words, answers, scores, out=DATA_DIR):
    # Store each hint's scores together so checking it against every answer reads one row.
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    scores.tofile(out / "scores.bin")
    lookup = {"words": words, "answers": answers}
    data = json.dumps(lookup, ensure_ascii=False, separators=(",", ":")).encode()
    (out / "association.json.gz").write_bytes(gzip.compress(data, compresslevel=6, mtime=0))


def cloze_partition(argv):
    """Resumable masked-word rows for the added secrets: one finished file per answer, so an interrupted
    run keeps what it wrote and the next run skips it. `--part k/n` takes every n-th added answer."""
    import os
    import directional

    parser = argparse.ArgumentParser(prog="build.py cloze")
    parser.add_argument("--model", required=True, help="local KLUE RoBERTa folder")
    parser.add_argument("--out", required=True, help="folder for rows/<answer index>.npy")
    parser.add_argument("--part", default="0/1", help="k/n: this process's share of the added answers")
    parser.add_argument("--first", type=int, default=500, help="answers before this index come from the study cache")
    args = parser.parse_args(argv)
    k, n = (int(v) for v in args.part.split("/"))
    rows = Path(args.out) / "rows"
    rows.mkdir(parents=True, exist_ok=True)
    with gzip.open(DATA_DIR / "association.json.gz", "rt", encoding="utf-8") as stream:
        words = json.load(stream)["words"]
    source = directional.ClozeSource(None, args.model, words)
    for index in range(args.first + k, len(ANSWERS), n):
        target = rows / f"{index:04d}.npy"
        if target.exists():
            continue
        row = source.row(ANSWERS[index])
        partial = rows / f"{index:04d}.partial"
        with open(partial, "wb") as handle:
            np.save(handle, row)
        os.replace(partial, target)
        print(f"cloze {index} {ANSWERS[index]}", flush=True)


def cloze_assemble(argv):
    """Join the study's table of the original secrets and the finished rows into one cache folder
    (`cloze-answers.json`, `cloze-lp.npy`, `cloze-neutral.npy`) that `--cloze-cache` reads. A missing row stops it."""
    parser = argparse.ArgumentParser(prog="build.py cloze-assemble")
    parser.add_argument("--study", required=True, help="study folder with cloze-answers.json, cloze-lp.npy, cloze-neutral.npy")
    parser.add_argument("--rows", required=True, help="the cloze --out folder")
    parser.add_argument("--out", required=True)
    args = parser.parse_args(argv)
    import directional

    study = Path(args.study)
    model = directional.load_model()
    study_pins = model["inputs"]["cloze"]
    for name, digest in study_pins.items():
        path = study / name
        if not path.is_file() or directional.sha256(path) != digest:
            raise SystemExit(f"입력 지문 불일치: study {name}")
    source_answers = json.loads((study / "cloze-answers.json").read_text(encoding="utf-8"))
    names = {word: index for index, word in enumerate(source_answers)}
    table = np.load(study / "cloze-lp.npy", mmap_mode="r")
    neutral = np.load(study / "cloze-neutral.npy", mmap_mode="r")
    first = BASE_ANSWER_COUNT
    if (len(names) != len(source_answers) or table.ndim != 2 or table.shape[0] != len(source_answers)
            or neutral.shape != (len(source_answers),)):
        raise SystemExit("the pinned study cloze table has duplicate answers or invalid dimensions")
    if len(ANSWERS) <= first or len(set(ANSWERS)) != len(ANSWERS) or not set(ANSWERS[:first]).issubset(names):
        raise SystemExit("the study's table lacks some of the original 500 secrets")
    for answer in ANSWERS[:first]:
        row = table[names[answer]]
        if not np.isfinite(row).all() or not np.isfinite(neutral[names[answer]]):
            raise SystemExit(f"the pinned study cloze row for {answer} has non-finite values")
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    lp = np.lib.format.open_memmap(out / "cloze-lp.npy", "w+", np.float32, (len(ANSWERS), table.shape[1]))
    zero = np.zeros(len(ANSWERS), np.float32)
    for index, answer in enumerate(ANSWERS[:first]):
        zero[index] = neutral[names[answer]]
        lp[index] = table[names[answer]]
    for index in range(first, len(ANSWERS)):
        path = Path(args.rows) / "rows" / f"{index:04d}.npy"
        if not path.exists():
            raise SystemExit(f"row {index} ({ANSWERS[index]}) is not computed yet; rerun build.py cloze")
        row = np.load(path)
        if row.shape != (table.shape[1],) or row.dtype != np.float32 or not np.isfinite(row).all():
            raise SystemExit(f"row {index} ({ANSWERS[index]}) has the wrong shape, dtype or non-finite values")
        lp[index] = row
    lp.flush()
    np.save(out / "cloze-neutral.npy", zero)
    (out / "cloze-answers.json").write_text(json.dumps(ANSWERS, ensure_ascii=False), encoding="utf-8")
    partition_manifests = []
    for part in range(13):
        path = Path(args.rows) / f"partition-{part}-13.manifest.json"
        if not path.is_file():
            raise SystemExit(f"cloze partition {part}/13 has no checksum manifest")
        partition_manifests.append({"part": f"{part}/13", "sha256": directional.sha256(path)})
    output_files = {name: directional.sha256(out / name)
                    for name in ("cloze-answers.json", "cloze-lp.npy", "cloze-neutral.npy")}
    manifest = {
        "format": "hidden-word-cloze-cache", "version": 1,
        "answers": directional.sha256(DATA_DIR / "answers.txt"),
        "association": directional.sha256(DATA_DIR / "association.json.gz"),
        "model": model["inputs"]["model"], "graphs": model["inputs"]["graphs"],
        "study": study_pins, "partitions": partition_manifests, "files": output_files,
    }
    (out / "cloze-cache.manifest.json").write_text(json.dumps(manifest, indent=1) + "\n", encoding="utf-8")


def main(argv=None):
    import sys

    argv = sys.argv[1:] if argv is None else argv
    if argv and argv[0] == "cloze":
        return cloze_partition(argv[1:])
    if argv and argv[0] == "cloze-assemble":
        return cloze_assemble(argv[1:])
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("vectors", help="Korean fastText .vec or .vec.gz file")
    parser.add_argument("nouns", nargs="+", help="MeCab-Ko-Dic seed CSV files")
    parser.add_argument("--dictionary", help="Korean Basic Dictionary JSON ZIP")
    parser.add_argument("--corpus", nargs="+", help="Korean Wikipedia parquet shards")
    parser.add_argument("--gloss-model", help="Quantized multilingual-e5-small ONNX model")
    parser.add_argument("--gloss-tokenizer", help="Matching multilingual-e5-small tokenizer JSON")
    parser.add_argument("--benchmark", help="Korean WS-353 CSV with word 1, word 2 and kor_score columns")
    parser.add_argument("--directional", metavar="DIR",
                        help="prepared inputs (evidence shards, graphs/*.npz): score from the entered hint to the secret")
    parser.add_argument("--cloze-cache", metavar="DIR", help="masked-word table of the original secrets")
    parser.add_argument("--cloze-model", metavar="DIR", help="local KLUE RoBERTa files for added secrets")
    parser.add_argument("--study-scores", help="pinned study scores.bin for the original 500 answers")
    parser.add_argument("--study-association", help="pinned study association table for answer-name mapping")
    parser.add_argument("--similarity-out", help="optional .npy for the hints × answers similarity before encoding")
    parser.add_argument("--out", default=str(DATA_DIR), help="folder for scores.bin and association.json.gz")
    args = parser.parse_args(argv)
    full = (args.dictionary, args.corpus, args.gloss_model, args.gloss_tokenizer)
    if any(full) and not all(full):
        parser.error("--dictionary, --corpus, --gloss-model and --gloss-tokenizer go together")
    if bool(args.study_scores) != bool(args.study_association):
        parser.error("--study-scores and --study-association go together")
    self_check()
    nouns, compounds = read_nouns(args.nouns)
    vectors = read_vectors(args.vectors, nouns)
    add_compound_vectors(vectors, nouns, compounds)
    if not args.dictionary:
        write_lookup(*build_lookup(vectors), args.out)
        return

    from articles import ArticleAssociations, article_terms
    from glosses import GlossNeighbors, encode_glosses

    benchmark_path = args.benchmark or (BENCHMARK if BENCHMARK.exists() else None)
    examples = read_examples(vectors)
    orderings, ordering_total = read_orderings(vectors)
    benchmark, benchmark_total = read_benchmark(vectors, benchmark_path) if benchmark_path else ([], 0)
    reference_words = {answer for answer, _, _ in examples} | {answer for answer, _, _ in orderings}
    reference_words |= {word for first, second, _ in benchmark for word in (first, second)}
    corpus = count_sentences(args.corpus, vectors, set(ANSWERS) | reference_words)
    definitions, relations, categories = read_dictionary(args.dictionary, vectors)
    signals = AssociationSignals(vectors, definitions, relations, compounds, corpus)
    articles = ArticleAssociations(article_terms(args.corpus, signals.words), signals, definitions)
    glosses = GlossNeighbors(definitions, signals.indices,
                             encode_glosses(definitions, args.gloss_model, args.gloss_tokenizer))
    if args.directional:
        # Without the pinned study table every answer, the original 500 included, is scored by this build through
        # the one path (owner 261210: a complete answer sheet on the current display scale).
        words, answers, scores = build_directional_lookup(
            signals, articles, glosses, definitions, categories, compounds, args)
        if args.study_scores:
            merge_study_columns(words, answers, scores, args.study_scores, args.study_association)
        write_lookup(words, answers, scores, args.out)
        return
    checks = (orderings, ordering_total, benchmark, benchmark_total)
    write_lookup(*build_broadcast_lookup(signals, articles, glosses, definitions, categories, compounds,
                                         examples, checks), args.out)


if __name__ == "__main__":
    main()
