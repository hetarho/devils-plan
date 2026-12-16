"""Compare the shipped statistics, the association channels with label-free weights and a ranking model fitted to the
pilot's labels, on development targets that neither has seen. association-trial.md explains the figures.

    python3 -m pilot.association_trial <stage> --inputs inputs.json --work folder

Stages, in order (`all` runs them): select, count, cloze, features, fit, reload, report. `inputs.json` names every file
that is not in this folder. `cloze` and `report` need torch and a GPU. The other stages need NumPy, SciPy and PyArrow.
No stage calls a paid service or a teacher model, and none changes the shipped profile.
"""

import argparse
import copy
import csv
import gzip
import json
import multiprocessing
import pickle
import sqlite3
import time
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np
from scipy.optimize import minimize
from scipy.special import expit

from word_similarity import PROFILE, ClozeSource, load_profile
from word_similarity.associations import ASSOCIATION_CHANNELS
from word_similarity.closest_sense import DEPTHS, LEVELS, SIGNALS, WORD_SIGNALS, Evidence, scaled
from word_similarity.directional import CHANNELS, UNSCORED, CachedCloze
from word_similarity.profile import find_problem
from word_similarity.scorer import encode, total_similarity

from . import common

SEED = 427
ALL_CHANNELS = (*CHANNELS, *ASSOCIATION_CHANNELS)
FEATURES = (*SIGNALS, *ALL_CHANNELS)
DIRECT, INDIRECT = ("in-direct", "in-role"), ("in-bridge",)
CURVE_FIELDS = ("curve", "frequency_gain", "broadcast_fraction", "knots", "steps", "display_levels",
                "display_boundaries")
DEV_TARGETS, FIT_TARGETS, REVERSE_TARGETS, CONTROLS, TABLE_TARGETS = 300, 1500, 200, 10, 100
MARGIN = 10.0  # both teachers must prefer one hint by at least this many points
WEAK, STRONG = 30.0, 80.0  # a pair is weak or strong when both teachers say so
HIGH = 95.0
RIDGES = (0.0003, 0.001, 0.003, 0.01, 0.03)
FOLDS = 5
NOUN_FILES = ("NNG", "Foreign", "NNP", "Group", "Place", "Wikipedia", "Person")


# --- what may be used -------------------------------------------------------------------------


def pair_key(a, b):
    return (a, b) if a <= b else (b, a)


def read_reserved(cases, orderings, broadcast, ws353=None, observed=None):
    """The targets and unordered pairs that no fit and no model selection may read: the frozen comparisons and public
    targets of `cases`, and every inspected set. `sealed` are the targets that may not appear on either side of a row."""
    targets, pairs, sealed, by_set = set(), set(), set(), {}

    def add(name, target, hints):
        targets.add(target)
        by_set.setdefault(name, set()).add(target)
        pairs.update(pair_key(target, hint) for hint in hints if hint)

    with Path(cases).open(encoding="utf-8-sig", newline="") as source:
        for row in csv.DictReader(source, delimiter="\t"):
            add(row["set"], row["target"], (row["hint"], row["other"]))
            sealed.add(row["target"])
    with Path(orderings).open(encoding="utf-8-sig", newline="") as source:
        for row in csv.DictReader(source, delimiter="\t"):
            add("orderings", row["answer"], (row["closer"], row["farther"]))
    for path in broadcast:
        with Path(path).open(encoding="utf-8-sig", newline="") as source:
            for row in csv.DictReader(source, delimiter="\t"):
                add("broadcast", row["answer"], (row["hint"],))
    if ws353:
        with Path(ws353).open(encoding="utf-8-sig", newline="") as source:
            for row in csv.DictReader(source):
                add("ws353", row["word 1"], (row["word 2"],))
                add("ws353", row["word 2"], (row["word 1"],))
    if observed:
        with sqlite3.connect(f"{Path(observed).resolve().as_uri()}?mode=ro", uri=True) as db:
            for cue, response in db.execute("SELECT cue, response FROM observations"):
                add("survey", cue, (response,))
                add("survey", response, (cue,))
    return {"targets": targets, "pairs": pairs, "sealed": sealed, "by_set": by_set}


def eligible(rows, reserved, vocabulary):
    """The pilot rows that may be used: the `train` split only, without reserved targets or pairs."""
    return [row for row in rows
            if row["split"] == "train" and row["target"] not in reserved["targets"]
            and row["hint"] not in reserved["sealed"] and pair_key(row["hint"], row["target"]) not in reserved["pairs"]
            and row["hint"] in vocabulary and row["target"] in vocabulary and row["hint"] != row["target"]]


def check_split(split, reserved):
    """Refuse a split that lets a reserved target or pair into fitting or development, or shares a pair between them."""
    seen = {}
    for name in ("fit", "dev", "reverse"):
        for target, hints in split[name].items():
            if target in reserved["targets"]:
                raise ValueError(f"{name}: {target} is a reserved target")
            for hint, *_ in hints:
                key = pair_key(hint, target)
                if key in reserved["pairs"] or hint in reserved["sealed"]:
                    raise ValueError(f"{name}: {hint} → {target} is reserved")
                group = "fit" if name == "fit" else "development"
                if seen.setdefault(key, group) != group:
                    raise ValueError(f"{hint} and {target} are in both fitting and development")
    shared = set(split["fit"]) & (set(split["dev"]) | set(split["reverse"]))
    if shared:
        raise ValueError(f"targets in both fitting and development: {sorted(shared)[:5]}")


