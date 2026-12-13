"""The public interface, on the made-up language: pairs, columns, tables and the example in README.md."""

import contextlib
import io
import json
import re
import tempfile
import unittest
from pathlib import Path

import numpy as np

from word_similarity import PROFILE, Scorer, export_table, load_profile
from word_similarity.directional import UNSCORED
from word_similarity.fixture import made_up_sources
from word_similarity.scorer import encode, total_similarity

README = Path(__file__).resolve().parents[1] / "README.md"


class Scores(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        folder = tempfile.TemporaryDirectory()
        cls.addClassCleanup(folder.cleanup)
        cls.sources = made_up_sources(folder.name)
        cls.scorer = Scorer(load_profile(PROFILE), cls.sources)

    def test_a_pair_is_the_same_cell_of_the_column(self):
        for target in (self.sources.targets[0], self.sources.targets[-1], self.sources.targets[0]):
            column = self.scorer.column(target)
            self.assertEqual(column.scores.shape, (len(self.sources.words),))
            for row in range(0, len(self.sources.words), 13):
                self.assertEqual(self.scorer.score(self.sources.words[row], target), column.scores[row] / 2)

    def test_direction_counts(self):
        targets = self.sources.targets
        pairs = [(one, two) for one in targets for two in targets if one < two]
        table = {target: self.scorer.column(target).scores for target in targets}
        differ = [(one, two) for one, two in pairs
                  if table[two][self.scorer.row(one)] != table[one][self.scorer.row(two)]]
        self.assertGreater(len(differ), len(pairs) / 2)
        one, two = differ[0]
        self.assertNotEqual(self.scorer.score(one, two), self.scorer.score(two, one))

    def test_a_word_outside_the_vocabulary_is_refused(self):
        target = self.sources.targets[0]
        for hint, missing in (("없는말", target), (target, "없는말")):
            with self.assertRaisesRegex(LookupError, "없는말 is not among the 384 words"):
                self.scorer.score(hint, missing)
        with self.assertRaisesRegex(LookupError, "없는말"):
            self.scorer.column("없는말")

    def test_a_target_whose_sentences_were_not_counted_is_refused(self):
        hint = next(word for word in self.sources.words if word not in self.sources.targets)
        self.assertGreaterEqual(self.scorer.score(hint, self.sources.targets[0]), 0)
        with self.assertRaisesRegex(LookupError, f"{hint} was not among the targets"):
            self.scorer.score(self.sources.targets[0], hint)

    def test_sources_without_channels_are_refused(self):
        channels, self.sources.channels = self.sources.channels, None
        try:
            with self.assertRaisesRegex(ValueError, "no directional channels"):
                Scorer(self.scorer.profile, self.sources)
        finally:
            self.sources.channels = channels

    def test_another_profile_gives_other_scores(self):
        flat = dict(self.scorer.profile, broadcast_fraction=1)
        target = self.sources.targets[0]
        ours, theirs = self.scorer.column(target), Scorer(flat, self.sources).column(target)
        np.testing.assert_array_equal(ours.similarity, theirs.similarity)
        self.assertTrue(np.any(ours.scores != theirs.scores))

    def test_more_evidence_never_lowers_a_score(self):
        profile, target = self.scorer.profile, self.sources.targets[0]
        evidence = self.sources.evidence.for_target(target)
        rows = self.sources.channels.rows(target, self.scorer.row(target))
        plain = encode(profile, total_similarity(profile, evidence, rows))
        for name, row in rows.items():
            raised = encode(profile, total_similarity(profile, evidence, dict(rows, **{name: row + 1})))
            self.assertTrue(np.all(raised >= plain) and np.any(raised > plain), name)
        # No evidence in any channel: no sentences, no links, and a target that the template cannot score.
        nothing = {name: np.full_like(row, UNSCORED if name.startswith("cloze") else 0) for name, row in rows.items()}
        self.assertTrue(np.all(encode(profile, total_similarity(profile, evidence, nothing)) <= plain))

    def test_a_table_holds_the_columns_and_names_both_sides(self):
        targets = self.sources.targets[3:6]
        with tempfile.TemporaryDirectory() as folder:
            out = Path(folder, "new", "table")
            export_table(self.scorer, targets, out)
            names, scores = json.loads((out / "table.json").read_text(encoding="utf-8")), np.load(out / "scores.npy")
        self.assertEqual(names, {"words": self.sources.words, "targets": targets})
        self.assertEqual((scores.dtype, scores.shape), (np.uint8, (384, 3)))
        for number, target in enumerate(targets):
            np.testing.assert_array_equal(scores[:, number], self.scorer.column(target).scores)


class Examples(unittest.TestCase):
    def test_every_example_in_the_readme_prints_what_it_says(self):
        examples = re.findall(r"```python\n(.*?)```.*?```text\n(.*?)```", README.read_text(encoding="utf-8"), re.S)
        self.assertEqual(len(examples), 2)
        for code, printed in examples:
            with contextlib.redirect_stdout(io.StringIO()) as seen:
                exec(compile(code, str(README), "exec"), {})
            self.assertEqual(seen.getvalue(), printed)


if __name__ == "__main__":
    unittest.main()
