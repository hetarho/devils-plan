"""Label pairs with one teacher model, many pairs to a call. Names and project details are never sent, only words.

    OPENROUTER_API_KEY=... python3 -m pilot.label pairs.tsv.gz labels.json --model google/gemma-4-31b-it --cap 0.20

The output maps a row number to a score from 0 to 100. It is rewritten after every finished batch, through a temporary
file and a rename, so a run that is killed keeps what was paid for and goes on from those rows when it is started
again. A run also stops at the spending cap, but the cap counts the cost that the endpoint reports: an endpoint that
reports none leaves it without effect, and the run says so. Labelling all 43,647 pairs cost about $0.38 for two teachers."""

import argparse
import json
import os
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from . import common

LINE = re.compile(r"^\s*(\d+)[\s.):]+(\d+(?:\.\d+)?)\s*$", re.M)


def parse_batch(text, size):
    """The scores of a batch in order, or None unless every line from 1 to `size` is there and none is above 100."""
    found = {int(number): float(score) for number, score in LINE.findall(text)}
    if set(found) == set(range(1, size + 1)) and max(found.values()) <= 100:
        return [found[number] for number in range(1, size + 1)]
    return None


def save(path, output):
    """Write the labels so that a reader, or a restart after a kill, never sees half a file."""
    temporary = f"{path}.tmp"
    with open(temporary, "w", encoding="utf-8") as stream:
        json.dump(output, stream)
    os.replace(temporary, path)


def label(pairs, output, model, cap, batch=50, workers=8, endpoint=common.ENDPOINT, pause=2.0, on_batch=None):
    """Fill `output` (a dict of row number to score) and return (labelled, failed calls, dollars spent). `on_batch(output)`
    is called, under a lock, after each finished batch."""
    lock, state = threading.Lock(), {"spent": 0.0, "failed": 0}

    def run(rows):
        user = "\n".join(f"{n + 1} 힌트 {pairs[i][0]} / 정답 {pairs[i][1]}" for n, i in enumerate(rows))
        for _ in range(3):
            if state["spent"] > cap:
                return
            try:
                answer = common.ask(model, common.JUDGE_BATCH, user, len(rows) * 14, endpoint, timeout=120)
            except Exception as error:
                with lock:
                    state["failed"] += 1
                    if state["failed"] < 4:
                        print("error", type(error).__name__, error, flush=True)
                time.sleep(pause)
                continue
            with lock:
                state["spent"] += answer["cost"]
            scores = parse_batch(answer["text"], len(rows))
            if scores:
                with lock:
                    output.update({str(i): score for i, score in zip(rows, scores)})
                    if on_batch:
                        on_batch(output)
                return
            with lock:
                state["failed"] += 1

    todo = [i for i in range(len(pairs)) if str(i) not in output]
    with ThreadPoolExecutor(workers) as pool:
        list(pool.map(run, [todo[i:i + batch] for i in range(0, len(todo), batch)]))
    return len(output), state["failed"], state["spent"]


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("pairs", help="a TSV with hint and target columns, or a judgements JSON")
    parser.add_argument("output")
    parser.add_argument("--model", required=True)
    parser.add_argument("--cap", type=float, required=True, help="stop after this many dollars")
    parser.add_argument("--batch", type=int, default=50)
    parser.add_argument("--workers", type=int, default=8)
    parser.add_argument("--endpoint", default=common.ENDPOINT)
    args = parser.parse_args()
    pairs = [(hint, target) for hint, target, _ in common.read_pairs(args.pairs)]
    path = Path(args.output)
    output = json.loads(path.read_text()) if path.exists() else {}
    start = time.time()
    try:
        done, failed, spent = label(pairs, output, args.model, args.cap, args.batch, args.workers, args.endpoint,
                                    on_batch=lambda labels: save(path, labels))
    finally:
        save(path, output)
    print(f"{args.model}: {done}/{len(pairs)} labelled, {failed} failed calls, ${spent:.4f}, {time.time() - start:.0f}s")
    if done and not spent:
        print("the endpoint reported no cost, so the cap of", args.cap, "dollars did not act")


if __name__ == "__main__":
    main()