def stratified(names, strata, size, rng):
    """`size` names, each stratum in proportion to its share."""
    groups = defaultdict(list)
    for name in sorted(names):
        groups[strata[name]].append(name)
    if len(names) <= size:
        return sorted(names)
    chosen, keys = [], sorted(groups)
    quotas = np.array([len(groups[key]) * size / len(names) for key in keys])
    counts = np.floor(quotas).astype(int)
    for k in np.argsort(-(quotas - counts), kind="stable")[:size - counts.sum()]:
        counts[k] += 1
    for key, count in zip(keys, counts):
        chosen.extend(rng.choice(groups[key], count, replace=False).tolist())
    return sorted(chosen)


def make_split(rows, answers, strata, seed=SEED, sizes=(DEV_TARGETS, FIT_TARGETS, REVERSE_TARGETS), controls=CONTROLS):
    """Whole targets drawn into development answers and fitting targets. `rows` are already eligible. A development
    pair that is also labelled the other way round brings its other word into `reverse`, which is never fitted.
    Returns {name: {target: [(hint, gemma, deepseek)]}} and the unlabelled controls of each development target."""
    rng = np.random.default_rng(seed)
    by_target = defaultdict(list)
    for row in sorted(rows, key=lambda row: (row["target"], row["hint"])):
        by_target[row["target"]].append((row["hint"], float(row["gemma"]), float(row["deepseek"])))
    dev = stratified([t for t in by_target if t in answers], strata, sizes[0], rng)
    labelled = {(row["hint"], row["target"]) for row in rows}
    both = sorted({hint for t in dev for hint, *_ in by_target[t]
                   if (t, hint) in labelled and hint in by_target and hint not in dev})
    reverse = sorted(rng.choice(both, min(sizes[2], len(both)), replace=False).tolist()) if both else []
    fit = stratified([t for t in by_target if t not in set(dev) | set(reverse)], strata, sizes[1], rng)
    split = {"dev": {t: by_target[t] for t in dev},
             "reverse": {t: [r for r in by_target[t] if r[0] in dev] for t in reverse}}
    held = {pair_key(hint, t) for name in split for t, hints in split[name].items() for hint, *_ in hints}
    split["fit"] = {t: [r for r in by_target[t] if pair_key(r[0], t) not in held] for t in fit}
    familiar = sorted(hint for hint, count in Counter(row["hint"] for row in rows).items() if count >= 3)
    split["controls"] = {}
    for t in dev:
        taken = {hint for hint, *_ in by_target[t]} | {t}
        free = [w for w in familiar if w not in taken and pair_key(w, t) not in held]
        split["controls"][t] = sorted(rng.choice(free, min(controls, len(free)), replace=False).tolist()) if free else []
    return split


# --- weights ----------------------------------------------------------------------------------


def profile_weights(profile):
    """The profile's weights in FEATURES order. A channel that it does not name weighs 0."""
    return np.array([*profile["base_weights"], *(profile["channel_weights"].get(n, 0) for n in ALL_CHANNELS)], float)


def shared_weights(profile, names):
    """No labels: each new channel takes the mean weight of the shipped components, then all share a total of 1."""
    weights = profile_weights(profile)
    mean = weights[weights > 0].mean()
    for name in names:
        weights[FEATURES.index(name)] = mean
    return weights / weights.sum()


def closest(word, sense, channels, weights):
    """One row per hint in FEATURES order, the sense columns taken from the sense that scores highest."""
    count = len(WORD_SIGNALS)
    best = (sense @ weights[count:len(SIGNALS)]).argmax(axis=0)
    return np.column_stack((word, sense[best, np.arange(len(word))], channels))


def preferences(rows, margin=MARGIN):
    """(better, worse) row numbers of one target where both teachers prefer the same hint by `margin`."""
    scores = np.array([row[1:3] for row in rows], float).reshape(-1, 2)
    difference = scores[:, None, :] - scores[None, :, :]
    return np.argwhere((difference >= margin).all(axis=2))


def fit_ranking(data, start, allowed, ridge, rounds=4):
    """Non-negative weights that total 1, from preferences within a target. `data` holds (word, sense, channels,
    preference pairs) per target; `allowed` names the features that may have a weight. Each target counts once. The
    closest sense is chosen under the current weights and the fit repeats on that choice."""
    mask = np.array([name in allowed for name in FEATURES])
    weights = np.where(mask, start, 0)
    weights = weights / weights.sum()
    usable = [item for item in data if len(item[3])]
    for _ in range(rounds):
        differences, shares = [], []
        for word, sense, channels, pairs in usable:
            features = closest(word, sense, channels, weights)[:, mask]
            differences.append(features[pairs[:, 0]] - features[pairs[:, 1]])
            shares.append(np.full(len(pairs), 1 / len(pairs)))
        x, share = np.concatenate(differences).astype(float), np.concatenate(shares) / len(usable)
        prior = start[mask]

        # The loss is logistic in the unscaled weights v; their total is the sharpness and drops out afterwards.
        def loss(v):
            margin = x @ v
            total = v.sum()
            deviation = v - total * prior / prior.sum()
            value = share @ np.logaddexp(0, -margin) + ridge * deviation @ deviation
            gradient = -x.T @ (share * expit(-margin)) + 2 * ridge * (
                deviation - (prior / prior.sum()) @ deviation)
            return value, gradient

        found = minimize(loss, prior * 10, jac=True, method="L-BFGS-B", bounds=[(0, None)] * len(prior),
                         options={"maxiter": 2000, "ftol": 1e-12, "gtol": 1e-10})
        if not found.x.sum():
            break
        weights = np.zeros(len(FEATURES))
        weights[mask] = np.maximum(0, found.x) / np.maximum(0, found.x).sum()
    return weights


