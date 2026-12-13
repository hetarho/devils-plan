"""The measures against human judgements, on numbers that can be checked by hand."""

import contextlib
import io
import json
import tempfile
import unittest
from pathlib import Path

import numpy as np

from word_similarity import PROFILE, Scorer, Table, evaluate, export_table, load_profile
from word_similarity.fixture import made_up_sources

SCORES = {("a", "x"): 90.0, ("b", "x"): 40.0, ("c", "x"): 40.0, ("a", "y"): 20.0, ("b", "y"): 60.0, ("c", "y"): 10.0}


class Fixed:
    """Scores from a dictionary."""

    def __init__(self, scores):
        self.scores = scores

    def score(self, hint, target):
        return self.scores[hint, target]  # a missing pair raises KeyError, a LookupError


def percent(hint, target):
    return SCORES.get((hint, target))


class Measures(unittest.TestCase):
    def test_equal_values_share_their_mean_rank(self):
        self.assertEqual(evaluate.ranks([3, 1, 3, 2]).tolist(), [2.5, 0, 2.5, 1])

    def test_correlation_follows_the_order_and_not_the_size(self):
        rows = [("a", "x", 9), ("x", "b", 2), ("b", "y", 8), ("c", "y", 1), ("a", "nothing", 5)]
        found = evaluate.rating_correlation(percent, rows)  # 90, 40 (read the other way round), 60, 10, unreadable
        self.assertEqual(found["read"], 4)
        self.assertAlmostEqual(found["spearman"], 1)
        # Ranks 0 1 2 3 against 3 1.5 1.5 0: the two 40s tie.
        rows = [("a", "x", 1), ("b", "x", 2), ("c", "x", 3), ("c", "y", 4)]
        self.assertAlmostEqual(evaluate.rating_correlation(percent, rows)["spearman"], -4.5 / np.sqrt(5 * 4.5))

    def test_a_rating_uses_the_mean_of_both_directions(self):
        both = {("p", "q"): 10.0, ("q", "p"): 90.0, ("p", "r"): 40.0, ("p", "s"): 30.0}
        rows = [("p", "q", 3), ("p", "r", 2), ("p", "s", 1)]  # 50, 40, 30
        self.assertAlmostEqual(evaluate.rating_correlation(lambda *pair: both.get(pair), rows)["spearman"], 1)

    def test_a_tie_counts_half_and_an_unreadable_choice_is_left_out(self):
        choices = [("x", ("a", "x"), ("b", "x")), ("x", ("b", "x"), ("c", "x")), ("y", ("a", "y"), ("b", "y")),
                   ("y", ("a", "y"), ("nothing", "y"))]
        credits = evaluate.choice_credits(percent, choices)
        self.assertEqual(credits, [1, 0.5, 0, None])
        found = evaluate.choice_agreement(choices, credits)
        self.assertEqual({name: found[name] for name in ("read", "cues", "flipped", "ties", "agreement")},
                         {"read": 3, "cues": 2, "flipped": 1, "ties": 1, "agreement": 0.5})
        self.assertEqual(found["interval95"], [0.0, 0.75])  # both draws are cue y, or both are cue x

    def test_the_interval_draws_whole_cues(self):
        # 40 choices of 4 cues, each cue all right or all wrong: as uncertain as 4 choices, not as 40.
        choices = [(cue, (cue, "good"), (cue, "bad")) for cue in "pqrs" for _ in range(10)]
        credits = [float(cue in "pq") for cue, *_ in choices]
        whole = evaluate.choice_agreement(choices, credits)["interval95"]
        single = evaluate.choice_agreement([(number, *rest) for number, (_, *rest) in enumerate(choices)], credits)["interval95"]
        self.assertEqual(whole, [0.0, 1.0])
        self.assertLess(single[1] - single[0], 0.35)

    def test_error_is_the_mean_distance_in_points(self):
        rows = [("a", "x", 95), ("b", "y", 50), ("nothing", "x", 0)]
        self.assertEqual(evaluate.percentage_error(percent, rows), {"read": 2, "mean_error": 7.5})

    def test_nothing_readable_gives_no_figure(self):
        self.assertEqual(evaluate.rating_correlation(percent, [("no", "x", 1)]), {"read": 0})
        self.assertEqual(evaluate.percentage_error(percent, []), {"read": 0})
        choices = [("x", ("no", "x"), ("a", "x"))]
        self.assertEqual(evaluate.choice_agreement(choices, evaluate.choice_credits(percent, choices)), {"read": 0})

    def test_too_few_or_constant_ratings_have_no_correlation(self):
        self.assertEqual(evaluate.rating_correlation(percent, [("a", "x", 1), ("b", "x", 2)]), {"read": 2})
        same = [("a", "x", 1), ("b", "x", 1), ("c", "y", 1)]
        self.assertEqual(evaluate.rating_correlation(percent, same), {"read": 3})


