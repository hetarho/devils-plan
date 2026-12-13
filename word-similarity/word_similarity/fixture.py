"""A made-up language of 384 words, small enough to score in a second and free of any download.

`MadeUpSources(folder)` writes the language's source files to a folder in the formats the library reads: nouns,
vectors, a dictionary, articles, sentence postings, link graphs and a masked-word table. It then reads them back as
a real build does. The words mean nothing and their scores say nothing about Korean. They show how the library is
used, and whether a code change moved a score.
"""

import csv
import json
import sqlite3
import sys
import zlib
from pathlib import Path
from types import ModuleType
from unittest import mock
from zipfile import ZipFile

import numpy as np
from scipy import sparse

from .articles import ArticleAssociations, article_terms
from .closest_sense import SignalEvidence
from .directional import GRAPHS, Channels, ClozeSource
from .glosses import GlossNeighbors
from .signals import DIRECT_RELATIONS, AssociationSignals, count_sentences, read_dictionary
from .vocabulary import add_compound_vectors, read_nouns, read_vectors

# With this seed no similarity lies within 3e-7 of a rounding boundary of the shipped profile, so another NumPy or
# processor gives equal bytes.
SEED = 2
TOPICS = 20
WORDS = 360
COMPOUNDS = 24
WITHOUT_VECTOR = 8
TARGETS = 24
ENDINGS = ("은", "을", "의", "에서", "으로", "이다", "")


def unit(vectors):
    return (vectors / np.linalg.norm(vectors, axis=-1, keepdims=True)).astype(np.float32)


