"""Find indirect clues through dictionary concepts and shared encyclopedia articles."""

from array import array
from collections import Counter
from itertools import chain

import numpy as np
from scipy import sparse

from .signals import GENERIC_HEADS, WORD, noun_lookup, words_lookup


def article_terms(paths, words, reference=None):
    """Which words each article holds, as ones: articles × words."""
    from pyarrow.parquet import ParquetFile

    indices = {word: i for i, word in enumerate(words)}
    lookup = words_lookup(indices, reference)
    columns = array("i")
    offsets = array("i", [0])
    for path in sorted(paths):
        for batch in ParquetFile(path).iter_batches(columns=["text"], batch_size=512):
            for article in batch.column(0).to_pylist():
                nouns = set(chain.from_iterable(map(lookup, WORD.findall(article[:10000]))))
                columns.extend(sorted(indices[noun] for noun in nouns))
                offsets.append(len(columns))
    return sparse.csr_matrix((np.ones(len(columns), dtype=np.float32),
                              np.asarray(columns), np.asarray(offsets)),
                             shape=(len(offsets) - 1, len(words)))


class ArticleAssociations:
    def __init__(self, articles, signals, definitions):
        self.articles = articles
        self.by_word = articles.T.tocsr()
        self.frequency = np.diff(self.by_word.indptr).astype(np.float32)
        # A long article gives weaker evidence that two of its subjects are connected. Its length is its number of
        # reference words.
        self.reference = signals.reference
        sizes = (articles @ (np.arange(articles.shape[1]) < self.reference).astype(np.float32)).astype(np.int64)
        weights = np.minimum(1, 45 / np.maximum(1, sizes)).astype(np.float32)
        self.weighted = articles.multiply(weights[:, None]).tocsr()
        self.signals = signals
        self.definitions = definitions
        self.lookup = noun_lookup(set(signals.words[:self.reference]))  # an added word is never a concept between two

    def evidence(self, indices):
        pages = self.by_word[indices]
        counts = (pages @ self.articles).toarray()
        weighted = (pages @ self.weighted).toarray()
        total = self.articles.shape[0]
        expected = self.frequency[indices, None] * self.frequency[None, :] / total
        lift = np.maximum(0, np.log((counts + .001) / np.maximum(.001, expected)))
        npmi = lift / np.maximum(1, np.log(total / (counts + .001)))
        return npmi * weighted / (weighted + 3), np.log1p(weighted) / 8

    def pivots(self, target):
        signals = self.signals
        terms = Counter(noun for definition in self.definitions.get(target, ())
                        for noun in map(self.lookup, WORD.findall(definition))
                        if noun in self.definitions and noun != target and noun not in GENERIC_HEADS)
        index = signals.indices[target]

        def priority(word):
            other = signals.indices[word]
            alignment = signals.vectors[index] @ signals.vectors[other]
            rarity = np.log1p(self.reference / max(4, self.frequency[other]))
            return (alignment + .2) * rarity * (1 + .2 * np.log(terms[word]))

        supported = (word for word in terms if self.frequency[signals.indices[word]] >= 10)
        return [signals.indices[word] for word in sorted(supported, key=priority, reverse=True)[:8]]

    def for_target(self, target):
        index = self.signals.indices[target]
        pivots = self.pivots(target)
        association, counts = self.evidence([index, *pivots])
        bridge = np.zeros_like(association[0])
        if pivots:
            # Two corroborating concepts reduce the impact of a single incidental mention.
            bridge = np.sort(association[1:], axis=0)[-2:].mean(axis=0)
        return association[0], counts[0], bridge
