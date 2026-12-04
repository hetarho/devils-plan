"""Calibrate guessing transitions and the ordinary clue scale independently."""

from dataclasses import dataclass

import numpy as np
from scipy.optimize import linprog

from calibration import GAME_EXAMPLES, half_point_scores, mix


DIRECT_CURVE = (53, 90, 77, 8)
POSITIVE_COST = 4.0
TRANSITION_MARGIN = -.95
ORDINARY_FEATURES = (1, 2, 3, 4, 5)
ORDINARY_REGULARIZATION = .1
CONTROL_RANKS = (250, 1000, 2500, 10000, 30000, 65000, 95000, 145000)


def descending_ranks(values, identity):
    # Remove the secret before ranking alternative hints. Vocabulary order settles ties.
    order = np.argsort(-values, kind="stable")
    order = order[order != identity]
    ranks = np.ones(len(values), dtype=np.int32)
    ranks[order] = np.arange(1, len(order) + 1)
    return ranks, order


@dataclass
class Evidence:
    features: np.ndarray
    direct: np.ndarray
    close_gloss: np.ndarray
    indirect_floor: np.ndarray

    def take(self, indices):
        return Evidence(self.features[indices], self.direct[indices],
                        self.close_gloss[indices], self.indirect_floor[indices])


def for_answer(answer, signals, articles, glosses):
    index = signals.indices[answer]
    factors = signals.for_answer(answer)
    affinity = mix(factors, (.05, .60, .35), .45)
    ranks, order = descending_ranks(affinity, index)
    direct = half_point_scores(ranks, len(order), DIRECT_CURVE) * .5
    page, count, bridge = articles.for_answer(answer)
    sentence = np.zeros(len(ranks), dtype=np.float32)
    for hint, occurrences in signals.pairs[answer].items():
        sentence[signals.indices[hint]] = np.log1p(occurrences)
    features = np.column_stack((factors[2], sentence, page, count, bridge,
                                np.log1p(signals.frequencies), np.log1p(ranks)))
    # An unglossed hint can borrow evidence from its connection to a defined concept.
    bridge_ranks, _ = descending_ranks(bridge, index)
    path_score = half_point_scores(bridge_ranks, len(order), DIRECT_CURVE) * .5
    floor = np.where((~glosses.covered) & (bridge > 0),
                     .9 * path_score * np.minimum(1, page / .05), 0)
    return Evidence(features, direct, glosses.closest(index, 32), floor), order


@dataclass
class Fit:
    coefficients: np.ndarray
    intercept: float
    ordinary_slope: np.ndarray
    ordinary_intercept: float
    offset: float

    def margin(self, evidence):
        return evidence.features @ self.coefficients + self.intercept

    def strong(self, evidence):
        margin = self.margin(evidence)
        return ((evidence.direct >= 95) | ((evidence.direct >= 75) & evidence.close_gloss)
                | ((evidence.direct >= 77) & (margin >= TRANSITION_MARGIN)))

    def near_cutoff(self, reference, targets):
        # Reserve the upper ordinary band for the closest clues that still permit another hint.
        ordinary_ranks = reference.features[~self.strong(reference), -1]
        nearest = np.sort(ordinary_ranks)[:24]
        position = np.searchsorted(nearest, targets.features[:, -1])
        band = np.interp(position, [0, 1, 4, 10, 17, 23], [94.5, 94.5, 94, 93, 92, 90])
        return np.where(position < len(nearest), band, 0)

    def ordinary(self, evidence):
        support = evidence.features[:, ORDINARY_FEATURES]
        adjustment = np.clip(support @ self.ordinary_slope + self.ordinary_intercept, -10, 10)
        weight = np.clip((evidence.direct - 55) / 18, 0, 1)
        return evidence.direct + weight * (adjustment + self.offset)

    def percentages(self, evidence, band):
        ordinary = np.clip(np.maximum.reduce([self.ordinary(evidence), evidence.indirect_floor, band]), 0, 94.5)
        return np.where(self.strong(evidence), np.maximum(95, evidence.direct), ordinary)

    def score(self, evidence, band):
        return np.floor(2 * self.percentages(evidence, band) + .5) * .5


@dataclass
class Samples:
    evidence: Evidence
    answers: np.ndarray
    expected: np.ndarray
    kind: np.ndarray
    bounds: np.ndarray
    references: dict

    def near_cutoff(self, model):
        result = np.empty(len(self.answers))
        for answer, reference in self.references.items():
            group = self.answers == answer
            result[group] = model.near_cutoff(reference, self.evidence.take(group))
        return result