class Files(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)

    def write(self, name, text):
        (self.folder / name).write_text(text, encoding="utf-8")
        return str(self.folder / name)

    def test_tabs_or_commas_in_any_column_order(self):
        tabs = self.write("ratings.tsv", "note\trating\tword2\tword1\nold\t7.5\ty\tx\n")
        commas = self.write("ratings.csv", "﻿word1,word2,rating\nx,y,7.5\n")
        self.assertEqual(evaluate.read_judgements("ratings", tabs), ("ratings", [("x", "y", 7.5)]))
        self.assertEqual(evaluate.read_judgements("ratings", commas), ("ratings", [("x", "y", 7.5)]))

    def test_the_header_says_whether_the_choices_are_hints_or_targets(self):
        hints = self.write("hints.tsv", "target\tcloser\tfarther\nx\ta\tb\n")
        targets = self.write("targets.csv", "hint,closer,farther\na,x,y\n")
        self.assertEqual(evaluate.read_judgements("choices", hints), ("choices", [("x", ("a", "x"), ("b", "x"))]))
        self.assertEqual(evaluate.read_judgements("choices", targets), ("choices", [("a", ("a", "x"), ("a", "y"))]))

    def test_a_file_that_does_not_fit_is_refused(self):
        with self.assertRaisesRegex(ValueError, "other.csv: the header needs the columns hint, target, percent"):
            evaluate.read_judgements("percentages", self.write("other.csv", "a,b,1\n"))
        for number in ("high", "nan", "inf"):
            with self.assertRaisesRegex(ValueError, f"text.csv: '{number}' in the column percent is not a number"):
                evaluate.read_judgements("percentages", self.write("text.csv", f"hint,target,percent\na,x,{number}\n"))
        for kind, header, row in (("choices", "target,closer,farther", "x,a"), ("choices", "hint,closer,farther", "a,x,"),
                                  ("ratings", "word1,word2,rating", "a,x"), ("percentages", "hint,target,percent", "a,x,")):
            path = self.write("short.csv", f"{header}\n{'a,x,1' if kind != 'choices' else 'x,a,b'}\n{row}\n")
            with self.assertRaisesRegex(ValueError, f"short.csv: line 3 has no value in the column {header.split(',')[2]}"):
                evaluate.read_judgements(kind, path)
        with self.assertRaisesRegex(ValueError, "the header needs"):
            evaluate.read_judgements("ratings", self.write("empty.csv", ""))

    def test_the_command_names_the_file_that_does_not_fit(self):
        path = self.write("short.csv", "target,closer,farther\nx,a\n")
        with contextlib.redirect_stderr(io.StringIO()) as printed, self.assertRaises(SystemExit):
            evaluate.main(["--table", f"one={self.folder}", "--choices", path])
        self.assertIn("short.csv: line 2 has no value in the column farther", printed.getvalue())


class Report(unittest.TestCase):
    def test_each_set_states_its_size_and_how_much_was_read(self):
        smaller = {pair: 50.0 for pair in SCORES if pair != ("c", "y")}
        sets = {
            "points": ("percentages", [("a", "x", 80.0), ("b", "x", 45.0), ("c", "y", 99.0), ("no", "x", 1.0)]),
            "unknown": ("choices", [("z", ("a", "z"), ("b", "z"))]),
            "empty": ("ratings", []),
        }
        found = evaluate.report({"old": Fixed(SCORES), "new": Fixed(smaller)}, sets)
        # Only the two pairs that both tables can read are compared.
        self.assertEqual(found["points"], {
            "kind": "percentages", "size": 4, "readable": {"old": 3, "new": 2}, "compared": 2,
            "tables": {"old": {"mean_error": 7.5}, "new": {"mean_error": 17.5}}})
        self.assertEqual(found["unknown"], {"kind": "choices", "size": 1, "readable": {"old": 0, "new": 0}, "compared": 0})
        self.assertEqual(found["empty"], {"kind": "ratings", "size": 0, "readable": {"old": 0, "new": 0}, "compared": 0})

    def test_a_table_and_the_scorer_that_wrote_it_agree_and_the_command_prints_the_report(self):
        with tempfile.TemporaryDirectory() as folder:
            folder = Path(folder)
            scorer = Scorer(load_profile(PROFILE), made_up_sources(folder))
            words, targets = scorer.sources.words, scorer.sources.targets[:6]
            export_table(scorer, targets, folder / "table")
            table = Table(folder / "table")
            self.assertEqual(table.score(words[40], targets[2]), scorer.score(words[40], targets[2]))
            for pair in (("없는말", targets[0]), (targets[0], words[40])):
                with self.assertRaisesRegex(LookupError, "is not among the"):
                    table.score(*pair)
            rows = [(target, words[20 + number], words[21 + number]) for number, target in enumerate(targets)]
            path = folder / "choices.tsv"
            path.write_text("\n".join("\t".join(row) for row in [("target", "closer", "farther"), *rows]), encoding="utf-8")
            judgements = {str(path): evaluate.read_judgements("choices", path)}
            found = evaluate.report({"table": table, "scorer": scorer}, judgements)[str(path)]
            self.assertEqual((found["size"], found["compared"]), (6, 6))
            self.assertEqual(found["tables"]["table"], found["tables"]["scorer"])

            with contextlib.redirect_stdout(io.StringIO()) as printed:
                evaluate.main(["--table", f"one={folder / 'table'}", "--choices", str(path)])
            self.assertEqual(json.loads(printed.getvalue())[str(path)]["tables"]["one"], found["tables"]["table"])


if __name__ == "__main__":
    unittest.main()
