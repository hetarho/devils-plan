"""Held-out checks of score tables against human associations, read from the cells a game reads (GAMES-16).

A table is a folder with `association.json.gz` and either `scores.bin` (the original 500 columns) or the shards of an
edition (`scores.manifest.json`). Nothing here fits or selects anything: every set is read once, with the rules fixed
below before any table was scored, and each table is scored on exactly the pairs its own columns can answer.

    python3 evaluate_direction.py report --observed <observed-associations.sqlite> --holdout broadcast-holdout.tsv \
        --ws353 ws353.csv --table baseline=<dir> --table directional=<dir> --table selected500=<edition dir>@500 \
        --table selected=<edition dir>
    python3 evaluate_direction.py compare --reference <dir> --table <dir>      # cells of the shared columns

Pair rules (the entered hint is the cue, the secret is the answer column):
- first responses (Korean adult and child, one published table each): two responses of one cue whose published shares
  differ by at least 5 percentage points; the cue's response column must be in the table. Cues whose published shares
  add to more than 110% and the cue 기차 (the main text and the appendix disagree) are left out.
- prompted ratings (Korean students rating 1-10 how strongly a word is evoked): two cues rated for the same word whose
  ratings differ by at least 0.5.
- translated reciprocal pairs (USF English norms rendered in Korean): both directions published with different shares;
  both words must be answer columns, so the entered hint of each direction is the other word.
- ordering pairs (orderings.tsv, 80 pairs written before any fit): the closer word must not score below the farther.
- WS-353 (Korean translation): Spearman correlation of the mean of the readable directions with the human score.
- broadcast hold-out: clues the fits never saw; 95% or more is a hit when the broadcast showed it, an early trigger when
  the broadcast showed less.
A tie counts half. Intervals are 95% percentile intervals of a cluster bootstrap (10,000 draws, fixed seed). The measures
are the library's (word_similarity/evaluate.py). This file adds the game's tables, pair rules and 95% counts.
"""

import argparse
import csv
import gzip
import json
import sqlite3
from collections import defaultdict
from itertools import combinations
from pathlib import Path

import numpy as np

import library  # noqa: F401  (finds word_similarity)
from word_similarity import evaluate

HERE = Path(__file__).parent
GAP_FIRST_RESPONSE = 5.0
GAP_RATING = 0.5
EXCLUDED_CUES = {"기차"}
MASS_LIMIT = 110.0


class Table:
    """One score table: hint rows by answer columns, half-point bytes."""

    def __init__(self, folder, first=None):
        """`first` keeps only the first answer columns, so an edition can be read as its original bank."""
        folder = Path(folder)
        with gzip.open(folder / "association.json.gz", "rt", encoding="utf-8") as source:
            table = json.load(source)
        self.raw = table
        self.words = {word: row for row, word in enumerate(table["words"])}
        self.answers = {word: column for column, word in enumerate(table["answers"])}
        width = len(self.answers)
        if first is not None:
            self.answers = {w: c for w, c in self.answers.items() if c < first}
        manifest = folder / "scores.manifest.json"
        if manifest.exists():
            shards = json.loads(manifest.read_text(encoding="utf-8"))["shards"]
            parts = [np.memmap(folder / s["path"], np.uint8, "r").reshape(s["rows"], width) for s in shards]
            self.matrix = np.concatenate(parts) if len(parts) > 1 else parts[0]
        else:
            self.matrix = np.memmap(folder / "scores.bin", np.uint8, "r").reshape(len(self.words), width)

    def percent(self, hint, secret):
        """The displayed percentage for an entered hint and a secret, or None when either is outside the table."""
        row, column = self.words.get(hint), self.answers.get(secret)
        return None if row is None or column is None else float(self.matrix[row, column]) / 2


def score_choices(table, cases):
    """`cases` holds (name, choice). A choice is the cue, the (hint, secret) pair that people preferred and the other
    pair. Gives the agreement, and the credit of every case that the table can read."""
    choices = [choice for _, choice in cases]
    credits = evaluate.choice_credits(table.percent, choices)
    found = evaluate.choice_agreement(choices, credits)
    read = {name: credit for (name, _), credit in zip(cases, credits) if credit is not None}
    if not found["read"]:
        return {"n": 0}, read
    return {"n": found["read"], "clusters": found["cues"], "ties": found["ties"], "agreement": found["agreement"],
            "interval95": found["interval95"]}, read


def load_observed(path):
    db = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
    rows = defaultdict(list)
    for source, cue, response, value in db.execute("select source,cue,response,value from observations"):
        rows[source].append((cue, response, float(value)))
    return rows


def preferred_first(cue, one, two, difference):
    return (cue, one, two) if difference > 0 else (cue, two, one)


