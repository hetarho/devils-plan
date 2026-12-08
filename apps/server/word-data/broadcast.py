"""Calibrate similarity and guessing transitions against broadcast examples."""

from collections import defaultdict
from dataclasses import dataclass

import numpy as np
from scipy.optimize import linprog

from calibration import GAME_EXAMPLES, half_point_scores, mix
from signals import GENERIC_HEADS, WORD, noun_lookup


DIRECT_CURVE = (53, 90, 77, 8)
CONTROL_RANKS = (100, 250, 1000, 2500, 10000, 30000, 65000)
TRANSITION_FEATURES = slice(7)
ORDINARY_FEATURES = (0, 1, 2, 4, 6, 7, 8, 9, 10)
POSITIVE_COST = 1.5
TRANSITION_MARGIN = 0.
ORDINARY_REGULARIZATION = .25
LOW_SCORE = 60


def descending_ranks(values, identity):
    order = np.argsort(-values, kind="stable")
    order = order[order != identity]
    ranks = np.ones(len(values), dtype=np.int32)
    ranks[order] = np.arange(1, len(order) + 1)
    return ranks, order


@dataclass
class Evidence:
    features: np.ndarray
    direct: np.ndarray
    affinity: np.ndarray
    gloss: np.ndarray
    indirect: np.ndarray

    def take(self, indices):
        return Evidence(*(getattr(self, key)[indices] for key in self.__dataclass_fields__))


class BroadcastEvidence:
    def __init__(self, signals, articles, glosses, definitions):
        self.signals = signals
        self.articles = articles
        self.glosses = glosses
        lookup = noun_lookup(signals.indices)
        mentions = defaultdict(set)
        for word, senses in definitions.items():
            index = signals.indices[word]
            for token in (token for definition in senses for token in WORD.findall(definition)):
                term = lookup(token)
                if term and term not in GENERIC_HEADS and term != word:
                    other = signals.indices[term]
                    mentions[index].add(other)
                    mentions[other].add(index)
        self.mentions = {index: list(neighbors) for index, neighbors in mentions.items()}

    def for_answer(self, answer):
        signals = self.signals
        index = signals.indices[answer]
        factors = signals.for_answer(answer)
        affinity = mix(factors, (.05, .60, .35), .45)
        ranks, order = descending_ranks(affinity, index)
        direct = half_point_scores(ranks, len(order), DIRECT_CURVE) * .5
        page, count, bridge = self.articles.for_answer(answer)
        sentence = np.zeros(len(ranks), dtype=np.float32)
        for hint, occurrences in signals.pairs[answer].items():
            sentence[signals.indices[hint]] = np.log1p(occurrences)

        gloss = self.glosses.similarities(index)
        close = np.zeros(len(ranks), dtype=bool)
        top = np.argsort(-gloss, kind="stable")[:64]
        close[top] = gloss[top] > 0
        anchors = np.zeros(len(ranks), dtype=bool)
        anchors[self.mentions.get(index, [])] = True
        distribution = signals.vectors @ signals.vectors[index]
        features = np.column_stack((factors[2], sentence, page, count, bridge,
                                    np.log1p(signals.frequencies), np.log1p(ranks),
                                    factors[0], distribution, np.where(gloss > 0, gloss, .79),
                                    anchors, close))

        # The indirect connection needs a shared article as well as a dictionary concept.
        bridge_ranks, _ = descending_ranks(bridge, index)
        path_score = half_point_scores(bridge_ranks, len(order), DIRECT_CURVE) * .5
        indirect = np.where(~self.glosses.covered & (bridge > 0),
                            .9 * path_score * np.minimum(1, page / .05), 0)
        return Evidence(features, direct, affinity, gloss, indirect), order


def weak_context_signal(evidence):
    # Sentence evidence can separate weak links close to the bottom of the rank scale.
    headroom = np.clip(evidence.direct / 15, 0, 1) * np.clip((65 - evidence.direct) / 15, 0, 1)
    corroboration = np.where(evidence.features[:, 1] > 0, 1, -1)
    return np.where(evidence.indirect > evidence.direct, 0, headroom * corroboration)


@dataclass
class Fit:
    coefficients: np.ndarray
    intercept: float
    ordinary_slope: np.ndarray
    ordinary_intercept: float
    weak_slope: float

    def score(self, evidence):
        margin = evidence.features[:, TRANSITION_FEATURES] @ self.coefficients + self.intercept
        lexical, page, bridge, meaning, anchor, close = evidence.features[:, (0, 2, 4, 7, 10, 11)].T
        contextual_support = (page >= .08) & (bridge >= .20)
        corroborated = ((lexical > 0) | (anchor > 0) | (evidence.gloss >= .85)
                        | (meaning >= .65) | contextual_support)
        close_definition = ((close > 0) & (evidence.gloss >= .885)) | (evidence.gloss >= .97)
        supported_direct = (lexical >= .7) | (meaning >= .67) | (evidence.gloss >= .87)
        strong = (((evidence.direct >= 77) & (margin >= TRANSITION_MARGIN) & corroborated)
                  | ((evidence.direct >= 75) & close_definition)
                  | ((evidence.direct >= 95) & supported_direct))

        support = evidence.features[:, ORDINARY_FEATURES]
        correction = np.clip(support @ self.ordinary_slope + self.ordinary_intercept, -24, 24)
        adjustment = (np.clip((evidence.direct - 50) / 25, 0, 1) * correction
                      + self.weak_slope * weak_context_signal(evidence))
        # A high rank from word usage can reflect an unrelated sense or a thin co-mention.
        weak_context = np.where(corroborated, 0, np.clip((evidence.direct - 70) / 2, 0, 12))
        ordinary = np.clip(np.maximum(evidence.direct + adjustment - weak_context, evidence.indirect), 0, 94.5)
        percentages = np.where(strong, np.maximum(95, evidence.direct), ordinary)
        return np.floor(2 * percentages + .5) * .5


