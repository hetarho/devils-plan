"""The dictionary and link index, imported from small made-up inputs with their own digests."""

import contextlib
import gzip
import io
import json
import sqlite3
import tempfile
import unittest
import zlib
from pathlib import Path
from unittest import mock

import numpy as np

from word_similarity import sources

WORDS = ["도시", "파리", "곤충"]


def write(path, schema, **rows):
    with contextlib.closing(sqlite3.connect(path)) as db, db:
        db.executescript(schema)
        for table, values in rows.items():
            db.executemany(f"INSERT INTO {table} VALUES({','.join('?' * len(values[0]))})", values)


def made_up_inputs(folder):
    """The prepared files for three words, the vocabulary file, and a manifest that pins them all."""
    write(folder / "lexicon.sqlite", "CREATE TABLE senses(source,word,reference,gloss);"
          "CREATE TABLE relations(source,word,kind,target)",
          senses=[("standard", "파리", 1, "곤충."), ("basic", "파리", 1, "작은 곤충.")], relations=[("basic", "파리", "상위어", "곤충")])
    write(folder / "urimalsaem.sqlite", "CREATE TABLE senses(word,sense_id,gloss,domain);"
          "CREATE TABLE links(word,sense_id,kind,target,target_sense)",
          senses=[("파리", 2, "프랑스의 수도.", "지명")], links=[("도시", 7, "하위어", "파리", 2)])
    blob = lambda values, kind: zlib.compress(np.array(values, kind).tobytes())
    for shard in range(4):
        words = [(0, "도시", 2, blob([3, 1], "<u4"), blob([1, 2], "<u4"), blob([3, 1], "<f4"), 4.0)] if shard == 0 else []
        words += [(shard, WORDS[shard], 0, None, None, None, 0.0)] if shard in (1, 2) else []
        write(folder / f"evidence-{shard}.sqlite", "CREATE TABLE words(id,word,sentence_count,delta_docids_z,targets_z,"
              "link_weights_z,out_sum)", **({"words": words} if words else {}))
    prepared = {path.name: {"bytes": path.stat().st_size, "sha256": sources.sha256(path)} for path in sorted(folder.iterdir())}
    vocabulary = folder / "vocabulary.json.gz"
    vocabulary.write_bytes(gzip.compress(json.dumps({"words": WORDS}).encode(), mtime=0))
    return vocabulary, {"prepared": prepared, "vocabulary": {"words": 3, "sha256": sources.sha256(vocabulary)},
                        "expected": {"definedWords": 1, "wordGlossPairs": 3, "typedRelations": 1, "directedLinks": 2}}


class Import(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        (self.folder / "inputs").mkdir()
        self.vocabulary, self.spec = made_up_inputs(self.folder / "inputs")
        patch = mock.patch.object(sources, "manifest", lambda: self.spec)
        patch.start()
        self.addCleanup(patch.stop)

    def run_import(self, out, stop_after=None):
        with contextlib.redirect_stdout(io.StringIO()):
            return sources.run_import(self.folder / "inputs", self.vocabulary, self.folder / out, stop_after)

    def test_an_interrupted_import_resumes_to_the_same_index(self):
        self.assertIsNone(self.run_import("stopped", stop_after="senses"))
        digests = []
        for out in ("stopped", "whole"):
            with contextlib.closing(sources.readonly(self.run_import(out))) as db:
                report = sources.coverage(db)
            self.assertTrue(report["matches_research"], report)
            digests.append(report["digest"])
        self.assertEqual(*digests)

    def test_another_vocabulary_is_refused(self):
        self.assertEqual(sources.vocabulary(self.vocabulary, self.spec), WORDS)
        self.vocabulary.write_bytes(gzip.compress(json.dumps({"words": WORDS[::-1]}).encode(), mtime=0))
        with self.assertRaises(SystemExit):
            sources.vocabulary(self.vocabulary, self.spec)


if __name__ == "__main__":
    unittest.main()