def export_profile(shipped, weights, tables, name, trial):
    """A library profile with these weights in FEATURES order. The curve is the shipped one, unchanged. A channel of
    weight 0 is not named. A profile that the library would refuse is refused here."""
    weights = np.asarray(weights, float)
    if len(weights) != len(FEATURES) or np.any(weights < 0) or not np.isclose(weights.sum(), 1):
        raise ValueError("weights must be non-negative, one for each feature, and total 1")
    profile = copy.deepcopy(shipped)
    profile.update(name=name, estimation=trial.get("method", "fixed"), source_model=name)
    profile["base_weights"] = [float(x) for x in weights[:len(SIGNALS)]]
    used = {n: float(weights[FEATURES.index(n)]) for n in ALL_CHANNELS if weights[FEATURES.index(n)] > 0}
    profile["channel_weights"] = used
    profile["channel_tables"] = {n: [float(x) for x in tables[n]] for n in used}
    profile["trial"] = trial
    problem = find_problem(profile)
    if problem:
        raise ValueError(problem)
    return profile


def quantile_table(values):
    """The library's way to scale a signal: the value at each of the 51 rarity levels, made to rise. A table that
    starts at 0 keeps "no evidence" at depth 0."""
    return np.maximum.accumulate(np.quantile(values, LEVELS)) + 1e-7 * np.arange(len(LEVELS))


# --- the real sources -------------------------------------------------------------------------


class TrialCloze:
    """Masked-word rows: the finished table for the targets it names, else the values computed for the sampled hints.
    Every other hint of such a target reads as unscored, so only the sampled rows of it mean anything."""

    def __init__(self, cache, computed, size):
        self.cache, self.computed, self.size = CachedCloze(cache), computed, size

    def row(self, target):
        if target in self.cache.names:
            return self.cache.row(target)
        _, rows, values = self.computed[target]
        out = np.full(self.size, UNSCORED, np.float32)
        out[rows] = values
        return out

    def prior(self, target):
        return self.cache.prior(target) if target in self.cache.names else self.computed[target][0]


