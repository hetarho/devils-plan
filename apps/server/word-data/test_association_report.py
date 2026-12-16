"""python3 -m unittest test_association_report — synthetic tables, comparisons and play stay in this file."""

import contextlib
import copy
import io
import json
import unittest

import numpy as np

import association_report as report
import evaluate_direction
import test_association_check as fixtures

BEFORE_LEVELS = {"beginner": 0.0, "easy": 0.01, "normal": 0.5, "hard": 0.88, "expert": 0.88}


def dealt_words(count=180):
    return [f"w{number}" for number in range(count)]


def tables_evidence(digests):
    """Tables evidence of a whole candidate: 180 dealable words and both reference answers."""
    dealable = dealt_words() + ["양궁", "고무"]
    return {
        "tables": digests,
        "build": {"identity": {"complete": True, "files": {"profile": "profile"}},
                  "output": {"complete": True, "editionManifest": digests["candidate"].get("manifest"),
                             "table": digests["candidate"]["table"]}},
        "rows": report.ROWS, "width": report.WIDTH,
        "comparison": {"candidate": {"inexact": [], "unordered_nearest": []}},
        "dealable": {"baseline": dealable, "candidate": dealable},
        "references": {answer: {"candidate": {"qualifying": 6}} for answer in ("양궁", "고무")},
        "pairs": [{"hint": "clue", "target": "T", "baseline": 90.0, "candidate": 96.0}], "benchmarks": {},
        "inputs": {},
    }


FILES = {"profile": "profile", "vectors": "vectors"}


def reference_evidence():
    pair = {"hint": "clue", "target": "T", "baseline": {"score": 90.0}, "candidate": {"score": 96.0}}
    return {"files": dict(FILES), "pairs": [pair], "mismatched": []}


def play_evidence(digests):
    deals = [dealt_words()[30 * number:30 * (number + 1)] for number in range(6)]
    probe = {"dealable": dealt_words() + ["양궁", "고무"], "deals": deals, "refused": None}
    rates = {level: {"rate": rate, "interval95": [rate, rate]} for level, rate in BEFORE_LEVELS.items()}
    return {"tables": digests, "matches": 400, "seed": 1, "step": 3, "seats": 4,
            "probe": {name: copy.deepcopy(probe) for name in report.NAMES},
            "rates": {name: copy.deepcopy(rates) for name in report.NAMES},
            "hints": {name: {level: {} for level in report.LEVELS} for name in report.NAMES}}


class Decisions(fixtures.Fixture):
    def complete(self, cells=None, judged=None):
        """Every input of one candidate, measured on the same tables."""
        found = self.run_check(cells, judged)
        digests = {name: found["binding"][name] for name in report.NAMES}
        self.locked = {name: found["binding"][name] for name in ("cases", "orderings")}
        inputs = {"tables": tables_evidence(digests), "check": found,
                  "evidence": reference_evidence(),
                  "play": play_evidence(digests)}
        return digests, inputs

    def decide(self, digests, inputs):
        return report.decide(digests, inputs, self.locked, FILES)

    def test_a_complete_pass(self):
        found = self.decide(*self.complete())
        self.assertEqual(("pass", True, [], [], []), (found["verdict"], found["promote"], found["failing"],
                                                      found["unmeasured"], found["gaps"]))
        self.assertEqual("promote the candidate", found["decision"])

    def test_each_missing_input_prevents_a_pass(self):
        digests, inputs = self.complete()
        for name in report.INPUTS:
            found = self.decide(digests, {**inputs, name: None})
            self.assertEqual(("insufficient-evidence", False, [f"missing input: {name}"]),
                             (found["verdict"], found["promote"], found["gaps"]))
            self.assertTrue(found["unmeasured"], name)
        nothing = self.decide(digests, {})
        self.assertEqual(list(report.CONDITIONS), nothing["unmeasured"])
        self.assertEqual("retain expanded-2012-v2", nothing["decision"])

    def test_missing_human_judgements_leave_the_independent_test_unmeasured(self):
        found = self.decide(*self.complete(judged=[]))
        self.assertEqual(("insufficient-evidence", ["independent-test"]), (found["verdict"], found["unmeasured"]))

    def test_a_failed_comparison_fails_and_names_the_condition(self):
        cells = {**fixtures.passing_cells(), ("clue", "T"): 90, ("rival", "T"): 80, ("extra", "T"): 95}
        found = self.decide(*self.complete(cells))
        self.assertEqual(("fail", ["public-examples"]), (found["verdict"], found["failing"]))
        self.assertIn("clue → T did not rise", found["conditions"]["public-examples"]["failures"])
        found = self.decide(*self.complete({**fixtures.passing_cells(), ("near", "O"): 30}))
        self.assertEqual(("fail", ["ordering"]), (found["verdict"], found["failing"]))
        found = self.decide(*self.complete(fixtures.baseline_cells()))
        self.assertIn("independent-test", found["failing"])

    def test_a_measured_failure_outlasts_missing_evidence(self):
        digests, inputs = self.complete()
        inputs["play"]["rates"]["candidate"]["normal"]["rate"] = 0.6
        found = self.decide(digests, {**inputs, "evidence": None})
        self.assertEqual(("fail", ["bot-rules"]), (found["verdict"], found["failing"]))

    def test_a_digest_mismatch_prevents_a_pass_and_concludes_nothing(self):
        digests, inputs = self.complete()
        for name in ("tables", "check", "play"):
            foreign = copy.deepcopy(inputs)
            key = "binding" if name == "check" else "tables"
            named = foreign[name][key]
            foreign[name][key] = {**named, "candidate": {**named["candidate"], "table": "other"}}
            if name == "play":  # a failure in foreign evidence is not this candidate's
                foreign["play"]["rates"]["candidate"]["normal"]["rate"] = 0.9
            found = self.decide(digests, foreign)
            self.assertEqual(("insufficient-evidence", []), (found["verdict"], found["failing"]), name)
            self.assertEqual([f"digest mismatch: {name} was measured on other tables"], found["gaps"])
        changed = report.decide(digests, inputs, {**self.locked, "cases": "other"}, FILES)
        self.assertEqual("insufficient-evidence", changed["verdict"])
        changed = report.decide(digests, inputs, self.locked, {**FILES, "vectors": "other"})
        self.assertEqual(("insufficient-evidence", ["complete-data"]), (changed["verdict"], changed["unmeasured"]))

    def test_bot_deal_and_eligibility_rules(self):
        digests, inputs = self.complete()
        play = inputs["play"]
        play["rates"]["candidate"]["expert"]["rate"] = 0.7
        play["probe"]["candidate"]["deals"][5] = play["probe"]["candidate"]["deals"][0]
        play["probe"]["candidate"]["dealable"].remove("고무")
        found = self.decide(digests, inputs)
        self.assertEqual(["eligibility", "deal", "bot-rules"], found["failing"])
        self.assertIn("고무 is not dealable", " ".join(found["conditions"]["eligibility"]["failures"]))
        self.assertIn("expert (70.0%) is weaker than hard", found["conditions"]["bot-rules"]["failures"][0])
        play = play_evidence(digests)
        play["matches"] = 200
        found = self.decide(digests, {**inputs, "play": play})
        self.assertEqual(("insufficient-evidence", ["bot-rules"]), (found["verdict"], found["unmeasured"]))

    def test_incomplete_or_wrong_data_fails(self):
        digests, inputs = self.complete()
        inputs["tables"]["build"]["output"]["complete"] = False
        inputs["tables"]["comparison"]["candidate"]["inexact"] = ["T"]
        inputs["evidence"]["pairs"][0]["candidate"]["score"] = 95.5
        found = self.decide(digests, inputs)
        self.assertEqual(["complete-data"], found["failing"])
        self.assertEqual(3, len(found["conditions"]["complete-data"]["failures"]))


