"""Fit the three scoring factors against observed broadcast examples."""

import csv
from itertools import product
from pathlib import Path

import numpy as np


EXAMPLES = Path(__file__).with_name("broadcast-scores.tsv")
THRESHOLD = 95
THRESHOLD_PENALTY = 4
BASELINE_CURVE = (40, 78, 55, 20)
GAME_EXAMPLES = (
    ("두부", "순두부", 95, 100),
    ("두부", "소면", 0, 94.5),
    ("두부", "자동차", 0, 14.5),
    ("구름", "먹구름", 95, 100),
    ("구름", "날씨", 70.5, 94.5),
)


def read_examples(vocabulary, path=EXAMPLES):
    with path.open(encoding="utf-8", newline="") as source:
        rows = list(csv.DictReader(source, delimiter="\t"))
    usable = [row for row in rows if row["answer"] in vocabulary and row["hint"] in vocabulary]
    if len(usable) != len(rows):
        print(f"Using {len(usable)} of {len(rows)} examples with scoreable nouns.")
    return [(row["answer"], row["hint"], float(row["percent"])) for row in usable]


def mix(features, weights, ambiguity_penalty):
    meaning, context, relationship, unsupported_gloss = features
    meaning_weight, context_weight, relationship_weight = weights
    return (meaning_weight * meaning + context_weight * context + relationship_weight * relationship
            - ambiguity_penalty * unsupported_gloss)


def half_point_scores(ranks, last_rank, curve=BASELINE_CURVE):
    # Keep the closest hint at 99.5 and fit the position of the 95% transition.
    at_95, at_600, at_5000, at_40000 = curve
    edges = [1, at_95, 600, 5000, 40000, last_rank]
    half_points = [199, 190, 2 * at_600, 2 * at_5000, 2 * at_40000, 0]
    values = np.interp(np.log(ranks), np.log(edges), half_points)
    return np.floor(values + 0.5).astype(np.uint8)


def predict_ranks(association, answer_index, hint_indices, bucket_ranks, nearest_count):
    # Match the builder's stable near-neighbor ordering and its tied rank buckets farther away.
    ranks = []
    for hint in hint_indices:
        value = association[hint]
        offset = np.count_nonzero(association > value) - int(association[answer_index] > value)
        ties = np.count_nonzero(association[:hint] == value)
        exact = offset + ties - int(answer_index < hint and association[answer_index] == value)
        ranks.append(exact + 1 if exact < nearest_count else bucket_ranks[offset])
    return np.asarray(ranks)


def report(label, predicted, expected):
    error = np.abs(predicted - expected).mean()
    matches = np.count_nonzero((predicted >= THRESHOLD) == (expected >= THRESHOLD))
    lows = expected < 15
    low_error = np.abs(predicted[lows] - expected[lows]).mean()
    print(f"{label}: MAE {error:.2f} percentage points, 95% decisions {matches}/{len(expected)}, "
          f"MAE below 15% {low_error:.2f}")


def calibrate(signals, examples, bucket_ranks, nearest_count):
    answers = list(dict.fromkeys(answer for answer, _, _ in examples))
    if len(answers) < 2:
        raise ValueError("Calibration needs examples for at least two answers")
    weights = [
        (meaning / 20, (20 - meaning - relationship) / 20, relationship / 20)
        for meaning in range(1, 19)
        for relationship in range(1, 20 - meaning)
    ]
    models = list(product(weights, (0, 0.15, 0.3, 0.45, 0.6, 0.8)))
    curves = list(product((30, 37, 40, 45, 53), (88, 90, 92), (65, 72, 77), (5, 8, 12, 16)))
    last_rank = len(bucket_ranks)
    groups = []
    baseline = []
    expected = []
    predictions = []
    for answer in answers:
        answer_index = signals.indices[answer]
        rows = [(signals.indices[hint], score) for word, hint, score in examples if word == answer]
        hints, scores = zip(*rows)
        features = signals.for_answer(answer)
        def ranks_for(association):
            return predict_ranks(association, answer_index, hints, bucket_ranks, nearest_count)

        baseline.extend(ranks_for(signals.vectors @ signals.vectors[answer_index]))
        predictions.append(np.stack([ranks_for(mix(features, *candidate)) for candidate in models]))
        expected.extend(scores)
        groups.extend([answer] * len(scores))

    groups = np.asarray(groups)
    expected = np.asarray(expected)
    ranks = np.concatenate(predictions, axis=1)
    predicted = np.concatenate([half_point_scores(ranks, last_rank, curve) / 2 for curve in curves])
    eligible = np.ones(len(predicted), dtype=bool)
    for answer, hint, minimum, maximum in GAME_EXAMPLES:
        features = signals.for_answer(answer)
        hint_index = signals.indices[hint]
        guard_ranks = np.concatenate([
            predict_ranks(mix(features, *candidate), signals.indices[answer], [hint_index], bucket_ranks, nearest_count)
            for candidate in models
        ])
        scores = np.concatenate([half_point_scores(guard_ranks, last_rank, curve) / 2 for curve in curves])
        eligible &= (scores >= minimum) & (scores <= maximum)
    if not eligible.any():
        raise ValueError("No calibration passes the game score checks")

    incorrect_transition = (predicted >= THRESHOLD) != (expected >= THRESHOLD)
    error = np.abs(predicted - expected)
    loss = (error + THRESHOLD_PENALTY * incorrect_transition
            + 0.35 * np.maximum(error - 25, 0) + 0.45 * np.where(expected < 15, error, 0))
    loss[~eligible] = np.inf
    held_out = np.empty_like(expected)
    for answer in answers:
        test = groups == answer
        best = np.argmin(loss[:, ~test].mean(axis=1))
        held_out[test] = predicted[best, test]

    report("fastText", half_point_scores(np.asarray(baseline), last_rank) / 2, expected)
    report("Combined, held-out answers", held_out, expected)
    best = np.argmin(loss.mean(axis=1))
    curve_index, model_index = divmod(best, len(models))
    curve = curves[curve_index]
    chosen, penalty = models[model_index]
    print(f"Weights (meaning, context, relationship): {chosen}")
    print(f"Unsupported meaning penalty: {penalty}")
    print(f"Rank at 95%: {curve[0]}")
    print(f"Score at ranks 600, 5000, 40000: {curve[1:]}")
    report("Combined, fitted examples", predicted[best], expected)
    return chosen, curve, penalty
