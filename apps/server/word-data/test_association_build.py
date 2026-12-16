"""Checks of the candidate build on the library's invented language. No download; NumPy and SciPy only.

    python3 apps/server/word-data/test_association_build.py
"""

import gzip
import json
import shutil
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from io import StringIO
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

import numpy as np

sys.path.insert(0, str(Path(__file__).parent))

import association_build as candidate
import build
import score_shards
from word_similarity import load_profile, sources as source_files
from word_similarity.fixture import made_up_sources

PROFILE_FILE = Path(build.__file__).resolve().parents[3] / "word-similarity" / "association-profile.json"
BATCH = 5  # 24 invented answers, so five batches and the last one short


class CandidateBuild(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.shared = tempfile.TemporaryDirectory()
        folder = Path(cls.shared.name)
        sources = made_up_sources(folder)
        cls.words, cls.answers = sources.words, sources.targets
        profile = load_profile(PROFILE_FILE)
        build.attach_channels(sources, profile, SimpleNamespace(
            directional=folder / "prepared", cloze_cache=folder / "cloze", cloze_model=None), sources.words)
        groups = [cls.answers[start:start + 6] for start in range(0, len(cls.answers), 6)]
        with mock.patch.multiple(build, ANSWERS=cls.answers, ANSWER_GROUPS=groups,
                                 read_reviewed_clues=lambda indices: {}):
            cls.score = staticmethod(build.column_builder(sources, profile))

    @classmethod
    def tearDownClass(cls):
        cls.shared.cleanup()

    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.source = self.root / "source.txt"
        self.source.write_text("first", encoding="utf-8")
        self.profile = self.root / "profile.json"
        shutil.copyfile(PROFILE_FILE, self.profile)
        self.scored = []  # the batches the last run scored

    def run_build(self, name="work", *, words=None, answers=None, score=None, complete=True, **settings):
        self.scored = []

        def load_scorer():
            def counted(names):
                self.scored.append(names)
                return (score or self.score)(names)

            return counted

        with redirect_stdout(StringIO()):
            return candidate.build_candidate(
                self.root / name, build.DATA_DIR, {"source": self.source, "profile": self.profile}, {},
                words or self.words, answers or self.answers, load_scorer, build.write_lookup, complete=complete,
                batch_answers=BATCH, **settings)

    def folder(self, result, name="work"):
        return self.root / name / result["key"][:16]

    def published(self, name="work"):
        return sorted((self.root / name).glob(f"*/{candidate.OUTPUT}")) + sorted((self.root / name).glob("*/editions/*"))

    def table(self, folder):
        with gzip.open(folder / score_shards.TABLE, "rt", encoding="utf-8") as stream:
            return (folder / "scores.bin").read_bytes(), json.load(stream)

    def test_resumed_build_equals_full_build(self):
        full = self.run_build("full")
        self.assertIsNone(self.run_build("cut", max_batches=2))
        self.assertEqual(self.published("cut"), [])

        def dies_after_one(names):
            if len(self.scored) > 1:
                raise KeyboardInterrupt
            return self.score(names)

        with self.assertRaises(KeyboardInterrupt):
            self.run_build("cut", score=dies_after_one)
        self.assertEqual(self.published("cut"), [])

        resumed = self.run_build("cut")
        self.assertEqual(len(self.scored), 2)  # 5 batches: 2 kept, 1 kept, 2 left
        self.assertEqual(resumed, full)
        first, second = self.folder(full, "full"), self.folder(resumed, "cut")
        self.assertEqual(self.table(first / "scores"), self.table(second / "scores"))
        edition = score_shards.verify(second / "editions" / candidate.EDITION)
        self.assertEqual((edition["edition"], edition["width"]), ("expanded-2012-v3", len(self.answers)))

        lookup = self.table(second / "scores")[1]["answers"]
        self.assertEqual(list(lookup), self.answers)
        self.assertEqual(set(lookup[self.answers[0]]), {"nearest", "botHints"})
        self.assertEqual(self.run_build("cut"), full)  # a finished build scores nothing again
        self.assertEqual(self.scored, [])

    def test_every_column_has_one_exact_answer(self):
        result = self.run_build()
        matrix = np.frombuffer(self.table(self.folder(result) / "scores")[0], np.uint8).reshape(-1, len(self.answers))
        for column, answer in enumerate(self.answers):
            self.assertEqual(np.flatnonzero(matrix[:, column] >= 200).tolist(), [self.words.index(answer)])

        def two_exact(names):
            lookup, block = self.score(names)
            block[0, 0] = block[1, 0] = 200
            return lookup, block

        with self.assertRaisesRegex(candidate.BuildError, "exactly one 100%"):
            self.run_build("bad", score=two_exact)
        self.assertEqual(list((self.root / "bad").glob("*/batches/*")), [])

    def test_changed_inputs_reuse_nothing(self):
        self.assertIsNone(self.run_build(max_batches=2))
        old = next((self.root / "work").iterdir())
        keys = {old.name}

        def fresh(**changed):
            self.assertIsNone(self.run_build(max_batches=1, **changed))
            new = {path.name for path in (self.root / "work").iterdir()} - keys
            self.assertEqual(len(new), 1)
            keys.update(new)
            self.assertEqual(self.scored, [(changed.get("answers") or self.answers)[:BATCH]])
            return self.root / "work" / new.pop()

        self.source.write_text("second", encoding="utf-8")
        other = fresh()
        self.source.write_text("first", encoding="utf-8")
        fresh(words=self.words[::-1], score=self.reordered)
        fresh(answers=self.answers[::-1])
        changed = json.loads(self.profile.read_text(encoding="utf-8"))
        changed["name"] += " changed"
        self.profile.write_text(json.dumps(changed), encoding="utf-8")
        fresh()

        # A checkpoint carried over from another key is refused, and so is a damaged one.
        shutil.copyfile(other / "batches" / "batch-0000.npz", old / "batches" / "batch-0000.npz")
        shutil.copyfile(PROFILE_FILE, self.profile)
        with self.assertRaisesRegex(candidate.BuildError, "another build"):
            self.run_build()
        (old / "batches" / "batch-0000.npz").write_bytes(b"PK\x03\x04 cut off")
        with self.assertRaisesRegex(candidate.BuildError, "damaged"):
            self.run_build()
        self.assertEqual(self.published(), [])

    def reordered(self, names):
        """The invented columns in the reversed vocabulary."""
        lookup, block = self.score(names)
        return lookup, block[::-1].copy()

    def test_missing_batch_publishes_nothing(self):
        result = self.run_build()
        folder = self.folder(result)
        (folder / "batches" / "batch-0001.npz").unlink()
        rows = [self.answers[start:start + BATCH] for start in range(0, len(self.answers), BATCH)]
        with self.assertRaisesRegex(candidate.BuildError, "batch-0001.npz is missing"):
            candidate.assemble(folder, result["key"], self.words, rows)
        self.assertIsNone(self.run_build("partial", max_batches=4))
        self.assertEqual(self.published("partial"), [])

    def test_missing_cloze_partition_is_refused(self):
        profile = load_profile(PROFILE_FILE)
        manifest = {
            "format": "hidden-word-cloze-cache", "version": 1,
            "answers": source_files.sha256(build.DATA_DIR / "answers.txt"),
            "association": source_files.sha256(build.DATA_DIR / "association.json.gz"),
            "model": profile["inputs"]["model"], "graphs": profile["inputs"]["graphs"],
            "study": profile["inputs"]["cloze"],
            "partitions": [{"part": f"{part}/13", "sha256": "0" * 64} for part in range(12)],
        }
        (self.root / "cloze-cache.manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
        with self.assertRaisesRegex(SystemExit, "13 partitions"):
            build.verify_cloze_cache(profile, self.root, self.root, self.words)

    def test_slice_matches_the_full_build_and_is_no_edition(self):
        full = self.run_build("full")
        chosen = [self.answers[3], self.answers[20]]
        part = self.run_build("slice", answers=chosen, complete=False)
        matrix = lambda result, name, sub: np.frombuffer(
            self.table(self.folder(result, name) / sub)[0], np.uint8).reshape(len(self.words), -1)
        np.testing.assert_array_equal(matrix(part, "slice", "slice"), matrix(full, "full", "scores")[:, [3, 20]])
        lookup = self.table(self.folder(full, "full") / "scores")[1]["answers"]
        self.assertEqual(self.table(self.folder(part, "slice") / "slice")[1]["answers"],
                         {answer: lookup[answer] for answer in chosen})
        self.assertFalse((self.folder(part, "slice") / "editions").exists())
        self.assertNotIn("edition", part)

    def test_default_path_still_scores_with_the_shipped_profile(self):
        folder = self.root / "language"
        folder.mkdir()
        sources = made_up_sources(folder)
        args = SimpleNamespace(directional=folder / "prepared", cloze_cache=folder / "cloze", cloze_model=None,
                               similarity_out=None)
        groups = [self.answers[start:start + 6] for start in range(0, len(self.answers), 6)]
        with mock.patch.multiple(build, ANSWERS=self.answers, ANSWER_GROUPS=groups, read_reviewed_clues=lambda _: {},
                                 check_directional_inputs=lambda *_: sources.words), redirect_stdout(StringIO()):
            words, lookup, scores = build.build_directional_lookup(sources, args)
            expected_lookup, expected = build.column_builder(sources, load_profile(build.PROFILE))(self.answers)
        self.assertEqual((words, lookup), (self.words, expected_lookup))
        np.testing.assert_array_equal(scores, expected)
        self.assertIsNone(sources.channels.associations)

    def test_released_tables_are_never_written(self):
        released = self.root / "released"
        released.mkdir()
        (released / score_shards.MANIFEST).write_text("{}", encoding="utf-8")
        for work in (released, released / "inside", build.DATA_DIR / "editions" / "expanded-2012-v3"):
            with self.assertRaises(candidate.BuildError):
                candidate.check_work_folder(work, build.DATA_DIR)
        self.assertEqual(sorted(path.name for path in released.iterdir()), [score_shards.MANIFEST])

        given = ["v", "n", "--dictionary", "d", "--corpus", "c", "--gloss-model", "m", "--gloss-tokenizer", "t",
                 "--directional", "x", "--cloze-cache", "y", "--candidate-profile", "p", "--work", "w"]
        for extra in (["--study-scores", "s", "--study-association", "a"], ["--out", "o"]):
            with redirect_stderr(StringIO()) as error, self.assertRaises(SystemExit):
                build.main(given + extra)
            self.assertIn("a candidate takes no", error.getvalue())


if __name__ == "__main__":
    unittest.main()