class FullTables(fixtures.Fixture):
    def test_counts_nearest_lists_and_changes(self):
        answers = ["A", "B"]
        words = ["A", "B", "c", "d"]

        def table(columns, nearest):
            found = evaluate_direction.Table.__new__(evaluate_direction.Table)
            found.words = {word: row for row, word in enumerate(words)}
            found.answers = {answer: column for column, answer in enumerate(answers)}
            found.matrix = np.array(columns, np.uint8).T
            found.raw = {"answers": {answer: {"nearest": near} for answer, near in zip(answers, nearest)}}
            return found

        before = table([[200, 190, 100, 80], [50, 200, 190, 191]], [[1, 2, 3], [3, 2, 0]])
        after = table([[200, 100, 190, 192], [50, 200, 100, 200]], [[1, 2, 3], [3, 2, 0]])
        found = {name: report.scan(value) for name, value in (("baseline", before), ("candidate", after))}
        self.assertEqual({"A": 1, "B": 2}, found["baseline"]["high"])
        self.assertEqual(([], []), (found["baseline"]["inexact"], found["baseline"]["unordered"]))
        self.assertEqual((["B"], ["A"]), (found["candidate"]["inexact"], found["candidate"]["unordered"]))
        changes = report.compare_tables(before, after, found)
        self.assertEqual({"all": 8, "changed": 5, "high_gained": 2, "high_lost": 2}, changes["cells"])
        self.assertEqual({"gained": [], "lost": [], "kept": 2}, changes["any_high"])

    def test_rates_are_read_from_the_harness_rows(self):
        text = "level      rate target   95% interval   1/N wins share\nnormal     48.3%  50.0%  37.9– 58.8%  21.0%  25.0%"
        self.assertEqual({"normal": {"rate": 0.483, "interval95": [0.379, 0.588]}}, report.parse_rates(text))

    def test_the_command_exits_on_insufficient_evidence(self):
        build = self.root / "build"
        folder = self.table("made", fixtures.passing_cells())
        report.candidate_folder(build).parent.mkdir(parents=True)
        folder.rename(report.candidate_folder(build))
        out = self.root / "results.json"
        with contextlib.redirect_stdout(io.StringIO()):
            code = report.main(["decide", "--build", str(build), "--baseline", str(self.base), "--out", str(out)])
        found = json.loads(out.read_text(encoding="utf-8"))
        self.assertEqual((3, "insufficient-evidence", {}), (code, found["verdict"], found["measurements"]))
        self.assertEqual([f"missing input: {name}" for name in report.INPUTS], found["gaps"])


if __name__ == "__main__":
    unittest.main()
