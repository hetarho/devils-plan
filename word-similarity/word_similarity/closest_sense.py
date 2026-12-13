"""Score each hint by one similarity: non-negative signal weights, the closest sense, one monotone curve.

The similarity of an answer and a hint is S = sum(w_k * t_k(x_k)) over the signals. Each t_k is one global,
non-decreasing transform to 0..1 that is fitted over the hints of many answers and shared by every answer. A
signal that is bound to one dictionary sense is read for each sense of the answer, and the closest sense
scores the hint. Every weight is at least 0, so more evidence on any signal never lowers S. One
non-decreasing curve turns S into a percentage. The broadcast clues fit only the weights and the curve.
"""

from collections import defaultdict
from dataclasses import dataclass

import numpy as np
from scipy.optimize import lsq_linear

from calibration import mix
from signals import COOCCURRENCE_WEIGHT, GENERIC_HEADS, HEAD_STRENGTH, WORD, noun_lookup


WORD_SIGNALS = ("fastText", "co-occurrence", "shared articles", "indirect concept", "compound head")
SENSE_SIGNALS = ("gloss", "definition", "relation", "anchor")
SIGNALS = WORD_SIGNALS + SENSE_SIGNALS
# A signal counts by how rare its value is among all answers' hints: 1 in 10 hints is 0.2, 1 in 100 is 0.4,
# and 1 in 100,000 or rarer is 1. Dense and sparse signals then speak on the same scale.
TAIL_DECADES = 5
LEVELS = 1 - 10 ** -np.linspace(0, TAIL_DECADES, 10 * TAIL_DECADES + 1)
DEPTHS = np.linspace(0, 1, len(LEVELS))
RIDGE = 15.
# The curve's knots sit at these global quantiles of S, so that it bends where the hints are.
KNOT_QUANTILES = (0, .5, .8, .9, .95, .97, .98, .99, .995, .997, .998, .999, .9995, .9997, .9999, 1)
TOP_PERCENT = 99.5
HIGH_SCORE = 95
LOW_SCORE = 60
# The previous published model on the same broadcast data (README, r33): clues reaching 95% of 21,
# premature transitions of 33, mean error below 95% and below 60%.
R33_FIGURES = {
    "r33 previous model, held-out": (20, 11, 8.74, 2.60),
    "r33 balanced model, held-out": (16, 3, 7.26, 1.90),
    "r33 balanced model, fitted": (17, 3, 6.64, 1.40),
}


def members(values):
    return np.fromiter(values, dtype=np.intp)


def definition_mentions(definitions, indices):
    """The nouns each dictionary sense names, and for each word the words whose senses name it."""
    lookup = noun_lookup(indices)
    named = {}
    naming = defaultdict(set)
    for word, senses in definitions.items():
        index = indices[word]
        named[index] = []
        for definition in senses:
            terms = {lookup(token) for token in WORD.findall(definition)}
            sense = {indices[term] for term in terms if term and term not in GENERIC_HEADS and term != word}
            named[index].append(sense)
            for other in sense:
                naming[other].add(index)
    return named, naming


@dataclass
class Evidence:
    features: np.ndarray
    affinity: np.ndarray
    word: np.ndarray
    sense: np.ndarray

    def take(self, indices):
        return Evidence(self.features[indices], self.affinity[indices], self.word[indices], self.sense[:, indices])


def stack(evidence):
    """Join evidence of several answers. A missing sense is all zeros, which never wins the closest sense."""
    senses = max(len(item.sense) for item in evidence)
    padded = [np.pad(item.sense, ((0, senses - len(item.sense)), (0, 0), (0, 0))) for item in evidence]
    return Evidence(np.concatenate([item.features for item in evidence]),
                    np.concatenate([item.affinity for item in evidence]),
                    np.concatenate([item.word for item in evidence]),
                    np.concatenate(padded, axis=1))


