"""python3 apps/server/word-data/test_extend_edition.py — an edition of the made-up language with two more answers and
three added hint words."""

import contextlib
import gzip
import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import numpy as np

import extend_edition
import fine_scale
import headwords
import score_shards
from extend_edition import ExtendError, Extension
from word_similarity import PROFILE, Scorer, load_profile
from word_similarity.fixture import made_up_sources_with_added

NEW = ["갸끠", "교끠"]
ADDED = ["가끠의", "개끠을", "갸끠의"]  # the last holds the new answer 갸끠
SPACED = {"갸끠의": ["갸끠 의"], "가끠": ["가 끠"]}  # an added word and an earlier one


def quiet(call, *arguments):
    with contextlib.redirect_stdout(io.StringIO()):
        return call(*arguments)


def write_list(path, added, everyday):
    row = lambda form, status, common: [form, status, "|".join(SPACED.get(form, ())), "opendict:1", "명사", "1", str(common)]
    rows = [row("가끠", "supported", 1), *(row(word, "added", int(place < everyday)) for place, word in enumerate(added))]
    text = "\n".join("\t".join(line) for line in [headwords.COLUMNS, *rows]) + "\n"
    path.write_bytes(gzip.compress(text.encode(), mtime=0))


def publish(data, out, name, scale):
    words, answers = score_shards.read_table(data / score_shards.TABLE)
    rows = score_shards.contiguous_rows(data / "scores.bin", 2 * len(answers))
    score_shards.write_edition(out, name, data / score_shards.TABLE, rows, cell="u16")
    (out / fine_scale.SCALE).write_text(json.dumps(scale), encoding="utf-8")


def write_data(out, table, matrix):
    out.mkdir()
    (out / score_shards.TABLE).write_bytes(gzip.compress(json.dumps(table).encode(), mtime=0))
    matrix.tofile(out / "scores.bin")