def read_inputs(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def load_pickle(path):
    with Path(path).open("rb") as stream:
        return pickle.load(stream)


def save_pickle(path, value):
    with Path(path).open("wb") as stream:
        pickle.dump(value, stream, protocol=4)


def vocabulary(inputs):
    """The vectors in vocabulary order. They must name the reference words of the graphs, in order."""
    vectors = load_pickle(inputs["vectors"])
    with gzip.open(inputs["reference"], "rt", encoding="utf-8") as stream:
        words = json.load(stream)["words"]
    if list(vectors) != words:
        raise SystemExit("the vectors do not follow the reference vocabulary")
    return vectors


def build_sources(inputs, vectors, targets, counts, cloze=None, lexicon=True):
    """The library's sources over the real files, with sentence counts for `targets`."""
    from scipy import sparse

    from word_similarity import Channels
    from word_similarity.articles import ArticleAssociations
    from word_similarity.associations import Lexicon
    from word_similarity.glosses import GlossNeighbors
    from word_similarity.scorer import Sources
    from word_similarity.signals import AssociationSignals, read_dictionary
    from word_similarity.vocabulary import read_nouns

    seed = Path(inputs["noun_folder"])
    _, compounds = read_nouns([seed / f"{name}.csv" for name in NOUN_FILES])
    definitions, relations, categories = read_dictionary(inputs["dictionary"], vectors)
    frequencies, pairs, total = counts
    missing = set(targets) - set(pairs)
    if missing:
        raise SystemExit(f"sentences were not counted for {sorted(missing)[:5]}")
    signals = AssociationSignals(vectors, definitions, relations, compounds, (frequencies, pairs, total))
    terms = sparse.vstack([load_pickle(path) for path in inputs["article_terms"]]).tocsr()
    articles = ArticleAssociations(terms, signals, definitions)
    glosses = GlossNeighbors(definitions, signals.indices, load_pickle(inputs["glosses"]))
    sources = Sources(signals, articles, glosses, definitions, categories, compounds)
    size = len(sources.words)
    cloze = cloze or ClozeSource(inputs["cloze_cache"])
    words = Lexicon(sources.words, definitions, signals.relations) if lexicon else None
    sources.channels = Channels(inputs["prepared"], size, cloze, lexicon=words)
    return sources


# --- stages -----------------------------------------------------------------------------------


def select(inputs, work):
    rows = [row for _, _, row in common.read_pairs(common.PAIRS)]
    reserved = read_reserved(inputs["cases"], inputs["orderings"], inputs["broadcast"], inputs.get("ws353"),
                             inputs.get("observed"))
    vectors = vocabulary(inputs)
    from word_similarity.signals import read_dictionary

    definitions, _, _ = read_dictionary(inputs["dictionary"], vectors)
    usable = eligible(rows, reserved, vectors)
    answers = set(Path(inputs["answers"]).read_text(encoding="utf-8").split())
    cached = set(json.loads((Path(inputs["cloze_cache"]) / "cloze-answers.json").read_text(encoding="utf-8")))
    by_target = defaultdict(list)
    for row in usable:
        by_target[row["target"]].append(row)
    strata = {}
    for target, group in by_target.items():
        # A hard alternative: a hint the teachers call weak that looks or reads close to the target.
        weak = [r["hint"] for r in group if max(float(r["gemma"]), float(r["deepseek"])) <= 50]
        hard = any(set(h) & set(target) or float(vectors[h] @ vectors[target]) >= 0.35 for h in weak)
        strata[target] = (target in answers, target in cached, target in definitions, hard)
    split = make_split(usable, answers, strata)
    check_split(split, reserved)
    summary = {"rows": len(rows), "eligible_rows": len(usable), "eligible_targets": len(by_target),
               "reserved_targets": {name: len(found) for name, found in reserved["by_set"].items()},
               "frozen_or_public_overlap_removed": sum(r["target"] in reserved["sealed"] for r in rows)}
    for name in ("fit", "dev", "reverse"):
        chosen = split[name]
        summary[name] = {"targets": len(chosen), "pairs": sum(map(len, chosen.values())),
                         "answers": sum(t in answers for t in chosen),
                         "without_definition": sum(t not in definitions for t in chosen),
                         "with_hard_alternative": sum(strata[t][3] for t in chosen)}
    summary["controls"] = sum(map(len, split["controls"].values()))
    Path(work, "split.json").write_text(json.dumps(split, ensure_ascii=False), encoding="utf-8")
    Path(work, "select.json").write_text(json.dumps(summary, ensure_ascii=False, indent=1), encoding="utf-8")
    with gzip.open(Path(work, "fitted-pairs.tsv.gz"), "wt", encoding="utf-8") as stream:
        stream.write("hint\ttarget\n")
        for name in ("fit", "dev", "reverse"):
            stream.writelines(f"{hint}\t{t}\n" for t, group in split[name].items() for hint, *_ in group)
    print(json.dumps(summary, ensure_ascii=False))


def read_split(work):
    return json.loads(Path(work, "split.json").read_text(encoding="utf-8"))


def column_targets(split):
    return sorted({t for name in ("fit", "dev", "reverse") for t in split[name]})


def sampled_hints(split, target):
    hints = [hint for name in ("fit", "dev", "reverse") for hint, *_ in split[name].get(target, ())]
    return hints + split["controls"].get(target, [])


_SHARED = {}


def _count(path):
    from word_similarity.signals import count_sentences

    return count_sentences([path], _SHARED["vectors"], _SHARED["targets"])


def count_all(inputs, vectors, targets):
    """The library's sentence counts for `targets`, one process per corpus file."""
    _SHARED.update(vectors=vectors, targets=targets)
    with multiprocessing.get_context("fork").Pool(len(inputs["corpus"])) as pool:
        parts = pool.map(_count, sorted(inputs["corpus"]))
    frequencies, pairs, total = parts[0]
    for more_frequencies, more_pairs, more in parts[1:]:
        frequencies.update(more_frequencies)
        for word, counter in more_pairs.items():
            pairs[word].update(counter)
        total += more
    return frequencies, pairs, total


def count(inputs, work):
    start = time.time()
    frequencies, pairs, total = count_all(inputs, vocabulary(inputs), column_targets(read_split(work)))
    save_pickle(Path(work, "counts.pkl"), (frequencies, pairs, total))
    print(f"counted {total} sentences for {len(pairs)} targets in {time.time() - start:.0f}s")


def masked_rows(inputs, vectors, wanted, check=0):
    """Fill the template for the wanted hints of each target that the finished table lacks. Returns
    {target: (neutral, rows, values)}, and for `check` targets of the table how far the model is from its values."""
    from word_similarity.directional import KlueCloze, cloze_value, torch_predict

    rows = {word: k for k, word in enumerate(vectors)}
    cache = CachedCloze(inputs["cloze_cache"])
    tokenizer, predict = torch_predict(inputs["cloze_model"])
    # Only its sentence builder is used; the hints follow per target.
    model = KlueCloze(tokenizer, predict, ["어떤"])

    def values(target, hints):
        tokens = tokenizer(target, add_special_tokens=False)["input_ids"]
        if not tokens or tokenizer.unk_token_id in tokens:
            return 0.0, np.full(len(hints), UNSCORED, np.float32)
        neutral = float(np.asarray(predict([model.sequence(model.neutral_cue, len(tokens))], tokens),
                                   np.float32).mean())
        cues = tokenizer(hints, add_special_tokens=False)["input_ids"]
        out = np.concatenate([cloze_value(predict([model.sequence(c, len(tokens)) for c in cues[i:i + 256]], tokens),
                                          neutral) for i in range(0, len(cues), 256)])
        return neutral, out

    computed, drift = {}, []
    for target in sorted(wanted):
        hints = sorted(set(wanted[target]))
        if not hints:
            continue
        found = [rows[h] for h in hints]
        if target not in cache.names:
            neutral, out = values(target, hints)
            computed[target] = (neutral, found, out)
        elif check:  # the same model and template must give the finished table's values
            drift.append(np.abs(values(target, hints)[1] - cache.row(target)[found]))
            check -= 1
    return computed, np.concatenate(drift) if drift else np.zeros(0), (tokenizer, predict)


def cloze(inputs, work):
    start = time.time()
    split, vectors = read_split(work), vocabulary(inputs)
    wanted = {target: sampled_hints(split, target) for target in column_targets(split)}
    computed, drift, model = masked_rows(inputs, vectors, wanted, check=20)
    save_pickle(Path(work, "cloze.pkl"), computed)

    # One whole row, for the cost of a new answer.
    from word_similarity.directional import KlueCloze

    full = KlueCloze(*model, list(vectors))
    begin = time.time()
    full.row(sorted(computed)[0] if computed else column_targets(split)[0])
    figures = {"targets_computed": len(computed), "seconds": round(time.time() - start),
               "full_row_seconds": round(time.time() - begin, 1), "cache_check_pairs": len(drift),
               "cache_check_median_difference": float(np.median(drift)), "cache_check_max_difference": float(drift.max())}
    Path(work, "cloze.json").write_text(json.dumps(figures), encoding="utf-8")
    print(json.dumps(figures))


def _features(target):
    sources, hints = _SHARED["sources"], _SHARED["wanted"][target]
    index = sources.signals.indices[target]
    rows = [sources.signals.indices[h] for h in hints]
    evidence = sources.evidence.for_target(target).take(rows)
    channels = sources.channels.rows(target, index)
    return target, {"hints": hints, "word": evidence.word, "sense": evidence.sense,
                    "channels": np.column_stack([channels[n][rows] for n in ALL_CHANNELS]).astype(np.float32)}


def features(inputs, work, processes=8):
    start = time.time()
    split, vectors = read_split(work), vocabulary(inputs)
    targets = [t for t in column_targets(split) if sampled_hints(split, t)]
    computed = load_pickle(Path(work, "cloze.pkl"))
    cloze_source = TrialCloze(inputs["cloze_cache"], computed, len(vectors))
    sources = build_sources(inputs, vectors, targets, load_pickle(Path(work, "counts.pkl")), cloze_source)
    print(f"sources ready in {time.time() - start:.0f}s", flush=True)

    # Label-free tables of the association channels, from whole columns of fitting targets with a finished row.
    sample = [t for t in sorted(split["fit"]) if t in cloze_source.cache.names]
    sample = sorted(np.random.default_rng(SEED).choice(sample, min(TABLE_TARGETS, len(sample)), replace=False).tolist())
    values = defaultdict(list)
    for target in sample:
        rows = sources.channels.rows(target, sources.signals.indices[target])
        for name in ASSOCIATION_CHANNELS:
            values[name].append(rows[name])
    tables = {name: quantile_table(np.concatenate(values[name])).tolist() for name in ASSOCIATION_CHANNELS}
    del values
    Path(work, "tables.json").write_text(json.dumps({"targets": sample, "tables": tables}, ensure_ascii=False),
                                         encoding="utf-8")

    _SHARED.update(sources=sources, wanted={t: sampled_hints(split, t) for t in targets})
    begin = time.time()
    with multiprocessing.get_context("fork").Pool(processes) as pool:
        found = dict(pool.map(_features, targets, chunksize=4))
    save_pickle(Path(work, "features.pkl"), found)
    print(f"features of {len(found)} targets in {time.time() - begin:.0f}s with {processes} processes")


def scored(profile, item):
    """Half-point bytes and similarity of the sampled hints, through the library's own combination and curve."""
    evidence = Evidence(None, None, item["word"], item["sense"])
    channels = {name: item["channels"][:, k] for k, name in enumerate(ALL_CHANNELS)}
    similarity = total_similarity(profile, evidence, channels)
    return encode(profile, similarity), similarity


def scaled_item(item, base_tables, channel_tables, rows):
    word, sense = scaled(Evidence(None, None, item["word"][:len(rows)], item["sense"][:, :len(rows)]), base_tables)
    channels = np.column_stack([np.interp(item["channels"][:len(rows), k], channel_tables[n], DEPTHS)
                                for k, n in enumerate(ALL_CHANNELS)]).astype(np.float32)
    return word, sense, channels, preferences(rows)


def target_agreement(scores, pairs):
    """Share of one target's preferences the scores put in order, a tie counting half."""
    difference = scores[pairs[:, 0]].astype(int) - scores[pairs[:, 1]].astype(int)
    return float(np.mean((difference > 0) + 0.5 * (difference == 0)))


def measure(profile, split, items, vectors):
    """Figures of one profile on the development targets, and the per-target agreements for intervals."""
    agreement, ranked = {}, {}
    shown, teachers, weak_high, strong_high, rival_high, controls = [], [], [], [], [], []
    rival_wrong, control_wrong = [], []
    for target, rows in split["dev"].items():
        scores, similarity = scored(profile, items[target])
        labelled = scores[:len(rows)] / 2
        mean = np.array([(g + d) / 2 for _, g, d in rows])
        pairs = preferences(rows)
        if len(pairs):
            agreement[target] = target_agreement(scores[:len(rows)], pairs)
            ranked[target] = target_agreement(similarity[:len(rows)] * 1e9, pairs)
        shown.extend(labelled)
        teachers.extend(mean)
        strong = [k for k, (_, g, d) in enumerate(rows) if min(g, d) >= STRONG]
        weak = [k for k, (_, g, d) in enumerate(rows) if max(g, d) <= WEAK]
        looks = [k for k, (hint, g, d) in enumerate(rows) if max(g, d) <= 50 and
                 (set(hint) & set(target) or float(vectors[hint] @ vectors[target]) >= 0.35)]
        weak_high.extend(labelled[weak] >= HIGH)
        strong_high.extend(labelled[strong] >= HIGH)
        rival_high.extend(labelled[looks] >= HIGH)
        for name, others, store in (("rival", looks, rival_wrong), ("control", None, control_wrong)):
            low = scores[others] if name == "rival" else scores[len(rows):]
            if strong and len(low):
                difference = scores[strong].astype(int)[:, None] - low.astype(int)[None, :]
                store.append(float(np.mean((difference < 0) + 0.5 * (difference == 0))))
        controls.extend(scores[len(rows):] / 2 >= HIGH)

    reversed_right = []
    for other, rows in split["reverse"].items():
        for target, g, d in rows:  # hint `target` → target `other`, the reverse of hint `other` → `target`
            forward = [r for r in split["dev"][target] if r[0] == other]
            if not forward:
                continue
            _, fg, fd = forward[0]
            if (fg - g) * (fd - d) <= 0 or min(abs(fg - g), abs(fd - d)) < MARGIN:
                continue
            one = scored(profile, items[target])[0][items[target]["hints"].index(other)]
            two = scored(profile, items[other])[0][items[other]["hints"].index(target)]
            difference = (int(one) - int(two)) * np.sign(fg - g)
            reversed_right.append(float((difference > 0) + 0.5 * (difference == 0)))

    shown, teachers = np.asarray(shown), np.asarray(teachers)
    difference = shown - teachers
    share = lambda values: round(float(np.mean(values)), 4) if len(values) else None
    return {
        "targets": len(agreement),
        "agreement": share(list(agreement.values())),
        "agreement_before_curve": share(list(ranked.values())),
        "spearman_with_teacher_mean": round(common.spearman(shown, teachers), 4),
        "mean_difference": round(float(difference.mean()), 1),
        "limits_of_agreement": [round(float(difference.mean() - 1.96 * difference.std()), 1),
                                round(float(difference.mean() + 1.96 * difference.std()), 1)],
        "rival_pairs": len(rival_high), "rival_above_strong": share(rival_wrong), "rival_at_95": share(rival_high),
        "controls": len(controls), "control_above_strong": share(control_wrong), "control_at_95": share(controls),
        "weak_pairs": len(weak_high), "weak_at_95": share(weak_high),
        "strong_pairs": len(strong_high), "strong_at_95": share(strong_high),
        "reversed_pairs": len(reversed_right), "reversed_wrong": share([1 - x for x in reversed_right]),
    }, agreement


def cross_validated(data, start, allowed, ridge, seed=SEED):
    """Mean agreement before the curve on fitting targets that a fit did not see."""
    order = np.random.default_rng(seed).permutation(len(data))
    found = []
    for fold in range(FOLDS):
        held = set(order[fold::FOLDS].tolist())
        weights = fit_ranking([item for k, item in enumerate(data) if k not in held], start, allowed, ridge)
        for k in sorted(held):
            word, sense, channels, pairs = data[k]
            if len(pairs):
                x = closest(word, sense, channels, weights) @ weights
                found.append(target_agreement(x * 1e9, pairs))
    return float(np.mean(found))


def interval(first, second):
    """The paired change in agreement and its 95% interval, drawing whole targets."""
    names = sorted(first)
    change = np.array([second[n] - first[n] for n in names])
    low, high = common.cluster_interval(lambda rows: float(change[rows].mean()), names, draws=4000, seed=SEED)
    return {"change": round(float(change.mean()), 4), "interval95": [low, high]}


def fit(inputs, work):
    start_time = time.time()
    split, items = read_split(work), load_pickle(Path(work, "features.pkl"))
    vectors = load_pickle(inputs["vectors"])
    shipped = load_profile(PROFILE)
    tables = json.loads(Path(work, "tables.json").read_text(encoding="utf-8"))["tables"]
    channel_tables = {**shipped["channel_tables"], **tables}
    base_tables = np.array(shipped["base_tables"])
    data = [scaled_item(items[t], base_tables, channel_tables, rows)
            for t, rows in split["fit"].items() if rows]

    new = ASSOCIATION_CHANNELS
    plain = tuple(n for n in FEATURES if n not in new)
    groups = {"all": new, "no-direct": INDIRECT, "no-indirect": DIRECT, "no-new": ()}
    weights = {"shipped": profile_weights(shipped)}
    methods = {"shipped": {"method": "shipped"}}
    for name, channels in groups.items():
        if channels:
            weights[f"shared {name}"] = shared_weights(shipped, channels)
            methods[f"shared {name}"] = {"method": "shared statistical weights, no labels"}
    for name, channels in groups.items():
        allowed = plain + channels
        start = shared_weights(shipped, channels)
        found = {ridge: cross_validated(data, start, allowed, ridge) for ridge in RIDGES}
        ridge = max(RIDGES, key=lambda r: (found[r], r))
        weights[f"trained {name}"] = fit_ranking(data, start, allowed, ridge)
        methods[f"trained {name}"] = {"method": "non-negative pairwise logistic ranking", "ridge": ridge,
                                      "cross_validated_agreement_on_fit": {str(r): round(v, 4) for r, v in found.items()}}

    figures, agreements, profiles = {}, {}, {}
    for name, w in weights.items():
        profiles[name] = shipped if name == "shipped" else export_profile(shipped, w, channel_tables, name, methods[name])
        figures[name], agreements[name] = measure(profiles[name], split, items, vectors)
    for name in figures:
        if name != "shipped":
            figures[name]["against_shipped"] = interval(agreements["shipped"], agreements[name])

    # Higher agreement, then fewer weak pairs at 95% or more, then fewer channels to compute.
    def rank(name):
        f = figures[name]
        return (-f["agreement"], f["weak_at_95"] + f["control_at_95"],
                len(profiles[name]["channel_weights"]))

    chosen = min((n for n in figures if n != "shipped"), key=rank)
    for name in figures:
        if name not in ("shipped", chosen):
            figures[name]["against_chosen"] = interval(agreements[chosen], agreements[name])
    result = {"chosen": chosen, "beats_shipped": figures[chosen]["agreement"] > figures["shipped"]["agreement"],
              "seconds": round(time.time() - start_time), "figures": figures, "methods": methods,
              "weights": {n: {f: round(float(x), 6) for f, x in zip(FEATURES, w)} for n, w in weights.items()}}
    Path(work, "fit.json").write_text(json.dumps(result, ensure_ascii=False, indent=1), encoding="utf-8")
    Path(work, "chosen.json").write_text(json.dumps(profiles[chosen], ensure_ascii=False), encoding="utf-8")
    for name, f in figures.items():
        print(name, json.dumps(f, ensure_ascii=False))
    print("chosen", chosen, "beats shipped", result["beats_shipped"])


def input_hashes(inputs):
    from word_similarity.sources import manifest, sha256
    from word_similarity.sources import verify_inputs as verify_prepared
    from word_similarity.profile import verify_inputs as verify_graphs

    verify_prepared(inputs["prepared"], manifest())
    verify_graphs(load_profile(PROFILE), inputs["prepared"], inputs["cloze_cache"])
    model = Path(inputs["cloze_model"])
    files = {"pairs.tsv.gz": common.PAIRS, "profile.json": PROFILE, "vectors": inputs["vectors"],
             "reference": inputs["reference"], "dictionary": inputs["dictionary"], "answers": inputs["answers"],
             "glosses": inputs["glosses"], "cloze_model": model / "model.safetensors", "cases": inputs["cases"],
             "orderings": inputs["orderings"], "ws353": inputs.get("ws353"), "observed": inputs.get("observed"),
             **{f"broadcast/{Path(p).name}": p for p in inputs["broadcast"]},
             **{f"corpus/{Path(p).name}": p for p in inputs["corpus"]},
             **{f"article_terms/{Path(p).name}": p for p in inputs["article_terms"]}}
    return {name: sha256(path) for name, path in files.items() if path}


def reload(inputs, work, out, columns=DEV_TARGETS):
    """Load the chosen profile with the library, score whole columns of development answers and compare every sampled
    hint with the trial's byte. The shipped profile's columns are compared with the game's published bytes."""
    split, items = read_split(work), load_pickle(Path(work, "features.pkl"))
    vectors = vocabulary(inputs)
    profile = json.loads(Path(work, "chosen.json").read_text(encoding="utf-8"))
    result = json.loads(Path(work, "fit.json").read_text(encoding="utf-8"))
    profile["trial"] = {
        **profile["trial"], "feature_order": list(FEATURES), "seed": SEED,
        "scaling": "base signals and the five shipped channels: the shipped tables. Association channels: the value at "
                   "each of the 51 rarity levels over whole columns of the fitting targets in tables.json, no labels.",
        "weights": result["weights"][result["chosen"]], "input_sha256": input_hashes(inputs),
        "command": "python3 -m pilot.association_trial all --inputs inputs.json --work <empty folder>"}
    Path(out).write_text(json.dumps(profile, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")

    from word_similarity import Scorer

    cache = CachedCloze(inputs["cloze_cache"])
    held = [t for t in sorted(split["dev"]) if t in cache.names]
    held = sorted(np.random.default_rng(SEED).choice(held, min(columns, len(held)), replace=False).tolist())
    begin = time.time()
    sources = build_sources(inputs, vectors, held, load_pickle(Path(work, "counts.pkl")))
    built = time.time() - begin
    loaded = load_profile(out)
    scorer, published = Scorer(loaded, sources), Scorer(load_profile(PROFILE), sources)
    cells = differing = 0
    seconds, qualifying = [], {"shipped": [], "chosen": []}
    for target in held:
        begin = time.time()
        column = scorer.column(target)
        seconds.append(time.time() - begin)
        # Other words at 95% or more: a game deals an answer only with five of them.
        other = np.arange(len(column.scores)) != sources.signals.indices[target]
        qualifying["chosen"].append(int(np.count_nonzero(column.scores[other] >= 2 * HIGH)))
        rows = [sources.signals.indices[h] for h in items[target]["hints"]]
        expected = scored(profile, items[target])[0]
        cells += len(rows)
        differing += int(np.count_nonzero(column.scores[rows] != expected))

    # The game sets the exact answer to 100%, so that one row is left out.
    edition = Path(inputs["edition"])
    manifest = json.loads((edition / "scores.manifest.json").read_text(encoding="utf-8"))
    with gzip.open(edition / "association.json.gz", "rt", encoding="utf-8") as stream:
        answers = list(json.load(stream)["answers"])
    matrix = np.concatenate([np.fromfile(edition / shard["path"], np.uint8).reshape(-1, manifest["width"])
                             for shard in manifest["shards"]])
    published_cells = published_differing = 0
    for target in held:
        if target not in answers:
            continue
        ours, theirs = published.column(target).scores, matrix[:, answers.index(target)]
        qualifying["shipped"].append(int(np.count_nonzero(ours >= 2 * HIGH) - (ours[sources.signals.indices[target]] >= 190)))
        other = np.arange(len(ours)) != sources.signals.indices[target]
        published_cells += int(other.sum())
        published_differing += int(np.count_nonzero(ours[other] != theirs[other]))

    figures = {"columns": held, "cells_compared": cells, "cells_differing": differing,
               "published_cells_compared": published_cells, "published_cells_differing": published_differing,
               "hints_at_95_per_column": {n: {"median": float(np.median(v)), "least": min(v), "under_five": sum(x < 5 for x in v)}
                                          for n, v in qualifying.items() if v},
               "sources_build_seconds": round(built), "column_seconds_median": round(float(np.median(seconds)), 3),
               "column_seconds_max": round(max(seconds), 3)}
    Path(work, "reload.json").write_text(json.dumps(figures, ensure_ascii=False, indent=1), encoding="utf-8")
    print(json.dumps(figures, ensure_ascii=False))


def read_inspected(inputs):
    """The sets that were held out of fitting and selection, as (target, hint) pairs to score."""
    def table(path, delimiter="\t"):
        with Path(path).open(encoding="utf-8-sig", newline="") as source:
            return list(csv.DictReader(source, delimiter=delimiter))

    orderings = [(r["answer"], r["closer"], r["farther"]) for r in table(inputs["orderings"])]
    broadcast = [(r["answer"], r["hint"], float(r["percent"])) for p in inputs["broadcast"] for r in table(p)]
    ws353 = [(r["word 1"], r["word 2"], float(r["kor_score"])) for r in table(inputs["ws353"], ",")]
    public = [(r["target"], r["hint"]) for r in table(inputs["cases"]) if r["set"] == "public"]
    return {"orderings": orderings, "broadcast": broadcast, "ws353": ws353, "public": public}


def report(inputs, work):
    """Score the inspected sets after the choice is made. Nothing here fits or selects. The frozen comparisons of the
    cases file are not scored."""
    start = time.time()
    vectors = vocabulary(inputs)
    sets = read_inspected(inputs)
    sets = {"orderings": [r for r in sets["orderings"] if all(w in vectors for w in r)],
            "broadcast": [r for r in sets["broadcast"] if r[0] in vectors and r[1] in vectors],
            "ws353": [r for r in sets["ws353"] if r[0] in vectors and r[1] in vectors],
            "public": [r for r in sets["public"] if r[0] in vectors and r[1] in vectors]}
    wanted = defaultdict(set)
    for name, rows in sets.items():
        for row in rows:
            wanted[row[0]].update(row[1:3] if name == "orderings" else row[1:2])
    wanted = {target: sorted(hints) for target, hints in wanted.items()}
    counts = count_all(inputs, vectors, sorted(wanted))
    computed = masked_rows(inputs, vectors, wanted)[0]
    sources = build_sources(inputs, vectors, sorted(wanted), counts,
                            TrialCloze(inputs["cloze_cache"], computed, len(vectors)))
    _SHARED.update(sources=sources, wanted=wanted)
    items = dict(map(_features, sorted(wanted)))

    answers = set(Path(inputs["answers"]).read_text(encoding="utf-8").split())
    result = json.loads(Path(work, "fit.json").read_text(encoding="utf-8"))
    shipped = load_profile(PROFILE)
    tables = {**shipped["channel_tables"],
              **json.loads(Path(work, "tables.json").read_text(encoding="utf-8"))["tables"]}
    names = dict.fromkeys(("shipped", "shared all", "trained all", result["chosen"]))
    figures = {}
    for name in names:
        profile = shipped if name == "shipped" else export_profile(
            shipped, [result["weights"][name][f] for f in FEATURES], tables, name, result["methods"][name])
        columns = {t: dict(zip(item["hints"], scored(profile, item)[0] / 2)) for t, item in items.items()}
        pairs = [(columns[a][c], columns[a][f]) for a, c, f in sets["orderings"]]
        wrong = [f"{a}: {c} {columns[a][c]} < {f} {columns[a][f]}" + ("" if a in answers else " (not a game answer)")
                 for a, c, f in sets["orderings"] if columns[a][c] < columns[a][f]]
        shown = np.array([columns[a][h] for a, h, _ in sets["broadcast"]])
        given = np.array([p for _, _, p in sets["broadcast"]])
        figures[name] = {
            "orderings": {"read": len(pairs), "reversed": wrong, "ties": sum(bool(c == f) for c, f in pairs)},
            "broadcast": {"read": len(shown), "mean_absolute_error": round(float(np.abs(shown - given).mean()), 2),
                          "reached_95": f"{int(np.sum((shown >= HIGH) & (given >= HIGH)))}/{int(np.sum(given >= HIGH))}",
                          "premature_95": f"{int(np.sum((shown >= HIGH) & (given < HIGH)))}/{int(np.sum(given < HIGH))}"},
            "ws353": {"read": len(sets["ws353"]),
                      "spearman": round(common.spearman([columns[a][b] for a, b, _ in sets["ws353"]],
                                                        [s for _, _, s in sets["ws353"]]), 4)},
            "public": {f"{h} → {t}": float(columns[t][h]) for t, h in sets["public"]},
        }
    Path(work, "report.json").write_text(json.dumps(figures, ensure_ascii=False, indent=1), encoding="utf-8")
    for name, found in figures.items():
        print(name, json.dumps(found, ensure_ascii=False))
    print(f"reported in {time.time() - start:.0f}s")


STAGES = ("select", "count", "cloze", "features", "fit", "reload", "report")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("stage", choices=(*STAGES, "all"))
    parser.add_argument("--inputs", required=True, help="JSON that names the files outside this folder")
    parser.add_argument("--work", required=True, help="folder for what the stages hand on; keep it outside the library")
    parser.add_argument("--out", default=str(Path(PROFILE).with_name("association-profile.json")),
                        help="where `reload` writes the chosen profile")
    args = parser.parse_args()
    inputs = read_inputs(args.inputs)
    Path(args.work).mkdir(parents=True, exist_ok=True)
    stages = {"select": select, "count": count, "cloze": cloze, "features": features, "fit": fit,
              "reload": lambda inputs, work: reload(inputs, work, args.out), "report": report}
    for name in STAGES if args.stage == "all" else (args.stage,):
        stages[name](inputs, args.work)


if __name__ == "__main__":
    main()
