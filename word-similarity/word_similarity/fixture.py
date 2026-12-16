"""A made-up language of 384 words, small enough to score in a second and free of any download.

`made_up_sources(folder)` writes the language's source files to a folder in the formats the library reads: nouns,
vectors, a dictionary, sentence postings, link graphs and a masked-word table. It then reads them back as a real
build does. Only the two build-only packages are stood in for: the article texts and the sentence encoder's vectors
are handed over directly. The words mean nothing and their scores say nothing about Korean. They show how the
library is used, and whether a code change moved a score.

`made_up_sources_with_added(folder)` reads the language twice, with and without hint words added after the 384.
"""

import csv
import json
import shutil
import sqlite3
import sys
import zlib
from pathlib import Path
from types import ModuleType
from unittest import mock
from zipfile import ZipFile

import numpy as np
from scipy import sparse

from . import scorer
from .directional import GRAPHS, UNSCORED, Channels, ClozeSource, Postings
from .signals import DIRECT_RELATIONS
from .vocabulary import read_vocabulary

# With this seed no similarity lies within 3e-7 of a rounding boundary of the shipped profile, so another NumPy or
# processor gives equal bytes.
SEED = 2
TOPICS = 20
WORDS = 360
COMPOUNDS = 24
WITHOUT_VECTOR = 8
TARGETS = 24
ADDED = 24  # hint words with every kind of evidence; one more has a vector alone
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

    def targets(self):
        """Targets with a dictionary entry, without one, and compounds."""
        return [*self.words[:TARGETS - 6], *self.compounds[:6]]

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
        return [path]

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
        return path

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


def made_up_sources(folder):
    """Write the made-up files to `folder` and read them in the order a real build reads its files. The folder has
    to stay while the sources are in use, because the masked-word table is read from it on demand."""
    language = Language(folder)
    noun_files, vector_file = language.nouns(), language.vectors()
    vectors, compounds = read_vocabulary(vector_file, noun_files)
    targets = language.targets()
    texts, dictionary = language.articles(), language.dictionary()
    encode_glosses = lambda definitions, *_: language.gloss_vectors(definitions)
    with fake_parquet(texts), mock.patch.object(scorer, "encode_glosses", encode_glosses):
        sources = scorer.read_sources(vectors, compounds, targets, dictionary, ["articles"], None, None)
    prepared = language.prepared(sources.words)
    sources.channels = Channels(prepared, len(sources.words), ClozeSource(language.cloze(sources.words, targets)))
    return sources


