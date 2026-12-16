"""python3 -m unittest test_association_check — synthetic tables and judgements stay in this file."""

import gzip
import json
import tempfile
import unittest
from pathlib import Path

import association_check as check

HERE = Path(__file__).parent
EDITION = HERE / "editions" / "expanded-2012-v2"
DOCUMENT = HERE / "association-check.md"

# Two direct and two indirect targets; "good" is what the invented people choose over "weak".
FROZEN = (("direct", "A"), ("direct", "B"), ("indirect", "C"), ("indirect", "D"))
FILLERS = ("f1", "f2", "f3", "f4")


def baseline_cells():
    cells = {("clue", "T"): 90, ("rival", "T"): 95, **{(word, "T"): 95 for word in FILLERS},
             ("near", "O"): 60, ("far", "O"): 40}
    for target, good, weak in (("A", 70, 80), ("B", 70, 70), ("C", 60, 50), ("D", 60, 50)):
        cells[f"good{target}", target] = good
        cells[f"weak{target}", target] = weak
    return cells


def passing_cells():
    return {**baseline_cells(), ("clue", "T"): 96, ("goodA", "A"): 85, ("goodB", "B"): 85}


class Fixture(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        rows = [("public", "", "T", "clue", "", "direct", 90, "", ""),
                ("public", "", "T", "rival", "", "rival", 95, "", "")]
        rows += [("independent", group, t, f"good{t}", f"weak{t}", "", "", "", "") for group, t in FROZEN]
        self.cases = self.write("cases.tsv", ("set", "group", "target", "hint", "other", "role", "v2", "kind",
                                              "bridge"), rows)
        self.orderings = self.write("orderings.tsv", ("answer", "closer", "farther"), [("O", "near", "far")])
        self.judged = [(t, f"good{t}", f"weak{t}", group, "invented", "") for group, t in FROZEN]
        self.base = self.table("base", baseline_cells())

    def write(self, name, columns, rows):
        path = self.root / name
        path.write_text(check.tsv(columns, rows), encoding="utf-8")
        return path

    def table(self, name, cells, without=()):
        """A score table of the given (hint, answer) percentages. Every other cell is 10, an answer's own is 100."""
        answers = sorted({answer for _, answer in cells})
        words = sorted(({word for pair in cells for word in pair}) - set(without))
        folder = self.root / name
        folder.mkdir()
        table = json.dumps({"words": words, "answers": {answer: {} for answer in answers}}).encode()
        (folder / "association.json.gz").write_bytes(gzip.compress(table, mtime=0))  # the digest must repeat
        (folder / "scores.bin").write_bytes(bytes(
            200 if word == answer else int(cells.get((word, answer), 10) * 2) for word in words for answer in answers))
        return folder

    def run_check(self, cells=None, judged=None, without=(), **options):
        candidate = self.table(f"cand{len(list(self.root.iterdir()))}", cells or passing_cells(), without)
        judgements = self.write("judged.tsv", check.JUDGEMENT_COLUMNS, self.judged if judged is None else judged)
        return check.report(self.base, candidate, judgements, cases=self.cases, orderings=self.orderings, **options)


class Verdicts(Fixture):
    def test_one_passing_candidate(self):
        found = self.run_check()
        self.assertEqual(("pass", True, [], []), (found["verdict"], found["promote"], found["failures"], found["gaps"]))
        overall, direct = found["independent"]["overall"], found["independent"]["direct"]
        self.assertEqual((4, 4, 0.625, 1.0), (overall["n"], overall["targets"], overall["baseline"],
                                              overall["candidate"]))
        self.assertEqual((0.25, 1.0), (direct["baseline"], direct["candidate"]))  # the tie of B counts half
        self.assertEqual(0.0, found["independent"]["indirect"]["change"])
        self.assertEqual({"baseline", "candidate", "cases", "orderings", "judgements", "decision"},
                         set(found["binding"]))

    def test_only_competing_hints_falling_fails(self):
        found = self.run_check({**passing_cells(), ("clue", "T"): 90, ("rival", "T"): 80, ("extra", "T"): 95})
        self.assertEqual(("fail", ["clue → T did not rise"]), (found["verdict"], found["failures"]))

    def test_swapped_hint_direction_is_not_read(self):
        cells = {**baseline_cells(), ("A", "goodA"): 99, ("T", "clue"): 99}  # target → hint, the other way round
        found = self.run_check(cells)
        self.assertEqual(0.0, found["independent"]["overall"]["change"])
        self.assertIn("clue → T did not rise", found["failures"])

    def test_swapped_judgement_direction_reverses_the_credit(self):
        swapped = [(t, weak, good, group, source, bridge) for t, good, weak, group, source, bridge in self.judged]
        found = self.run_check(judged=swapped)
        self.assertEqual((0.375, 0.0), (found["independent"]["overall"]["baseline"],
                                        found["independent"]["overall"]["candidate"]))
        self.assertEqual("fail", found["verdict"])

    def test_indirect_loss_fails(self):
        found = self.run_check({**passing_cells(), ("goodC", "C"): 40})
        self.assertEqual("fail", found["verdict"])
        self.assertIn("indirect agreement is lower than the baseline's", found["failures"])

    def test_newly_high_weak_clue_fails(self):
        found = self.run_check({**passing_cells(), ("goodA", "A"): 97, ("weakA", "A"): 95})
        self.assertEqual(["a higher share of weak controls starts guessing"], found["failures"])
        self.assertEqual([["weakA", "A"]], found["independent"]["weak_controls"]["newly_high"])

    def test_reversed_everyday_ordering_fails(self):
        found = self.run_check({**passing_cells(), ("far", "O"): 70})
        self.assertEqual(["the candidate reverses 1 everyday orderings"], found["failures"])


class Evidence(Fixture):
    def assert_insufficient(self, found, part):
        self.assertEqual(("insufficient-evidence", False, []),
                         (found["verdict"], found["promote"], found["failures"]))
        self.assertTrue(any(part in gap for gap in found["gaps"]), found["gaps"])

    def test_missing_cells(self):
        found = self.run_check(without=("weakD",))
        self.assert_insufficient(found, "missing cell")
        self.assertEqual(3, found["independent"]["overall"]["n"])

    def test_no_judgements(self):
        candidate = self.table("cand", passing_cells())
        found = check.report(self.base, candidate, cases=self.cases, orderings=self.orderings)
        self.assert_insufficient(found, "4 of 4 frozen comparisons")

    def test_absent_group(self):
        found = self.run_check(judged=self.judged[:2])
        self.assert_insufficient(found, "no indirect comparison")

    def test_duplicate_and_contradictory_judgements(self):
        self.assert_insufficient(self.run_check(judged=[*self.judged, self.judged[0]]), "listed twice")
        t, good, weak, group, source, bridge = self.judged[0]
        found = self.run_check(judged=[*self.judged, (t, weak, good, group, source, bridge)])
        self.assert_insufficient(found, "contradicts")
        self.assertEqual(3, found["independent"]["overall"]["n"])  # neither side of the contradiction counts

    def test_judgement_outside_the_frozen_comparisons(self):
        extra = ("A", "goodA", "clue", "direct", "invented", "")
        regrouped = ("A", "goodA", "weakA", "indirect", "invented", "")
        for row in (extra, regrouped):
            self.assert_insufficient(self.run_check(judged=[*self.judged, row]), "no frozen comparison")

    def test_overlapping_targets(self):
        self.write("orderings.tsv", ("answer", "closer", "farther"), [("O", "near", "far"), ("A", "goodA", "weakA")])
        self.assert_insufficient(self.run_check(), "overlap the orderings set")

    def test_overlap_with_fitting_pairs(self):
        for rows in ([("any", "A")], [("B", "goodB")]):  # the target itself, and a frozen pair reversed
            fitted = self.write("fitted.tsv", ("hint", "target"), rows)
            self.assert_insufficient(self.run_check(fitted=fitted), "overlap the fitted set")


class Reproducible(Fixture):
    def test_equal_inputs_give_equal_output_in_any_row_order(self):
        cells = {**passing_cells(), ("goodB", "B"): 70}
        first, second = self.run_check(cells), self.run_check(cells, judged=self.judged[::-1])
        for key in ("independent", "orderings", "public", "verdict", "failures", "gaps"):
            self.assertEqual(first[key], second[key], key)
        self.assertEqual(first, self.run_check(cells))

    def test_sheet_is_blind_and_imports_back(self):
        check.export_sheet(self.root / "out", cases=self.cases)
        sheet = check.read_tsv(self.root / "out" / "blind-sheet.tsv", check.SHEET_COLUMNS)
        header = (self.root / "out" / "blind-sheet.tsv").read_text(encoding="utf-8").split("\n")[0]
        self.assertEqual("\t".join(check.SHEET_COLUMNS), header)
        self.assertEqual(4, len(sheet))
        filled = self.write("filled.tsv", check.SHEET_COLUMNS, [
            (row["item"], row["target"], row["hint_a"], row["hint_b"],
             "A" if row["hint_a"].startswith("good") else "b") for row in sheet])
        check.import_sheet(filled, "invented", self.root / "imported.tsv", cases=self.cases)
        _, frozen = check.load_cases(self.cases)
        rows, gaps = check.read_judgements(self.root / "imported.tsv", frozen)
        self.assertEqual([], gaps)
        self.assertEqual(["goodA", "goodB", "goodC", "goodD"], [row["closer"] for row in rows])
        check.export_sheet(self.root / "rest", cases=self.cases, judgements=self.root / "imported.tsv")
        self.assertEqual([], check.read_tsv(self.root / "rest" / "blind-sheet.tsv", check.SHEET_COLUMNS))


@unittest.skipUnless(EDITION.is_dir(), "expanded-2012-v2 left the tree with T433; README says how to restore it")
class PublicEditions(unittest.TestCase):
    def test_the_current_edition_against_itself_is_refused(self):
        found = check.report(EDITION, EDITION)
        self.assertEqual(("fail", False), (found["verdict"], found["promote"]))
        for case in found["public"]["cases"]:
            self.assertEqual((case["v2"], case["v2"]), (case["baseline"], case["candidate"]), case["hint"])
        self.assertEqual({"고무": 5, "양궁": 5},
                         {answer: len(q["candidate"]) for answer, q in found["public"]["qualifying"].items()})
        self.assertEqual(3, sum("did not rise" in failure for failure in found["failures"]))
        self.assertEqual({"direct": 24, "indirect": 24}, found["independent"]["frozen"])
        self.assertIn("48 of 48 frozen comparisons have no usable human judgement", found["gaps"])


class Lock(unittest.TestCase):
    def test_the_document_records_the_frozen_files(self):
        text = DOCUMENT.read_text(encoding="utf-8")
        record = check.lock_record()
        for name in ("cases_sha256", "orderings_sha256", "blind_sheet_sha256"):
            self.assertIn(record[name], text, name)
        self.assertEqual({}, {name: words for name, words in record["overlap"].items() if words})
        _, frozen = check.load_cases()
        self.assertIn(check.tsv(check.SHEET_COLUMNS, check.sheet_rows(frozen)), text)
        self.assertIn(check.example_judgements(), text)


if __name__ == "__main__":
    unittest.main()
