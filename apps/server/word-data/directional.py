#!/usr/bin/env python3
"""Directional Hidden Word scores: how strongly the entered hint evokes the secret.

One frozen profile (`directional-model.json`) turns every (hint, secret) pair into a half-point game
score. A secret's column holds the base similarity of the nine meaning signals plus five directional
channels read for the hint as the cue and the secret as the response, then one non-decreasing curve.
Every column, original or added, goes through `column()`. Nothing here calls a model per hint: the
channels come from the prepared sentence postings, dictionary and link graphs and a masked-word table.

    python3 directional.py check                     # fixtures, no data needed
    python3 directional.py compare --inputs DIR --scores new.bin --reference ref.bin
"""

import argparse
import hashlib
import json
from pathlib import Path
import sqlite3
import sys
import zlib

import numpy as np

HERE = Path(__file__).resolve().parent
MODEL = HERE / "directional-model.json"
# The rows of the signal tables (broadcast.DEPTHS): 0..1 in 51 steps.
DEPTHS = np.linspace(0, 1, 51)
GRAPHS = ("basic", "standard", "wiktionary", "wikilinks")
CLOZE_TEMPLATE = ("", "라는 단어에서 연상되는 단어는", "이다.")
NEUTRAL_CUE = "어떤"
NEUTRAL_SHARE = 0.5
# Stand-in log probability of a response the template cannot score (the study's value).
UNSCORED = -25.0


def sha256(path):
    hasher = hashlib.sha256()
    with Path(path).open("rb") as stream:
        for block in iter(lambda: stream.read(1 << 22), b""):
            hasher.update(block)
    return hasher.hexdigest()


# --- the frozen profile ---------------------------------------------------------------------


def load_model(path=MODEL):
    model = json.loads(Path(path).read_text(encoding="utf-8"))
    weights = [*model["base_weights"], *model["channel_weights"].values()]
    if not np.isclose(sum(weights), 1) or min([*weights, *model["steps"]]) < -1e-7:
        raise ValueError("directional model needs non-negative weights that total one and a non-decreasing curve")
    if model["curve"] != "interpolated-display" or model["frequency_gain"] != 0:
        raise ValueError("unsupported curve")
    bounds = np.asarray(model["display_boundaries"])
    if len(bounds) + 1 != len(model["display_levels"]) or np.any(np.diff(bounds) < 0):
        raise ValueError("display levels do not match their boundaries")
    if np.any(np.diff(model["display_levels"]) < 0):
        raise ValueError("display levels must not decrease")
    return model


def verify_inputs(model, inputs, cloze_cache=None):
    """Reject a changed graph or masked-word table before any column is scored."""
    pins = model["inputs"]
    wanted = [(Path(inputs) / "graphs" / f"{name}.npz", digest) for name, digest in pins["graphs"].items()]
    if cloze_cache:
        wanted += [(Path(cloze_cache) / name, digest) for name, digest in pins["cloze"].items()]
    for path, digest in wanted:
        if not path.is_file() or sha256(path) != digest:
            raise SystemExit(f"입력 지문 불일치: {path.name}")


def encode(model, similarity):
    """Half-point bytes (0..199) for a similarity array: the broadcast curve mixed 25:75 with the
    display levels of the distribution, rounded to the half point."""
    points = np.r_[0, np.cumsum(model["steps"])]
    curve = np.floor(2 * np.interp(similarity, model["knots"], points) + 0.5).clip(0, 199).astype(np.uint8)
    levels = (2 * np.asarray(model["display_levels"])).astype(np.uint8)
    low = levels[np.searchsorted(np.asarray(model["display_boundaries"]),
                                 np.asarray(similarity, dtype=np.float32), side="right")]
    mix = model["broadcast_fraction"]
    return np.floor((1 - mix) * low + mix * curve + 0.5).astype(np.uint8)


