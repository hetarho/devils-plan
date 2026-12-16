"""Score word pairs, columns and tables. This is the part of the library that other programs call."""

import json
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

from .articles import ArticleAssociations, article_terms
from .closest_sense import DEPTHS, Evidence, SignalEvidence, combine, scaled
from .directional import Channels
from .glosses import GlossNeighbors, encode_definitions, encode_glosses
from .signals import AssociationSignals, count_sentences, read_dictionary


@dataclass
class Sources:
    """Everything a score is computed from. Its vocabulary holds every hint and target that can be scored. The first
    `reference` words are the reference words; the rest are added hint words, which no statistic counts."""

    signals: AssociationSignals
    articles: ArticleAssociations
    glosses: GlossNeighbors
    definitions: dict
    categories: dict
    compounds: dict
    channels: Channels | None = None
    evidence: SignalEvidence = field(init=False)

    def __post_init__(self):
        self.evidence = SignalEvidence(self.signals, self.articles, self.glosses, self.definitions)

    @property
    def words(self):
        """The vocabulary in order: row k of every column belongs to words[k]."""
        return self.signals.words

    @property
    def reference(self):
        """How many words, from the first, are reference words."""
        return self.signals.reference

    @property
    def targets(self):
        """The words whose sentences were counted, so that they can be scored as a target."""
        return list(self.signals.pairs)


def read_sources(vectors, compounds, targets, dictionary, corpus, gloss_model, gloss_tokenizer, channels=None,
                 reference=None):
    """Read the dictionary and the Wikipedia text for a vocabulary (`vocabulary.read_vocabulary`).

    Only words in `targets` can be scored as a target, because sentences are counted for them alone. Any word of the
    vocabulary can be a hint. The first `reference` words of `vectors` (all, unless given) are the reference words, and
    the words after them are added hint words. This pass over the text takes minutes."""
    counted = count_sentences(corpus, vectors, targets, reference)
    definitions, relations, categories = read_dictionary(dictionary, vectors)
    signals = AssociationSignals(vectors, definitions, relations, compounds, counted, reference)
    articles = ArticleAssociations(article_terms(corpus, signals.words, reference), signals, definitions)
    embeddings = encode_definitions(lambda part: encode_glosses(part, gloss_model, gloss_tokenizer), definitions,
                                    set(signals.words[:signals.reference]))
    glosses = GlossNeighbors(definitions, signals.indices, embeddings, reference)
    return Sources(signals, articles, glosses, definitions, categories, compounds, channels)


def encode(profile, similarity):
    """Half-point bytes (0..199) for a similarity array: the fitted curve and the display levels, mixed by
    `broadcast_fraction` (25:75 in the shipped profile) and rounded to the half point."""
    points = np.r_[0, np.cumsum(profile["steps"])]
    curve = np.floor(2 * np.interp(similarity, profile["knots"], points) + 0.5).clip(0, 199).astype(np.uint8)
    levels = (2 * np.asarray(profile["display_levels"])).astype(np.uint8)
    low = levels[np.searchsorted(np.asarray(profile["display_boundaries"]),
                                 np.asarray(similarity, dtype=np.float32), side="right")]
    mix = profile["broadcast_fraction"]
    return np.floor((1 - mix) * low + mix * curve + 0.5).astype(np.uint8)


def total_similarity(profile, evidence, channels):
    """The nine signals through their tables and weights, plus the weighted directional channels."""
    tables, weights = np.array(profile["base_tables"]), np.asarray(profile["base_weights"])
    similarity = np.array(combine(*scaled(evidence, tables), weights), copy=True)
    for name, weight in profile["channel_weights"].items():
        similarity += weight * np.interp(channels[name], profile["channel_tables"][name], DEPTHS).astype(np.float32)
    return similarity


@dataclass
class Column:
    """One target against every hint, in vocabulary order. The target's own row gets no special value."""

    target: str
    scores: np.ndarray  # half-point bytes: 187 is 93.5%
    similarity: np.ndarray  # before the curve; ranks hints more finely than the scores
    evidence: Evidence  # the nine signals behind it


class Scorer:
    """Scores with one profile (`load_profile`) over one set of sources."""

    def __init__(self, profile, sources):
        if sources.channels is None:
            raise ValueError("the sources have no directional channels; set sources.channels first")
        for name, part in (("glosses", sources.glosses), ("channels", sources.channels)):
            if part.reference != sources.reference:
                raise ValueError(f"the {name} were read with {part.reference} reference words, the signals with "
                                 f"{sources.reference}")
        self.profile = profile
        self.sources = sources
        self.recent = None

    def row(self, word):
        """The word's place in every column."""
        try:
            return self.sources.signals.indices[word]
        except KeyError:
            raise LookupError(f"{word} is not among the {len(self.sources.words)} words of the vocabulary") from None

    def column(self, target):
        index = self.row(target)
        evidence = self.sources.evidence.for_target(target)
        channels = self.sources.channels.rows(target, index)
        # Apart for the same reason as in `signals.split_product`.
        similarity = np.concatenate([
            total_similarity(self.profile, evidence.take(part), {name: row[part] for name, row in channels.items()})
            for part in (slice(self.sources.reference), slice(self.sources.reference, None))])
        return Column(target, encode(self.profile, similarity), similarity, evidence)

    def score(self, hint, target):
        """The percentage of one pair. It needs the target's whole column, which is kept until another target is
        asked for, so ask for the pairs of one target together."""
        row = self.row(hint)
        if self.recent is None or self.recent.target != target:
            self.recent = self.column(target)
        return float(self.recent.scores[row]) / 2


def export_table(scorer, targets, out):
    """Write the folder `out` with `scores.npy`, one row per vocabulary word and one column per target in half-point
    bytes, and `table.json`, which names the rows (`words`) and the columns (`targets`)."""
    scores = np.empty((len(scorer.sources.words), len(targets)), np.uint8)
    for number, target in enumerate(targets):
        scores[:, number] = scorer.column(target).scores
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    np.save(out / "scores.npy", scores)
    names = {"words": scorer.sources.words, "targets": list(targets)}
    (out / "table.json").write_text(json.dumps(names, ensure_ascii=False), encoding="utf-8")


class Table:
    """Reads the folder that `export_table` wrote. `score` answers as a scorer does, without computing anything."""

    def __init__(self, folder):
        names = json.loads((Path(folder) / "table.json").read_text(encoding="utf-8"))
        self.words, self.targets = names["words"], names["targets"]
        self.scores = np.load(Path(folder) / "scores.npy", mmap_mode="r")
        if self.scores.shape != (len(self.words), len(self.targets)):
            raise ValueError(f"{folder}: scores.npy does not have one row per word and one column per target")
        self.rows = {word: row for row, word in enumerate(self.words)}
        self.columns = {target: column for column, target in enumerate(self.targets)}

    def score(self, hint, target):
        """The percentage of one pair."""
        for word, names, side in ((hint, self.rows, "words"), (target, self.columns, "targets")):
            if word not in names:
                raise LookupError(f"{word} is not among the {len(names)} {side} of the table")
        return float(self.scores[self.rows[hint], self.columns[target]]) / 2
