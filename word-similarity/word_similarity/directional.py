"""Read five channels that depend on the direction of a pair: the hint is the cue and the target the response.

Nothing here calls a model per hint. The channels come from prepared sentence postings, dictionary and link graphs
and a masked-word table; the model is needed only for a target that the table lacks. With a lexicon, the channels of
`associations.py` are read as well.
"""

import json
from pathlib import Path
import sqlite3
import zlib

import numpy as np
from scipy import sparse

from .associations import Associations, normalized
from .signals import reference_size

CHANNELS = ("in-cond0.5k5", "in-walk2", "in-wikilinks", "in-linkwalk", "cloze-0.5")
GRAPHS = ("basic", "standard", "wiktionary", "wikilinks")
CLOZE_TEMPLATE = ("", "라는 단어에서 연상되는 단어는", "이다.")
NEUTRAL_CUE = "어떤"
NEUTRAL_SHARE = 0.5
# Stand-in log probability of a response the template cannot score (the study's value).
UNSCORED = -25.0


# --- sentences, dictionary links and Wikipedia links ------------------------------------------


class Postings:
    """Which sentences hold which words, readable from both sides.

    `sentences[starts[w]:starts[w + 1]]` lists the sentences of word w, and `words[first[s]:first[s + 1]]` the words
    of sentence s. The second list is the first one turned around."""

    def __init__(self, pieces, reference=None):
        """`pieces` holds one list per word: its sentences in rising order, each once. A repeated sentence would be
        counted twice, so it is refused. The words from `reference` on are added hint words."""
        pieces = [np.asarray(piece, np.int32) for piece in pieces]
        for word, piece in enumerate(pieces):
            if np.any(piece[1:] <= piece[:-1]):
                raise ValueError(f"the sentences of word {word} must rise, with each listed once")
        counts = np.array([len(piece) for piece in pieces], np.int64)
        self.counts = counts.astype(np.float32)
        self.starts = np.r_[0, np.cumsum(counts)]
        self.sentences = np.concatenate(pieces)
        # SciPy turns the list around in one pass. It needs a value per membership, so those take one byte each.
        shape = len(counts), int(self.sentences.max(initial=-1)) + 1
        members = np.ones(len(self.sentences), np.int8)
        by_sentence = sparse.csr_matrix((members, self.sentences, self.starts), shape=shape).tocsc()
        self.words, self.first = by_sentence.indices, by_sentence.indptr
        # The study's total counts the sentences that hold a supported noun, which an added word is not.
        self.reference = reference_size(reference, len(pieces))
        known = np.zeros(shape[1], bool)
        known[self.sentences[:self.starts[self.reference]]] = True
        self.total = int(np.count_nonzero(known))

    @classmethod
    def read(cls, inputs, size, reference=None):
        """From the prepared evidence shards (word ID modulo 4)."""
        pieces = [None] * size
        for shard in range(4):
            path = Path(inputs) / f"evidence-{shard}.sqlite"
            with sqlite3.connect(f"{path.resolve().as_uri()}?mode=ro", uri=True) as db:
                for ident, count, blob in db.execute("SELECT id,sentence_count,delta_docids_z FROM words"):
                    steps = np.frombuffer(zlib.decompress(blob) if blob else b"", "<u4")
                    docs = np.cumsum(steps, dtype=np.int32)
                    if len(docs) != count:
                        raise ValueError(f"evidence shard {shard}: word {ident} lists {len(docs)} of {count} sentences")
                    pieces[ident] = docs
        return cls(pieces, reference)

    def shared(self, index):
        """For every word, the number of sentences it shares with word `index`. Reads that word's sentences only."""
        own = self.sentences[self.starts[index]:self.starts[index + 1]]
        first = self.first[own]
        sizes = self.first[own + 1] - first
        # The places of all words of those sentences: each sentence's first place, then 0, 1, 2… after it.
        after = np.arange(sizes.sum()) - np.repeat(np.cumsum(sizes) - sizes, sizes)
        return np.bincount(self.words[np.repeat(first, sizes) + after], minlength=len(self.counts))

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


