"""Hint words added after the reference words: no score among the reference words may move, not even in a last digit."""

import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

import numpy as np
from scipy import sparse

from word_similarity import PROFILE, Channels, Scorer, load_profile, scorer
from word_similarity.articles import ArticleAssociations
from word_similarity.associations import ASSOCIATION_CHANNELS, Lexicon
from word_similarity.directional import CHANNELS, UNSCORED, KlueCloze, Postings
from word_similarity.fixture import ADDED, fake_parquet, made_up_sources_with_added
from word_similarity.glosses import GlossNeighbors
from word_similarity.signals import count_sentences, words_lookup


class AddedHints(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        folder = tempfile.TemporaryDirectory()
        cls.addClassCleanup(folder.cleanup)
        cls.folder = Path(folder.name)
        cls.alone, cls.extended = made_up_sources_with_added(cls.folder)
        cls.size = len(cls.alone.words)
        cls.added = cls.extended.words[cls.size:]
        profile = load_profile(PROFILE)
        cls.before, cls.after = Scorer(profile, cls.alone), Scorer(profile, cls.extended)

    def test_every_reference_cell_keeps_its_exact_similarity_and_score(self):
        self.assertEqual(self.extended.words[:self.size], self.alone.words)
        self.assertEqual((self.extended.reference, self.extended.targets), (self.size, self.alone.targets))
        compared, differing = 0, {}
        for target in self.alone.targets:
            index = self.before.row(target)
            before, after = self.before.column(target), self.after.column(target)
            parts = {"scores": (before.scores, after.scores), "similarity": (before.similarity, after.similarity)}
            for name in ("lexical", "affinity", "word"):
                parts[name] = getattr(before.evidence, name), getattr(after.evidence, name)
            parts["sense"] = before.evidence.sense.swapaxes(0, 1), after.evidence.sense.swapaxes(0, 1)
            rows, more = (sources.channels.rows(target, index) for sources in (self.alone, self.extended))
            parts |= {name: (rows[name], more[name]) for name in CHANNELS}
            for name, (one, two) in parts.items():
                self.assertEqual((len(one), len(two)), (self.size, self.size + ADDED + 1), name)
                differing[name] = differing.get(name, 0) + int(np.sum(one != two[:self.size]))
            compared += self.size
        self.assertEqual(compared, 384 * 24)
        self.assertEqual({name: count for name, count in differing.items() if count}, {})

    def test_the_added_words_bring_every_kind_of_evidence(self):
        self.assertGreaterEqual(ADDED, 20)
        signals, channels = self.extended.signals, self.extended.channels
        rows = np.arange(self.size, self.size + ADDED)
        counted = {name: np.zeros(ADDED, int) for name in CHANNELS}
        for target in self.extended.targets:
            for name, row in channels.rows(target, signals.indices[target]).items():
                counted[name] += row[rows] > (0 if name != "cloze-0.5" else UNSCORED / 2)
        counted |= {"sentences": signals.frequencies[rows], "sentence lists": channels.postings.counts[rows],
                    "articles": self.extended.articles.frequency[rows], "definition": signals.covered[rows],
                    "gloss": self.extended.glosses.covered[rows]}
        for name, found in counted.items():
            self.assertTrue(np.all(found > 0), name)

    def test_evidence_lifts_an_added_word_above_one_with_the_same_vector_alone(self):
        tied, bare, target = self.added[0], self.added[-1], self.extended.targets[0]
        vectors = self.extended.signals.vectors
        np.testing.assert_array_equal(vectors[self.after.row(tied)], vectors[self.after.row(bare)])
        self.assertGreater(self.after.score(tied, target), self.after.score(bare, target) + 10)

    def test_the_reference_rows_are_combined_apart_from_the_added_ones(self):
        # Not every BLAS rounds the last, narrow product by place, so the split itself is checked here.
        with mock.patch.object(scorer, "total_similarity", wraps=scorer.total_similarity) as combined:
            self.after.column(self.extended.targets[0])
        self.assertEqual([len(call.args[1].word) for call in combined.call_args_list], [self.size, ADDED + 1])

    def test_an_added_word_is_refused_as_a_target(self):
        for word in self.added:
            for ask in (self.after.column, lambda word: self.after.score(self.extended.targets[0], word)):
                with self.assertRaisesRegex(LookupError, f"{word} is an added hint word"):
                    ask(word)
        with fake_parquet([]), self.assertRaisesRegex(ValueError, "cannot be targets: 사과나"):
            count_sentences(["articles"], {"사과": 0, "사과나": 1}, ["사과나"], 1)

    def test_parts_that_count_the_reference_words_differently_are_refused(self):
        channels = self.extended.channels
        self.extended.channels = Channels(self.folder / "prepared-added", len(self.extended.words), channels.cloze)
        try:
            with self.assertRaisesRegex(ValueError, "the channels were read with 409 reference words"):
                Scorer(self.after.profile, self.extended)
        finally:
            self.extended.channels = channels
        for reference in (0, 3):
            with self.assertRaisesRegex(ValueError, f"reference is {reference} for a vocabulary of 2 words"):
                Postings([[0], [1]], reference)

    def test_the_optional_association_rows_do_not_move_either(self):
        def channels(sources, folder):
            lexicon = Lexicon(sources.words, sources.definitions, sources.signals.relations)
            return Channels(self.folder / folder, len(sources.words), sources.channels.cloze, lexicon=lexicon,
                            reference=sources.reference)

        before, after = channels(self.alone, "prepared"), channels(self.extended, "prepared-added")
        lifted = dict.fromkeys(ASSOCIATION_CHANNELS, 0)
        for target in self.alone.targets:
            index = self.before.row(target)
            one, two = before.rows(target, index), after.rows(target, index)
            for name in ASSOCIATION_CHANNELS:
                self.assertEqual(one[name].tobytes(), two[name][:self.size].tobytes(), (target, name))
                lifted[name] += np.count_nonzero(two[name][self.size:])
        self.assertTrue(all(lifted.values()), lifted)


class Statistics(unittest.TestCase):
    def test_a_token_keeps_its_reference_word_beside_an_added_one(self):
        lookup = words_lookup({"사과": 0, "버스": 1, "사과나": 2, "버스기사": 3}, 2)
        self.assertEqual([lookup(token) for token in ("사과나", "사과는", "버스기사는", "없는말")],
                         [("사과", "사과나"), ("사과",), ("버스기사",), ()])

    def test_a_sentence_of_added_words_alone_is_counted_nowhere(self):
        words, text = {"사과": 0, "버스": 1, "버스기사": 2}, ["버스기사는 사과를. 버스기사. 버스. 없는말"]
        with fake_parquet(text):
            frequencies, pairs, sentences = count_sentences(["articles"], words, ["사과"], 2)
        self.assertEqual((sentences, frequencies), (2, {"버스기사": 1, "사과": 1, "버스": 1}))
        self.assertEqual(pairs, {"사과": {"버스기사": 1, "사과": 1}})

    def test_the_sentence_rate_counts_sentences_with_a_reference_word(self):
        alone, more = Postings([[0, 1], [1, 4]]), Postings([[0, 1], [1, 4], [1, 2, 3, 9]], 2)
        self.assertEqual((alone.total, more.total), (3, 3))
        self.assertEqual(more.condition(0)[:2].tolist(), alone.condition(0).tolist())
        self.assertAlmostEqual(more.condition(0)[2], 1 / 6 * (2 / 3) ** -0.5 * 1 / 6, places=6)

    def test_a_concept_is_rare_among_the_reference_words(self):
        # 과일 is closer to the target and 나무 rarer. Counting the 1,000 added words would put 과일 first.
        words = ["사과", "과일", "나무", *(f"말{chr(0xAC00 + number)}" for number in range(1000))]
        vectors = np.array([[1, 0], [0.6, 0], [0.2, 0]] + [[0, 0]] * 1000, np.float32)
        pages = sparse.csr_matrix(np.array([[0, 1, number < 10] + [0] * 1000 for number in range(60)], np.float32))
        for size in (3, len(words)):
            signals = SimpleNamespace(words=words[:size], reference=3, vectors=vectors[:size],
                                      indices={word: index for index, word in enumerate(words[:size])})
            definitions = {"사과": ["과일 나무"], "과일": [""], "나무": [""]}
            self.assertEqual(ArticleAssociations(pages[:, :size], signals, definitions).pivots("사과"), [2, 1])

    def test_an_added_peer_does_not_choose_the_intended_sense(self):
        definitions = {"배": ["과일", "탈것"], "감": ["열매"], "배편": ["뱃길"]}
        embeddings = {"과일": [1, 0], "탈것": [0, 1], "열매": [0.6, 0.5], "뱃길": [0, 1]}
        glosses = GlossNeighbors(definitions, {"배": 0, "감": 1, "배편": 2},
                                 {text: np.array(vector, np.float32) for text, vector in embeddings.items()}, 2)
        self.assertEqual(glosses.intended_sense(0, [1, 2], np.zeros(2)), 0)
        self.assertIsNone(glosses.intended_sense(0, [2], np.zeros(2)))

    def test_added_words_fill_masks_in_batches_of_their_own(self):
        class Tokens:
            cls_token_id, sep_token_id, mask_token_id, unk_token_id = 0, 1, 2, 4

            def __call__(self, text, add_special_tokens=False):
                if isinstance(text, list):
                    return {"input_ids": [self(one)["input_ids"] for one in text]}
                return {"input_ids": [10 + ord(letter) % 50 for letter in text]}

        hints = ["가", "나다"] * 150
        for count in (0, 1, 300):
            batches = []

            def predict(rows, token_ids):
                batches.append(len(rows))  # the longest row of a batch moves the value of every other
                return np.full((len(rows), len(token_ids)), -max(map(len, rows)) / 8)

            row = KlueCloze(Tokens(), predict, hints + ["가나다라마"] * count, 300).row("사과")
            self.assertEqual(batches, [1, 256, 44, *{0: [], 1: [1], 300: [256, 44]}[count]])
            self.assertEqual(len(row), 300 + count)
            self.assertEqual(len(set(row[:300])), 1)


if __name__ == "__main__":
    unittest.main()
