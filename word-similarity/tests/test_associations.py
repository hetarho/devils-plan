"""The optional association channels, on small invented words, links and graphs."""

import json
import tempfile
import unittest
from pathlib import Path

import numpy as np
from scipy import sparse

from word_similarity import PROFILE, Channels, Scorer, load_profile
from word_similarity.associations import ASSOCIATION_CHANNELS, Associations, Lexicon
from word_similarity.closest_sense import DEPTHS, Evidence
from word_similarity.directional import CHANNELS, KlueCloze
from word_similarity.fixture import made_up_sources
from word_similarity.scorer import total_similarity
from word_similarity.signals import Relations

# A rising table from 0 to 1, the form an association channel needs.
TABLE = list(DEPTHS)


class Invented:
    """A lexicon and a graph over made-up words. `definitions` maps a word to its senses, each a text of words."""

    def __init__(self, words, definitions=None, edges=(), relations=()):
        self.words = words.split()
        self.at = {word: index for index, word in enumerate(self.words)}
        links = Relations()
        for word, other, strength in relations:
            links.share(word, other, strength)
        graph = np.zeros((len(self.words),) * 2, np.float32)
        for cue, response, weight in edges:
            graph[self.at[cue], self.at[response]] = weight
        self.associations = Associations(Lexicon(self.words, definitions or {}, links), sparse.csr_matrix(graph))

    def rows(self, target, linked=(), lifted=None):
        """The target's rows, with an article link from each word in `linked` and the masked-word lift in `lifted`."""
        article, lift = np.zeros(len(self.words), np.float32), np.full(len(self.words), -1, np.float32)
        for word in linked:
            article[self.at[word]] = 0.25
        for word, value in (lifted or {}).items():
            lift[self.at[word]] = value
        return self.associations.rows(self.at[target], article, lift)

    def value(self, channel, hint, target, **support):
        return float(self.rows(target, **support)[channel][self.at[hint]])


def similarity(rows, **weights):
    """What the association rows add to the similarity, through the scorer's own path."""
    size = len(rows["in-direct"])
    none = Evidence(None, None, np.zeros((size, 5), np.float32), np.zeros((1, size, 4), np.float32))
    profile = dict(base_tables=[TABLE] * 9, base_weights=[0] * 9, channel_weights=weights,
                   channel_tables={name: TABLE for name in weights})
    return total_similarity(profile, none, rows)