class AddedWords:
    """Hint words added after the reference words, and the files that mention them. The numbers are drawn apart from
    the language's own, so the language stays as it is.

    Added word k is tied to target k (modulo the plain targets) by every kind of evidence. The last one has the vector
    of added word 0 and nothing else."""

    def __init__(self, language, targets):
        self.language, self.random = language, np.random.RandomState(SEED + 1)
        words = language.words
        self.tied = [targets[number % (TARGETS - 6)] for number in range(ADDED)]
        # A target with the ending 의 or 을, which is also how a text writes the target itself, then compounds.
        self.parts = {words[40 + number] + self.tied[number]: {words[40 + number], self.tied[number]}
                      for number in range(6, ADDED)}
        self.words = [*(word + "의을"[number % 2] for number, word in enumerate(self.tied[:6])), *self.parts]
        self.bare = words[30] + words[70]

    def some(self, count):
        return [self.language.words[number] for number in self.random.choice(WORDS, count, replace=False)]

    def vectors(self, vectors):
        found = {word: unit(vectors[target] + 0.1 * self.random.standard_normal(24).astype(np.float32))
                 for word, target in zip(self.words, self.tied)}
        return found | {self.bare: found[self.words[0]]}

    def articles(self):
        """Texts in which an added word stands beside its target, long ones, and one with added words alone."""
        texts = []
        for number, (word, target) in enumerate(zip(self.words, self.tied)):
            for _ in range(14):
                one, two, three = self.some(3)
                texts.append(f"{one}은 {word}을 {target}에서. {word} {self.words[number - 1]}. {two} {three}의 {word}")
        texts += [" ".join(self.some(50) + self.words) for _ in range(20)]
        return [*texts, " ".join(self.words[6:])]

    def define(self, dictionary):
        """Entries for the added words, and further ones for reference words that name them. The file is read before
        the language's own entries, so the two kinds of words come mixed."""
        feat = lambda **values: [{"att": key, "val": value} for key, value in values.items()]
        entry = lambda word, definition, other: {
            "Lemma": {"feat": feat(writtenForm=word)}, "feat": feat(partOfSpeech="명사", semanticCategory="갈래"),
            "Sense": {"feat": feat(definition=definition),
                      "SenseRelation": {"feat": feat(type="유의어", lemma=other)}}}
        entries = []
        for number, (word, target) in enumerate(zip(self.words, self.tied)):
            one, two, three = self.some(3)
            entries.append(entry(word, f"{one}의 {target}을 쓰는 {self.words[number - 1]} {two}", target))
            entries.append(entry(target, f"{one} {word}을 쓰는 {two}의 {self.words[number - 1]}을 {three} {word}", word))
            entries.append(entry(self.some(1)[0], f"{target}을 넣어 {word}을 달아 {one}로 만든 {two}", word))
        with ZipFile(dictionary, "a") as archive:
            lexicon = {"LexicalResource": {"Lexicon": {"LexicalEntry": entries}}}
            archive.writestr("added.json", json.dumps(lexicon, ensure_ascii=False))

    def encode(self, definitions, *_):
        """Stands in for the sentence encoder. As in the real one, the texts beside a text move its vector a little."""
        numbers = lambda text: np.random.RandomState(zlib.crc32(text.encode())).standard_normal(384)  # the real size
        texts = sorted({text for senses in definitions.values() for text in senses})
        shared = 3 * numbers("") + 0.01 * numbers("".join(texts))
        return {text: unit(shared + numbers(text.split()[0]) + 0.5 * numbers(text)) for text in texts}

    def prepared(self, folder, targets):
        """The language's prepared files with the added words behind its own. The graphs also hold links that must not
        count: from reference words to added ones, and among the added ones."""
        size = len(self.language.words) + len(self.language.compounds)
        whole, rows = self.language.folder / "prepared-added", size + ADDED + 1
        shutil.copytree(folder, whole)
        postings = Postings.read(folder, size)
        for number in range(ADDED + 1):
            docs = np.zeros(0, int)
            if number < ADDED:
                index = targets.index(self.tied[number])
                own = postings.sentences[postings.starts[index]:postings.starts[index + 1]]
                # Sentences of the target, of other reference words, and some that hold no reference word.
                docs = np.unique(np.r_[own[::2], self.random.choice(postings.sentences, 9),
                                       1500 * TOPICS + 5 + self.random.randint(0, 900, 60)])
            blob = zlib.compress(np.diff(docs, prepend=0).astype("<u4").tobytes())
            with sqlite3.connect(whole / f"evidence-{(size + number) % 4}.sqlite") as db:
                db.execute("INSERT INTO words VALUES(?,?,?)", (size + number, len(docs), blob))
        for name in GRAPHS:
            path = whole / "graphs" / f"{name}.npz"
            graph = np.zeros((rows, rows), np.float32)
            graph[:size, :size] = sparse.load_npz(path).toarray()
            graph[:, size:] = 3 * (self.random.random_sample((rows, ADDED + 1)) < 0.1)
            graph[size:-1, :size] = self.random.random_sample((ADDED, size)) < 0.1
            graph[np.arange(size, rows - 1), [targets.index(target) for target in self.tied]] = 4
            graph[-1] = 0
            sparse.save_npz(path, sparse.csr_matrix(graph))
        return whole

    def cloze(self, folder, targets):
        whole = self.language.folder / "cloze-added"
        shutil.copytree(folder, whole)
        values = self.random.normal(-5, 2.6, (len(targets), ADDED + 1))
        values[[targets.index(target) for target in self.tied], np.arange(ADDED)] = -0.5
        values[:, -1] = UNSCORED
        np.save(whole / "cloze-lp.npy", np.c_[np.load(folder / "cloze-lp.npy"), values.astype(np.float16)])
        return whole


def made_up_sources_with_added(folder):
    """The language read from the same dictionary and texts twice: (sources over its 384 words, sources over these
    and the `AddedWords` after them). Both texts and dictionary mention the added words."""
    language = Language(folder)
    noun_files, vector_file = language.nouns(), language.vectors()
    vectors, compounds = read_vocabulary(vector_file, noun_files)
    targets, dictionary = language.targets(), language.dictionary()
    added = AddedWords(language, targets)
    texts = language.articles() + added.articles()
    added.define(dictionary)

    def read(vectors, compounds, prepared, cloze, reference=None):
        with fake_parquet(texts), mock.patch.object(scorer, "encode_glosses", added.encode):
            sources = scorer.read_sources(vectors, compounds, targets, dictionary, ["articles"], None, None,
                                          reference=reference)
        sources.channels = Channels(prepared, len(vectors), ClozeSource(cloze), reference=reference)
        return sources

    prepared, cloze = language.prepared(list(vectors)), language.cloze(list(vectors), targets)
    return (read(vectors, compounds, prepared, cloze),
            read(vectors | added.vectors(vectors), compounds | added.parts, added.prepared(prepared, targets),
                 added.cloze(cloze, targets), len(vectors)))
