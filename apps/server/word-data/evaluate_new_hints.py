"""Rank 20,000 extra hints (not in the game vocabulary) against an answer bank and check whether the ranks could be scores (T273).

The pilot gave hints outside the 165,038-word vocabulary only a rank: KURE similarity of the title and of its Wikipedia lead,
a masked-word probability, and whether the lead names the answer, fused by reciprocal ranks. A rank is not a game score.
This script recomputes those ranks against the answer count of an edition and measures what a rank-to-percent map would cost,
on hints the game scores for real (the pilot's 1,239 vocabulary probes). Nothing here ships and nothing reads it at play.

    python3 evaluate_new_hints.py ranks  --study <pilot dir> --table <edition dir> --out <dir>     # GPU, about 10 minutes
    python3 evaluate_new_hints.py report --study <pilot dir> --table <edition dir> --ranks <dir> [--old-table <dir>@500]

<pilot dir> holds `work/vocab-final.pkl` (20,000 new titles with their leads, plus the 1,239 probes), `work/kure-words.npy`,
`inputs/kure` and `inputs/cloze` (KLUE RoBERTa), `inputs/opendict`. The rules below were fixed before any table was read:
- a rank is among all answer columns of the edition, the hint's own column masked, ties averaged;
- the percent map is the closest non-decreasing step function of log-rank to the game's percent (pool-adjacent violators),
  fitted on the even-numbered probes and read on the odd-numbered ones, then the other way round;
- a transition is a cell the game scores 95% or more; a miss is a game transition the map scores lower, a premature one the reverse.
"""

import argparse
import gzip
import json
import re
import sys
import xml.etree.ElementTree as ET
from collections import defaultdict
from itertools import groupby
from pathlib import Path

import numpy as np

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE))
from evaluate_direction import Table  # noqa: E402
import library  # noqa: E402, F401  (finds word_similarity)
from word_similarity.signals import WORD, noun_lookup  # noqa: E402

TRANSITION = 95.0
EXAMPLES = ["에펠탑", "성급함", "데이트코스"]
RELATION_KINDS = ("비슷한말", "상위어", "하위어")
PERCENT_BUCKETS = [(0, 20), (20, 50), (50, 80), (80, 95), (95, 100.1)]


def rankdata(values, method="average", axis=None):
    """Ranks from 1 (smallest), ties averaged, along `axis` (the last one for a matrix); numpy only."""
    a = np.asarray(values, float)
    if a.ndim == 2:
        return np.stack([rankdata(row) for row in a])
    order = np.argsort(a, kind="stable")
    sa = a[order]
    first = np.r_[True, sa[1:] != sa[:-1]]
    start = np.flatnonzero(first)
    end = np.r_[start[1:], len(a)]
    mid = (start + end + 1) / 2
    out = np.empty(len(a))
    out[order] = np.repeat(mid, end - start)
    return out


def read_pickle(path):
    import pickle

    with Path(path).open("rb") as source:
        return pickle.load(source)


def answers_of(table_dir):
    with gzip.open(Path(table_dir) / "association.json.gz", "rt", encoding="utf-8") as source:
        return json.load(source)


def embed(study, texts, secrets):
    """Cosine of each text with each secret, KURE on the GPU in half precision, texts sorted by length."""
    import torch
    from transformers import AutoModel, AutoTokenizer

    source = study / "inputs/kure"
    pool = json.loads((source / "1_Pooling/config.json").read_text())
    tokenizer = AutoTokenizer.from_pretrained(source, local_files_only=True)
    model = AutoModel.from_pretrained(source, local_files_only=True, dtype=torch.float16).eval().to("cuda")
    sec = torch.from_numpy(secrets).to("cuda").float()
    out = np.empty((len(texts), len(secrets)), np.float16)
    order = sorted(range(len(texts)), key=lambda i: len(texts[i]))
    with torch.inference_mode():
        for start in range(0, len(texts), 64):
            ix = order[start : start + 64]
            tok = tokenizer([texts[i] for i in ix], padding=True, truncation=True, max_length=144, return_tensors="pt").to("cuda")
            h = model(**tok).last_hidden_state
            if pool["pooling_mode_cls_token"]:
                v = h[:, 0].float()
            else:
                v = (h.float() * tok.attention_mask[:, :, None]).sum(1) / tok.attention_mask.sum(1)[:, None]
            out[ix] = (torch.nn.functional.normalize(v, dim=1) @ sec.T).cpu().numpy()
    return out