class Direct(unittest.TestCase):
    def test_a_distinctive_clue_is_ahead_of_an_equally_frequent_co_topic(self):
        # 과녁 is a game that names 시위, its own part, and 운동, which every game names.
        words = Invented("과녁 시위 운동 공놀이 달리기 헤엄", {
            "과녁": ["시위 운동"], "공놀이": ["운동"], "달리기": ["운동"], "헤엄": ["운동"]})
        rows = words.rows("과녁")
        clue, topic = words.at["시위"], words.at["운동"]
        self.assertEqual(rows["in-direct"][clue], 1)
        self.assertEqual(rows["in-direct"][topic], 0.25)  # one of its four alternatives
        self.assertEqual(rows["in-direct"][words.at["공놀이"]], 0)  # shares the topic, names neither
        # The two share sentences with the target equally often, so only the direct link tells them apart.
        rows["in-cond0.5k5"] = np.zeros(len(words.words), np.float32)
        rows["in-cond0.5k5"][[clue, topic]] = 0.6
        frequency = similarity(rows, **{"in-cond0.5k5": 0.5})
        self.assertEqual(frequency[clue], frequency[topic])
        total = similarity(rows, **{"in-cond0.5k5": 0.5, "in-direct": 0.5})
        self.assertGreater(total[clue], total[topic])

    def test_reversing_the_pair_reverses_the_shares(self):
        words = Invented("과녁 운동 공놀이 달리기", {"과녁": ["운동"], "공놀이": ["운동"], "달리기": ["운동"]})
        self.assertAlmostEqual(words.value("in-direct", "과녁", "운동"), 1)
        self.assertAlmostEqual(words.value("in-direct", "운동", "과녁"), 1 / 3)

    def test_a_graph_edge_runs_one_way_and_is_not_counted_beside_the_same_dictionary_link(self):
        words = Invented("가람 나루 다리", edges=[("가람", "나루", 1)])
        self.assertEqual(words.value("in-direct", "가람", "나루"), 1)
        self.assertEqual(words.value("in-direct", "나루", "가람"), 0)
        twice = Invented("가람 나루 다리", {"나루": ["가람"], "다리": ["가람"]}, edges=[("가람", "나루", 1)])
        self.assertAlmostEqual(twice.value("in-direct", "가람", "나루"), 0.5)

    def test_a_relation_without_a_definition_links_with_its_strength(self):
        words = Invented("가람 나루", relations=[("가람", "나루", 0.45)])
        self.assertAlmostEqual(words.value("in-direct", "나루", "가람"), 0.45)

    def test_every_sense_of_the_target_counts_in_full_and_a_cue_shares_between_its_senses(self):
        words = Invented("배 노 씨 상 바다", {"배": ["노", "씨"], "상": ["씨"]})
        self.assertEqual(words.value("in-direct", "노", "배"), 1)  # not halved by the other sense
        self.assertEqual(words.value("in-direct", "씨", "배"), 0.5)  # 씨 also points at 상
        self.assertEqual(words.value("in-direct", "배", "노"), 0.5)

    def test_material_part_and_use_frames_are_read_apart_from_plain_mentions(self):
        words = Invented("활 나무 시위 화살 겨레 실 흙 꿀 떡", {
            "활": ["나무로 만든 것에 시위를 달아 화살을 쏘는 데 겨레가"], "화살": ["활에 쓰는 것"],
            "떡": ["꿀을 원료로 하여 흙으로 빚은 실로 짠"]})
        for part in ("나무", "시위"):
            self.assertGreater(words.value("in-role", part, "활"), 0, part)
        self.assertGreater(words.value("in-role", "활", "화살"), 0)  # X에 쓰는
        for material in ("꿀", "흙", "실"):
            self.assertGreater(words.value("in-role", material, "떡"), 0, material)
        self.assertGreater(words.value("in-direct", "겨레", "활"), 0)
        self.assertEqual(words.value("in-role", "겨레", "활"), 0)