def made_up_words():
    """Two open syllables per word, and compounds of two words. A word's topic is its index modulo TOPICS.
    The last words end the first compounds, some of them two."""
    syllable = lambda k: chr(0xAC00 + 28 * k)
    words = [syllable(i % 19) + syllable(40 + i // 19) for i in range(WORDS)]
    tails = [*words[-WITHOUT_VECTOR:], *words[-4:], *words[60:]]
    return words, [head + tail for head, tail in zip(words[:COMPOUNDS], tails)]


class Language:
    """The source files of the made-up language, written to a folder in the formats the library reads."""

    def __init__(self, folder):
        self.folder = Path(folder)
        self.random = np.random.RandomState(SEED)  # its number stream is frozen across NumPy versions
        self.words, self.compounds = made_up_words()

    def pick(self, topic, share=0.8):
        """A word of the topic, or any word in the remaining share of the draws."""
        if self.random.random_sample() < share:
            return self.words[topic + TOPICS * self.random.randint(WORDS // TOPICS)]
        return self.words[self.random.randint(WORDS)]

    def text(self, topic, count, share=0.8):
        return " ".join(self.pick(topic, share) + ENDINGS[self.random.randint(len(ENDINGS))] for _ in range(count))

    def nouns(self):
        path = self.folder / "nouns.csv"
        with path.open("w", encoding="utf-8", newline="") as out:
            table = csv.writer(out)
            for word in self.words:
                table.writerow([word, 0, 0, 0, "NNG", "*", "F", word, "*", "*", "*", "*"])
            for number, word in enumerate(self.compounds):
                parts = f"{word[:2]}/NNG/*+{word[2:]}/NNG/*"
                table.writerow([word, 0, 0, 0, "NNP" if number % 2 else "NNG", "*", "F", word, "Compound", "*", "*", parts])
        return [str(path)]

    def vectors(self):
        """fastText text format. The last plain words have no line of their own, so they take the vectors of their
        compounds, as rare nouns do."""
        centres = self.random.standard_normal((TOPICS, 24))
        path = self.folder / "vectors.vec"
        named = self.words[:-WITHOUT_VECTOR] + self.compounds
        with path.open("w", encoding="utf-8") as out:
            out.write(f"{len(named)} 24\n")
            for number, word in enumerate(named):
                vector = centres[number % TOPICS] + self.random.uniform(0.3, 1.6) * self.random.standard_normal(24)
                out.write(word + " " + " ".join(f"{value:.5f}" for value in vector) + "\n")
        return str(path)

    def dictionary(self):
        """Every other word has one to three senses with a definition, a category and typed relations."""
        feat = lambda **values: [{"att": key, "val": value} for key, value in values.items()]
        relation = lambda kind, other: {"feat": feat(type=kind, lemma=other)}
        kinds = list(DIRECT_RELATIONS)
        entries = [{"feat": []}, {"Lemma": {"feat": feat(writtenForm=self.words[1])}, "feat": feat(partOfSpeech="동사")}]
        for number in range(0, WORDS, 2):
            topic, senses = number % TOPICS, []
            for sense in range(1 + number // 2 % 3):
                # A homonym: each further sense belongs to another topic.
                about = (topic + 7 * sense) % TOPICS
                definition = f"{self.text(about, 3)}. {self.pick(about)}을 쓰는 {self.pick(about)}"
                links = [relation(kinds[self.random.randint(len(kinds))], self.pick(about)) for _ in range(2)]
                senses.append({"feat": feat(definition=definition), "SenseRelation": links})
            if number % 10 == 0:  # a sense without a definition still links both words
                senses.append({"SenseRelation": relation("유의어", self.pick(topic))})
            entries.append({"Lemma": {"feat": feat(writtenForm=self.words[number])},
                            "feat": feat(partOfSpeech="명사", semanticCategory=f"갈래{topic % 6}"),
                            "Sense": senses if len(senses) > 1 else senses[0]})
        path = self.folder / "dictionary.zip"
        with ZipFile(path, "w") as archive:
            lexicon = {"LexicalResource": {"Lexicon": {"LexicalEntry": entries}}}
            archive.writestr("entries.json", json.dumps(lexicon, ensure_ascii=False))
        return path

    def articles(self):
        """Article texts, three to nine sentences long. Some stay on their topic and some wander."""
        return [". ".join(self.text(number % TOPICS, self.random.randint(3, 8), share)
                          for _ in range(self.random.randint(3, 10)))
                for number, share in enumerate(self.random.uniform(0.1, 1, 700))]

    def gloss_vectors(self, definitions):
        """Stands in for the sentence encoder: close vectors, as multilingual E5 gives, closer within a topic."""
        topics = {word: number % TOPICS for number, word in enumerate(self.words)}
        common, centres = self.random.standard_normal(16), self.random.standard_normal((TOPICS, 16))
        return {text: unit(3 * common + centres[(topics[word] + 7 * sense) % TOPICS]
                           + self.random.uniform(0.2, 1.2) * self.random.standard_normal(16))
                for word, senses in definitions.items() for sense, text in enumerate(senses)}

    def prepared(self, vocabulary):
        """Sentence postings in four shards and the four link graphs, in vocabulary order."""
        size, folder = len(vocabulary), self.folder / "prepared"
        (folder / "graphs").mkdir(parents=True)
        postings = []
        for number in range(size):
            # Most sentences of a word come from its topic's range, so related words share some.
            count = int(400 / (number % 89 + 2)) + 1
            near = 1500 * (number % TOPICS) + self.random.randint(0, 1 + 3 * count, count)
            postings.append(np.unique(np.r_[near, self.random.randint(0, 1500 * TOPICS, count // 3)]))
        postings[5] = np.zeros(0, int)  # a word that no sentence holds
        postings[6] = np.append(postings[6], 1500 * TOPICS)  # the last sentence of the corpus
        for shard in range(4):
            with sqlite3.connect(folder / f"evidence-{shard}.sqlite") as db:
                db.execute("CREATE TABLE words(id INTEGER PRIMARY KEY, sentence_count INTEGER, delta_docids_z BLOB)")
                for number in range(shard, size, 4):
                    docs = postings[number]
                    blob = zlib.compress(np.diff(docs, prepend=0).astype("<u4").tobytes()) if len(docs) else None
                    db.execute("INSERT INTO words VALUES(?,?,?)", (number, len(docs), blob))
        same = np.arange(size)[:, None] % TOPICS == np.arange(size)[None, :] % TOPICS
        for name in GRAPHS:
            linked = self.random.random_sample((size, size)) < np.where(same, 0.2, 0.004)
            weight = np.round(self.random.random_sample((size, size)) ** 3 * 4 + 0.05, 3)
            sparse.save_npz(folder / "graphs" / f"{name}.npz", sparse.csr_matrix((linked * weight).astype(np.float32)))
        return folder

    def cloze(self, vocabulary, targets):
        folder = self.folder / "cloze"
        folder.mkdir()
        (folder / "cloze-answers.json").write_text(json.dumps(targets), encoding="utf-8")
        np.save(folder / "cloze-lp.npy", self.random.normal(-5, 2.6, (len(targets), len(vocabulary))).astype(np.float16))
        np.save(folder / "cloze-neutral.npy", self.random.normal(-6, 1.5, len(targets)).astype(np.float32))
        return folder


def fake_parquet(texts):
    """`pyarrow` is a build-only package, so its reader is replaced by one that returns the given texts."""
    class Batch:
        def column(self, number):
            return self

        def to_pylist(self):
            return texts

    class ParquetFile:
        def __init__(self, path):
            pass

        def iter_batches(self, columns, batch_size):
            return [Batch()]

    pyarrow, parquet = ModuleType("pyarrow"), ModuleType("pyarrow.parquet")
    parquet.ParquetFile = ParquetFile
    return mock.patch.dict(sys.modules, {"pyarrow": pyarrow, "pyarrow.parquet": parquet})


class MadeUpSources:
    """Everything the scorer needs, read from the made-up files in the order a real build reads its files."""

    def __init__(self, folder):
        language = Language(folder)
        nouns, self.compounds = read_nouns(language.nouns())
        vectors = read_vectors(language.vectors(), nouns)
        add_compound_vectors(vectors, nouns, self.compounds)
        # Targets with a dictionary entry, without one, and compounds.
        self.targets = [*language.words[:TARGETS - 6], *language.compounds[:6]]
        with fake_parquet(language.articles()):
            corpus = count_sentences(["wiki"], vectors, set(self.targets))
            self.definitions, relations, self.categories = read_dictionary(language.dictionary(), vectors)
            self.signals = AssociationSignals(vectors, self.definitions, relations, self.compounds, corpus)
            pages = article_terms(["wiki"], self.signals.words)
        self.articles = ArticleAssociations(pages, self.signals, self.definitions)
        self.glosses = GlossNeighbors(self.definitions, self.signals.indices, language.gloss_vectors(self.definitions))
        self.evidence = SignalEvidence(self.signals, self.articles, self.glosses, self.definitions)
        prepared = language.prepared(self.signals.words)
        cloze = ClozeSource(language.cloze(self.signals.words, self.targets))
        self.channels = Channels(prepared, len(self.signals.words), cloze)