class BroadcastEvidence:
    def __init__(self, signals, articles, glosses, definitions):
        self.signals = signals
        self.articles = articles
        self.glosses = glosses
        self.named, self.naming = definition_mentions(definitions, signals.indices)

    def for_answer(self, answer):
        signals = self.signals
        index = signals.indices[answer]
        base = signals.for_answer(answer)
        page, _, bridge = self.articles.for_answer(answer)
        senses, size = base.meaning.shape
        gloss = np.zeros((senses, size), dtype=np.float32)
        if self.glosses.covered[index]:
            for sense in range(senses):
                gloss[sense] = self.glosses.similarities(index, sense)
        anchor = np.zeros((senses, size), dtype=np.float32)
        for sense, named in enumerate(self.named.get(index, ())):
            anchor[sense, members(named)] = 1
        anchor[:, members(self.naming.get(index, ()))] = 1

        word = np.column_stack((base.cosine, base.cooccurrence, page, bridge, base.head)).astype(np.float32)
        sense = np.stack((gloss, base.meaning, base.relation, anchor), axis=-1)
        # The computer presenters rank candidates by these two.
        lexical = np.maximum(base.relation.max(axis=0), HEAD_STRENGTH * base.head)
        meaning = np.where(signals.covered & base.has_meaning, base.meaning.max(axis=0), .75 * base.cosine)
        affinity = mix((meaning, base.cosine + COOCCURRENCE_WEIGHT * base.cooccurrence, lexical), (.05, .60, .35))
        return Evidence(lexical[:, None], affinity, word, sense)


def scaled(evidence, tables):
    count = len(WORD_SIGNALS)
    word = np.stack([np.interp(evidence.word[:, k], tables[k], DEPTHS) for k in range(count)], axis=-1)
    sense = np.stack([np.interp(evidence.sense[..., k], tables[count + k], DEPTHS)
                      for k in range(len(SENSE_SIGNALS))], axis=-1)
    return word.astype(np.float32), sense.astype(np.float32)


def combine(word, sense, weights):
    count = len(WORD_SIGNALS)
    return word @ weights[:count] + (sense @ weights[count:]).max(axis=0)


def global_scale(sample):
    """One transform per signal from the hints of many answers, never from a single answer."""
    columns = [np.concatenate([item.word[:, k] for item in sample]) for k in range(len(WORD_SIGNALS))]
    columns += [np.concatenate([item.sense[..., k].ravel() for item in sample]) for k in range(len(SENSE_SIGNALS))]
    tables = [np.maximum.accumulate(np.quantile(values, LEVELS)) + 1e-7 * np.arange(len(LEVELS))
              for values in columns]
    return np.asarray(tables)


def curve_knots(similarity):
    knots = np.quantile(similarity, KNOT_QUANTILES)
    return np.maximum.accumulate(knots) + 1e-6 * np.arange(len(knots))


def isotonic(x, y):
    """Pool adjacent violators. The closest non-decreasing curve to y, as the points (x, value) of its blocks."""
    blocks = []
    for position, value in sorted(zip(x, y), key=lambda pair: pair[0]):
        blocks.append([position, value, 1])
        while len(blocks) > 1 and blocks[-2][1] * blocks[-1][2] >= blocks[-1][1] * blocks[-2][2]:
            top = blocks.pop()
            blocks[-1] = [blocks[-1][0] + top[0], blocks[-1][1] + top[1], blocks[-1][2] + top[2]]
    return (np.asarray([block[0] / block[2] for block in blocks]),
            np.asarray([block[1] / block[2] for block in blocks]))


def curve_steps(similarity, expected, knots):
    """The non-decreasing curve closest to the clues, read at the knots. The lowest similarity is 0%."""
    positions, values = isotonic(similarity, expected)
    positions = np.maximum.accumulate(positions) + 1e-9 * np.arange(1, len(positions) + 1)
    read = np.interp(knots, np.r_[0, positions], np.r_[0, values])
    return np.diff(np.minimum(np.maximum.accumulate(np.r_[0, read[1:]]), TOP_PERCENT))


