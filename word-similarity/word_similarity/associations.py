"""Optional evidence that a hint selects a target among its alternatives, directly or through one middle word.

A link runs from a cue to a response. It comes from a dictionary definition that names one of the two, from a
dictionary relation or from an edge of the directed dictionary graphs. A response gets the cue's share of all its
links, so a broad cue, or one with many senses, gives little to each. A link of any sense of the target counts in
full. Missing evidence is 0.
"""

import re
from itertools import chain
from typing import NamedTuple

import numpy as np
from scipy import sparse

from .closest_sense import definition_mentions
from .signals import GENERIC_HEADS, USES, reference_size, words_lookup

ASSOCIATION_CHANNELS = ("in-direct", "in-role", "in-bridge")
# Grammar that says what a thing is made of, holds or is used with. The word before it fills that role.
ROLE_FRAMES = (
    re.compile(r"([가-힣]+(?:으로|로)) (?:만든|만들|만드|이루|짠|빚|엮|지은|된)"),
    re.compile(r"([가-힣]+(?:을|를)) (?:원료|재료)"),
    re.compile(r"([가-힣]+(?:이|가|을|를)) (?:달|박|붙|넣|섞|들어|가진|가지고)"),
    USES,
)


class Lexicon(NamedTuple):
    """What the associations read from the dictionary. After `read_sources` these are `sources.words`,
    `sources.definitions` and `sources.signals.relations`."""

    words: list
    definitions: dict
    relations: object


def normalized(matrix):
    """Outgoing mass shared between a cue's senses and available continuations."""
    denom = np.asarray(matrix.sum(axis=1)).ravel()
    return matrix.multiply((1 / np.maximum(1, denom))[:, None]).tocsr()


def add_link(links, a, b, strength):
    """Either word can be the cue. A link found twice keeps its strongest reading, and a self link is none."""
    if a != b:
        for pair in ((a, b), (b, a)):
            links[pair] = max(strength, links.get(pair, 0))


def link_matrix(shape, links):
    pairs = np.array(list(links), np.int64).reshape(-1, 2)
    strengths = np.fromiter(links.values(), np.float32, len(links))
    return sparse.csr_matrix((strengths, (pairs[:, 0], pairs[:, 1])), shape=shape)


def lexical_links(lexicon, reference=None):
    """(every link the dictionary gives, the links through a role frame), each as {(cue, response): strength}. A word
    from `reference` on is never a response, so it takes no share from the links of a reference word."""
    indices = {word: index for index, word in enumerate(lexicon.words)}
    links, roles = {}, {}
    named, _ = definition_mentions(lexicon.definitions, indices, reference)
    for index, senses in named.items():
        for sense in senses:
            for other in sense:
                add_link(links, index, other, 1)
    for word, senses in lexicon.relations.senses.items():
        for sense in senses:
            for other, strength in sense.items():
                add_link(links, indices[word], indices[other], strength)
    for word, others in lexicon.relations.shared.items():
        for other, strength in others.items():
            add_link(links, indices[word], indices[other], strength)
    lookup = words_lookup(indices, reference)
    for word, senses in lexicon.definitions.items():
        for definition in senses:
            for frame in ROLE_FRAMES:
                for noun in chain.from_iterable(map(lookup, frame.findall(definition))):
                    if noun not in GENERIC_HEADS:
                        add_link(roles, indices[word], indices[noun], 1)
    responses = reference_size(reference, len(indices))
    return tuple({pair: strength for pair, strength in found.items() if pair[1] < responses}
                 for found in (links, roles))


class Associations:
    """The association rows of one target at a time, over every possible hint."""

    def __init__(self, lexicon, graph, reference=None):
        """`graph` holds the weights of the directed dictionary edges, cue × response. The responses are the reference
        words alone."""
        size = len(lexicon.words)
        shape = size, reference_size(reference, size)
        if graph.shape != shape:
            raise ValueError(f"the graph is {graph.shape} for a vocabulary of {size} words, "
                             f"{shape[1]} of them reference words")
        links, roles = lexical_links(lexicon, reference)
        edges = graph.tocoo()
        other = edges.row != edges.col
        graph = sparse.csr_matrix((edges.data[other], (edges.row[other], edges.col[other])), shape=graph.shape)
        # The dictionary and the graphs can hold the same link. The maximum counts it once. The edges of a cue are
        # first brought to a total of at most 1, so that their weights compare with a dictionary link.
        self.links_in = normalized(link_matrix(shape, links).maximum(normalized(graph))).T.tocsr().astype(np.float32)
        self.roles_in = normalized(link_matrix(shape, roles)).T.tocsr().astype(np.float32)

    def paths(self, index):
        """For every hint, the best (hint selects the middle word) × (middle word selects the target). Neither end can
        be the middle word, because no word links to itself. One path counts, however many there are."""
        start, end = self.links_in.indptr[index:index + 2]
        middles, onward = self.links_in.indices[start:end], self.links_in.data[start:end]
        responses = middles < self.links_in.shape[0]  # nothing selects an added word, so it is never in the middle
        middles, onward = middles[responses], onward[responses]
        into = self.links_in[middles]  # one row per middle word, over the hints that select it
        out = np.zeros(self.links_in.shape[1], np.float32)
        np.maximum.at(out, into.indices, into.data * np.repeat(onward, np.diff(into.indptr)))
        out[index] = 0
        return out

    def rows(self, index, article_share, cloze_lift):
        """The rows of target `index`. A path counts only as far as another source bears out its two ends:
        `article_share` of each hint's article links that point at the target, where any link is full support, or
        `cloze_lift`, the log ratio by which the hint raises the target over a neutral cue in the masked-word
        template. Without either, a path gives nothing."""
        support = np.where(article_share > 0, 1, -np.expm1(-np.maximum(cloze_lift, 0)))
        return {
            "in-direct": self.links_in.getrow(index).toarray().ravel(),
            "in-role": self.roles_in.getrow(index).toarray().ravel(),
            "in-bridge": (self.paths(index) * support).astype(np.float32),
        }
