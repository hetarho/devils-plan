"""The broadcast clues, the ordering pairs, the human similarity benchmark and the known cells of a built table.

    python3 calibration.py cells --scores scores.bin --lookup association.json.gz   # the observed directional cells
    python3 calibration.py compare --scores new.bin --reference ref.bin             # byte comparison of two tables
"""

import argparse
import csv
import gzip
import json
import sys
from pathlib import Path

import numpy as np

import library  # noqa: F401  (finds word_similarity)
from word_similarity.sources import sha256


EXAMPLES = Path(__file__).with_name("broadcast-scores.tsv")
ORDERINGS = Path(__file__).with_name("orderings.tsv")
BENCHMARK = Path(__file__).with_name("ws353-ko.csv")
BASELINE_CURVE = (40, 78, 55, 20)
# A hint at 95% or more starts guessing.
HIGH_SCORE = 95
LOW_SCORE = 60
# The previous published model on the same broadcast data (README, r33): clues reaching 95% of 21,
# premature transitions of 33, mean error below 95% and below 60%.
R33_FIGURES = {
    "r33 previous model, held-out": (20, 11, 8.74, 2.60),
    "r33 balanced model, held-out": (16, 3, 7.26, 1.90),
    "r33 balanced model, fitted": (17, 3, 6.64, 1.40),
}


def read_examples(vocabulary, path=EXAMPLES):
    with path.open(encoding="utf-8", newline="") as source:
        rows = list(csv.DictReader(source, delimiter="\t"))
    usable = [row for row in rows if row["answer"] in vocabulary and row["hint"] in vocabulary]
    if len(usable) != len(rows):
        print(f"Using {len(usable)} of {len(rows)} broadcast clues with scoreable nouns.")
    return [(row["answer"], row["hint"], float(row["percent"])) for row in usable]


def read_orderings(vocabulary, path=ORDERINGS):
    """Pairs (answer, closer, farther) that a typical person ranks without hesitation. A check, never a fit."""
    with path.open(encoding="utf-8", newline="") as source:
        rows = list(csv.DictReader(source, delimiter="\t"))
    return [(row["answer"], row["closer"], row["farther"]) for row in rows
            if {row["answer"], row["closer"], row["farther"]} <= vocabulary.keys()], len(rows)


def read_benchmark(vocabulary, path):
    """Korean WS-353 rows (word 1, word 2, human similarity) whose nouns the vocabulary holds."""
    with Path(path).open(encoding="utf-8-sig", newline="") as source:
        rows = list(csv.DictReader(source))
    return [(row["word 1"], row["word 2"], float(row["kor_score"])) for row in rows
            if row["word 1"] in vocabulary and row["word 2"] in vocabulary], len(rows)


def transitions(predicted, observed):
    """Missed and premature 95% transitions and the mean error on ordinary and low clues."""
    high = observed >= HIGH_SCORE
    low = observed < LOW_SCORE
    error = np.abs(predicted - observed)
    return {"reached": int(np.sum(predicted[high] >= HIGH_SCORE)), "high": int(high.sum()),
            "premature": int(np.sum(predicted[~high] >= HIGH_SCORE)), "early": int((~high).sum()),
            "ordinary": float(error[~high].mean()), "low": float(error[low].mean()), "lows": int(low.sum())}


def half_point_scores(ranks, last_rank, curve=BASELINE_CURVE):
    # Keep the closest hint at 99.5 and fit the position of the 95% transition.
    at_95, at_600, at_5000, at_40000 = curve
    edges = [1, at_95, 600, 5000, 40000, last_rank]
    half_points = [199, 190, 2 * at_600, 2 * at_5000, 2 * at_40000, 0]
    values = np.interp(np.log(ranks), np.log(edges), half_points)
    return np.floor(values + 0.5).astype(np.uint8)


# Directional regression observations (GAMES-16): the entered hint first, the secret second. They are read
# from generated cells and never looked up, overridden or fitted. 빵 → 우유 reads 95.5 since T346 re-spaced the
# display scale above 94% (95.0 on `expanded-2012-v1`).
DIRECTIONAL_IN_POOL = (("프랑스", "파리", 95.0), ("빵", "우유", 95.5), ("의자", "책상", 95.0))
# 프랑스 is not in the 500-answer pool; its column comes from the same path as any added answer.
DIRECTIONAL_ADDED = (("파리", "프랑스", 96.0),)


def check_directional_cells(percent, cells=DIRECTIONAL_IN_POOL + DIRECTIONAL_ADDED):
    """`percent(hint, secret)` reads a generated cell. Returns the cells that differ from the observation."""
    return [(hint, secret, want, percent(hint, secret)) for hint, secret, want in cells
            if percent(hint, secret) != want]


def compare(new, reference, words, answers):
    """Byte-compare two score tables. The 95%-or-more cells of a secret other than the hint itself are the
    transitions into guessing: both tables must hold the same ones. Reports the first differing cells."""
    a = np.memmap(new, np.uint8, "r", shape=(words, answers))
    b = np.memmap(reference, np.uint8, "r", shape=(words, answers))
    diff = np.argwhere(a != b)
    high = lambda t: (t >= 190) & (t < 200)
    return {"cells": int(a.size), "different": int(len(diff)), "first": diff[:5].tolist(),
            "transitions": int(high(a).sum()), "referenceTransitions": int(high(b).sum()),
            "transitionsDiffer": int((high(a) != high(b)).sum()), "sha256": sha256(new)}


def read_cells(scores, lookup, cells):
    """Percent of (hint, secret) cells from a generated table and its lookup (words and answer order)."""
    with gzip.open(lookup, "rt", encoding="utf-8") as stream:
        data = json.load(stream)
    words = {w: i for i, w in enumerate(data["words"])}
    answers = {a: i for i, a in enumerate(data["answers"])}
    table = np.memmap(scores, np.uint8, "r", shape=(len(words), len(answers)))
    return {(h, s): table[words[h], answers[s]] / 2 for h, s in cells if s in answers}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    cmp = sub.add_parser("compare")
    cmp.add_argument("--scores", required=True)
    cmp.add_argument("--reference", required=True)
    cmp.add_argument("--words", type=int, default=165038)
    cmp.add_argument("--answers", type=int, default=500)
    cells = sub.add_parser("cells")
    cells.add_argument("--scores", required=True)
    cells.add_argument("--lookup", required=True)
    args = parser.parse_args(argv)
    if args.command == "cells":
        seen = read_cells(args.scores, args.lookup, [(h, s) for h, s, _ in DIRECTIONAL_IN_POOL])
        wrong = check_directional_cells(lambda h, s: seen[(h, s)], DIRECTIONAL_IN_POOL)
        print(json.dumps({f"{h}->{s}": v for (h, s), v in seen.items()}, ensure_ascii=False), "mismatch:", wrong)
        return 1 if wrong else 0
    result = compare(args.scores, args.reference, args.words, args.answers)
    print(json.dumps(result))
    return 0 if result["different"] == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
