"""python3 apps/server/word-data/test_fine_scale.py — the 0.1 scale on a small made-up profile and matrix."""

import unittest

import numpy as np

import fine_scale

# The curve and the display levels agree, so half-point cell h covers associations h - 0.25 to h + 0.25 around h / 2
# points, up to 95.5. Both scales then stop at 97.5: the highest step has no upper edge of its own.
PROFILE = {
    "knots": [0.0, 97.5], "steps": [97.5], "broadcast_fraction": 0.25,
    "display_levels": [level / 2 for level in range(196)],
    "display_boundaries": [level / 2 - 0.25 for level in range(1, 196)],
}
FLOOR, CEILING = 0.0, 110.0
TOP = 195  # half points of the highest step


def after(value):
    return float(np.nextafter(np.float32(value), np.float32(np.inf)))


def before(value):
    return float(np.nextafter(np.float32(value), np.float32(-np.inf)))


class FineScale(unittest.TestCase):
    def setUp(self):
        self.lo, self.hi = fine_scale.step_edges(PROFILE, FLOOR, CEILING)

    def tenths(self, half, *associations):
        similarity = np.array(associations, dtype=np.float32)
        return [part.tolist() for part in
                fine_scale.split_steps(np.full(len(associations), half, np.uint8), similarity, self.lo, self.hi)]

    def test_edges_are_where_encode_changes(self):
        for cell in range(1, TOP + 1):
            edge = self.lo[cell]
            self.assertEqual(fine_scale.encode(PROFILE, np.array([before(edge), edge], np.float32)).tolist(),
                             [cell - 1, cell])
        self.assertTrue(np.array_equal(self.hi[:TOP], self.lo[1:TOP + 1]))
        self.assertEqual((self.lo[0], self.hi[TOP]), (FLOOR, CEILING))
        self.assertTrue(np.array_equal(self.lo[TOP + 1:], self.hi[TOP + 1:]), "cells the curve never gives are empty")

    def test_five_equal_parts_of_a_half_point_step(self):
        lo, hi = self.lo[100], self.hi[100]
        middles = [lo + (part + 0.5) * (hi - lo) / 5 for part in range(5)]
        self.assertEqual(self.tenths(100, *middles), [[500, 501, 502, 503, 504], [False] * 5])
        self.assertEqual(self.tenths(100, lo, before(hi)), [[500, 504], [False, False]])

    def test_around_the_guessing_score(self):
        edge, width = self.lo[190], self.hi[190] - self.lo[190]
        similarity = np.array([before(edge), edge, edge + 0.3 * width], np.float32)
        half = fine_scale.encode(PROFILE, similarity)
        self.assertEqual(half.tolist(), [189, 190, 190])
        tenths, _ = fine_scale.split_steps(half, similarity, self.lo, self.hi)
        self.assertEqual(tenths.tolist(), [949, 950, 951])

    def test_highest_step_ends_at_the_largest_association(self):
        lo = self.lo[TOP]
        self.assertEqual(self.tenths(TOP, lo, (lo + CEILING) / 2, CEILING), [[975, 977, 979], [False] * 3])

    def test_exact_cell_is_one_hundred(self):
        self.assertEqual(self.tenths(200, -np.inf), [[1000], [False]])

    def test_a_cell_just_outside_its_step_takes_the_nearest_part(self):
        lo, hi = self.lo[190], self.hi[190]
        self.assertEqual(self.tenths(190, before(lo), hi, after(hi)), [[950, 954, 954], [True] * 3])

    def test_a_small_matrix(self):
        words, answers = ["고무", "고무신", "지우개", "타이어"], ["고무", "타이어"]
        similarity = np.array([[-np.inf, 60.1], [95.4, 10.0], [95.0, 33.3], [94.6, -np.inf]], np.float32)
        half = fine_scale.encode(PROFILE, similarity)
        half[[0, 3], [0, 1]] = 200
        clean = fine_scale.compare(PROFILE, similarity, half, words, answers)
        self.assertEqual((clean["differing"], clean["crossing95"]), (0, []))
        tenths, outside = fine_scale.split_steps(half, similarity, self.lo, self.hi)
        own = half == 200
        self.assertTrue(np.array_equal(tenths[~own] // 5, half[~own]))
        self.assertTrue(np.array_equal(tenths == 1000, own))
        self.assertFalse(outside.any())
        for column in range(2):
            self.assertFalse(fine_scale.falls(tenths[:, column], similarity[:, column], own[:, column]))
        self.assertTrue(fine_scale.falls(tenths[::-1, 0], similarity[:, 0], own[:, 0] | own[::-1, 0]))
        self.assertEqual(fine_scale.order_nearest([3, 2, 1], tenths[:, 0], similarity[:, 0]), [1, 2, 3])
        # 고무신 is above 95.0 but contains 고무; 지우개 at the middle of the step from 95.0 counts.
        self.assertEqual(fine_scale.qualifying_hints(words, answers, tenths), {"고무": ["지우개"], "타이어": []})

        half[3, 0] = 190  # 94.5 in truth
        wrong = fine_scale.compare(PROFILE, similarity, half, words, answers)
        self.assertEqual((wrong["differing"], wrong["largestStep"]), (1, 0.5))
        self.assertEqual(wrong["crossing95"], [{"hint": "타이어", "answer": "고무", "base": 95.0, "encoded": 94.5}])
        self.assertFalse(fine_scale.trusted(wrong), "one cell in eight is another association")

    def test_trust_limits(self):
        for differing, largest, trusted in ((10, 0.5, True), (11, 0.5, False), (1, 1.0, False)):
            self.assertEqual(fine_scale.trusted({"cells": 1_000_000, "differing": differing, "largestStep": largest}), trusted)


if __name__ == "__main__":
    unittest.main()
