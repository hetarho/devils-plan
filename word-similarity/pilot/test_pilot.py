"""Checks of the pilot's scripts that need no key, no download and no GPU. A local server stands in for the chat API."""

import gzip
import hashlib
import json
import os
import re
import signal
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from unittest import mock

import numpy as np

from . import common, compare, draw, label, live


class Fake(BaseHTTPRequestHandler):
    """Answers like a judge: a score per numbered line of a batch, or one number. The first batch gets a short answer."""
    calls = 0
    delay = 0.0

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        user = body["messages"][1]["content"]
        Fake.calls += 1
        time.sleep(Fake.delay)
        assert self.headers["Authorization"] == "Bearer test-key"
        numbers = re.findall(r"^(\d+) ", user, re.M)
        if numbers:
            text = "\n".join(f"{n} {int(n) * 10}" for n in numbers[:-1 if Fake.calls == 1 else None])
        else:
            text = "일흔 75.5점" if "bad" in user else "75.5"
        answer = {"provider": "fake-provider", "choices": [{"message": {"content": text}}], "usage": {"cost": 0.001, "prompt_tokens": 9,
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
        Fake.delay = 0.0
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

    def test_labels_are_saved_as_the_run_goes_and_survive_a_kill(self):
        Fake.delay = 0.15
        with tempfile.TemporaryDirectory() as folder:
            pairs, output = Path(folder, "pairs.tsv"), Path(folder, "labels.json")
            pairs.write_text("hint\ttarget\n" + "".join(f"h{i}\tt{i}\n" for i in range(80)), encoding="utf-8")
            run = subprocess.Popen([sys.executable, "-m", "pilot.label", str(pairs), str(output), "--model", "m",
                                    "--cap", "5", "--batch", "2", "--workers", "1", "--endpoint", self.endpoint],
                                   cwd=Path(__file__).parent.parent, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            self.addCleanup(run.kill)
            deadline = time.time() + 20
            while time.time() < deadline and not (output.exists() and len(json.loads(output.read_text())) >= 6):
                time.sleep(0.05)
            run.send_signal(signal.SIGTERM)
            run.wait(10)
            kept = json.loads(output.read_text())  # whole, not half a file
            self.assertGreaterEqual(len(kept), 6)
            self.assertLess(len(kept), 80)
            self.assertFalse(Path(f"{output}.tmp").exists() and run.returncode == 0)
            # A restart goes on from what was kept and pays only for the rest.
            Fake.delay, Fake.calls = 0.0, 5
            done, _, _ = label.label([(f"h{i}", f"t{i}") for i in range(80)], kept, "m", 5.0, batch=2, workers=1,
                                     endpoint=self.endpoint, pause=0)
            self.assertEqual(done, 80)
            self.assertEqual(Fake.calls, 5 + (80 - len(json.loads(output.read_text()))) // 2)

    def test_batch_answers_are_read_strictly(self):
        self.assertEqual(label.parse_batch("1 90\n2. 55.5\n3) 0", 3), [90, 55.5, 0])
        self.assertIsNone(label.parse_batch("1 90\n3 5", 3))
        self.assertIsNone(label.parse_batch("1 101", 1))

    def test_live_run_records_one_call_per_pair(self):
        records, summary = live.run("model@shot", [("a", "b"), ("c", "d"), ("bad", "e")], 1.0, 2, self.endpoint)
        self.assertEqual([r["v"] for r in records], [75.5, 75.5, 75.5])
        self.assertEqual({r["prov"] for r in records}, {"fake-provider"})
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


class Revisions(unittest.TestCase):
    def test_another_model_needs_its_own_revision(self):
        done = subprocess.run([sys.executable, "-m", "pilot.train", "--model", "klue/roberta-large"],
                              cwd=Path(__file__).parent.parent, capture_output=True, text=True)
        self.assertEqual(done.returncode, 2)
        self.assertIn("needs its own --revision", done.stderr)


class Comparing(unittest.TestCase):
    def test_a_series_that_orders_like_the_ratings_scores_one_and_a_reversed_ordering_is_counted(self):
        pairs = [(f"h{i}", f"t{i % 3}", [["ws", float(i)]]) for i in range(9)]
        pairs += [("near", "t0", [["closer", "far"]]), ("far", "t0", [])]
        good = np.array([float(i) for i in range(9)] + [5.0, 9.0])
        lines = compare.report(pairs, {"good": good})
        self.assertIn("  good                         rho 1.000", lines)
        self.assertEqual(sum(line.startswith("broadcast") for line in lines), 0)
        self.assertEqual(compare.orderings(pairs, good), (1, 0, 1))
        self.assertEqual(compare.orderings(pairs, np.array([0.0] * 11)), (0, 1, 1))

    def test_a_series_prompted_with_the_examples_loses_their_targets_from_the_broadcast_only(self):
        example = sorted(common.EXAMPLE_TARGETS)[0]
        pairs = [(f"h{i}", example if i < 4 else f"t{i}", [["fit", float(i)]]) for i in range(10)]
        pairs += [(f"w{i}", example, [["ws", float(i)]]) for i in range(5)]
        values = np.array([9.0, 8, 7, 6, 4, 5, 6, 7, 8, 9] + [float(i) for i in range(5)])
        plain = compare.report(pairs, {"table": values, "x": values + 0.5})
        prompted = compare.report(pairs, {"table": values, "x": values + 0.5}, prompted={"x"})
        self.assertEqual(plain.count("broadcast, all: 10 pairs, 7 targets"), 1)
        self.assertTrue(any("(6 pairs; left out: 4 with a worked example's target, 0 without a score)" in line for line in prompted))
        self.assertFalse(any("left out" in line for line in plain))
        # The ratings (WS-353 style) are not broadcast clues and keep every pair.
        start = prompted.index("WS-353 style ratings: 5 pairs, 1 targets")
        self.assertFalse(any("left out" in line for line in prompted[start:prompted.index("broadcast, all: 10 pairs, 7 targets")]))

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