def cloze(study, hints, answers):
    """Mean log probability of each answer's word pieces at masks after `<hint>라는 단어에서 연상되는 단어는`; the same template as the pilot."""
    import torch
    from transformers import AutoModelForMaskedLM, AutoTokenizer

    path = study / "inputs/cloze"
    tok = AutoTokenizer.from_pretrained(path, local_files_only=True)
    model = AutoModelForMaskedLM.from_pretrained(path, local_files_only=True, dtype=torch.float16).eval().to("cuda")
    head = model.lm_head if hasattr(model, "lm_head") else model.cls
    ids = tok(answers, add_special_tokens=False)["input_ids"]
    by = defaultdict(list)
    for j, t in enumerate(ids):
        if t and tok.unk_token_id not in t:
            by[len(t)].append(j)
    left = tok("라는 단어에서 연상되는 단어는", add_special_tokens=False)["input_ids"]
    right = tok("이다.", add_special_tokens=False)["input_ids"]
    cue_ids = tok(hints, add_special_tokens=False)["input_ids"]

    def record(cue, n):
        return [tok.cls_token_id, *cue, *left, *([tok.mask_token_id] * n), *right, tok.sep_token_id]

    def values(rows, token_ids, n):
        width = max(map(len, rows))
        a = torch.tensor([r + [tok.pad_token_id] * (width - len(r)) for r in rows], device="cuda")
        h = model.base_model(input_ids=a, attention_mask=a.ne(tok.pad_token_id)).last_hidden_state
        masked = h[a.eq(tok.mask_token_id)].view(len(a), n, -1)
        logits = head(masked).float().log_softmax(dim=-1)
        total = 0.0
        for k in range(n):
            total = total + logits[:, k].index_select(1, token_ids[:, k])
        return total / n

    out = np.full((len(hints), len(answers)), -25.0, np.float16)
    neutral = np.full(len(answers), -25.0, np.float32)
    with torch.inference_mode():
        for n, group in sorted(by.items()):
            t = torch.tensor([ids[i] for i in group], device="cuda")
            neutral[group] = values([record(tok("어떤", add_special_tokens=False)["input_ids"], n)], t, n)[0].cpu().numpy()
            for i in range(0, len(hints), 256):
                rows = [record(c, n) for c in cue_ids[i : i + 256]]
                out[i : i + len(rows)][:, group] = values(rows, t, n).cpu().numpy()
            print("cloze length", n, "done", flush=True)
    return out, neutral


def fuse(word, lead, lp, neutral, mention):
    """The pilot's fusion: reciprocal ranks of three similarities, plus the lead-mention channel; best = rank 1."""
    ranks = [rankdata(-z, method="average", axis=1) for z in (word.astype(float), lead.astype(float), lp.astype(float) - 0.5 * neutral)]
    mrank = rankdata(-mention, axis=1)
    fused = sum(1 / (20 + r) for r in ranks) + np.where(mention, 1 / (20 + mrank), 0)
    return rankdata(-fused, axis=1)


def command_ranks(args):
    study, table = Path(args.study), answers_of(args.table)
    answers = list(table["answers"])
    vocab = table["words"]
    index = {w: i for i, w in enumerate(vocab)}
    records = read_pickle(study / "work/vocab-final.pkl")
    hints = list(records)
    secrets = np.array(np.load(study / "work/kure-words.npy", mmap_mode="r")[[index[w] for w in answers]])
    word = embed(study, hints, secrets)
    lead = embed(study, [w + " — " + records[w]["lead"] for w in hints], secrets)
    lp, neutral = cloze(study, hints, answers)
    noun = noun_lookup(set(vocab) | set(hints))
    ranks = np.empty((len(hints), len(answers)), np.float32)
    column = {a: j for j, a in enumerate(answers)}
    for lo in range(0, len(hints), 300):
        hi = min(len(hints), lo + 300)
        mention = np.zeros((hi - lo, len(answers)))
        for i, w in enumerate(hints[lo:hi]):
            for hit in {noun(token) for token in WORD.findall(records[w]["lead"])}:
                if hit in column and hit != w:
                    mention[i, column[hit]] = 1
        word_lo, lead_lo = word[lo:hi], lead[lo:hi]
        r = fuse(word_lo, lead_lo, lp[lo:hi], neutral, mention)
        for i, w in enumerate(hints[lo:hi]):
            if w in column:  # the hint is itself an answer: mask its own column, as the pilot did
                row = r[i].copy()
                row[column[w]] = np.inf
                r[i] = rankdata(row, method="average")
        ranks[lo:hi] = r
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    np.save(out / "ranks.npy", ranks)
    (out / "hints.json").write_text(json.dumps({"hints": hints, "answers": answers}, ensure_ascii=False))
    print("ranks", ranks.shape, flush=True)


