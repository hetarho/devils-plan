"""Rank recognizable hints that point to the envelope word's intended sense."""

from collections import Counter

import numpy as np

import library  # noqa: F401  (finds word_similarity)
from word_similarity.signals import GENERIC_HEADS, WORD, noun_lookup


GENERIC_HINTS = GENERIC_HEADS | {"등", "모양", "몸", "사이", "양쪽", "지역"}


class BotClues:
    def __init__(self, signals, articles, glosses, definitions, categories, compounds, answer_groups):
        self.signals = signals
        self.glosses = glosses
        self.definitions = definitions
        self.peers = {word: group for group in answer_groups for word in group}
        self.categories = categories
        self.lookup = noun_lookup(signals.indices)
        self.familiar = glosses.covered & (articles.frequency >= 20)
        self.familiar[[signals.indices[word] for word in self.peers]] = True
        self.familiarity = np.log1p(np.minimum(articles.frequency, 500)) / np.log(501)
        self.transparent_compounds = {
            word for word, parts in compounds.items() if len(parts) > 1 and
            all(part in signals.indices and self.familiar[signals.indices[part]] for part in parts)
        }

    def for_answer(self, answer, scores, evidence, reviewed):
        index = self.signals.indices[answer]
        peers = [word for word in self.peers[answer] if word != answer]
        categories = Counter(category for peer in peers for category in set(self.categories.get(peer, ())) if category)
        category_support = np.array([categories[category] / len(peers)
                                     for category in self.categories.get(answer, ())])
        sense = self.glosses.intended_sense(index, [self.signals.indices[peer] for peer in peers], category_support)
        definitions = self.definitions.get(answer, ())
        if sense is not None:
            definitions = [definitions[sense]]

        anchors = np.zeros(len(scores), dtype=bool)
        familiar = self.familiar.copy()
        for definition in definitions:
            for token in WORD.findall(definition):
                word = self.lookup(token)
                if word and word not in GENERIC_HINTS and (len(word) > 1 or word == token):
                    hint = self.signals.indices[word]
                    anchors[hint] = True
                    if word in self.transparent_compounds:
                        familiar[hint] = True

        familiar[reviewed] = True
        candidates = np.flatnonzero(familiar)
        candidates = candidates[candidates != index]
        gloss = self.glosses.similarities(index, sense)
        meaning = np.where(gloss > 0, np.clip((gloss - .75) / .20, 0, 1), 0)
        score = scores.astype(np.float32) / 2
        # A characteristic in the intended definition outweighs a co-mention about an unrelated sense.
        relevance = (8 * anchors + 12 * meaning + 4 * self.familiarity
                     + 9 * evidence.affinity + 4 * evidence.lexical + .12 * score)
        relevance[reviewed] += 20
        ranked = candidates[np.argsort(-relevance[candidates], kind="stable")]
        strong = ranked[scores[ranked] >= 190][:16]
        useful = ranked[(scores[ranked] >= 120) & (scores[ranked] < 190)]
        weak = ranked[scores[ranked] < 120]
        ordinary = np.concatenate((useful, weak))[:36]
        return np.concatenate((strong, ordinary)).tolist()
