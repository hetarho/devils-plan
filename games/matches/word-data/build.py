"""Build the server's hint lookup from Korean language data."""

import argparse
import csv
import gzip
import json
import re
from collections import defaultdict
from pathlib import Path

import numpy as np

from calibration import BASELINE_CURVE, GAME_EXAMPLES, calibrate, half_point_scores, mix, read_examples
from signals import AssociationSignals, count_sentences, read_dictionary


DATA_DIR = Path(__file__).parent
ANSWERS = (DATA_DIR / "answers.txt").read_text(encoding="utf-8").split()
KOREAN_WORD = re.compile(r"[가-힣]{1,15}\Z")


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
    # Retain strong auto hints and clues on both sides of the 95% threshold for bots.
    nearby_count = max(80, int(np.count_nonzero(rank_buckets >= 94)))
    bucket_ranks = np.clip(last_rank * (1 - np.arange(100) / 100) ** 2, 1, last_rank)
    return bucket_ranks[rank_buckets], ranks[:nearby_count]


def build_lookup(vectors, association_for_answer=None, curve=BASELINE_CURVE):
    if len(ANSWERS) != len(set(ANSWERS)):
        raise SystemExit("Answer words must be unique")
    missing = set(ANSWERS).difference(vectors)
    if missing:
        raise SystemExit(f"Missing answer vectors: {', '.join(sorted(missing))}")
    words = list(vectors)
    indices = {word: index for index, word in enumerate(words)}
    if association_for_answer is None:
        matrix = np.stack(list(vectors.values()))
        association_for_answer = lambda answer: matrix @ matrix[indices[answer]]
    last_rank = len(words) - 1
    bucket_ranks, nearest_ranks = rank_lookup(last_rank)
    bucket_scores = half_point_scores(bucket_ranks, last_rank, curve)
    nearest_scores = half_point_scores(nearest_ranks, last_rank, curve)
    answers = {}
    scores = np.empty((len(words), len(ANSWERS)), dtype=np.uint8)
    for column, answer in enumerate(ANSWERS):
        index = indices[answer]
        distances = -association_for_answer(answer)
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


def build_broadcast_lookup(signals, articles, glosses, examples):
    from broadcast import collect_samples, evaluate, for_answer

    samples = collect_samples(signals, articles, glosses, examples)
    model, held_out, fitted = evaluate(samples)
    observed = samples.expected[samples.kind == "show"]
    high = observed >= 95
    for label, predicted in (("Held-out answers", held_out), ("Fitted", fitted)):
        print(f"{label}: high clues {np.sum(predicted[high] >= 95)}/{high.sum()}, "
              f"early transitions {np.sum(predicted[~high] >= 95)}/{(~high).sum()}, "
              f"ordinary MAE {np.abs(predicted[~high] - observed[~high]).mean():.2f}, "
              f"ordinary mean {predicted[~high].mean():.2f} (broadcast {observed[~high].mean():.2f})")
    if len(set(ANSWERS)) != len(ANSWERS) or not set(ANSWERS).issubset(signals.indices):
        raise ValueError("Envelope answers must be unique supported nouns")
    scores = np.empty((len(signals.words), len(ANSWERS)), dtype=np.uint8)
    answers = {}
    _, nearest = rank_lookup(len(signals.words) - 1)
    for column, answer in enumerate(ANSWERS):
        evidence, direct_order = for_answer(answer, signals, articles, glosses)
        band = model.near_cutoff(evidence.take(direct_order[:2048]), evidence)
        encoded = (2 * model.score(evidence, band)).astype(np.uint8)
        ranked = direct_order[np.argsort(-encoded[direct_order].astype(np.int16), kind="stable")]
        # Bots need alternatives on both sides of the transition even for very broad answers.
        strongest = ranked[:len(nearest)]
        ordinary = ranked[encoded[ranked] < 190][:32]
        near_cutoff = ranked[(encoded[ranked] >= 190) & (encoded[ranked] <= 192)][:32]
        keep = np.zeros(len(encoded), dtype=bool)
        keep[np.concatenate((strongest, ordinary, near_cutoff))] = True
        answers[answer] = {"nearest": ranked[keep[ranked]].tolist()}
        encoded[signals.indices[answer]] = 200
        scores[:, column] = encoded
    return signals.words, answers, scores


def write_lookup(words, answers, scores):
    # Store each hint's scores together so checking it against every answer reads one row.
    scores.tofile(DATA_DIR / "scores.bin")
    lookup = {"words": words, "answers": answers}
    data = json.dumps(lookup, ensure_ascii=False, separators=(",", ":")).encode()
    (DATA_DIR / "association.json.gz").write_bytes(gzip.compress(data, compresslevel=6, mtime=0))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("vectors", help="Korean fastText .vec or .vec.gz file")
    parser.add_argument("nouns", nargs="+", help="MeCab-Ko-Dic seed CSV files")
    parser.add_argument("--dictionary", help="Korean Basic Dictionary JSON ZIP")
    parser.add_argument("--corpus", nargs="+", help="Korean Wikipedia parquet shards")
    parser.add_argument("--gloss-model", help="Quantized multilingual-e5-small ONNX model")
    parser.add_argument("--gloss-tokenizer", help="Matching multilingual-e5-small tokenizer JSON")
    args = parser.parse_args()
    if bool(args.gloss_model) != bool(args.gloss_tokenizer) or (args.gloss_model and not args.dictionary):
        parser.error("--gloss-model and --gloss-tokenizer require each other, --dictionary and --corpus")
    if bool(args.dictionary) != bool(args.corpus):
        parser.error("--dictionary and --corpus must be provided together")
    nouns, compounds = read_nouns(args.nouns)
    vectors = read_vectors(args.vectors, nouns)
    add_compound_vectors(vectors, nouns, compounds)
    association = None
    curve = BASELINE_CURVE
    if args.dictionary:
        examples = read_examples(vectors)
        reference_words = {answer for answer, _, _ in examples}
        reference_words.update(answer for answer, _, _, _ in GAME_EXAMPLES)
        corpus = count_sentences(args.corpus, vectors, set(ANSWERS) | reference_words)
        definitions, relations = read_dictionary(args.dictionary, vectors)
        signals = AssociationSignals(vectors, definitions, relations, compounds, corpus)
        if args.gloss_model:
            from articles import ArticleAssociations, article_terms
            from glosses import GlossNeighbors, encode_glosses

            documents = article_terms(args.corpus, signals.words)
            articles = ArticleAssociations(documents, signals, definitions)
            encoded = encode_glosses(definitions, args.gloss_model, args.gloss_tokenizer)
            glosses = GlossNeighbors(definitions, signals.indices, encoded)
            write_lookup(*build_broadcast_lookup(signals, articles, glosses, examples))
            raise SystemExit(0)
        buckets, near = rank_lookup(len(vectors) - 1)
        weights, curve, penalty = calibrate(signals, examples, buckets, len(near))
        association = lambda answer: mix(signals.for_answer(answer), weights, penalty)
    write_lookup(*build_lookup(vectors, association, curve))
