"""The sentence index, the direction of the channels and the masked-word reader, on small made-up numbers."""

import unittest

import numpy as np

from word_similarity.directional import NEUTRAL_SHARE, UNSCORED, KlueCloze, Postings, cloze_value


def scan_shared(pieces, index):
    """The method the sentence index replaced: mark the word's sentences, then walk the whole list of every word."""
    marked = set(pieces[index])
    return [sum(sentence in marked for sentence in piece) for piece in pieces]


class SentenceIndex(unittest.TestCase):
    def test_counts_equal_a_scan_of_every_list(self):
        for seed in range(20):
            random = np.random.default_rng(seed)
            words, sentences = random.integers(2, 60), random.integers(5, 400)
            pieces = [np.flatnonzero(random.random(sentences) < random.random() ** 3) for _ in range(words)]
            without, last = random.choice(words, 2, replace=False)
            pieces[without] = pieces[without][:0]  # a word that no sentence holds
            pieces[last] = np.union1d(pieces[last], [sentences - 1])  # the last sentence of the corpus
            postings = Postings(pieces)
            self.assertEqual(postings.total, len(set().union(*map(set, pieces))))
            for index in range(words):
                self.assertEqual(postings.shared(index).tolist(), scan_shared(pieces, index), (seed, index))
            self.assertFalse(postings.shared(without).any())
            self.assertGreater(postings.shared(last)[last], 0)

    def test_the_last_sentence_counts_for_the_last_word_too(self):
        postings = Postings([[0, 7], [], [3], [7]])
        self.assertEqual(postings.shared(3).tolist(), [1, 0, 0, 1])
        self.assertEqual(postings.shared(1).tolist(), [0, 0, 0, 0])

    def test_a_repeated_or_unordered_sentence_is_refused(self):
        for piece in ([1, 1, 2], [2, 1]):
            with self.assertRaisesRegex(ValueError, "sentences of word 1 must rise"):
                Postings([[0, 1], piece, [2]])


class Direction(unittest.TestCase):
    def test_shared_sentences_divide_by_the_hints_own_sentences(self):
        postings = Postings([range(10), [0, 1, 2], [20, 21]])
        self.assertEqual(postings.total, 12)
        hint_is_large, hint_is_small = postings.condition(1)[0], postings.condition(0)[1]
        self.assertAlmostEqual(hint_is_large, 3 / 12 * (3 / 12) ** -0.5 * 3 / 8, places=6)
        self.assertAlmostEqual(hint_is_small, 3 / 5 * (10 / 12) ** -0.5 * 3 / 8, places=6)
        self.assertEqual(postings.condition(1)[2], 0)


class Tokens:
    """A tokenizer that gives each character its own token."""

    cls_token_id, sep_token_id, mask_token_id, pad_token_id, unk_token_id = 0, 1, 2, 3, 4

    def __call__(self, text, add_special_tokens=False):
        if isinstance(text, list):
            return {"input_ids": [self(t)["input_ids"] for t in text]}
        return {"input_ids": [10 + ord(ch) % 50 for ch in text]}


class MaskedWord(unittest.TestCase):
    def test_tokens_average_and_half_the_neutral_value_is_subtracted(self):
        got = cloze_value([[-2.0, -4.0], [-1.0, -1.0]], -6.0)
        np.testing.assert_allclose(got, [-3.0 + 3.0, -1.0 + 3.0])
        self.assertEqual(got.dtype, np.float32)

    def test_a_row_fills_the_template_and_reads_every_hint_against_the_neutral_cue(self):
        seen = []
        value = lambda cue: -2.0 - cue[0] % 7  # a log probability that depends on the cue's first token

        def predict(rows, token_ids):
            seen.append(rows)
            return np.array([[value(row[1:2])] * len(token_ids) for row in rows])

        reader = KlueCloze(Tokens(), predict, ["가", "나다"])
        row = reader.row("사과")
        first = seen[0][0]
        # [CLS] 어떤 라는 단어에서 연상되는 단어는 [MASK][MASK] 이다. [SEP]
        self.assertEqual(first, [0, *reader.neutral_cue, *reader.left, 2, 2, *reader.right, 1])
        neutral = value(reader.neutral_cue)
        np.testing.assert_allclose(row, [value(cue) - NEUTRAL_SHARE * neutral for cue in reader.cues], atol=2e-3)

    def test_a_target_without_tokens_is_unscored(self):
        self.assertEqual(list(KlueCloze(Tokens(), None, ["가"]).row("")), [UNSCORED])


if __name__ == "__main__":
    unittest.main()
