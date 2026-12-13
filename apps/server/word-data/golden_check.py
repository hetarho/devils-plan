#!/usr/bin/env python3
"""Prove that a code change moved no score byte, without any download.

A small made-up language goes through the real scoring path: nouns, vectors, a dictionary, articles, sentence
postings, link graphs and a masked-word table become the nine meaning signals, the closest dictionary sense, the
five directional channels, the similarity and the half-point bytes. SHA-256 digests of the results are compared
with `golden.json`. The words mean nothing; only the sameness of the numbers matters.

    python3 golden_check.py                  # compare with golden.json; exits 1 on a difference
    python3 golden_check.py --selftest       # altered copies of the profile must all be caught
    python3 golden_check.py --profile FILE   # score with another profile
    python3 golden_check.py --write          # record new digests, only when a score change is intended

Needs NumPy and SciPy. The digests cover bytes and ranked lists, never raw similarities, whose last digits
differ between NumPy builds.
"""

import argparse
import copy
import csv
import hashlib
import json
import sqlite3
import sys
import tempfile
import zlib
from pathlib import Path
from types import ModuleType
from unittest import mock
from zipfile import ZipFile

import numpy as np
import scipy
from scipy import sparse

import articles
import bot_clues
import broadcast
import build
import directional
import glosses
import signals

GOLDEN = Path(__file__).with_name("golden.json")
# With this seed no similarity lies within 3e-7 of a rounding boundary, so another NumPy or processor gives equal bytes.
SEED = 2
TOPICS = 20
WORDS = 360
COMPOUNDS = 24
WITHOUT_VECTOR = 8
TARGETS = 24
NEAREST = 50
ENDINGS = ("은", "을", "의", "에서", "으로", "이다", "")
# A similarity is at most 1. The grid is fixed, so it cannot move along with a boundary of the profile.
GRID = np.linspace(-0.1, 1.1, 1_200_001)


# --- the made-up language -----------------------------------------------------------------------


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
    """The source files of the made-up language, written to a folder in the formats the build reads."""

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
        kinds = list(signals.DIRECT_RELATIONS)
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
        for name in directional.GRAPHS:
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


# --- the scoring path ---------------------------------------------------------------------------


def encode_sweep(profile):
    """The byte of every similarity on the grid, and of the numbers closest to each display boundary, where the
    rounding of the similarity to 32 bits shows."""
    bounds = np.asarray(profile["display_boundaries"])
    spacing = np.spacing(bounds.astype(np.float32)).astype(float)
    return directional.encode(profile, np.concatenate([GRID, *(bounds + step * spacing for step in np.arange(-1, 1.1, 0.25))]))


class Fixture:
    """Everything the scorer needs, read from the made-up files in the order build.py reads the real ones."""

    def __init__(self, folder):
        language = Language(folder)
        nouns, compounds = build.read_nouns(language.nouns())
        vectors = build.read_vectors(language.vectors(), nouns)
        build.add_compound_vectors(vectors, nouns, compounds)
        # Targets with a dictionary entry, without one, and compounds.
        self.targets = [*language.words[:TARGETS - 6], *language.compounds[:6]]
        with fake_parquet(language.articles()):
            corpus = signals.count_sentences(["wiki"], vectors, set(self.targets))
            definitions, relations, categories = signals.read_dictionary(language.dictionary(), vectors)
            self.signals = signals.AssociationSignals(vectors, definitions, relations, compounds, corpus)
            pages = articles.article_terms(["wiki"], self.signals.words)
        article = articles.ArticleAssociations(pages, self.signals, definitions)
        gloss = glosses.GlossNeighbors(definitions, self.signals.indices, language.gloss_vectors(definitions))
        self.evidence = broadcast.BroadcastEvidence(self.signals, article, gloss, definitions)
        prepared = language.prepared(self.signals.words)
        self.channels = directional.Channels(
            prepared, cloze=directional.ClozeSource(language.cloze(self.signals.words, self.targets)),
            size=len(self.signals.words))
        groups = [self.targets[start:start + 6] for start in range(0, TARGETS, 6)]
        self.clues = bot_clues.BotClues(self.signals, article, gloss, definitions, categories, compounds, groups)

    def score(self, profile):
        """The digests of one profile: the score bytes, the closest words and the presenters' hints."""
        lookup, matrix = directional.build_columns(
            profile, self.targets, self.signals.indices, self.evidence.for_answer, self.channels.rows,
            lambda target, scores, evidence: self.clues.for_answer(target, scores, evidence, [7, 30]), NEAREST)
        return {"scores": digest(matrix), "nearest": digest([entry["nearest"] for entry in lookup.values()]),
                "presenterHints": digest([entry["botHints"] for entry in lookup.values()]),
                "encodeSweep": digest(encode_sweep(profile))}

    def fit(self):
        """The bytes a model fitted to made-up clues gives those clues, so the fitting code is pinned too. Only
        the clues are read: a least-squares solution differs between SciPy versions in its fifth digit."""
        words, clues = self.signals.words, []
        for number, target in enumerate(self.targets[:8]):
            related = [(target, words[number + TOPICS * step], percent) for step, percent in ((1, 97), (2, 88), (3, 74))]
            others = [(target, words[number + step], percent) for step, percent in ((1, 41), (2, 22), (3, 9))]
            clues += related + others
        sample = [self.evidence.for_answer(target) for target in self.targets]
        samples = broadcast.collect_samples(self.evidence, clues)
        model, held_out, _ = broadcast.evaluate(broadcast.global_scale(sample), sample, samples)
        held_out = np.floor(2 * held_out + 0.5).astype(np.uint8)
        return {"fittedClues": digest(np.r_[held_out, model.score(samples.evidence)])}