def collect_samples(signals, articles, glosses, examples):
    rows, answers, expected, kinds, bounds = [], [], [], [], []
    references = {}
    guard_bounds = {(a, h): (lo, hi) for a, h, lo, hi in GAME_EXAMPLES}
    labeled = [(a, h, s, "show") for a, h, s in examples]
    labeled.extend((a, h, low if low >= 95 else high, "guard") for a, h, low, high in GAME_EXAMPLES)
    for answer in dict.fromkeys(a for a, _, _, _ in labeled):
        evidence, order = for_answer(answer, signals, articles, glosses)
        references[answer] = evidence.take(order[:2048])
        known = [(signals.indices[h], s, k) for a, h, s, k in labeled if a == answer]
        observed = {index for index, _, _ in known}
        # Sample the same direct ranks for every answer to represent ordinary unlabelled nouns.
        controls = [(order[r], 0, "control") for r in CONTROL_RANKS if r < len(order) and order[r] not in observed]
        indices, scores, labels = zip(*(known + controls))
        rows.append(evidence.take(list(indices)))
        answers.extend([answer] * len(indices))
        expected.extend(scores)
        kinds.extend(labels)
        bounds.extend(guard_bounds.get((answer, signals.words[i]), (0, 100)) for i in indices)
    evidence = Evidence(*(np.concatenate([getattr(row, key) for row in rows])
                          for key in Evidence.__dataclass_fields__))
    return Samples(evidence, np.asarray(answers), np.asarray(expected), np.asarray(kinds), np.asarray(bounds), references)


def fit(samples, training):
    ev, y, kind = samples.evidence, samples.expected, samples.kind
    guard = kind == "guard"
    selected = training & ((ev.direct >= 72) | guard)
    x = ev.features[selected].astype(np.float64)
    targets = np.where(y[selected] >= 95, 1, -1)
    mean, scale = x.mean(axis=0), np.maximum(x.std(axis=0), .04)
    design = np.column_stack(((x - mean) / scale, np.ones(len(x))))
    signed = -design * targets[:, None]
    n, d = design.shape
    cost = np.where(kind[selected] == "control", .15, np.where(targets > 0, POSITIVE_COST, 1.))
    regularization = np.full(d, .05)
    regularization[-1] = 0
    bounds = [(0, None)] * (2 * d) + [(0, 0) if fixed else (0, None) for fixed in guard[selected]]
    result = linprog(np.r_[regularization, regularization, cost],
                     A_ub=np.column_stack((signed, -signed, -np.eye(n))), b_ub=-np.ones(n),
                     bounds=bounds, method="highs")
    if not result.success:
        raise ValueError(f"Cannot fit the broadcast transition model: {result.message}")
    coefficients = result.x[:d] - result.x[d:2*d]
    slope = coefficients[:-1] / scale
    model = Fit(slope, coefficients[-1] - mean @ slope, np.zeros(len(ORDINARY_FEATURES)), 0, 0)
    ordinary = training & (kind == "show") & (y < 95)
    ordinary_inputs = ordinary & ~model.strong(ev) & (ev.direct >= 55) & (ev.direct < 95)
    if not np.any(ordinary_inputs):
        raise ValueError("Missing ordinary broadcast clues to calibrate the score scale")
    features = ev.features[ordinary_inputs][:, ORDINARY_FEATURES]
    residual = y[ordinary_inputs] - ev.direct[ordinary_inputs]
    center = features.mean(axis=0)
    spread = np.maximum(features.std(axis=0), .04)
    design = (features - center) / spread
    covariance = design.T @ design / len(design)
    ridge = np.linalg.solve(covariance + ORDINARY_REGULARIZATION * np.eye(len(center)),
                            design.T @ (residual - residual.mean()) / len(design))
    model.ordinary_slope = ridge / spread
    model.ordinary_intercept = residual.mean() - center @ model.ordinary_slope

    # Match the mean of all ordinary broadcast clues, including any premature transitions.
    bands = samples.near_cutoff(model)
    e = ev.take(ordinary)
    lower_offset, upper_offset = -30., 30.
    for _ in range(12):
        model.offset = (lower_offset + upper_offset) / 2
        if model.percentages(e, bands[ordinary]).mean() > y[ordinary].mean():
            upper_offset = model.offset
        else:
            lower_offset = model.offset
    model.offset = (lower_offset + upper_offset) / 2
    lower, upper = samples.bounds[guard].T
    guarded = model.score(ev.take(guard), bands[guard])
    if np.any((guarded < lower) | (guarded > upper)):
        raise ValueError("Calibration violates a game score bound")
    return model


def evaluate(samples):
    show = samples.kind == "show"
    held = np.empty(len(samples.expected))
    for answer in dict.fromkeys(samples.answers[show]):
        test = (samples.answers == answer) & show
        training = (samples.answers != answer) | (samples.kind == "guard")
        model = fit(samples, training)
        held[test] = model.score(samples.evidence.take(test), samples.near_cutoff(model)[test])
    selected = fit(samples, np.ones(len(show), dtype=bool))
    return selected, held[show], selected.score(samples.evidence.take(show), samples.near_cutoff(selected)[show])