def similarity(model, base, channels):
    """Base similarity of the nine signals plus the weighted directional channels."""
    sim = np.array(base, copy=True)
    for name, weight in model["channel_weights"].items():
        sim += weight * np.interp(channels[name], model["channel_tables"][name], DEPTHS).astype(np.float32)
    return sim


def base_similarity(model, evidence):
    """The nine base signals of one secret's evidence, combined with the frozen tables and weights."""
    import broadcast

    tables = np.array(model["base_tables"])
    return broadcast.combine(*broadcast.scaled(evidence, tables), np.asarray(model["base_weights"]))


def column(model, base, channels, index):
    """One secret's column before its own cell is set: bytes for every hint, and the similarity
    with the answer removed for ranking the nearest hints."""
    sim = similarity(model, base, channels)
    encoded = encode(model, sim)
    sim[index] = -np.inf
    return encoded, sim


def build_columns(model, answers, indices, evidence_for, channels_for, bot_hints, nearest_count, progress=None,
                  keep=None):
    """Score every secret through the one path, whether it came from the original pool or was added.

    `evidence_for(answer)` gives the nine base signals' evidence and `channels_for(answer, index)` the
    five directional rows. `bot_hints(answer, encoded, evidence)` ranks the computer presenters' hints
    from the finished scores. `keep(column, similarity)`, when given, receives each column's similarity before
    encoding (the answer's own row at -inf), so a later change of the display scale can be measured without
    scoring again. Returns the per-answer lookup and the hints × answers byte matrix."""
    matrix = np.empty((len(indices), len(answers)), np.uint8)
    lookup = {}
    for column_number, answer in enumerate(answers):
        index = indices[answer]
        evidence = evidence_for(answer)
        encoded, sim = column(model, base_similarity(model, evidence), channels_for(answer, index), index)
        if keep:
            keep(column_number, sim)
        near = np.argsort(-sim, kind="stable")[:nearest_count]
        hints = bot_hints(answer, encoded, evidence)
        if np.any(np.diff(sim[near]) > 0) or index in near or index in hints:
            raise ValueError(f"{answer}: nearest or presenter hints include the answer or are out of order")
        encoded[index] = 200
        lookup[answer] = {"nearest": near.tolist(), "botHints": hints}
        matrix[:, column_number] = encoded
        if progress and column_number % 50 == 49:
            progress(column_number + 1, len(answers))
    return lookup, matrix


# --- channels -------------------------------------------------------------------------------


class Postings:
    """Sentence membership of every word: a sorted array of sentence IDs per word."""

    def __init__(self, pieces):
        self.pieces = [np.asarray(p, np.int64) for p in pieces]
        counts = np.array([len(p) for p in self.pieces], np.int64)
        self.counts = counts.astype(np.float32)
        self.offsets = np.r_[0, np.cumsum(counts)]
        self.flat = np.concatenate(self.pieces).astype(np.int32)
        self.sentences = int(self.flat.max()) + 1
        # The study's total counts the sentences that hold a supported noun.
        self.total = int(len(np.unique(self.flat)))

    @classmethod
    def read(cls, inputs, size):
        """From the prepared evidence shards (word ID modulo 4)."""
        pieces = [None] * size
        for shard in range(4):
            path = Path(inputs) / f"evidence-{shard}.sqlite"
            with sqlite3.connect(f"{path.resolve().as_uri()}?mode=ro", uri=True) as db:
                for ident, count, blob in db.execute("SELECT id,sentence_count,delta_docids_z FROM words"):
                    docs = np.cumsum(np.frombuffer(zlib.decompress(blob), "<u4"), dtype=np.int64) if blob else np.zeros(0, np.int64)
                    if len(docs) != count:
                        raise ValueError(f"evidence shard {shard}: word {ident} lists {len(docs)} of {count} sentences")
                    pieces[ident] = docs
        return cls(pieces)

    def shared(self, index):
        """For every word, the number of sentences it shares with word `index`."""
        mask = np.zeros(self.sentences, bool)
        mask[self.pieces[index]] = True
        running = np.zeros(len(self.flat) + 1, np.int32)
        np.cumsum(mask[self.flat], out=running[1:])
        return running[self.offsets[1:]] - running[self.offsets[:-1]]

    def condition(self, index, alpha=0.5, shrink=5.0):
        """For every hint: n / (sentences of the hint + 2) × (sentence rate of the secret)^-alpha ×
        n / (n + shrink), where n counts the sentences they share. The hint is the cue, so the same
        pair read the other way round divides by the other word's sentences."""
        shared = self.shared(index)
        hits = np.flatnonzero(shared)
        c = shared[hits].astype(np.float32)
        rate = np.maximum(1, self.counts) / self.total
        out = np.zeros(len(shared), np.float32)
        out[hits] = (c / (self.counts[hits] + 2)) * np.power(rate[index], -alpha)
        out[hits] *= c / (c + shrink)
        return out