def score_first_responses(table, rows):
    mass = defaultdict(float)
    by_cue = defaultdict(dict)
    for cue, response, value in rows:
        mass[cue] += value
        by_cue[cue][response] = value
    cases = []
    for cue in sorted(cue for cue in by_cue if mass[cue] <= MASS_LIMIT and cue not in EXCLUDED_CUES):
        for (a, x), (b, y) in combinations(sorted(by_cue[cue].items()), 2):
            if abs(x - y) + 1e-9 >= GAP_FIRST_RESPONSE:
                cases.append(((cue, a, b, x - y), preferred_first(cue, (cue, a), (cue, b), x - y)))
    return score_choices(table, cases)


def score_ratings(table, rows):
    by_word = defaultdict(list)
    for cue, response, value in rows:
        if table.percent(cue, response) is not None:
            by_word[response].append((cue, value))
    cases = []
    for word, items in by_word.items():
        for (c1, v1), (c2, v2) in combinations(items, 2):
            if abs(v1 - v2) + 1e-9 >= GAP_RATING:
                cases.append(((word, c1, c2, v1 - v2), preferred_first(word, (c1, word), (c2, word), v1 - v2)))
    return score_choices(table, cases)


def score_reciprocal(table, rows):
    value = {(cue, response): v for cue, response, v in rows}
    cases = []
    for (cue, response), v in sorted(value.items()):
        reverse = value.get((response, cue))
        if reverse is not None and cue < response and v != reverse:
            pairs = (cue, response), (response, cue)
            cases.append(((cue, response, v - reverse), preferred_first(cue, *pairs, v - reverse)))
    return score_choices(table, cases)


def score_orderings(table, path):
    rows, _ = evaluate.read_rows(path, ("answer", "closer", "farther"))
    choices = [(answer, (closer, answer), (farther, answer)) for answer, closer, farther in rows]
    found = evaluate.choice_agreement(choices, evaluate.choice_credits(table.percent, choices))
    return {"scoreable": found["read"], "reversed": found.get("flipped", 0), "ties": found.get("ties", 0)}


def score_ws353(table, path):
    rows, _ = evaluate.read_rows(path, ("word 1", "word 2", "kor_score"))
    found = evaluate.rating_correlation(table.percent, [(one, two, float(score)) for one, two, score in rows])
    return {"pairs": found.pop("read"), **found}


def score_holdout(table, path):
    rows, _ = evaluate.read_rows(path, ("hint", "answer", "percent"))
    clues = [(hint, answer, float(percent)) for hint, answer, percent in rows]
    seen = [clue for clue in clues if table.percent(*clue[:2]) is not None]
    high = [clue for clue in seen if clue[2] >= 95]
    ordinary = [clue for clue in seen if clue[2] < 95]
    low = [clue for clue in seen if clue[2] < 60]
    reached = lambda part: sum(table.percent(*clue[:2]) >= 95 for clue in part)
    error = lambda part: evaluate.percentage_error(table.percent, part).get("mean_error")
    return {
        "clues": len(seen),
        "of": len(rows),
        "high": len(high),
        "high_reached": reached(high),
        "ordinary": len(ordinary),
        "early_triggers": reached(ordinary),
        "mae": error(seen),
        "ordinary_mae": error(ordinary),
        "low": len(low),
        "low_mae": error(low),
    }


def report(args):
    tables = {}
    for spec in args.table:
        label, _, folder = spec.partition("=")
        folder, _, first = folder.partition("@")
        tables[label] = Table(folder, int(first) if first else None)
    observed = load_observed(args.observed)
    result, cases = {}, {}
    for label, table in tables.items():
        out = result[label] = {"answers": len(table.answers), "rows": len(table.words)}
        for name, source in (
            ("first-response adult", "park-2008-adult"),
            ("first-response child (park)", "park-2008-child"),
            ("first-response child (school 1992)", "school-1992"),
        ):
            out[name], cases[label, name] = score_first_responses(table, observed[source])
        out["prompted ratings"], cases[label, "prompted ratings"] = score_ratings(table, observed["adult-2019"])
        out["translated reciprocal"], cases[label, "translated reciprocal"] = score_reciprocal(table, observed["usf"])
        out["orderings"] = score_orderings(table, HERE / "orderings.tsv")
        if args.ws353:
            out["ws353"] = score_ws353(table, args.ws353)
        if args.holdout:
            out["broadcast holdout"] = score_holdout(table, args.holdout)
    # Cases that got worse: the first table is the control, every other one is compared with it.
    first = next(iter(tables))
    worse = {}
    for label in list(tables)[1:]:
        for name in ("first-response adult", "first-response child (park)", "first-response child (school 1992)",
                     "prompted ratings", "translated reciprocal"):
            before, after = cases[first, name], cases[label, name]
            both = before.keys() & after.keys()
            worse[f"{label} vs {first}: {name}"] = {
                "shared": len(both),
                "worse": sorted(str(k) for k in both if after[k] < before[k]),
                "better": sum(after[k] > before[k] for k in both),
            }
    result["got-worse"] = worse
    print(json.dumps(result, ensure_ascii=False, indent=1))