class Indirect(unittest.TestCase):
    CHAIN = {"words": "임금 시위 과녁 남", "definitions": {"시위": ["임금"], "과녁": ["시위"]}}

    def test_a_path_counts_only_when_another_source_bears_out_its_ends(self):
        words = Invented(**self.CHAIN)
        path = 0.5  # 임금 selects 시위 fully, and 시위 gives half of itself to each neighbour
        self.assertEqual(words.value("in-bridge", "임금", "과녁"), 0)
        self.assertEqual(words.value("in-bridge", "임금", "과녁", lifted={"임금": -3}), 0)
        self.assertAlmostEqual(words.value("in-bridge", "임금", "과녁", linked=["임금"]), path)
        self.assertAlmostEqual(words.value("in-bridge", "임금", "과녁", lifted={"임금": np.log(4)}), path * 0.75)
        # Both edges are strong, so without support nothing indirect is added to the similarity.
        rows = words.rows("과녁")
        self.assertEqual(words.value("in-direct", "임금", "시위"), 1)
        self.assertEqual(similarity(rows, **{"in-bridge": 1})[words.at["임금"]], 0)
        self.assertEqual(rows["in-direct"][words.at["임금"]], 0)

    def test_a_path_does_not_take_the_score_of_its_legs(self):
        words = Invented(**self.CHAIN)
        bridge = words.value("in-bridge", "임금", "과녁", linked=["임금"])
        self.assertLess(bridge, words.value("in-direct", "임금", "시위"))

    def test_a_ubiquitous_middle_word_gives_little(self):
        crowd = [f"남{chr(0xAC00 + 28 * k)}" for k in range(20)]
        definitions = {"과녁": ["시위 사람들"], "시위": ["임금"], "사람들": ["백성"],
                       **{word: ["사람들"] for word in crowd}}
        words = Invented(" ".join(["과녁", "시위", "임금", "사람들", "백성", *crowd]), definitions)
        rows = words.rows("과녁", linked=["임금", "백성"])["in-bridge"]
        self.assertGreater(rows[words.at["임금"]], 10 * rows[words.at["백성"]])
        self.assertGreater(rows[words.at["백성"]], 0)

    def test_one_path_counts_however_many_there_are(self):
        one = Invented("임금 시위 화살 과녁", edges=[("임금", "시위", 0.5), ("임금", "화살", 0.5), ("시위", "과녁", 1)])
        two = Invented("임금 시위 화살 과녁", edges=[("임금", "시위", 0.5), ("임금", "화살", 0.5), ("시위", "과녁", 1),
                                                    ("화살", "과녁", 1)])
        self.assertEqual(one.value("in-bridge", "임금", "과녁", linked=["임금"]), 0.5)
        self.assertEqual(two.value("in-bridge", "임금", "과녁", linked=["임금"]), 0.5)

    def test_neither_end_serves_as_the_middle_word(self):
        words = Invented("임금 과녁", edges=[("임금", "과녁", 1), ("과녁", "임금", 1), ("임금", "임금", 9),
                                            ("과녁", "과녁", 9)])
        rows = words.rows("과녁", linked=["임금", "과녁"])
        self.assertEqual(rows["in-bridge"].tolist(), [0, 0])
        self.assertEqual(rows["in-direct"].tolist(), [1, 0])  # a self link neither counts nor takes a share


class Edges(unittest.TestCase):
    def test_missing_entries_self_links_and_empty_rows_give_finite_zeros(self):
        words = Invented("홀로 저절로 남", {"저절로": ["저절로"]}, edges=[("남", "남", 1)],
                         relations=[("남", "남", 1.0)])
        for target in words.words:
            for name, row in words.rows(target, linked=words.words, lifted={"홀로": 3}).items():
                self.assertEqual(row.tolist(), [0, 0, 0], (target, name))
        self.assertEqual(Invented("홀로").rows("홀로")["in-bridge"].tolist(), [0])

    def test_the_same_inputs_give_the_same_finite_rows(self):
        rows = [Invented(**Indirect.CHAIN).rows("과녁", linked=["남"], lifted={"임금": 2}) for _ in range(2)]
        for name in ASSOCIATION_CHANNELS:
            self.assertTrue(np.isfinite(rows[0][name]).all())
            self.assertEqual(rows[0][name].tobytes(), rows[1][name].tobytes())

    def test_more_independent_evidence_never_lowers_the_similarity(self):
        words = Invented(**Indirect.CHAIN)
        weights = {name: 1 / 3 for name in ASSOCIATION_CHANNELS}
        hint = words.at["임금"]
        totals = [similarity(words.rows("과녁", lifted={"임금": value}), **weights)[hint]
                  for value in (-np.inf, -2, 0, 0.1, 1, 5, 50)]
        totals.append(similarity(words.rows("과녁", linked=["임금"], lifted={"임금": 50}), **weights)[hint])
        self.assertTrue(np.all(np.diff(totals) >= 0), totals)
        self.assertGreater(totals[-1], totals[0])

    def test_a_graph_of_another_vocabulary_is_refused(self):
        with self.assertRaisesRegex(ValueError, "vocabulary of 2 words"):
            Associations(Lexicon(["가", "나"], {}, Relations()), sparse.csr_matrix((3, 3)))

    def test_the_masked_word_model_keeps_the_neutral_value_of_a_target(self):
        class Tokens:
            cls_token_id, sep_token_id, mask_token_id, unk_token_id = 0, 1, 2, 4

            def __call__(self, text, add_special_tokens=False):
                if isinstance(text, list):
                    return {"input_ids": [self(t)["input_ids"] for t in text]}
                return {"input_ids": [10 + ord(ch) % 50 for ch in text]}

        calls = []

        def predict(rows, token_ids):
            calls.append(len(rows))
            return np.full((len(rows), len(token_ids)), -4.0)

        reader = KlueCloze(Tokens(), predict, ["가", "나"])
        reader.row("사과")
        self.assertEqual(reader.prior("사과"), -4)
        self.assertEqual(calls, [1, 2])  # asking for the value again calls no model
        self.assertEqual(reader.prior(""), 0)


