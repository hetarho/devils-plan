"""The curve of the shipped profile, and the refusal of a profile that cannot give a sound score."""

import copy
import json
import tempfile
import unittest
from pathlib import Path

import numpy as np

from word_similarity import PROFILE, load_profile
from word_similarity.scorer import encode


class Curve(unittest.TestCase):
    def test_the_whole_curve_never_falls_and_stays_below_100(self):
        sweep = encode(load_profile(PROFILE), np.linspace(-0.2, 3, 4001)).astype(int)
        self.assertLessEqual(sweep.max(), 199)
        self.assertTrue(np.all(np.diff(sweep) >= 0))

    def test_half_points_round_up(self):
        # 75% of the display level 190 plus 25% of the curve: x.5 half points round up, below x.5 down.
        ties = dict(steps=[100], knots=[0, 1], display_boundaries=[0.5], display_levels=[0.0, 95.0], broadcast_fraction=0.25)
        self.assertEqual(list(encode(ties, np.array([0.9, 0.92, 0.88, 0.89]))), [188, 189, 187, 187])


class Refusal(unittest.TestCase):
    def setUp(self):
        self.profile = json.loads(PROFILE.read_text(encoding="utf-8"))
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name, "other.json")

    def refuse(self, reason, text):
        self.path.write_text(text, encoding="utf-8")
        with self.assertRaisesRegex(ValueError, f"other.json: .*{reason}"):
            load_profile(self.path)

    def test_a_changed_copy_is_accepted(self):
        self.profile["broadcast_fraction"] = 0.5
        self.path.write_text(json.dumps(self.profile), encoding="utf-8")
        self.assertEqual(load_profile(self.path)["broadcast_fraction"], 0.5)

    def test_a_missing_file_is_refused(self):
        with self.assertRaises(FileNotFoundError):
            load_profile(self.path)

    def test_text_that_is_not_a_profile_is_refused(self):
        self.refuse("Expecting value", "weights: 1")
        self.refuse("missing curve", "{}")
        self.refuse("missing curve", "[]")

    def test_a_broken_rule_is_named(self):
        def drop(profile):
            del profile["knots"]

        def swap(values):
            values[0], values[-1] = values[-1], values[0]

        cases = [
            ("missing knots", drop),
            ("unsupported curve", lambda p: p.update(curve="straight")),
            ("one weight and one table for each signal", lambda p: p["base_weights"].pop()),
            ("one weight and one table for each signal", lambda p: p["base_signal_names"].reverse()),
            ("name the same channels", lambda p: p["channel_tables"].pop("in-walk2")),
            ("name the same channels", lambda p: (p["channel_tables"].update(new=[0]), p["channel_weights"].update(new=0))),
            ("lists of numbers", lambda p: p["knots"].__setitem__(0, None)),
            ("could not convert", lambda p: p["knots"].__setitem__(0, "low")),
            ("51 values that do not fall", lambda p: p["base_tables"][0].pop()),
            ("51 values that do not fall", lambda p: swap(p["channel_tables"]["in-walk2"])),
            ("total one", lambda p: p["base_weights"].__setitem__(0, 0.9)),
            ("non-negative", lambda p: p["steps"].__setitem__(0, -1)),
            ("one knot more than steps", lambda p: p["knots"].pop()),
            ("one level more than boundaries", lambda p: p["display_levels"].pop()),
            ("one level more than boundaries", lambda p: swap(p["display_boundaries"])),
            ("between 0 and 99.5", lambda p: p["display_levels"].__setitem__(-1, 100)),
            ("broadcast_fraction", lambda p: p.update(broadcast_fraction=1.1)),
        ]
        for reason, damage in cases:
            with self.subTest(reason):
                profile = copy.deepcopy(self.profile)
                damage(profile)
                self.refuse(reason, json.dumps(profile))


if __name__ == "__main__":
    unittest.main()