def compare(args):
    """Cells of the columns two tables share (by answer word): how many differ."""
    reference, other = Table(args.reference), Table(args.table[0])
    assert list(reference.words) == list(other.words), "hint rows differ"
    shared = [w for w in reference.answers if w in other.answers]
    columns_a = np.array([reference.answers[w] for w in shared])
    columns_b = np.array([other.answers[w] for w in shared])
    different = 0
    for start in range(0, len(reference.words), 20_000):
        stop = start + 20_000
        a = np.asarray(reference.matrix[start:stop])[:, columns_a]
        b = np.asarray(other.matrix[start:stop])[:, columns_b]
        different += int(np.count_nonzero(a != b))
    print(json.dumps({"shared_columns": len(shared), "cells": len(reference.words) * len(shared), "different": different}))


HIGH = 190  # 95% in half points


def high_counts(table):
    """Per answer column: how many words other than the answer itself score 95% or more."""
    counts = np.zeros(table.matrix.shape[1], dtype=np.int64)
    for start in range(0, len(table.words), 20_000):
        counts += np.count_nonzero(np.asarray(table.matrix[start : start + 20_000]) >= HIGH, axis=0)
    return {word: int(counts[column]) - 1 for word, column in table.answers.items()}  # minus the 100% answer cell


def quantiles(values):
    return [float(x) for x in np.quantile(values, [0, 0.25, 0.5, 0.75, 0.9, 1])]


def reviewed(table, path):
    """Reviewed opening and decisive clue words of each answer the table holds: how many reach 95%."""
    out = {"answers": 0, "opening": 0, "decisive": 0, "no_decisive_95": [], "no_bot_95": 0}
    for row in csv.DictReader(path.open(encoding="utf-8", newline=""), delimiter="\t"):
        if row["answer"] not in table.answers:
            continue
        out["answers"] += 1
        for kind in ("opening", "decisive"):
            out[kind] += sum((table.percent(w, row["answer"]) or 0) >= 95 for w in row[kind].split())
        if not any((table.percent(w, row["answer"]) or 0) >= 95 for w in row["decisive"].split()):
            out["no_decisive_95"].append(row["answer"])
    for answer, entry in table.raw["answers"].items():
        if answer in table.answers and not any(
            (table.percent(table.raw["words"][i], answer) or 0) >= 95 for i in entry.get("botHints", [])
        ):
            out["no_bot_95"] += 1
    out["no_decisive_95"] = len(out["no_decisive_95"])
    return out


def variety(args):
    """95% counts per secret, fallback use, and the qualifying cells each table gains or loses against the first."""
    tables = {}
    for spec in args.table:
        label, _, folder = spec.partition("=")
        folder, _, first = folder.partition("@")
        tables[label] = Table(folder, int(first) if first else None)
    control = next(iter(tables.values()))
    out = {}
    for label, table in tables.items():
        counts = high_counts(table)
        values = np.array(list(counts.values()))
        out[label] = {
            "answers": len(values),
            "per_secret_95_quantiles_min_q25_median_q75_q90_max": quantiles(values),
            "mean_per_secret": float(values.mean()),
            "secrets_without_95 (hints run to the automatic closest word)": int((values == 0).sum()),
            "reviewed_clues": reviewed(table, HERE / "reviewed-clues.tsv"),
        }
        if table is control:
            continue
        shared = [w for w in control.answers if w in table.answers]
        a_cols = np.array([control.answers[w] for w in shared])
        b_cols = np.array([table.answers[w] for w in shared])
        gained = lost = 0
        gained_secrets, lost_secrets = set(), set()
        for start in range(0, len(control.words), 20_000):
            a = np.asarray(control.matrix[start : start + 20_000])[:, a_cols] >= HIGH
            b = np.asarray(table.matrix[start : start + 20_000])[:, b_cols] >= HIGH
            gained += int(np.count_nonzero(b & ~a))
            lost += int(np.count_nonzero(a & ~b))
            gained_secrets |= set(np.flatnonzero((b & ~a).any(axis=0)).tolist())
            lost_secrets |= set(np.flatnonzero((a & ~b).any(axis=0)).tolist())
        out[label]["against " + next(iter(tables))] = {
            "shared_secrets": len(shared),
            "qualifying_cells_gained": gained,
            "qualifying_cells_lost": lost,
            "secrets_with_a_gain": len(gained_secrets),
            "secrets_with_a_loss": len(lost_secrets),
        }
    print(json.dumps(out, ensure_ascii=False, indent=1))


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    one = sub.add_parser("report")
    one.add_argument("--observed", required=True, type=Path)
    one.add_argument("--holdout", type=Path)
    one.add_argument("--ws353", type=Path)
    one.add_argument("--table", action="append", required=True, help="label=folder or label=folder@N for the first N answers; the first one is the control")
    one.set_defaults(run=report)
    three = sub.add_parser("variety")
    three.add_argument("--table", action="append", required=True)
    three.set_defaults(run=variety)
    two = sub.add_parser("compare")
    two.add_argument("--reference", required=True, type=Path)
    two.add_argument("--table", action="append", required=True)
    two.set_defaults(run=compare)
    args = parser.parse_args()
    args.run(args)


if __name__ == "__main__":
    main()