@dataclass
class Samples:
    evidence: Evidence
    answers: np.ndarray
    expected: np.ndarray
    kind: np.ndarray
    bounds: np.ndarray


def collect_samples(broadcast, examples):
    signals = broadcast.signals
    rows, answers, expected, kinds, bounds = [], [], [], [], []
    guard_bounds = {(a, h): (lo, hi) for a, h, lo, hi in GAME_EXAMPLES}
    labeled = [(a, h, s, "show") for a, h, s in examples]
    labeled.extend((a, h, low if low >= 95 else high, "guard") for a, h, low, high in GAME_EXAMPLES)
    for answer in dict.fromkeys(a for a, _, _, _ in labeled):
        evidence, order = broadcast.for_answer(answer)
        known = [(signals.indices[h], s, k) for a, h, s, k in labeled if a == answer]
        observed = {index for index, _, _ in known}
        # Sample ordinary unlabeled nouns consistently across answer groups.
        controls = [(order[r], 0, "control") for r in CONTROL_RANKS if r < len(order) and order[r] not in observed]
        indices, scores, labels = zip(*(known + controls))
        rows.append(evidence.take(list(indices)))
        answers.extend([answer] * len(scores))
        expected.extend(scores)
        kinds.extend(labels)
        bounds.extend(guard_bounds.get((answer, signals.words[i]), (0, 100)) for i in indices)
    evidence = Evidence(*(np.concatenate([getattr(row, key) for row in rows])
                          for key in Evidence.__dataclass_fields__))
    return Samples(evidence, np.asarray(answers), np.asarray(expected), np.asarray(kinds), np.asarray(bounds))


def fit_transition(samples, training):
    ev, y, kind = samples.evidence, samples.expected, samples.kind
    guard = kind == "guard"
    selected = training & ((ev.direct >= 60) | guard)
    x = ev.features[selected][:, TRANSITION_FEATURES].astype(np.float64)
    targets = np.where(y[selected] >= 95, 1, -1)
    mean, scale = x.mean(axis=0), np.maximum(x.std(axis=0), .04)
    design = np.column_stack(((x - mean) / scale, np.ones(len(x))))
    signed = -design * targets[:, None]
    n, d = design.shape
    costs = np.where(kind[selected] == "control", .20, np.where(targets > 0, POSITIVE_COST, 1.))
    regularization = np.full(d, .12)
    regularization[-1] = 0
    bounds = [(0, None)] * (2 * d) + [(0, 0) if fixed else (0, None) for fixed in guard[selected]]
    result = linprog(np.r_[regularization, regularization, costs],
                     A_ub=np.column_stack((signed, -signed, -np.eye(n))), b_ub=-np.ones(n),
                     bounds=bounds, method="highs")
    if not result.success:
        raise ValueError(f"Cannot fit the broadcast transition model: {result.message}")
    coefficients = result.x[:d] - result.x[d:2*d]
    slope = coefficients[:-1] / scale
    return slope, coefficients[-1] - mean @ slope


def fit_ordinary(samples, training):
    ev, y, kind = samples.evidence, samples.expected, samples.kind
    ordinary = training & (kind == "show") & (y < 95)
    if not np.any(ordinary):
        raise ValueError("Missing ordinary broadcast clues to calibrate the score scale")
    features = ev.features[ordinary][:, ORDINARY_FEATURES]
    residual = y[ordinary] - ev.direct[ordinary]
    weights = np.where(y[ordinary] < LOW_SCORE, 2., 1.)
    center = np.average(features, weights=weights, axis=0)
    spread = np.maximum(np.sqrt(np.average((features - center) ** 2, weights=weights, axis=0)), .045)
    design = (features - center) / spread
    weighted = design.T * (weights / weights.sum())
    covariance = weighted @ design
    residual_mean = np.average(residual, weights=weights)
    ridge = np.linalg.solve(covariance + ORDINARY_REGULARIZATION * np.eye(len(center)),
                            weighted @ (residual - residual_mean))
    slope = ridge / spread
    return slope, residual_mean - center @ slope


def fit(samples, training):
    low = training & (samples.kind == "show") & (samples.expected < LOW_SCORE)
    evidence = samples.evidence.take(low)
    context = weak_context_signal(evidence)
    residual = samples.expected[low] - np.maximum(evidence.direct, evidence.indirect)
    weak_slope = np.clip((context @ residual) / (context @ context + .5), 0, 6)
    return Fit(*fit_transition(samples, training), *fit_ordinary(samples, training), weak_slope)


def evaluate(samples):
    show = samples.kind == "show"
    held = np.empty(len(samples.expected))
    for answer in dict.fromkeys(samples.answers[show]):
        test = (samples.answers == answer) & show
        training = (samples.answers != answer) | (samples.kind == "guard")
        held[test] = fit(samples, training).score(samples.evidence.take(test))
    selected = fit(samples, np.ones(len(show), dtype=bool))
    guard = samples.kind == "guard"
    lower, upper = samples.bounds[guard].T
    guarded = selected.score(samples.evidence.take(guard))
    if np.any((guarded < lower) | (guarded > upper)):
        raise ValueError("Calibration violates a game score bound")
    return selected, held[show], selected.score(samples.evidence.take(show))
