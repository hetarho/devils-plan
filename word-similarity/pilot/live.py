"""Measure a model that scores one pair per call, as a game would: latency, cost, tokens and the scores themselves.

    OPENROUTER_API_KEY=... python3 -m pilot.live judgements.json out.json google/gemma-4-31b-it@zero --cap 0.30

Each model is `name@zero` (the instruction alone) or `name@shot` (with worked examples). The output maps each model to one
record per row of the input: milliseconds, dollars, tokens, the score `v` (None when the answer had no number) and the
provider. `pilot.compare` leaves the worked examples' targets out of the broadcast figures of a `@shot` series. The spending
cap counts the cost that the endpoint reports; an endpoint that reports none leaves it without effect."""

import argparse
import json
import statistics
import threading
from concurrent.futures import ThreadPoolExecutor

from . import common

LOCK = threading.Lock()


def measure(model, shots, hint, target, spent, cap, endpoint):
    """One call. `spent` is a one-item list that all calls add their cost to, so that the run can stop at the cap."""
    if spent[0] > cap:
        return None
    system = common.judge_with_examples() if shots else common.JUDGE
    try:
        answer = common.ask(model, system, f"힌트: {hint}\n정답: {target}", 16, endpoint, timeout=30)
    except Exception as error:
        return {"err": str(error)[:160]}
    with LOCK:
        spent[0] += answer["cost"]
    usage = answer["usage"]
    return {"ms": answer["ms"], "cost": answer["cost"], "tin": usage.get("prompt_tokens"),
            "tout": usage.get("completion_tokens"), "v": common.first_score(answer["text"]), "raw": answer["text"][:40],
            "prov": answer["provider"]}


def run(model_spec, pairs, cap, workers=6, endpoint=common.ENDPOINT):
    """The records of one `model@zero` or `model@shot` over `pairs`, and a line that summarises them."""
    model, mode = model_spec.split("@")
    spent = [0.0]
    with ThreadPoolExecutor(workers) as pool:
        records = list(pool.map(lambda pair: measure(model, mode == "shot", pair[0], pair[1], spent, cap, endpoint),
                                pairs))
    good = [r for r in records if r and "ms" in r]
    if not good:
        return records, f"{model_spec}: no answers"
    ms = sorted(r["ms"] for r in good)
    bad = len(records) - sum(r is not None and r.get("v") is not None for r in records)
    tokens = f"{statistics.mean(r['tin'] or 0 for r in good):.0f}+{statistics.mean(r['tout'] or 0 for r in good):.1f}"
    return records, (f"{model_spec}: ok {len(good)} bad {bad} p50 {ms[len(ms) // 2]:.0f} p95 {ms[int(len(ms) * .95)]:.0f} "
                     f"max {ms[-1]:.0f} ms | tokens {tokens} | ${sum(r['cost'] for r in good) / len(good) * 1000:.4f} "
                     f"per 1000 | provider {sorted({str(r['prov']) for r in good})} | spent ${spent[0]:.4f}")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("pairs", help="a TSV with hint and target columns, or a judgements JSON")
    parser.add_argument("output")
    parser.add_argument("models", nargs="+", help="model@zero or model@shot")
    parser.add_argument("--cap", type=float, default=0.3, help="stop each model after this many dollars")
    parser.add_argument("--endpoint", default=common.ENDPOINT)
    args = parser.parse_args()
    pairs = [(hint, target) for hint, target, _ in common.read_pairs(args.pairs)]
    results = {}
    for spec in args.models:
        records, summary = run(spec, pairs, args.cap, endpoint=args.endpoint)
        results[spec] = records
        print(summary, flush=True)
        with open(args.output, "w", encoding="utf-8") as stream:
            json.dump(results, stream, ensure_ascii=False)


if __name__ == "__main__":
    main()