def isotonic(x, y):
    """Closest non-decreasing step function of x to y (pool adjacent violators); returns a function."""
    order = np.argsort(x, kind="stable")
    xs, ys = x[order], y[order].astype(float)
    blocks = []  # [sum, count]
    for value in ys:
        blocks.append([value, 1])
        while len(blocks) > 1 and blocks[-2][0] / blocks[-2][1] > blocks[-1][0] / blocks[-1][1]:
            s, c = blocks.pop()
            blocks[-1][0] += s
            blocks[-1][1] += c
    fitted = np.concatenate([np.full(c, s / c) for s, c in blocks])

    def predict(q):
        return np.interp(q, xs, fitted)

    return predict


def compact(word):
    return re.sub(r"\s+", "", word or "")


def gather_relations(study, answers, hints):
    cache = Path(study) / "work/new-hints-relations.json"
    key = [len(answers), len(hints)]
    if cache.exists():
        stored = json.loads(cache.read_text())
        if stored["key"] == key:
            return [tuple(t) for t in stored["found"]]
    eligible, wanted, found = set(hints), set(answers), set()
    for file in sorted((Path(study) / "inputs/opendict").glob("*.xml")):
        for _, node in ET.iterparse(file, events=("end",)):
            if node.tag != "item":
                continue
            w = compact(node.findtext("wordInfo/word"))
            if w in eligible:
                for r in node.findall("senseInfo/relation_info"):
                    kind = r.findtext("type")
                    target = compact(re.sub(r"\d+$", "", r.findtext("word") or ""))
                    if target in wanted and kind in RELATION_KINDS and target != w:
                        found.add((kind, w, target))
            node.clear()
    found = sorted(found)
    cache.write_text(json.dumps({"key": key, "found": found}, ensure_ascii=False))
    return found