def normalized(matrix):
    """Outgoing mass shared between a cue's senses and available continuations."""
    denom = np.asarray(matrix.sum(axis=1)).ravel()
    return matrix.multiply((1 / np.maximum(1, denom))[:, None]).tocsr()


class Channels:
    """The five directional rows of one secret, each over every possible hint."""

    def __init__(self, inputs, postings=None, cloze=None, size=165038):
        from scipy import sparse
        graphs = {name: sparse.load_npz(Path(inputs) / "graphs" / f"{name}.npz") for name in GRAPHS}
        walk = normalized(graphs["basic"].maximum(graphs["standard"]).maximum(graphs["wiktionary"]))
        self.walk_in = walk.T.tocsr()
        links = normalized(graphs["wikilinks"])
        self.links_in = links.T.tocsr()
        self.postings = postings or Postings.read(inputs, size)
        self.cloze = cloze

    def rows(self, answer, index):
        return {
            "in-cond0.5k5": self.postings.condition(index),
            "in-walk2": (self.walk_in.getrow(index) @ self.walk_in).toarray().ravel(),
            "in-wikilinks": self.links_in.getrow(index).toarray().ravel(),
            "in-linkwalk": (self.links_in.getrow(index) @ self.links_in).toarray().ravel(),
            "cloze-0.5": self.cloze.row(answer),
        }


# --- masked-word prediction -----------------------------------------------------------------


def cloze_mean(logprobs):
    """`logprobs` holds each response token's log probability at its own mask (rows × tokens).
    The masks are filled at once, so a row's value is the mean over its tokens. The study stores
    these as half floats, so the value is rounded the same way."""
    return np.asarray(logprobs, np.float32).mean(axis=1).astype(np.float16).astype(np.float32)


def cloze_value(logprobs, neutral, share=NEUTRAL_SHARE):
    """Mean masked log probability minus a share of the neutral sentence's value for the response."""
    return cloze_mean(logprobs) - np.float32(share) * np.float32(neutral)


class CachedCloze:
    """Rows from the study's table of the 500 original secrets."""

    def __init__(self, folder):
        folder = Path(folder)
        self.names = {w: k for k, w in enumerate(json.loads((folder / "cloze-answers.json").read_text()))}
        self.table = np.load(folder / "cloze-lp.npy", mmap_mode="r")
        self.neutral = np.load(folder / "cloze-neutral.npy", mmap_mode="r")

    def row(self, answer):
        k = self.names[answer]
        return self.table[k].astype(np.float32) - NEUTRAL_SHARE * self.neutral[k]


