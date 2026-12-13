"""The profile's curve, the direction of the channels and the masked-word reader, on small made-up numbers."""

import unittest

import numpy as np

from word_similarity.directional import (NEUTRAL_SHARE, UNSCORED, KlueCloze, Postings, cloze_value, encode,
                                         load_model, similarity)


class Curve(unittest.TestCase):
    def setUp(self):
        self.model = load_model()
        # No evidence: no sentences, no links, and a response the template cannot score.
        self.nothing = {name: np.full(8, UNSCORED if name.startswith("cloze") else 0, np.float32)
                        for name in self.model["channel_weights"]}
        self.base = np.linspace(0, 0.6, 8)

    def test_scores_rise_with_the_similarity_and_with_evidence(self):
        plain = encode(self.model, similarity(self.model, self.base, self.nothing))
        self.assertTrue(np.all(np.diff(plain.astype(int)) >= 0))
        shared = dict(self.nothing, **{"in-cond0.5k5": np.full(8, 0.5, np.float32)})
        boosted = encode(self.model, similarity(self.model, self.base, shared))
        self.assertTrue(np.all(boosted >= plain) and np.any(boosted > plain))

    def test_no_evidence_scores_the_floor(self):
        self.assertLessEqual(encode(self.model, similarity(self.model, np.zeros(8), self.nothing)).max(), 2)

    def test_the_whole_curve_never_falls_and_stays_below_100(self):
        sweep = encode(self.model, np.linspace(-0.2, 3, 4001)).astype(int)
        self.assertLessEqual(sweep.max(), 199)
        self.assertTrue(np.all(np.diff(sweep) >= 0))

    def test_half_points_round_up(self):
        # 75% of the display level 190 plus 25% of the curve: x.5 half points round up, below x.5 down.
        ties = dict(steps=[100], knots=[0, 1], display_boundaries=[0.5], display_levels=[0.0, 95.0], broadcast_fraction=0.25)
        self.assertEqual(list(encode(ties, np.array([0.9, 0.92, 0.88, 0.89]))), [188, 189, 187, 187])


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