def command_report(args):
    study = Path(args.study)
    meta = json.loads((Path(args.ranks) / "hints.json").read_text())
    ranks = np.load(Path(args.ranks) / "ranks.npy", mmap_mode="r")
    hints, answers = meta["hints"], meta["answers"]
    hint_row = {h: i for i, h in enumerate(hints)}
    answer_col = {a: j for j, a in enumerate(answers)}
    table = Table(args.table)
    report = {"answers": len(answers), "new_hints": sum(1 for h in hints), "table": str(args.table)}

    # 1. the 에펠탑 example, old bank against the new
    ex = {}
    old_dir = args.old_table.split("@")[0] if args.old_table else None
    for hint, secret in [("에펠탑", "파리")]:
        if hint in hint_row and secret in answer_col:
            ex[f"{hint}→{secret}"] = {
                "new_rank": float(ranks[hint_row[hint], answer_col[secret]]),
                "of": len(answers),
                "pilot_rank_500": 1.0,
                "pilot_of": 500,
            }
    report["eiffel"] = ex

    # 2. probes: vocabulary words the game scores, ranked by the pilot method, against the game's own cells
    probes = [h for h in hints if h in table.words]
    cells = []  # (probe index, rank, game percent)
    top1 = top5 = mrr = 0.0
    kept = []
    for pi, h in enumerate(probes):
        r = np.array(ranks[hint_row[h]], float)
        g = table.matrix[table.words[h]][[table.answers[a] for a in answers]].astype(float) / 2
        if h in answer_col:
            r[answer_col[h]] = np.inf
            g = g.copy()
            g[answer_col[h]] = -1
        kept.append((h, r, g))
        best = g.max()
        winners = np.flatnonzero(g == best)
        top1 += float(np.mean(r[winners] == r.min()))
        top5 += float(np.mean(r[winners] <= 5))
        mrr += float(np.mean(1 / r[winners]))
    n = len(kept)
    report["probes"] = {
        "count": n,
        "game_best_in_pilot_top1": top1 / n,
        "game_best_in_pilot_top5": top5 / n,
        "game_best_mrr": mrr / n,
    }
    # percent map, fitted on one half of the probes, read on the other
    errors = {"abs": [], "g": [], "p": []}
    folds = [[k for k in range(n) if k % 2 == f] for f in (0, 1)]
    for fit, test in [(folds[0], folds[1]), (folds[1], folds[0])]:
        x = np.concatenate([np.log(kept[k][1][np.isfinite(kept[k][1])]) for k in fit])
        y = np.concatenate([kept[k][2][np.isfinite(kept[k][1])] for k in fit])
        predict = isotonic(x, y)
        for k in test:
            fin = np.isfinite(kept[k][1])
            p = predict(np.log(kept[k][1][fin]))
            errors["abs"].append(np.abs(p - kept[k][2][fin]))
            errors["g"].append(kept[k][2][fin])
            errors["p"].append(p)
    g = np.concatenate(errors["g"])
    p = np.concatenate(errors["p"])
    ae = np.concatenate(errors["abs"])
    hi_g, hi_p = g >= TRANSITION, p >= TRANSITION
    report["map"] = {
        "cells": int(g.size),
        "mean_abs_error": float(ae.mean()),
        "by_game_percent": {
            f"{lo}-{hi}": {"cells": int(m.sum()), "mean_abs_error": float(ae[m].mean()) if m.any() else None}
            for lo, hi in PERCENT_BUCKETS
            for m in [(g >= lo) & (g < hi)]
        },
        "game_transition_cells": int(hi_g.sum()),
        "missed": int((hi_g & ~hi_p).sum()),
        "premature": int((~hi_g & hi_p).sum()),
        "predicted_transition_cells": int(hi_p.sum()),
        "transition_cells_hit": int((hi_g & hi_p).sum()),
        "probes_with_game_transition": int(sum(1 for _, _, gg in kept if (gg >= TRANSITION).any())),
    }
    if (g >= TRANSITION).any():
        report["map"]["error_at_game_transitions"] = float(ae[hi_g].mean())

    # 3. held-out relations of the new hints: upper terms, lower terms, synonyms
    new_only = [h for h in hints if h not in table.words]
    found = gather_relations(study, answers, new_only)
    rel = {}
    for kind, items in groupby(sorted(found), key=lambda t: t[0]):
        cases = list(items)
        rk = np.array([ranks[hint_row[w], answer_col[a]] for _, w, a in cases])
        cues = defaultdict(list)
        for _, w, a in cases:
            cues[w].append(ranks[hint_row[w], answer_col[a]])
        best = np.array([min(v) for v in cues.values()])
        rel[kind] = {
            "relationships": len(cases),
            "cues": len(cues),
            "median_rank": float(np.median(rk)),
            "top5": float(np.mean(rk <= 5)),
            "top20": float(np.mean(rk <= 20)),
            "cue_best_top5": float(np.mean(best <= 5)),
            "cue_best_top20": float(np.mean(best <= 20)),
        }
    report["relations"] = rel
    labelled = defaultdict(set)
    for _, w, a in found:
        labelled[w].add(a)
    top = [(w, answers[int(np.argmin(ranks[hint_row[w]]))]) for w in labelled]
    report["relation_cues_whose_rank1_is_not_labelled"] = {
        "cues": len(top),
        "count": sum(1 for w, a in top if a not in labelled[w]),
        "note": "labels are sparse, so this is an upper bound on false positives, not a measurement of them",
    }

    # 4. what the closest answers look like for the examples, for a human reading
    report["examples"] = {
        h: [(answers[j], float(ranks[hint_row[h], j])) for j in np.argsort(ranks[hint_row[h]])[:5]] for h in EXAMPLES if h in hint_row
    }
    # 5. coverage: new hints with a rank-1 answer mentioned in the lead (the only evidence a score could rest on)
    print(json.dumps(report, ensure_ascii=False, indent=1))


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    a = sub.add_parser("ranks")
    a.add_argument("--study", required=True)
    a.add_argument("--table", required=True)
    a.add_argument("--out", required=True)
    b = sub.add_parser("report")
    b.add_argument("--study", required=True)
    b.add_argument("--table", required=True)
    b.add_argument("--ranks", required=True)
    b.add_argument("--old-table")
    args = parser.parse_args()
    {"ranks": command_ranks, "report": command_report}[args.command](args)


if __name__ == "__main__":
    main()