class Profiles(unittest.TestCase):
    def setUp(self):
        self.profile = json.loads(PROFILE.read_text(encoding="utf-8"))
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name, "other.json")

    def with_associations(self):
        profile = json.loads(json.dumps(self.profile))
        for name in ASSOCIATION_CHANNELS:
            profile["channel_weights"][name] = profile["base_weights"][0] / 4
            profile["channel_tables"][name] = list(TABLE)
        profile["base_weights"][0] /= 4
        return profile

    def load(self, profile):
        self.path.write_text(json.dumps(profile), encoding="utf-8")
        return load_profile(self.path)

    def test_the_shipped_profile_names_none_of_them(self):
        self.assertEqual(set(self.profile["channel_weights"]), set(CHANNELS))

    def test_a_profile_with_association_channels_is_accepted(self):
        self.assertEqual(self.load(self.with_associations()), self.with_associations())

    def test_malformed_association_data_is_refused(self):
        def table(*first):
            return lambda p: p["channel_tables"]["in-bridge"].__setitem__(slice(0, len(first)), first)

        cases = [
            ("association table", table(0, 0, 0)),  # no evidence would read as more than 0
            ("association table", table(-0.1)),
            ("51 values that do not fall", lambda p: p["channel_tables"]["in-role"].pop()),
            ("51 values that do not fall", table(0.5, 0.1)),
            ("lists of numbers", table(None)),
            ("name the same channels", lambda p: p["channel_tables"].pop("in-direct")),
            ("non-negative", lambda p: p["channel_weights"].update(
                {"in-direct": -0.01, "in-role": p["channel_weights"]["in-role"] * 2 + 0.01})),
        ]
        for reason, damage in cases:
            with self.subTest(reason):
                profile = self.with_associations()
                damage(profile)
                with self.assertRaisesRegex(ValueError, reason):
                    self.load(profile)

    def test_the_library_scores_with_them_and_leaves_the_shipped_scores_alone(self):
        with tempfile.TemporaryDirectory() as folder:
            sources = made_up_sources(folder)
            target = sources.targets[0]
            shipped = Scorer(load_profile(PROFILE), sources).column(target)
            plain = sources.channels
            lexicon = Lexicon(sources.words, sources.definitions, sources.signals.relations)
            sources.channels = Channels(Path(folder) / "prepared", len(sources.words), plain.cloze, lexicon=lexicon)
            index = sources.signals.indices[target]
            rows = sources.channels.rows(target, index)
            self.assertEqual(set(rows), {*CHANNELS, *ASSOCIATION_CHANNELS})
            for name in ASSOCIATION_CHANNELS:
                self.assertTrue(np.isfinite(rows[name]).all() and rows[name].any(), name)
                self.assertEqual(rows[name][index], 0, name)
            again = Scorer(load_profile(PROFILE), sources).column(target)
            self.assertEqual(again.similarity.tobytes(), shipped.similarity.tobytes())
            self.assertTrue(np.isfinite(Scorer(self.load(self.with_associations()), sources).column(target).similarity)
                            .all())


if __name__ == "__main__":
    unittest.main()
