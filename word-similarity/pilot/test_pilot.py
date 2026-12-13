"""Checks of the pilot's scripts that need no key, no download and no GPU. A local server stands in for the chat API."""

import gzip
import hashlib
import json
import os
import re
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from unittest import mock

import numpy as np

from . import common, compare, draw, label, live


class Fake(BaseHTTPRequestHandler):
    """Answers like a judge: a score per numbered line of a batch, or one number. The first batch gets a short answer."""
    calls = 0

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        user = body["messages"][1]["content"]
        Fake.calls += 1
        assert self.headers["Authorization"] == "Bearer test-key"
        numbers = re.findall(r"^(\d+) ", user, re.M)
        if numbers:
            text = "\n".join(f"{n} {int(n) * 10}" for n in numbers[:-1 if Fake.calls == 1 else None])
        else:
            text = "일흔 75.5점" if "bad" in user else "75.5"
        answer = {"choices": [{"message": {"content": text}}], "usage": {"cost": 0.001, "prompt_tokens": 9,
                                                                            "completion_tokens": 3}}
        data = json.dumps(answer).encode()
        self.send_response(200)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args):
        pass


class Calls(unittest.TestCase):
    def setUp(self):
        Fake.calls = 0
        server = HTTPServer(("127.0.0.1", 0), Fake)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        self.endpoint = f"http://127.0.0.1:{server.server_port}/"
        patch = mock.patch.dict(os.environ, {common.KEY_VARIABLE: "test-key"})
        patch.start()
        self.addCleanup(patch.stop)

    def test_labelling_retries_a_short_answer_and_resumes(self):
        pairs = [(f"h{i}", f"t{i}") for i in range(7)]
        output = {"0": 1.0}
        done, failed, spent = label.label(pairs, output, "model", 1.0, batch=3, workers=1, endpoint=self.endpoint, pause=0)
        self.assertEqual((done, failed), (7, 1))
        self.assertEqual(output["0"], 1.0)  # a row that was already labelled is not asked again
        self.assertEqual(output["1"], 10.0)
        self.assertAlmostEqual(spent, 0.001 * Fake.calls)

    def test_labelling_stops_at_the_cap(self):
        output = {}
        label.label([("a", "b")] * 10, output, "model", 0.0, batch=2, workers=1, endpoint=self.endpoint, pause=0)
        self.assertLessEqual(Fake.calls, 2)
        self.assertLess(len(output), 10)

    def test_batch_answers_are_read_strictly(self):
        self.assertEqual(label.parse_batch("1 90\n2. 55.5\n3) 0", 3), [90, 55.5, 0])
        self.assertIsNone(label.parse_batch("1 90\n3 5", 3))
        self.assertIsNone(label.parse_batch("1 101", 1))

    def test_live_run_records_one_call_per_pair(self):
        records, summary = live.run("model@shot", [("a", "b"), ("c", "d"), ("bad", "e")], 1.0, 2, self.endpoint)
        self.assertEqual([r["v"] for r in records], [75.5, 75.5, 75.5])
        self.assertIn("ok 3", summary)
        self.assertEqual(live.run("model@zero", [("a", "b")], -1, 1, self.endpoint)[0], [None])  # over the cap: no call

    def test_a_missing_key_is_refused(self):
        with mock.patch.dict(os.environ, {common.KEY_VARIABLE: ""}), self.assertRaises(SystemExit):
            common.api_key()


class Data(unittest.TestCase):
    def test_the_committed_pairs(self):
        hints, targets, split, scores = common.read_labelled()
        self.assertEqual((len(hints), scores.shape), (43647, (43647, 2)))
        self.assertEqual(int((split == "test").sum()), 3901)
        self.assertTrue(set(targets[i] for i in np.flatnonzero(split == "test")).isdisjoint(
            targets[i] for i in np.flatnonzero(split == "train")))
        self.assertTrue(((0 <= scores) & (scores <= 100)).all())
        self.assertTrue(gzip.decompress(common.PAIRS.read_bytes()).startswith("hint\ttarget\tsplit\tgemma\tdeepseek\n".encode()))
        digest = hashlib.sha256(common.PAIRS.read_bytes()).hexdigest()
        self.assertIn(digest, (common.HERE / "README.md").read_text(encoding="utf-8"))

    def test_the_drawing_is_repeatable_and_keeps_held_out_pairs_out(self):
        rng = np.random.default_rng(0)
        words = [f"w{i}" for i in range(400)]
        answers = {words[i]: {"nearest": [int(x) for x in rng.choice(400, 450, replace=True)]} for i in range(150)}
        scores = rng.integers(0, 201, (400, 150)).astype(float) / 2
        vectors = rng.normal(size=(400, 8)).astype(np.float32)
        vectors /= np.linalg.norm(vectors, axis=1, keepdims=True)
        held = ({"w3"}, {("w10", "w3"), ("w3", "w10")})
        first = draw.draw(words, list(answers), answers, scores, vectors, *held)
        self.assertEqual(first, draw.draw(words, list(answers), answers, scores, vectors, *held))
        self.assertNotIn(("w10", "w3"), [(h, t) for h, t, _ in first])
        self.assertEqual({s for h, t, s in first if t == "w3"} - {"test"}, set())
        self.assertGreater(len(first), 1000)

    def test_a_held_out_list_may_name_pairs_or_targets(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder, "held.tsv")
            path.write_text("a\tb\nlonely\n", encoding="utf-8")
            self.assertEqual(draw.read_held_out(path), ({"b", "lonely"}, {("a", "b"), ("b", "a")}))


class Comparing(unittest.TestCase):
    def test_a_series_that_orders_like_the_ratings_scores_one_and_a_reversed_ordering_is_counted(self):
        pairs = [(f"h{i}", f"t{i % 3}", [["ws", float(i)]]) for i in range(9)]
        pairs += [("near", "t0", [["closer", "far"]]), ("far", "t0", [])]
        good = np.array([float(i) for i in range(9)] + [5.0, 9.0])
        lines = compare.report(pairs, {"good": good})
        self.assertIn("  good                         rho 1.000", lines)
        self.assertEqual(compare.orderings(pairs, good), (1, 0, 1))
        self.assertEqual(compare.orderings(pairs, np.array([0.0] * 11)), (0, 1, 1))

    def test_repetition(self):
        self.assertIn("same 0.500", compare.repeat([1, 2, 3, 4], [1, 2, 4, 5]))


class Hygiene(unittest.TestCase):
    def test_no_key_is_stored_and_the_scripts_take_everything_from_arguments(self):
        for path in Path(__file__).parent.glob("*.py"):
            text = path.read_text(encoding="utf-8")
            self.assertIsNone(re.search(r"sk-[A-Za-z0-9_-]{16}", text), path.name)
            for start in ("/Us" + "ers/", "/pri" + "vate/", "/ho" + "me/"):
                self.assertNotIn(start, text, path.name)


if __name__ == "__main__":
    unittest.main()
