"""Reading Korean text: particles, the copula and the links between a word and the definitions that name it."""

import unittest

import numpy as np

from word_similarity import evidence
from word_similarity.closest_sense import combine, definition_mentions
from word_similarity.signals import noun_lookup


class Text(unittest.TestCase):
    words = {"프랑스": 0, "파리": 1, "수도": 2, "나라": 3}

    def test_one_ending_is_stripped_and_only_to_a_known_noun(self):
        lookup = noun_lookup(self.words)
        for token in ("파리", "파리는", "파리이다", "파리이었다", "파리이자", "파리이라는", "파리인"):
            self.assertEqual(lookup(token), "파리", token)
        for token in ("이다", "서울이다"):
            self.assertIsNone(lookup(token), token)

    def test_a_definition_links_both_words(self):
        named, naming = definition_mentions({"프랑스": ["유럽 서부에 있는 나라. 수도는 파리이다."]}, self.words)
        self.assertEqual(named[0], [{1, 2, 3}])
        self.assertEqual(naming[1], {0})


class ClosestSense(unittest.TestCase):
    def test_each_hint_takes_its_best_sense_not_the_average(self):
        word = np.zeros((2, 5), np.float32)
        sense = np.zeros((2, 2, 4), np.float32)  # senses × hints × sense signals
        sense[1, 0] = 1  # the second sense (an insect) matches the first hint fully
        sense[0, 1] = 0.5  # the first sense (a city) matches the second hint half
        np.testing.assert_allclose(combine(word, sense, np.full(9, 1 / 9)), [4 / 9, 2 / 9])


class Evidence(unittest.TestCase):
    def test_dictionary_and_link_lookups_keep_their_direction(self):
        evidence.check_fixture()


if __name__ == "__main__":
    unittest.main()
