"""Checks of the offline comparison that need no real source file, model or GPU. Every word here is invented."""

import tempfile
import unittest
from pathlib import Path

import numpy as np

from word_similarity import PROFILE, load_profile

from . import association_trial as trial

SYLLABLES = "가나다라마바사아자차"
WORDS = [a + b for a in SYLLABLES for b in SYLLABLES]


def pilot_row(hint, target, gemma, deepseek, split="train"):
    return {"hint": hint, "target": target, "gemma": str(gemma), "deepseek": str(deepseek), "split": split}


class Exclusion(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        folder = Path(folder.name)
        (folder / "cases.tsv").write_text(
            "set\tgroup\ttarget\thint\tother\n"
            f"independent\tdirect\t{WORDS[0]}\t{WORDS[1]}\t{WORDS[2]}\n"
            f"public\t\t{WORDS[3]}\t{WORDS[4]}\t\n", encoding="utf-8")
        (folder / "orderings.tsv").write_text(f"answer\tcloser\tfarther\n{WORDS[5]}\t{WORDS[6]}\t{WORDS[7]}\n",
                                              encoding="utf-8")
        (folder / "broadcast.tsv").write_text(f"answer\thint\tpercent\n{WORDS[8]}\t{WORDS[9]}\t50\n", encoding="utf-8")
        self.reserved = trial.read_reserved(folder / "cases.tsv", folder / "orderings.tsv", [folder / "broadcast.tsv"])

    def test_reserved_targets_and_both_directions_of_reserved_pairs_are_removed(self):
        free = pilot_row(WORDS[20], WORDS[21], 90, 90)
        rows = [
            free,
            pilot_row(WORDS[20], WORDS[0], 90, 90),  # a frozen target
            pilot_row(WORDS[0], WORDS[1], 90, 90),  # a frozen pair reversed
            pilot_row(WORDS[0], WORDS[30], 90, 90),  # a frozen target as a hint
            pilot_row(WORDS[20], WORDS[3], 90, 90),  # a public target
            pilot_row(WORDS[5], WORDS[6], 90, 90),  # an ordering pair reversed
            pilot_row(WORDS[20], WORDS[8], 90, 90),  # a broadcast target
            pilot_row(WORDS[22], WORDS[23], 90, 90, "test"),  # the pilot's test split is for reporting only
        ]
        self.assertEqual(trial.eligible(rows, self.reserved, set(WORDS)), [free])

    def test_an_unsupported_word_is_left_out(self):
        rows = [pilot_row("없는말", WORDS[20], 90, 90)]
        self.assertEqual(trial.eligible(rows, self.reserved, set(WORDS)), [])

    def test_a_split_with_a_reserved_or_shared_row_is_refused(self):
        clean = {"fit": {WORDS[20]: [(WORDS[21], 90, 90)]}, "dev": {WORDS[22]: [(WORDS[23], 90, 90)]}, "reverse": {}}
        trial.check_split(clean, self.reserved)
        for fit, message in (
                ({WORDS[0]: [(WORDS[21], 90, 90)]}, "reserved target"),
                ({WORDS[1]: [(WORDS[0], 90, 90)]}, "is reserved"),
                ({WORDS[23]: [(WORDS[22], 90, 90)]}, "both fitting and development"),
                ({WORDS[22]: [(WORDS[24], 90, 90)]}, "targets in both")):
            with self.assertRaisesRegex(ValueError, message):
                trial.check_split({**clean, "fit": fit}, self.reserved)


class Split(unittest.TestCase):
    def setUp(self):
        rng = np.random.default_rng(1)
        self.rows = [pilot_row(WORDS[h], WORDS[t], rng.integers(100), rng.integers(100))
                     for t in range(40) for h in rng.choice(100, 8, replace=False) if h != t]
        self.answers = set(WORDS[:20])
        self.strata = {WORDS[t]: (t < 20, t % 2) for t in range(40)}

    def draw(self, seed=3):
        return trial.make_split(self.rows, self.answers, self.strata, seed=seed, sizes=(10, 20, 5), controls=3)

    def test_the_same_seed_gives_the_same_split_and_another_seed_does_not(self):
        self.assertEqual(self.draw(), self.draw())
        self.assertNotEqual(self.draw()["dev"], self.draw(4)["dev"])

    def test_development_answers_are_whole_targets_that_are_never_fitted(self):
        split = self.draw()
        self.assertLessEqual(set(split["dev"]), self.answers)
        self.assertEqual(len(split["dev"]), 10)
        self.assertFalse(set(split["fit"]) & (set(split["dev"]) | set(split["reverse"])))
        trial.check_split(split, {"targets": set(), "pairs": set(), "sealed": set()})
        for target, controls in split["controls"].items():
            self.assertFalse(set(controls) & {hint for hint, *_ in split["dev"][target]})


class Weights(unittest.TestCase):
    """Made-up evidence in which the direct channel alone agrees with the teachers."""

    def setUp(self):
        rng = np.random.default_rng(7)
        self.direct = trial.FEATURES.index("in-direct")
        self.data, self.items, self.split = [], {}, {"dev": {}, "reverse": {}}
        for t in range(30):
            quality = rng.random(12)
            word = rng.random((12, 5)).astype(np.float32)
            sense = rng.random((2, 12, 4)).astype(np.float32)
            channels = rng.random((12, 8)).astype(np.float32)
            channels[:, 5] = quality
            rows = [(WORDS[k], 100 * q, 100 * q) for k, q in enumerate(quality)]
            self.data.append((word, sense, channels, trial.preferences(rows)))
        self.start = trial.shared_weights(load_profile(PROFILE), trial.ASSOCIATION_CHANNELS)

    def fit(self, allowed):
        return trial.fit_ranking(self.data, self.start, allowed, ridge=0.001)

    def test_weights_are_not_negative_total_one_and_repeat(self):
        weights = self.fit(trial.FEATURES)
        self.assertGreaterEqual(weights.min(), 0)
        self.assertAlmostEqual(weights.sum(), 1)
        self.assertEqual(int(weights.argmax()), self.direct)
        np.testing.assert_array_equal(weights, self.fit(trial.FEATURES))

    def test_an_ablated_channel_gets_no_weight(self):
        allowed = tuple(n for n in trial.FEATURES if n not in trial.DIRECT)
        weights = self.fit(allowed)
        for name in trial.DIRECT:
            self.assertEqual(weights[trial.FEATURES.index(name)], 0)
        self.assertAlmostEqual(weights.sum(), 1)

    def test_shared_weights_use_no_labels_and_total_one(self):
        shipped = load_profile(PROFILE)
        weights = trial.shared_weights(shipped, trial.INDIRECT)
        self.assertAlmostEqual(weights.sum(), 1)
        self.assertEqual(weights[self.direct], 0)
        self.assertGreater(weights[trial.FEATURES.index("in-bridge")], 0)


class Export(unittest.TestCase):
    def setUp(self):
        self.shipped = load_profile(PROFILE)
        table = trial.quantile_table(np.r_[np.zeros(999), np.linspace(0.1, 1, 101)]).tolist()
        self.tables = {**self.shipped["channel_tables"], **{n: table for n in trial.ASSOCIATION_CHANNELS}}
        self.weights = trial.shared_weights(self.shipped, trial.ASSOCIATION_CHANNELS)

    def export(self, weights):
        return trial.export_profile(self.shipped, weights, self.tables, "trial", {})

    def test_the_curve_and_the_shipped_tables_are_kept(self):
        before = load_profile(PROFILE)
        profile = self.export(self.weights)
        for name in (*trial.CURVE_FIELDS, "base_tables"):
            self.assertEqual(profile[name], before[name], name)
        self.assertEqual(self.shipped, before)  # the shipped profile is not changed

    def test_disallowed_weights_are_refused(self):
        negative = self.weights.copy()
        negative[0], negative[1] = -negative[0], negative[1] + 2 * negative[0]
        for weights in (negative, self.weights / 2, self.weights[:-1]):
            with self.assertRaises(ValueError):
                self.export(weights)

    def test_a_channel_without_weight_is_not_named(self):
        profile = self.export(trial.profile_weights(self.shipped))
        self.assertEqual(set(profile["channel_weights"]), set(self.shipped["channel_weights"]))

    def test_no_evidence_stays_at_depth_zero(self):
        table = self.tables["in-direct"]
        self.assertEqual(table[0], 0)
        self.assertGreater(table[1], 0)

    def test_a_scored_hint_takes_the_common_curve(self):
        rng = np.random.default_rng(2)
        item = {"word": rng.random((6, 5)).astype(np.float32), "sense": rng.random((2, 6, 4)).astype(np.float32),
                "channels": rng.random((6, 8)).astype(np.float32)}
        profile = self.export(self.weights)
        scores, similarity = trial.scored(profile, item)
        more = {**item, "channels": np.minimum(1, item["channels"] + 0.2).astype(np.float32)}
        higher, higher_similarity = trial.scored(profile, more)
        self.assertTrue(np.all(higher_similarity >= similarity))
        self.assertTrue(np.all(higher >= scores))


class Figures(unittest.TestCase):
    def test_preferences_need_both_teachers(self):
        rows = [("가", 90, 90), ("나", 50, 50), ("다", 95, 40)]
        self.assertEqual(trial.preferences(rows).tolist(), [[0, 1]])

    def test_a_tie_counts_half(self):
        self.assertEqual(trial.target_agreement(np.array([10, 10, 5], np.uint8), np.array([[0, 1], [0, 2]])), 0.75)


if __name__ == "__main__":
    unittest.main()
