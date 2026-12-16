"""python3 apps/server/word-data/test_screen_answers.py — screening new answers on small columns and the record."""

import contextlib
import gzip
import io
import json
import struct
import tempfile
import unicodedata
import unittest
from pathlib import Path
from unittest import mock

import presenter_hints
import score_shards
import screen_answers

# The first EVERY words are everyday by rank; 기존 is everyday as a catalogue answer. 흔치않음 is a rare word.
EVERY = 12
PLAIN = [f"말{number}" for number in range(9)]  # everyday and above 95.0 for both targets
WORDS = PLAIN + ["장", "가장자리", "장터", "새답", "흔치않음", "기존"]
TARGETS = ["가장", "새답", "기존"]


def scores(word, target):
    """가장 has 9 everyday hits, 새답 has 10: the same nine and one more."""
    if word == target:
        return 1000
    if word in PLAIN:
        return 951
    return {
        ("장", "가장"): 950,  # inside the answer, but at exactly 95.0
        ("가장자리", "가장"): 990,  # contains the answer
        ("새답", "가장"): 980,  # another candidate, rare: does not become everyday
        ("흔치않음", "가장"): 951,
        ("장", "새답"): 951,
    }.get((word, target), 100)


class Case(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        patch = mock.patch.object(presenter_hints, "EVERYDAY_RANK", EVERY)
        patch.start()
        self.addCleanup(patch.stop)
        self.current = self.table("current", WORDS, ["기존"])

    def table(self, name, words, answers):
        path = self.root / name
        path.mkdir()
        data = {"words": words, "answers": {answer: {} for answer in answers}}
        (path / score_shards.TABLE).write_bytes(gzip.compress(json.dumps(data).encode(), mtime=0))
        return path

    def columns(self, name, words=WORDS, targets=TARGETS, cell="u16", value=scores):
        source = self.table(f"{name}-table", words, targets)
        if cell == "u16":
            rows = (struct.pack(f"<{len(targets)}H", *(value(word, target) for target in targets)) for word in words)
        else:
            rows = (bytes(value(word, target) // 5 for target in targets) for word in words)
        out = self.root / name
        score_shards.write_edition(out, name, source / score_shards.TABLE, rows, max_shard_bytes=40, cell=cell)
        return out

    def run_main(self, *arguments):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = screen_answers.main([str(argument) for argument in arguments])
        return code, out.getvalue(), err.getvalue()

    def screen(self, columns, *more):
        return self.run_main("screen", "--columns", columns, "--current", self.current, *more)


class Screen(Case):
    def entries(self):
        words, catalogue = screen_answers.read_current(self.current)
        targets, columns = screen_answers.read_columns(self.columns("new"), words)
        entries, existing = screen_answers.screen(words, catalogue, targets, columns)
        return {entry["answer"]: entry for entry in entries}, [entry["answer"] for entry in entries], existing

    def test_nine_and_ten_everyday_hits(self):
        by_answer, order, existing = self.entries()
        self.assertEqual(order, ["새답", "가장"])
        self.assertEqual(existing, ["기존"])
        self.assertEqual((by_answer["새답"]["group"], len(by_answer["새답"]["everyday"])), ("priority", 10))
        # Nine everyday hints and two rare ones pass the general rule alone.
        self.assertEqual((by_answer["가장"]["group"], len(by_answer["가장"]["everyday"])), ("general", 9))
        self.assertEqual(by_answer["가장"]["other"], [("새답", 980), ("흔치않음", 951)])

    def test_thresholds_exact_and_containment(self):
        by_answer, _, _ = self.entries()
        found = {word for word, _ in by_answer["가장"]["everyday"] + by_answer["가장"]["other"]}
        self.assertFalse(found & {"장", "가장자리"})  # exactly 95.0; holds the answer
        self.assertIn(("장", 951), by_answer["새답"]["everyday"])  # 95.1, a shorter word
        self.assertNotIn("새답", dict(by_answer["새답"]["everyday"]))  # the exact answer

    def test_ten_qualifying_and_fewer(self):
        nine = [(f"말{number}", 951) for number in range(9)]
        self.assertEqual(screen_answers.group_of(9, len(nine)), "below")
        self.assertEqual(screen_answers.group_of(9, 10), "general")
        self.assertEqual(screen_answers.group_of(10, 10), "priority")

    def test_same_qualifying_hints_as_fine_scale(self):
        try:
            import fine_scale
        except ImportError as error:
            self.skipTest(f"fine_scale needs the word-similarity packages: {error}")
        by_answer, _, _ = self.entries()
        tenths = fine_scale.np.array([[scores(word, target) for target in TARGETS] for word in WORDS])
        for answer, hints in fine_scale.qualifying_hints(WORDS, TARGETS, tenths).items():
            if answer in by_answer:
                self.assertEqual({word for word, _ in by_answer[answer]["everyday"] + by_answer[answer]["other"]},
                                 set(hints))

    def test_report_and_counts(self):
        report = self.root / "report.tsv"
        code, _, err = self.screen(self.columns("new"), "--out", report)
        self.assertEqual(code, 0, err)
        self.assertIn("2 new targets: 2 pass the general rule, 1 of them with 10 everyday hints (priority), "
                      "1 general only, 0 below", err)
        self.assertIn("1 already in the catalogue: 기존", err)
        evidence = screen_answers.read_evidence(report)
        self.assertEqual(evidence["가장"]["counts"], (9, 11))
        self.assertEqual(self.screen(self.root / "new", "--evidence", report)[0], 0)
        report.write_text(report.read_text(encoding="utf-8").replace("흔치않음(95.1)", "흔치않음(95.2)"),
                          encoding="utf-8")
        code, _, err = self.screen(self.root / "new", "--evidence", report)
        self.assertEqual(code, 1)
        self.assertIn("가장: other hint 흔치않음: TSV 95.2, columns 95.1", err)

    def test_rejections(self):
        swapped = [WORDS[1], WORDS[0], *WORDS[2:]]
        spaced = ["새답", "새 답"]
        decomposed = ["새답", unicodedata.normalize("NFD", "새답")]
        cases = {
            "another hint order": (self.columns("swapped", words=swapped), "not the 15 of the current edition"),
            "missing rows": (self.columns("short", words=WORDS[:-1]), "not the 15 of the current edition"),
            "half points": (self.columns("half", cell="u8"), "half points"),
            "another scale": (self.columns("scale", value=lambda w, t: 1001), "above 100.0"),
            "exact elsewhere": (self.columns("exact", value=lambda w, t: 1000), "not at the answer alone"),
            "spaced duplicate": (self.columns("spaced", targets=spaced), "duplicate targets"),
            "decomposed duplicate": (self.columns("nfd", targets=decomposed), "duplicate targets"),
        }
        truncated = self.columns("truncated")
        shard = truncated / "scores-0001.bin"
        shard.write_bytes(shard.read_bytes()[:-2])
        cases["truncated shard"] = (truncated, "scores-0001.bin is")
        for name, (folder, message) in cases.items():
            with self.subTest(name):
                code, out, err = self.screen(folder)
                self.assertEqual((code, out), (1, ""))
                self.assertIn(message, err)

    def test_report_stays_outside_the_release_folder(self):
        target = screen_answers.DATA_DIR / "editions" / "screen.tsv"
        code, _, err = self.screen(self.columns("new"), "--out", target)
        self.assertEqual(code, 1)
        self.assertIn("keep reports outside", err)
        self.assertFalse(target.exists())


class Record(Case):
    EVERYDAY = " ".join(f"말{number}(95.1)" for number in range(9)) + " 장(95.1)"
    EXAMPLES = " · ".join(f"말{number} 95.1" for number in range(5)) + "<br>" + \
        " · ".join([f"말{number} 95.1" for number in range(5, 9)] + ["장 95.1"])

    def check(self, examples=EXAMPLES, heading=1, row="새답\treviewed\t10\t10"):
        evidence = self.root / "evidence.tsv"
        header = "\t".join(screen_answers.COLUMNS)
        evidence.write_text(f"{header}\n{row}\t{self.EVERYDAY}\t-\n", encoding="utf-8")
        record = self.root / "record.md"
        record.write_text(f"#### 음식 ({heading})\n\n| Answer | Everyday | All | Ten |\n| --- | ---: | ---: | --- |\n"
                          f"| **새답** | 10 | 10 | {examples} |\n", encoding="utf-8")
        return self.run_main("record", "--evidence", evidence, "--record", record, "--current", self.current)

    def test_agreeing_record(self):
        code, out, err = self.check()
        self.assertEqual((code, err), (0, ""))
        self.assertIn("1 reviewed answers, 10 examples, 0 mismatches", out)

    def test_mismatched_and_missing_examples(self):
        for examples, message in (
                (self.EXAMPLES.replace("장 95.1", "장 95.2"), "example 장 is 95.2, TSV 95.1"),
                (self.EXAMPLES.replace("장 95.1", "흔치않음 95.1"), "example 흔치않음 is not an everyday hint"),
                (self.EXAMPLES.replace(" · 장 95.1", ""), "9 distinct examples of 9, not 10")):
            with self.subTest(message):
                code, _, err = self.check(examples)
                self.assertEqual(code, 1)
                self.assertIn(message, err)

    def test_wrong_heading_counts_and_group(self):
        self.assertIn("heading says 2 answers, 1 rows", self.check(heading=2)[2])
        err = self.check(row="새답\tgeneral\t9\t10")[2]
        self.assertIn("counts (9, 10), but (10, 10) hints listed", err)
        self.assertIn("group general, its hints make it priority", err)
        self.assertIn("새답: in the record, not reviewed in the TSV", err)


@unittest.skipUnless(screen_answers.CURRENT.is_dir(), "expanded-2012-v2-tenths left the tree with T444; README says how to restore it")
class Shipped(unittest.TestCase):
    def test_the_reviewed_record_agrees_with_its_evidence(self):
        words, catalogue = screen_answers.read_current(screen_answers.CURRENT)
        evidence = screen_answers.read_evidence(screen_answers.EVIDENCE)
        reviewed, headings = screen_answers.read_reviewed_record(screen_answers.RECORD)
        self.assertEqual(headings, [])
        self.assertEqual(len(reviewed), 100)
        self.assertEqual(screen_answers.check_evidence(evidence, words, catalogue), [])
        self.assertEqual(screen_answers.check_record(reviewed, evidence), [])


if __name__ == "__main__":
    unittest.main()
