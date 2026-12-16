"""python3 apps/server/word-data/test_presenter_hints.py — presenter shortlists on a small edition and the shipped one."""

import contextlib
import gzip
import io
import json
import struct
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import presenter_hints
import score_shards

SHIPPED = Path(__file__).parent / "editions" / "expanded-2112-v2-tenths"
RANK = 4
# In frequency order: the first four are everyday by RANK, 부엌 is everyday as an answer.
WORDS = ["방", "마루", "벽", "집", "안방", "건넌방", "안방마님", "골방", "부엌", "문간"]
# 안방's scores, around the guessing score: 벽 just below it, 마루 exactly on it.
SCORES = {"방": 961, "마루": 950, "벽": 949, "집": 700, "안방": 1000, "건넌방": 975, "안방마님": 980, "골방": 960,
          "부엌": 955, "문간": 800}
RELEVANCE = ["안방마님", "건넌방", "부엌", "골방", "방", "마루", "문간", "벽", "집"]


def quiet(call, *arguments):
    with contextlib.redirect_stdout(io.StringIO()) as output:
        return call(*arguments), output.getvalue()


class SmallEdition(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        patch = mock.patch.object(presenter_hints, "EVERYDAY_RANK", RANK)
        patch.start()
        self.addCleanup(patch.stop)
        root = Path(folder.name)
        self.edition = root / "small"
        hints = [WORDS.index(word) for word in RELEVANCE]
        nearest = sorted(range(len(WORDS)), key=lambda row: -SCORES[WORDS[row]])
        table = {"words": WORDS, "answers": {
            "안방": {"nearest": nearest, "botHints": hints}, "부엌": {"nearest": nearest, "botHints": [0]}}}
        (root / "table.gz").write_bytes(gzip.compress(json.dumps(table).encode(), mtime=0))
        rows = (struct.pack("<2H", SCORES[word], 1000 if word == "부엌" else 900) for word in WORDS)
        # Three rows a shard, so scores are read across shard borders.
        score_shards.write_edition(self.edition, "small", root / "table.gz", rows, max_shard_bytes=13, cell="u16")

    def lists(self):
        with presenter_hints.Edition(self.edition) as edition:
            return {answer: [edition.words[hint] for hint in entry["botHints"]]
                    for answer, entry in edition.answers.items()}

    def test_everyday_words_first_and_none_containing_the_answer(self):
        self.assertTrue(quiet(presenter_hints.check, self.edition)[0])
        shards = {path.name: path.read_bytes() for path in self.edition.glob("*.bin")}
        quiet(presenter_hints.apply, self.edition)
        # Relevance order stays inside each part: everyday from 95.0, rarer from 95.0, then the rest as it was.
        self.assertEqual(self.lists(), {
            "안방": ["부엌", "방", "마루", "건넌방", "골방", "문간", "벽", "집"], "부엌": ["방"]})
        self.assertEqual(quiet(presenter_hints.check, self.edition)[0], [])
        self.assertEqual(shards, {path.name: path.read_bytes() for path in self.edition.glob("*.bin")})

    def test_applying_again_changes_nothing(self):
        quiet(presenter_hints.apply, self.edition)
        files = {path.name: path.read_bytes() for path in self.edition.iterdir()}
        quiet(presenter_hints.apply, self.edition)
        self.assertEqual(files, {path.name: path.read_bytes() for path in self.edition.iterdir()})

    def test_a_word_at_exactly_the_guessing_score_is_not_above_it(self):
        with presenter_hints.Edition(self.edition) as edition:
            self.assertEqual(edition.everyday_above("안방"), ["부엌", "방"])
            self.assertFalse(edition.dealable("안방"))
            with mock.patch.object(presenter_hints, "DEAL_HINTS", 4):
                self.assertTrue(edition.dealable("안방"))  # 건넌방 방 골방 부엌
            with mock.patch.object(presenter_hints, "DEAL_HINTS", 5):
                self.assertFalse(edition.dealable("안방"))  # 마루 is at 95.0, 안방마님 holds the answer


class ShippedEdition(unittest.TestCase):
    def test_every_list(self):
        with presenter_hints.Edition(SHIPPED) as edition:
            words, few = edition.words, []
            for answer, entry in edition.answers.items():
                hints = entry["botHints"]
                self.assertEqual([words[hint] for hint in hints if answer in words[hint]], [], answer)
                above = [hint < presenter_hints.EVERYDAY_RANK or words[hint] in edition.answers
                         for hint in hints if edition.cell(hint, answer) > 950]
                self.assertEqual(above, sorted(above, reverse=True), f"{answer}: a rarer word before an everyday one")
                if edition.dealable(answer) and sum(above) < presenter_hints.FEW:
                    few.append(answer)
            self.assertEqual(few, [])
            place = {answer: [words[hint] for hint in edition.answers[answer]["botHints"]].index
                     for answer in ("안방", "모내기")}
            for everyday in ("방", "부엌"):
                self.assertLess(place["안방"](everyday), place["안방"]("건넌방"))
            # The shortlist never held 이앙기 and 논매기, so every place in it comes before them.
            listed = [words[hint] for hint in edition.answers["모내기"]["botHints"]]
            self.assertEqual(set(listed[:2]), {"벼", "벼농사"})
            self.assertFalse({"이앙기", "논매기"} & set(listed))


if __name__ == "__main__":
    unittest.main()