@dataclass
class Model:
    tables: np.ndarray
    weights: np.ndarray
    knots: np.ndarray
    steps: np.ndarray

    def similarity(self, evidence):
        return combine(*scaled(evidence, self.tables), self.weights)

    def curve(self, similarity):
        return np.interp(similarity, self.knots, np.r_[0, np.cumsum(self.steps)])

    def score(self, evidence):
        """Each hint's half-point byte. The caller gives the answer itself 200."""
        return np.floor(2 * self.curve(self.similarity(evidence)) + .5).astype(np.uint8)


def fit_weights(word, sense, expected):
    """Non-negative weights by least squares on the clues' log-odds, pulled toward equal weights.

    The closest sense is chosen per clue under the current weights, and the fit repeats on that choice."""
    count, hints = len(SIGNALS), len(expected)
    share = np.clip(expected, 1, TOP_PERCENT) / 100
    target = np.log(share / (1 - share))
    target -= target.mean()
    weights = np.full(count, 1 / count)
    for _ in range(4):
        closest = (sense @ weights[len(WORD_SIGNALS):]).argmax(axis=0)
        design = np.column_stack((word, sense[closest, np.arange(hints)]))
        design -= design.mean(axis=0)
        together = design.sum(axis=1)
        prior = np.full(count, (together @ target) / (together @ together))
        solution = lsq_linear(np.vstack((design, np.sqrt(RIDGE) * np.eye(count))),
                              np.r_[target, np.sqrt(RIDGE) * prior], bounds=(0, np.inf)).x
        if not solution.sum():
            break
        weights = solution / solution.sum()
    return weights


def fit_model(tables, sample, evidence, expected):
    """Weights and curve from the broadcast clues. `sample` holds scaled evidence of many answers for the knots."""
    word, sense = scaled(evidence, tables)
    weights = fit_weights(word, sense, expected)
    knots = curve_knots(np.concatenate([combine(*item, weights) for item in sample]))
    return Model(tables, weights, knots, curve_steps(combine(word, sense, weights), expected, knots))


@dataclass
class Samples:
    evidence: Evidence
    answers: np.ndarray
    expected: np.ndarray


def collect_samples(broadcast, examples):
    indices = broadcast.signals.indices
    rows, answers, expected = [], [], []
    for answer in dict.fromkeys(a for a, _, _ in examples):
        known = [(indices[hint], percent) for a, hint, percent in examples if a == answer]
        rows.append(broadcast.for_answer(answer).take([index for index, _ in known]))
        answers.extend([answer] * len(known))
        expected.extend(percent for _, percent in known)
    return Samples(stack(rows), np.asarray(answers), np.asarray(expected))


def evaluate(tables, sample, samples):
    """The model fitted to every clue, plus each clue predicted by a model that never saw its answer."""
    scaled_sample = [scaled(item, tables) for item in sample]
    held = np.empty(len(samples.expected))
    for answer in dict.fromkeys(samples.answers):
        test = samples.answers == answer
        model = fit_model(tables, scaled_sample, samples.evidence.take(~test), samples.expected[~test])
        held[test] = model.curve(model.similarity(samples.evidence.take(test)))
    model = fit_model(tables, scaled_sample, samples.evidence, samples.expected)
    return model, held, model.curve(model.similarity(samples.evidence))


def transitions(predicted, observed):
    """Missed and premature 95% transitions and the mean error on ordinary and low clues."""
    high = observed >= HIGH_SCORE
    low = observed < LOW_SCORE
    error = np.abs(predicted - observed)
    return {"reached": int(np.sum(predicted[high] >= HIGH_SCORE)), "high": int(high.sum()),
            "premature": int(np.sum(predicted[~high] >= HIGH_SCORE)), "early": int((~high).sum()),
            "ordinary": float(error[~high].mean()), "low": float(error[low].mean()), "lows": int(low.sum())}