class Channels:
    """The directional rows of one target, each over every possible hint. `inputs` is the folder of prepared
    files, `size` the number of vocabulary words and `cloze` the source of masked-word rows. A `lexicon`
    (`associations.Lexicon`) adds the optional association rows. The words from `reference` on are added hint words.
    The graphs are cue × response and only a reference word is a response, so an added word is never a step on the way
    and takes no share of a cue's links."""

    def __init__(self, inputs, size, cloze, postings=None, lexicon=None, reference=None):
        self.reference = reference_size(reference, size)
        graphs = {name: sparse.load_npz(Path(inputs) / "graphs" / f"{name}.npz").tocsr()[:, :self.reference]
                  for name in GRAPHS}
        dictionary = graphs["basic"].maximum(graphs["standard"]).maximum(graphs["wiktionary"])
        walk = normalized(dictionary)
        self.walk_in = walk.T.tocsr()
        links = normalized(graphs["wikilinks"])
        self.links_in = links.T.tocsr()
        self.postings = postings or Postings.read(inputs, size, reference)
        if self.postings.reference != self.reference:
            raise ValueError(f"the sentence lists have {self.postings.reference} reference words, not {self.reference}")
        self.cloze = cloze
        self.associations = Associations(lexicon, dictionary, reference) if lexicon else None

    def two_steps(self, links_in, index):
        """For every hint, its share of links to each middle word times the middle word's share to the target."""
        return (links_in.getrow(index)[:, :self.reference] @ links_in).toarray().ravel()

    def rows(self, target, index):
        rows = {
            "in-cond0.5k5": self.postings.condition(index),
            "in-walk2": self.two_steps(self.walk_in, index),
            "in-wikilinks": self.links_in.getrow(index).toarray().ravel(),
            "in-linkwalk": self.two_steps(self.links_in, index),
            "cloze-0.5": self.cloze.row(target),
        }
        if self.associations:
            # The masked-word row kept a share of the neutral value; taking off the rest leaves the lift over it.
            lift = rows["cloze-0.5"] - (1 - NEUTRAL_SHARE) * self.cloze.prior(target)
            rows.update(self.associations.rows(index, rows["in-wikilinks"], lift))
        return rows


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

    def prior(self, target):
        """The neutral cue's log probability of the target."""
        return float(self.neutral[self.names[target]])


class KlueCloze:
    """Fill the KLUE template '[힌트]라는 단어에서 연상되는 단어는 [MASK]이다.' for one target.

    `predict(rows, token_ids)` is the model call: for every sequence in `rows` it returns the log
    probability of each id of `token_ids` at the matching mask. It is injected so that tests can use a
    fake; `torch_predict` is the real one. A batch is padded to its longest row, which can move the last digits of the
    others, so the added hint words from `reference` on go in batches of their own."""

    def __init__(self, tokenizer, predict, hints, reference=None):
        self.tokenizer, self.predict = tokenizer, predict
        self.left = tokenizer(CLOZE_TEMPLATE[1], add_special_tokens=False)["input_ids"]
        self.right = tokenizer(CLOZE_TEMPLATE[2], add_special_tokens=False)["input_ids"]
        self.cues = tokenizer(hints, add_special_tokens=False)["input_ids"]
        self.neutral_cue = tokenizer(NEUTRAL_CUE, add_special_tokens=False)["input_ids"]
        self.priors = {}
        size = len(self.cues)
        split = reference_size(reference, size)
        self.batches = [slice(start, min(start + 256, stop)) for first, stop in ((0, split), (split, size))
                        for start in range(first, stop, 256)]

    def sequence(self, cue, length):
        t = self.tokenizer
        return [t.cls_token_id, *cue, *self.left, *([t.mask_token_id] * length), *self.right, t.sep_token_id]

    def row(self, target):
        tokens = self.tokenizer(target, add_special_tokens=False)["input_ids"]
        if not tokens or self.tokenizer.unk_token_id in tokens:
            self.priors[target] = 0.0  # every hint is unscored, so none lifts the target
            return np.full(len(self.cues), UNSCORED, np.float32)
        n = len(tokens)
        # The neutral cue 어떤 gives the response's own prior in the same template.
        neutral = float(np.asarray(self.predict([self.sequence(self.neutral_cue, n)], tokens), np.float32).mean())
        self.priors[target] = neutral
        out = np.empty(len(self.cues), np.float32)
        for batch in self.batches:
            rows = [self.sequence(cue, n) for cue in self.cues[batch]]
            out[batch] = cloze_value(self.predict(rows, tokens), neutral)
        return out

    def prior(self, target):
        """The neutral cue's log probability of the target."""
        if target not in self.priors:
            self.row(target)
        return self.priors[target]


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

    def __init__(self, cache, model=None, hints=None, reference=None):
        self.cache = CachedCloze(cache) if cache else None
        self.model = None
        if model:
            tokenizer, predict = torch_predict(model)
            self.model = KlueCloze(tokenizer, predict, hints, reference)

    def source(self, target):
        if self.cache and target in self.cache.names:
            return self.cache
        if self.model is None:
            raise LookupError(f"빈칸 예측 표에 {target}이(가) 없습니다. KLUE 모델 폴더를 지정하세요")
        return self.model

    def row(self, target):
        return self.source(target).row(target)

    def prior(self, target):
        return self.source(target).prior(target)
