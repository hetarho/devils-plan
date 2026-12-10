"""Read the broadcast clues, the ordering pairs and the human similarity benchmark."""

import csv
from pathlib import Path

import numpy as np


EXAMPLES = Path(__file__).with_name("broadcast-scores.tsv")
ORDERINGS = Path(__file__).with_name("orderings.tsv")
BENCHMARK = Path(__file__).with_name("ws353-ko.csv")
BASELINE_CURVE = (40, 78, 55, 20)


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


def mix(features, weights):
    meaning, context, relationship = features
    meaning_weight, context_weight, relationship_weight = weights
    return meaning_weight * meaning + context_weight * context + relationship_weight * relationship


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