class KlueCloze:
    """Fill the KLUE template '[힌트]라는 단어에서 연상되는 단어는 [MASK]이다.' for a new secret.

    `predict(rows, token_ids)` is the model call: for every sequence in `rows` it returns the log
    probability of each id of `token_ids` at the matching mask. It is injected so the server never
    needs the model and tests can use a fake; `torch_predict` is the build-time implementation."""

    def __init__(self, tokenizer, predict, hints):
        self.tokenizer, self.predict = tokenizer, predict
        self.left = tokenizer(CLOZE_TEMPLATE[1], add_special_tokens=False)["input_ids"]
        self.right = tokenizer(CLOZE_TEMPLATE[2], add_special_tokens=False)["input_ids"]
        self.cues = tokenizer(hints, add_special_tokens=False)["input_ids"]
        self.neutral_cue = tokenizer(NEUTRAL_CUE, add_special_tokens=False)["input_ids"]

    def sequence(self, cue, length):
        t = self.tokenizer
        return [t.cls_token_id, *cue, *self.left, *([t.mask_token_id] * length), *self.right, t.sep_token_id]

    def row(self, answer):
        tokens = self.tokenizer(answer, add_special_tokens=False)["input_ids"]
        if not tokens or self.tokenizer.unk_token_id in tokens:
            return np.full(len(self.cues), UNSCORED, np.float32)
        n = len(tokens)
        # The neutral cue 어떤 gives the response's own prior in the same template.
        neutral = float(np.asarray(self.predict([self.sequence(self.neutral_cue, n)], tokens), np.float32).mean())
        out = np.empty(len(self.cues), np.float32)
        for start in range(0, len(self.cues), 256):
            rows = [self.sequence(c, n) for c in self.cues[start:start + 256]]
            out[start:start + len(rows)] = cloze_value(self.predict(rows, tokens), neutral)
        return out


def torch_predict(folder, device="cuda"):
    """Build-time model call for `KlueCloze`: returns the tokenizer and `predict(rows, token_ids)`.
    Needs torch and transformers and the local KLUE RoBERTa files; nothing is downloaded."""
    import torch
    from transformers import AutoModelForMaskedLM, AutoTokenizer

    tokenizer = AutoTokenizer.from_pretrained(folder, local_files_only=True)
    model, info = AutoModelForMaskedLM.from_pretrained(
        folder, local_files_only=True, dtype=torch.float16, output_loading_info=True)
    if any("lm_head" in k or "predictions" in k for k in info["missing_keys"]):
        raise RuntimeError("masked-word head was not loaded: " + str(info["missing_keys"]))
    model = model.eval().to(device)
    head = model.lm_head if hasattr(model, "lm_head") else model.cls

    def predict(rows, token_ids):
        with torch.inference_mode():
            width = max(map(len, rows))
            ids = torch.tensor([r + [tokenizer.pad_token_id] * (width - len(r)) for r in rows], device=device)
            hidden = model.base_model(input_ids=ids, attention_mask=ids.ne(tokenizer.pad_token_id)).last_hidden_state
            masked = hidden[ids.eq(tokenizer.mask_token_id)].view(len(ids), len(token_ids), -1)
            logits = head(masked).float().log_softmax(dim=-1)
            return torch.stack([logits[:, j, token_ids[j]] for j in range(len(token_ids))], dim=1).cpu().numpy()

    return tokenizer, predict


class ClozeSource:
    """The study's table for the original secrets; the model for any added secret."""

    def __init__(self, cache, model=None, hints=None):
        self.cache = CachedCloze(cache) if cache else None
        self.model = None
        if model:
            tokenizer, predict = torch_predict(model)
            self.model = KlueCloze(tokenizer, predict, hints)

    def row(self, answer):
        if self.cache and answer in self.cache.names:
            return self.cache.row(answer)
        if self.model is None:
            raise SystemExit(f"빈칸 예측 표에 {answer}이(가) 없습니다. --cloze-model로 KLUE 모델을 지정하세요")
        return self.model.row(answer)


# --- comparing two builds ---------------------------------------------------------------------


