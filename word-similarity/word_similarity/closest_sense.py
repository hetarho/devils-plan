"""Turn the nine signals of a target word into one base similarity per hint.

The base similarity of a target and a hint is S = sum(w_k * t_k(x_k)) over the signals. Each t_k is one global,
non-decreasing transform to 0..1, shared by every target. A signal that is bound to one dictionary sense is read
for each sense of the target, and the closest sense scores the hint. Every weight is at least 0, so more evidence
on any signal never lowers S. The transforms and weights are profile data; `fitting.py` can derive new ones.
"""

from collections import defaultdict
from dataclasses import dataclass

import numpy as np

from .signals import COOCCURRENCE_WEIGHT, GENERIC_HEADS, HEAD_STRENGTH, WORD, words_lookup


WORD_SIGNALS = ("fastText", "co-occurrence", "shared articles", "indirect concept", "compound head")
SENSE_SIGNALS = ("gloss", "definition", "relation", "anchor")
SIGNALS = WORD_SIGNALS + SENSE_SIGNALS
# A signal counts by how rare its value is among all targets' hints: 1 in 10 hints is 0.2, 1 in 100 is 0.4,
# and 1 in 100,000 or rarer is 1. Dense and sparse signals then speak on the same scale.
TAIL_DECADES = 5
LEVELS = 1 - 10 ** -np.linspace(0, TAIL_DECADES, 10 * TAIL_DECADES + 1)
DEPTHS = np.linspace(0, 1, len(LEVELS))


def members(values):
    return np.fromiter(values, dtype=np.intp)


def definition_mentions(definitions, indices, reference=None):
    """The nouns each dictionary sense names, and for each word the words whose senses name it."""
    lookup = words_lookup(indices, reference)
    named = {}
    naming = defaultdict(set)
    for word, senses in definitions.items():
        index = indices[word]
        named[index] = []
        for definition in senses:
            terms = {term for token in WORD.findall(definition) for term in lookup(token)}
            sense = {indices[term] for term in terms if term not in GENERIC_HEADS and term != word}
            named[index].append(sense)
            for other in sense:
                naming[other].add(index)
    return named, naming


@dataclass
class Evidence:
    """One target against every hint. `word` is hints × word signals and `sense` is senses × hints × sense signals.
    `lexical` and `affinity` do not enter the score; a caller may rank words by them."""

    lexical: np.ndarray
    affinity: np.ndarray
    word: np.ndarray
    sense: np.ndarray

    def take(self, indices):
        return Evidence(self.lexical[indices], self.affinity[indices], self.word[indices], self.sense[:, indices])


def stack(evidence):
    """Join evidence of several targets. A missing sense is all zeros, which never wins the closest sense."""
    senses = max(len(item.sense) for item in evidence)
    padded = [np.pad(item.sense, ((0, senses - len(item.sense)), (0, 0), (0, 0))) for item in evidence]
    return Evidence(np.concatenate([item.lexical for item in evidence]),
                    np.concatenate([item.affinity for item in evidence]),
                    np.concatenate([item.word for item in evidence]),
                    np.concatenate(padded, axis=1))


class SignalEvidence:
    """Collects the nine signals of any target in the vocabulary."""

    def __init__(self, signals, articles, glosses, definitions):
        self.signals = signals
        self.articles = articles
        self.glosses = glosses
        self.named, self.naming = definition_mentions(definitions, signals.indices, signals.reference)

    def for_target(self, target):
        signals = self.signals
        index = signals.indices[target]
        base = signals.for_target(target)
        page, _, bridge = self.articles.for_target(target)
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
        lexical = np.maximum(base.relation.max(axis=0), HEAD_STRENGTH * base.head)
        meaning = np.where(signals.covered & base.has_meaning, base.meaning.max(axis=0), .75 * base.cosine)
        context = base.cosine + COOCCURRENCE_WEIGHT * base.cooccurrence
        affinity = .05 * meaning + .60 * context + .35 * lexical
        return Evidence(lexical, affinity, word, sense)


def scaled(evidence, tables):
    count = len(WORD_SIGNALS)
    word = np.stack([np.interp(evidence.word[:, k], tables[k], DEPTHS) for k in range(count)], axis=-1)
    sense = np.stack([np.interp(evidence.sense[..., k], tables[count + k], DEPTHS)
                      for k in range(len(SENSE_SIGNALS))], axis=-1)
    return word.astype(np.float32), sense.astype(np.float32)


def combine(word, sense, weights):
    count = len(WORD_SIGNALS)
    return word @ weights[:count] + (sense @ weights[count:]).max(axis=0)