def digest(value):
    """SHA-256 of an array of bytes or of nested lists of vocabulary indices."""
    if isinstance(value, np.ndarray):
        assert value.dtype == np.uint8
        return hashlib.sha256(value.tobytes()).hexdigest()
    return hashlib.sha256(json.dumps(value).encode()).hexdigest()


def differences(got, want):
    return [name for name in sorted({*got, *want}) if got.get(name) != want.get(name)]


def altered_profiles(profile):
    """(what changed, copy of the profile) for one weight, one table value and one display boundary."""
    for what in ("weight", "table value", "display boundary"):
        changed = copy.deepcopy(profile)
        if what == "weight":  # the weights must total one, so the next weight gives what this one takes
            changed["base_weights"][0] += 0.001
            changed["base_weights"][1] -= 0.001
        elif what == "table value":
            table = changed["channel_tables"]["in-cond0.5k5"]
            table[30] = (table[30] + table[31]) / 2
        else:
            changed["display_boundaries"][100] += 0.00001
        yield what, changed


def selftest(fixture, profile, golden, folder):
    missed = []
    for what, changed in altered_profiles(profile):
        path = Path(folder) / "altered-profile.json"
        path.write_text(json.dumps(changed), encoding="utf-8")
        found = differences(fixture.score(directional.load_model(path)), golden)
        print(f"altered {what}: {'caught in ' + ', '.join(found) if found else 'NOT CAUGHT'}")
        missed += [] if found else [what]
    return missed


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--profile", type=Path, default=directional.MODEL, help="coefficient profile to score with")
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--selftest", action="store_true", help="also check that altered profiles are caught")
    group.add_argument("--write", action="store_true", help="record the digests as golden.json")
    args = parser.parse_args(argv)
    print(f"NumPy {np.__version__}, SciPy {scipy.__version__}")
    with tempfile.TemporaryDirectory() as folder:
        fixture, profile = Fixture(folder), directional.load_model(args.profile)
        levels = np.unique(encode_sweep(profile))
        skipped = levels[-1] - levels[0] + 1 - len(levels)
        print(f"encode sweep: {levels[0] / 2}% to {levels[-1] / 2}%, {len(levels)} half-point levels, {skipped} skipped")
        fitted = fixture.fit()
        got = fixture.score(profile) | fitted
        if args.write:
            GOLDEN.write_text(json.dumps(got, indent=1) + "\n", encoding="utf-8")
            print(f"wrote {GOLDEN.name}")
            return 0
        golden = json.loads(GOLDEN.read_text(encoding="utf-8"))
        wrong = differences(got, golden)
        if wrong:
            print(f"DIFFERENT from {GOLDEN.name}: {', '.join(wrong)}")
            return 1
        print(f"same as {GOLDEN.name}: {', '.join(got)}")
        if args.selftest:
            scored = {name: value for name, value in golden.items() if name not in fitted}
            return 1 if selftest(fixture, profile, scored, folder) else 0
    return 0


if __name__ == "__main__":
    sys.exit(main())
