"""Derive the signal transforms, the signal weights and a score curve from pairs with a known percentage.

Each transform is fitted over the hints of many targets, never over a single one. The known pairs fit only the
weights and the curve: the weights by bounded least squares pulled toward equal weights, the curve as the closest
non-decreasing one. This covers the nine base signals. The weights of the directional channels and the display
scale of the shipped profile were set in a separate study, so this code gives a starting point, not that profile.
"""

from dataclasses import dataclass

import numpy as np
from scipy.optimize import lsq_linear

from .closest_sense import LEVELS, SENSE_SIGNALS, SIGNALS, WORD_SIGNALS, Evidence, combine, scaled, stack


RIDGE = 15.
# The curve's knots sit at these global quantiles of S, so that it bends where the hints are.
KNOT_QUANTILES = (0, .5, .8, .9, .95, .97, .98, .99, .995, .997, .998, .999, .9995, .9997, .9999, 1)
TOP_PERCENT = 99.5


def global_scale(sample):
    """One transform per signal from the hints of many targets, never from a single target."""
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
    """The non-decreasing curve closest to the known pairs, read at the knots. The lowest similarity is 0%."""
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
        """Each hint's half-point byte."""
        return np.floor(2 * self.curve(self.similarity(evidence)) + .5).astype(np.uint8)


def fit_weights(word, sense, expected):
    """Non-negative weights by least squares on the pairs' log-odds, pulled toward equal weights.

    The closest sense is chosen per pair under the current weights, and the fit repeats on that choice."""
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
    """Weights and curve from known pairs. `sample` holds scaled evidence of many targets for the knots."""
    word, sense = scaled(evidence, tables)
    weights = fit_weights(word, sense, expected)
    knots = curve_knots(np.concatenate([combine(*item, weights) for item in sample]))
    return Model(tables, weights, knots, curve_steps(combine(word, sense, weights), expected, knots))


@dataclass
class Samples:
    """Known pairs, one row each."""

    evidence: Evidence
    targets: np.ndarray
    expected: np.ndarray


def collect_samples(source, examples):
    """The rows of `source` (a `SignalEvidence`) for examples (target, hint, percent)."""
    indices = source.signals.indices
    rows, targets, expected = [], [], []
    for target in dict.fromkeys(t for t, _, _ in examples):
        known = [(indices[hint], percent) for t, hint, percent in examples if t == target]
        rows.append(source.for_target(target).take([index for index, _ in known]))
        targets.extend([target] * len(known))
        expected.extend(percent for _, percent in known)
    return Samples(stack(rows), np.asarray(targets), np.asarray(expected))


def fit_with_holdout(tables, sample, samples):
    """The model fitted to every pair, plus each pair predicted by a model that never saw its target."""
    scaled_sample = [scaled(item, tables) for item in sample]
    held = np.empty(len(samples.expected))
    for target in dict.fromkeys(samples.targets):
        test = samples.targets == target
        model = fit_model(tables, scaled_sample, samples.evidence.take(~test), samples.expected[~test])
        held[test] = model.curve(model.similarity(samples.evidence.take(test)))
    model = fit_model(tables, scaled_sample, samples.evidence, samples.expected)
    return model, held, model.curve(model.similarity(samples.evidence))