def compare(new, reference, words, answers):
    """Byte-compare two score tables. The 95%-or-more cells of a secret other than the hint itself are the
    transitions into guessing: both tables must hold the same ones. Reports the first differing cells."""
    a = np.memmap(new, np.uint8, "r", shape=(words, answers))
    b = np.memmap(reference, np.uint8, "r", shape=(words, answers))
    diff = np.argwhere(a != b)
    high = lambda t: (t >= 190) & (t < 200)
    return {"cells": int(a.size), "different": int(len(diff)), "first": diff[:5].tolist(),
            "transitions": int(high(a).sum()), "referenceTransitions": int(high(b).sum()),
            "transitionsDiffer": int((high(a) != high(b)).sum()), "sha256": sha256(new)}


def read_cells(scores, lookup, cells):
    """Percent of (hint, secret) cells from a generated table and its lookup (words and answer order)."""
    import gzip

    with gzip.open(lookup, "rt") as stream:
        data = json.load(stream)
    words = {w: i for i, w in enumerate(data["words"])}
    answers = {a: i for i, a in enumerate(data["answers"])}
    table = np.memmap(scores, np.uint8, "r", shape=(len(words), len(answers)))
    return {(h, s): table[words[h], answers[s]] / 2 for h, s in cells if s in answers}


# --- checks -------------------------------------------------------------------------------


