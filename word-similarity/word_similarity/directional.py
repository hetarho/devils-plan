"""Score how strongly a hint evokes a target, from a coefficient profile.

A profile (`profile.json`) is data: weights, transform tables and one non-decreasing curve. A target's column holds
the base similarity of the nine meaning signals plus five directional channels, read with the hint as the cue and
the target as the response, and then the curve. Every pair goes through the same path, so there is no rule for a
single word. Nothing here calls a model per hint: the channels come from prepared sentence postings, dictionary and
link graphs and a masked-word table.
"""

import json
from pathlib import Path
import sqlite3
import zlib

import numpy as np
from scipy import sparse

from .closest_sense import DEPTHS, combine, scaled
from .sources import sha256

# The profile that ships with the library. Any other file of the same form works.
PROFILE = Path(__file__).resolve().parents[1] / "profile.json"
GRAPHS = ("basic", "standard", "wiktionary", "wikilinks")
CLOZE_TEMPLATE = ("", "라는 단어에서 연상되는 단어는", "이다.")
NEUTRAL_CUE = "어떤"
NEUTRAL_SHARE = 0.5
# Stand-in log probability of a response the template cannot score (the study's value).
UNSCORED = -25.0


# --- the profile and its curve ----------------------------------------------------------------


def load_model(path=PROFILE):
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
    """Half-point bytes (0..199) for a similarity array: the fitted curve and the display levels, mixed by
    `broadcast_fraction` (25:75 in the shipped profile) and rounded to the half point."""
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
    """The nine base signals of one target's evidence, combined with the profile's tables and weights."""
    return combine(*scaled(evidence, np.array(model["base_tables"])), np.asarray(model["base_weights"]))


def column(model, base, channels, index):
    """One target's column: bytes for every hint, and the similarity with the target itself at -inf, for ranking
    the nearest hints."""
    sim = similarity(model, base, channels)
    encoded = encode(model, sim)
    sim[index] = -np.inf
    return encoded, sim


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
        """For every hint: n / (sentences of the hint + 2) × (sentence rate of the target)^-alpha ×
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
    """The five directional rows of one target, each over every possible hint. `inputs` is the folder of prepared
    files, `size` the number of vocabulary words and `cloze` the source of masked-word rows."""

    def __init__(self, inputs, size, cloze, postings=None):
        graphs = {name: sparse.load_npz(Path(inputs) / "graphs" / f"{name}.npz") for name in GRAPHS}
        walk = normalized(graphs["basic"].maximum(graphs["standard"]).maximum(graphs["wiktionary"]))
        self.walk_in = walk.T.tocsr()
        links = normalized(graphs["wikilinks"])
        self.links_in = links.T.tocsr()
        self.postings = postings or Postings.read(inputs, size)
        self.cloze = cloze

    def rows(self, target, index):
        return {
            "in-cond0.5k5": self.postings.condition(index),
            "in-walk2": (self.walk_in.getrow(index) @ self.walk_in).toarray().ravel(),
            "in-wikilinks": self.links_in.getrow(index).toarray().ravel(),
            "in-linkwalk": (self.links_in.getrow(index) @ self.links_in).toarray().ravel(),
            "cloze-0.5": self.cloze.row(target),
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
    """Rows from a finished table: `cloze-answers.json` names the targets, one row each of `cloze-lp.npy`."""

    def __init__(self, folder):
        folder = Path(folder)
        self.names = {w: k for k, w in enumerate(json.loads((folder / "cloze-answers.json").read_text()))}
        self.table = np.load(folder / "cloze-lp.npy", mmap_mode="r")
        self.neutral = np.load(folder / "cloze-neutral.npy", mmap_mode="r")

    def row(self, target):
        k = self.names[target]
        return self.table[k].astype(np.float32) - NEUTRAL_SHARE * self.neutral[k]


class KlueCloze:
    """Fill the KLUE template '[힌트]라는 단어에서 연상되는 단어는 [MASK]이다.' for one target.

    `predict(rows, token_ids)` is the model call: for every sequence in `rows` it returns the log
    probability of each id of `token_ids` at the matching mask. It is injected so that tests can use a
    fake; `torch_predict` is the real one."""

    def __init__(self, tokenizer, predict, hints):
        self.tokenizer, self.predict = tokenizer, predict
        self.left = tokenizer(CLOZE_TEMPLATE[1], add_special_tokens=False)["input_ids"]
        self.right = tokenizer(CLOZE_TEMPLATE[2], add_special_tokens=False)["input_ids"]
        self.cues = tokenizer(hints, add_special_tokens=False)["input_ids"]
        self.neutral_cue = tokenizer(NEUTRAL_CUE, add_special_tokens=False)["input_ids"]

    def sequence(self, cue, length):
        t = self.tokenizer
        return [t.cls_token_id, *cue, *self.left, *([t.mask_token_id] * length), *self.right, t.sep_token_id]

    def row(self, target):
        tokens = self.tokenizer(target, add_special_tokens=False)["input_ids"]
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
    """The model call for `KlueCloze`: returns the tokenizer and `predict(rows, token_ids)`.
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
    """A finished table for the targets it names; the model for any other target."""

    def __init__(self, cache, model=None, hints=None):
        self.cache = CachedCloze(cache) if cache else None
        self.model = None
        if model:
            tokenizer, predict = torch_predict(model)
            self.model = KlueCloze(tokenizer, predict, hints)

    def row(self, target):
        if self.cache and target in self.cache.names:
            return self.cache.row(target)
        if self.model is None:
            raise SystemExit(f"빈칸 예측 표에 {target}이(가) 없습니다. KLUE 모델 폴더를 지정하세요")
        return self.model.row(target)