class SmallExtension(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        folder = tempfile.TemporaryDirectory()
        cls.addClassCleanup(folder.cleanup)
        cls.root = Path(folder.name)
        (cls.root / "language").mkdir()
        alone, extended = made_up_sources_with_added(cls.root / "language")
        profile = load_profile(PROFILE)
        cls.words, cls.size = alone.words, len(alone.words)
        earlier = [word for word in alone.targets if word not in NEW]
        cls.names = [*earlier, *NEW]
        cls.groups = [earlier[:11], earlier[11:], NEW]
        cls.make_base(Scorer(profile, alone), earlier, profile)
        cls.list = cls.root / "list.tsv.gz"
        write_list(cls.list, ADDED, 2)
        cls.added = extend_edition.read_added(cls.list)
        _, words, answers, matrix = fine_scale.read_matrix(cls.base)
        cls.scale = json.loads((cls.base / fine_scale.SCALE).read_text(encoding="utf-8"))
        cls.extension = Extension(Scorer(profile, extended), (words, answers, matrix), fine_scale.read_edges(cls.scale),
                                  cls.size + len(ADDED), cls.names, cls.groups, {})
        cls.facts = extend_edition.extend(cls.extension, cls.added, cls.scale, cls.made_from(), cls.root / "data")
        cls.edition = cls.root / "extended"
        publish(cls.root / "data", cls.edition, "extended", cls.facts)
        cls.table = json.loads(gzip.decompress((cls.edition / score_shards.TABLE).read_bytes()))
        _, _, _, cls.tenths = fine_scale.read_matrix(cls.edition)

    @classmethod
    def make_base(cls, scorer, earlier, profile):
        columns = [scorer.column(answer) for answer in earlier]
        similarity = np.stack([column.similarity for column in columns], axis=1).astype(np.float32)
        half = np.stack([column.scores for column in columns], axis=1)
        floor, ceiling = float(similarity.min()), float(similarity.max())
        lo, hi = fine_scale.step_edges(profile, floor, ceiling)
        half[fine_scale.own_rows(cls.words, earlier), np.arange(len(earlier))] = fine_scale.EXACT_HALF
        tenths, _ = fine_scale.split_steps(half, similarity, lo, hi)
        answers = {}
        for number, answer in enumerate(earlier):
            ranked = np.lexsort((-similarity[:, number], -tenths[:, number].astype(int)))
            answers[answer] = {"nearest": [row for row in ranked.tolist() if cls.words[row] != answer][:80],
                               "botHints": [number + 30, number + 60]}  # not what the rule gives: it must be copied
        write_data(cls.root / "base-data", {"words": cls.words, "answers": answers}, tenths)
        cls.base = cls.root / "base"
        scale = {"profile": score_shards.file_digest(PROFILE), "partsPerHalfPoint": fine_scale.PARTS,
                 "smallestAssociation": floor, "largestAssociation": ceiling,
                 "steps": [[cell / 2, lo[cell], hi[cell]] for cell in np.flatnonzero(hi > lo).tolist()]}
        publish(cls.root / "base-data", cls.base, "base", scale)

    @classmethod
    def made_from(cls):
        return {"base": "base", "baseManifest": score_shards.file_digest(cls.base / score_shards.MANIFEST),
                "list": score_shards.file_digest(cls.list), "cues": "-", "profile": score_shards.file_digest(PROFILE)}

    def check(self, edition):
        return quiet(extend_edition.check, edition, self.base, self.list, self.names)

    def altered(self, change):
        """The problems `check` finds in an edition published from altered data."""
        with tempfile.TemporaryDirectory(dir=self.root) as folder:
            folder, table, tenths = Path(folder), json.loads(json.dumps(self.table)), self.tenths.copy()
            change(table, tenths)
            write_data(folder / "data", table, tenths)
            publish(folder / "data", folder / "edition", "altered", self.facts)
            return self.check(folder / "edition")

    def test_the_extended_edition_passes(self):
        self.assertEqual(self.check(self.edition), [])
        self.assertEqual(self.tenths.shape, (self.size + 3, 24))
        self.assertEqual(list(self.table["answers"])[-2:], NEW)

    def test_earlier_cells_and_shortlists_are_copied(self):
        _, _, answers, shipped = fine_scale.read_matrix(self.base)
        np.testing.assert_array_equal(self.tenths[:self.size, :22], shipped)
        self.assertEqual({name: self.table["answers"][name]["botHints"] for name in answers},
                         {name: entry["botHints"] for name, entry in answers.items()})
        self.assertEqual((self.facts["comparison"]["cells"], self.facts["comparison"]["differing"]), (384 * 22, []))

    def test_an_added_row_is_scored_like_any_other(self):
        for number, answer in enumerate(self.names):
            column = self.extension.scorer.column(answer)
            half = column.scores[self.size:self.size + 3]
            np.testing.assert_array_equal(self.tenths[self.size:, number] // 5, half, answer)
        self.assertGreater(self.tenths[self.size + 2, self.names.index("갸끠")], 950)

    def test_spaced_patterns_and_the_place_of_the_added_words(self):
        self.assertEqual(self.table["words"], [*self.words, *ADDED])
        self.assertEqual(self.table["spaced"], SPACED)
        self.assertEqual(self.table["added"], {"first": self.size, "everyday": 2})

    def test_an_added_word_that_contains_the_answer_is_no_clue(self):
        row, entry = self.size + 2, self.table["answers"]["갸끠"]
        self.assertIn(row, entry["nearest"])  # a player can type it
        self.assertNotIn(row, entry["botHints"])
        counted = fine_scale.qualifying_hints(self.table["words"], self.table["answers"], self.tenths)["갸끠"]
        self.assertNotIn("갸끠의", counted)
        self.assertNotIn("갸끠교뉘", counted)
        self.assertTrue(entry["botHints"])
        self.assertTrue(all(hint < self.size and "갸끠" not in self.words[hint] for hint in entry["botHints"]))

    def test_an_added_word_can_bring_an_answer_into_the_deal(self):
        column = np.full((11, 1), 951, "<u2")
        words, answers = [*"가나다라마바사아자", "버스기사", "차"], {"버스": {}}
        self.assertEqual(list(extend_edition.dealt(words, answers, column)), ["버스"])
        self.assertEqual(extend_edition.dealt(words[:10], answers, column[:10]), {})  # nine, and 버스기사

    def test_check_catches_a_changed_earlier_cell(self):
        def change(table, tenths):
            tenths[200, 3] += 1
        self.assertIn("1 cells differ from the earlier edition", self.altered(change))

    def test_check_catches_the_other_promises(self):
        def one(change):
            problems = self.altered(change)
            self.assertTrue(problems)
            return " ".join(problems)

        self.assertIn("100.0 is not exactly", one(lambda table, tenths: tenths.__setitem__((self.size, 0), 1000)))
        self.assertIn("nearest is not", one(lambda table, tenths: table["answers"]["교끠"]["nearest"].reverse()))
        self.assertIn("shortlists changed", one(lambda table, tenths: table["answers"]["가끠"]["botHints"].pop()))
        self.assertIn("shortlists changed", one(
            lambda table, tenths: table["answers"]["교끠"]["botHints"].append(self.size)))
        self.assertIn("spaced forms", one(lambda table, tenths: table["spaced"].popitem()))
        self.assertIn("`added` does not", one(lambda table, tenths: table["added"].update(everyday=3)))

    def test_scores_on_another_scale_stop_the_build(self):
        with mock.patch.object(self.extension, "matrix", self.extension.matrix.copy()) as matrix:
            matrix[:60, 0] = 10
            found = [self.extension.column(number)[2] for number in range(len(self.names))]
            with self.assertRaisesRegex(ExtendError, "another scale"):
                extend_edition.comparison(self.extension, found)

    def test_the_most_frequent_added_words_stay_under_the_staged_limit(self):
        width, others = 24, 1000
        limit = others + extend_edition.TABLE_ALLOWANCE + 2 * width * (self.size + 2)
        self.assertEqual([extend_edition.rows_that_fit(self.size, width, limit - less, others) for less in (0, 1)], [2, 1])
        kept = extend_edition.read_added(self.list, 2)
        self.assertEqual(kept, (ADDED[:2], 2, {"가끠": ["가 끠"]}))  # a word that is cut leaves no spaced form

    def test_a_list_with_a_rarer_word_first_is_refused(self):
        path = self.root / "unsorted.tsv.gz"
        write_list(path, ADDED, 3)
        text = gzip.decompress(path.read_bytes()).decode().replace("가끠의\tadded\t\topendict:1\t명사\t1\t1",
                                                                   "가끠의\tadded\t\topendict:1\t명사\t1\t0")
        path.write_bytes(gzip.compress(text.encode(), mtime=0))
        with self.assertRaisesRegex(ExtendError, "after a rarer one"):
            extend_edition.read_added(path)


if __name__ == "__main__":
    unittest.main()