def check_fixture():
    model = load_model()
    n = 8
    base = np.linspace(0, 0.6, n)
    # No evidence: no sentences, no links, and a response the template cannot score.
    flat = {k: np.full(n, UNSCORED if k.startswith("cloze") else 0, np.float32) for k in model["channel_weights"]}
    sim = similarity(model, base, flat)
    first = encode(model, sim)
    assert np.all(np.diff(first.astype(int)) >= 0), "scores must not fall as the similarity rises"
    # Directional evidence only ever raises a score.
    boosted = dict(flat, **{"in-cond0.5k5": np.full(n, 0.5, np.float32)})
    assert np.all(encode(model, similarity(model, base, boosted)) >= first)
    # The two orientations read different rows: a→b has sentence evidence, b→a has none.
    forward = encode(model, similarity(model, base[:1], {k: v[:1] + (1 if k == "in-cond0.5k5" else 0) for k, v in flat.items()}))
    reverse = encode(model, similarity(model, base[:1], {k: v[:1] for k, v in flat.items()}))
    assert forward[0] > reverse[0], "orientation did not change the score"
    # Sentence evidence is directional: the hint is the cue and divides by its own sentences.
    postings = Postings([range(10), [0, 1, 2], [20, 21]])
    to_small, to_large = postings.condition(1)[0], postings.condition(0)[1]
    rate = lambda w: max(1, len(postings.pieces[w])) / postings.total
    assert np.isclose(to_small, 3 / 12 * rate(1) ** -0.5 * 3 / 8) and np.isclose(to_large, 3 / 5 * rate(0) ** -0.5 * 3 / 8)
    assert to_small != to_large and postings.condition(1)[2] == 0
    # An exact answer scores 100 and missing evidence scores the floor.
    encoded, ranking = column(model, base, flat, 3)
    assert ranking[3] == -np.inf and encoded[3] == first[3]
    assert encode(model, similarity(model, np.zeros(1), {k: v[:1] for k, v in flat.items()}))[0] <= 2
    # Half-point rounding: every byte is an integer number of half points below 100.
    ties = dict(steps=[100], knots=[0, 1], display_boundaries=[0.5], display_levels=[0.0, 95.0], broadcast_fraction=0.25)
    # 75% of the display level 190 plus 25% of the curve: x.5 half points round up, below x.5 down.
    assert list(encode(ties, np.array([0.9, 0.92, 0.88, 0.89]))) == [188, 189, 187, 187]
    sweep = encode(model, np.linspace(-0.2, 3, 4001))
    assert sweep.max() <= 199 and np.all(np.diff(sweep.astype(int)) >= 0)
    edges = np.asarray(model["display_boundaries"])
    for k in (0, len(edges) // 2, len(edges) - 1):
        below, above = encode(model, np.array([np.nextafter(np.float32(edges[k]), np.float32(-1)), edges[k]]))
        assert below <= above
    # The closest homonym sense scores: each hint takes its best sense, not the average of senses.
    try:
        import broadcast
    except ModuleNotFoundError:
        print("closest-sense fixture skipped: scipy is missing")
    else:
        word = np.zeros((2, 5), np.float32)
        sense = np.zeros((2, 2, 4), np.float32)  # senses × hints × sense signals
        sense[1, 0] = 1  # the second sense (an insect) matches the first hint fully
        sense[0, 1] = 0.5  # the first sense (a city) matches the second hint half
        got = broadcast.combine(word, sense, np.full(9, 1 / 9))
        assert np.allclose(got, [4 / 9, 2 / 9]), got
    # Cloze: simultaneous masks average, then half the neutral value is subtracted.
    got = cloze_value([[-2.0, -4.0], [-1.0, -1.0]], -6.0)
    assert np.allclose(got, [-3.0 + 3.0, -1.0 + 3.0]) and got.dtype == np.float32
    # The masked-word reader builds [CLS] cue 라는 단어에서 연상되는 단어는 [MASK]×n 이다. [SEP] and
    # reads every hint against the neutral cue 어떤.
    class Tokens:
        cls_token_id, sep_token_id, mask_token_id, pad_token_id, unk_token_id = 0, 1, 2, 3, 4

        def __call__(self, text, add_special_tokens=False):
            if isinstance(text, list):
                return {"input_ids": [self(t)["input_ids"] for t in text]}
            return {"input_ids": [10 + ord(ch) % 50 for ch in text]}

    seen = []
    value = lambda cue: -2.0 - cue[0] % 7  # a log probability that depends on the cue's first token

    def predict(rows, token_ids):
        seen.append(rows)
        return np.array([[value(r[1:2])] * len(token_ids) for r in rows])

    reader = KlueCloze(Tokens(), predict, ["가", "나다"])
    row = reader.row("사과")
    first = seen[0][0]
    assert first[0] == 0 and first[-1] == 1 and first.count(2) == 2 and first[-1 - len(reader.right):-1] == reader.right
    assert first[1:1 + len(reader.neutral_cue)] == reader.neutral_cue
    neutral = value(reader.neutral_cue)
    want = [value(c) - NEUTRAL_SHARE * neutral for c in reader.cues]
    assert np.allclose(row, want, atol=2e-3)
    assert np.all(KlueCloze(Tokens(), predict, ["가"]).row("") == UNSCORED)
    print("directional fixtures ok")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("check")
    cmp = sub.add_parser("compare")
    cmp.add_argument("--scores", required=True)
    cmp.add_argument("--reference", required=True)
    cmp.add_argument("--words", type=int, default=165038)
    cmp.add_argument("--answers", type=int, default=500)
    cells = sub.add_parser("cells")
    cells.add_argument("--scores", required=True)
    cells.add_argument("--lookup", required=True)
    args = parser.parse_args(argv)
    if args.command == "cells":
        import calibration

        pairs = [(h, s) for h, s, _ in calibration.DIRECTIONAL_IN_POOL]
        seen = read_cells(args.scores, args.lookup, pairs)
        wrong = calibration.check_directional_cells(lambda h, s: seen[(h, s)], calibration.DIRECTIONAL_IN_POOL)
        print(json.dumps({f"{h}->{s}": v for (h, s), v in seen.items()}, ensure_ascii=False), "mismatch:", wrong)
        return 1 if wrong else 0
    if args.command == "check":
        sys.path.insert(0, str(HERE))
        check_fixture()
    else:
        result = compare(args.scores, args.reference, args.words, args.answers)
        print(json.dumps(result))
        return 0 if result["different"] == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
