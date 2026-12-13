"""Compare score tables or profiles on human judgements.

    python3 -m word_similarity.evaluate --table old=<dir> --table new=<dir> \\
        --ratings <file> --choices <file> --percentages <file>

A table is a folder that `scorer.export_table` wrote. Every judgement file is a TSV or CSV with a header, and each option
can be given more than once:

--ratings      word1, word2, rating      how related people found two words, on any scale
--choices      target, closer, farther   people found the hint `closer` nearer to the target than the hint `farther`
           or  hint, closer, farther     given the hint, people chose the target `closer` before the target `farther`
--percentages  hint, target, percent     the percentage that a pair should score

Nothing is fitted here. Use judgements that the profile was not tuned on.
"""

import argparse
import csv
import json
import math
from collections import defaultdict
from pathlib import Path

import numpy as np

from .scorer import Table

LAYOUTS = {
    "ratings": [("word1", "word2", "rating")],
    "choices": [("target", "closer", "farther"), ("hint", "closer", "farther")],
    "percentages": [("hint", "target", "percent")],
}


# --- the measures ---------------------------------------------------------------------------
#
# `percent(hint, target)` gives the percentage of a pair, or None for a pair that cannot be read. Such a pair is left
# out. `read` counts the judgements that were used, and a measure of none has no other figure.


def ranks(values):
    """Ranks from 0. Equal values share their mean rank."""
    values = np.asarray(values, float)
    order = np.argsort(values, kind="mergesort")
    out = np.empty(len(values))
    out[order] = np.arange(len(values), dtype=float)
    for value in np.unique(values):
        mask = values == value
        out[mask] = out[mask].mean()
    return out


def rating_correlation(percent, rows):
    """Spearman's rank correlation with human ratings. `rows` holds (word, word, rating). People rated the pair without a
    direction, so the mean of the directions that can be read stands for it."""
    human, scored = [], []
    for one, two, rating in rows:
        known = [value for value in (percent(one, two), percent(two, one)) if value is not None]
        if known:
            human.append(rating)
            scored.append(sum(known) / len(known))
    found = {"read": len(human)}
    # Two pairs, or one value throughout, have no correlation.
    if len(human) >= 3 and len(set(human)) > 1 and len(set(scored)) > 1:
        found["spearman"] = float(np.corrcoef(ranks(human), ranks(scored))[0, 1])
    return found


def choice_credits(percent, choices):
    """For each choice, 1 when the pair that people preferred scores higher, 0.5 on a tie, 0 when the order is flipped and
    None when a pair cannot be read. `choices` holds (cue, preferred pair, other pair); a pair is (hint, target)."""
    out = []
    for _, preferred, other in choices:
        high, low = percent(*preferred), percent(*other)
        out.append(None if high is None or low is None else 0.5 + 0.5 * ((high > low) - (high < low)))
    return out


def choice_agreement(choices, credits, draws=10_000, seed=20261210):
    """The mean credit, with its 95% interval from a bootstrap that draws whole cues, because the choices of one cue
    depend on each other. A few cues make the interval a rough guide."""
    cues = defaultdict(list)
    for (cue, _, _), credit in zip(choices, credits):
        if credit is not None:
            cues[cue].append(credit)
    if not cues:
        return {"read": 0}
    used = [credit for group in cues.values() for credit in group]
    sizes = np.array([len(group) for group in cues.values()], float)
    sums = np.array([sum(group) for group in cues.values()], float)
    picks = np.random.default_rng(seed).integers(len(sizes), size=(draws, len(sizes)))
    means = sums[picks].sum(axis=1) / sizes[picks].sum(axis=1)
    return {
        "read": len(used),
        "cues": len(cues),
        "flipped": used.count(0),
        "ties": used.count(0.5),
        "agreement": float(sums.sum() / sizes.sum()),
        "interval95": [float(value) for value in np.quantile(means, [0.025, 0.975])],
    }


def percentage_error(percent, rows):
    """Mean absolute error in percentage points. `rows` holds (hint, target, wanted percentage)."""
    seen = [(percent(hint, target), wanted) for hint, target, wanted in rows]
    errors = [abs(scored - wanted) for scored, wanted in seen if scored is not None]
    return {"read": len(errors), **({"mean_error": float(np.mean(errors))} if errors else {})}


# --- files ----------------------------------------------------------------------------------


def read_rows(path, *layouts):
    """The rows of a TSV or CSV file, as tuples in the order of the first layout whose columns the header holds, and that
    layout. A layout is a tuple of column names. Other columns are ignored. An empty or missing value is refused."""
    with Path(path).open(encoding="utf-8-sig", newline="") as source:
        header = source.readline()
        source.seek(0)
        table = csv.DictReader(source, delimiter="\t" if "\t" in header else ",")
        layout = next((names for names in layouts if set(names) <= set(table.fieldnames or ())), None)
        if layout is None:
            wanted = " or ".join(", ".join(names) for names in layouts)
            raise ValueError(f"{path}: the header needs the columns {wanted}")
        rows = []
        for row in table:
            empty = next((name for name in layout if not row[name]), None)
            if empty:
                raise ValueError(f"{path}: line {table.line_num} has no value in the column {empty}")
            rows.append(tuple(row[name] for name in layout))
        return rows, layout


def read_numbers(path, *layouts):
    """`read_rows` for layouts of two words and a number."""
    rows, layout = read_rows(path, *layouts)
    out = []
    for one, two, text in rows:
        try:
            number = float(text)
        except ValueError:
            number = math.nan
        if not math.isfinite(number):
            raise ValueError(f"{path}: {text!r} in the column {layout[2]} is not a number")
        out.append((one, two, number))
    return out


def read_judgements(kind, path):
    """The kind of judgement and its rows, in the form that `report` and the measure of that kind take."""
    if kind != "choices":
        return kind, read_numbers(path, *LAYOUTS[kind])
    rows, (given, _, _) = read_rows(path, *LAYOUTS[kind])
    if given == "hint":
        return kind, [(hint, (hint, closer), (hint, farther)) for hint, closer, farther in rows]
    return kind, [(target, (closer, target), (farther, target)) for target, closer, farther in rows]


# --- the report -----------------------------------------------------------------------------


def pairs_of(kind, judgement):
    """The (hint, target) pairs that one judgement asks for."""
    if kind == "choices":
        return list(judgement[1:])
    one, two, _ = judgement
    return [(one, two), (two, one)] if kind == "ratings" else [(one, two)]


def count_readable(kind, rows, known):
    """How many judgements can be read from the `known` pairs. One direction is enough for a rating."""
    enough = any if kind == "ratings" else all
    return sum(enough(pair in known for pair in pairs_of(kind, row)) for row in rows)


def read_scores(table, pairs):
    """{(hint, target): percentage} of the pairs that the table or scorer can read. Pairs of one target are read
    together, because a scorer computes a whole column per target."""
    out = {}
    for hint, target in sorted(pairs, key=lambda pair: pair[::-1]):
        try:
            out[hint, target] = table.score(hint, target)
        except LookupError:
            pass
    return out


def figures(kind, percent, rows):
    """The measure of this kind of judgement, without its count."""
    if kind == "ratings":
        found = rating_correlation(percent, rows)
    elif kind == "choices":
        found = choice_agreement(rows, choice_credits(percent, rows))
    else:
        found = percentage_error(percent, rows)
    return {name: value for name, value in found.items() if name != "read"}


def report(tables, judgements):
    """Figures for each set of judgements and each table. `tables` maps a name to a `Scorer` or a `Table`, and
    `judgements` maps a name to what `read_judgements` returns.

    Tables can only be compared on the same pairs, so the figures use the pairs that every table can read. `size` is
    the number of judgements in the set, `readable` how many of them each table can read, and `compared` how many the
    figures are made of. With none to compare there are no figures."""
    out = {}
    for name, (kind, rows) in judgements.items():
        pairs = {pair for row in rows for pair in pairs_of(kind, row)}
        scores = {label: read_scores(table, pairs) for label, table in tables.items()}
        shared = set.intersection(*map(set, scores.values()))
        found = out[name] = {
            "kind": kind,
            "size": len(rows),
            "readable": {label: count_readable(kind, rows, known) for label, known in scores.items()},
            "compared": count_readable(kind, rows, shared),
        }
        if found["compared"]:
            found["tables"] = {
                label: figures(kind, lambda *pair: known[pair] if pair in shared else None, rows)
                for label, known in scores.items()}
    return out


def main(argv=None):
    parser = argparse.ArgumentParser(prog="python3 -m word_similarity.evaluate", description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--table", action="append", required=True, metavar="NAME=DIR")
    for kind in LAYOUTS:
        parser.add_argument(f"--{kind}", action="append", default=[], metavar="FILE")
    args = parser.parse_args(argv)
    if not all("=" in table for table in args.table):
        parser.error("--table needs a name and a folder: --table new=<dir>")
    try:
        judgements = {path: read_judgements(kind, path) for kind in LAYOUTS for path in getattr(args, kind)}
        tables = {label: Table(folder) for label, _, folder in (table.partition("=") for table in args.table)}
    except (OSError, ValueError) as error:
        parser.error(str(error))
    if not judgements:
        parser.error("name at least one file of judgements")
    print(json.dumps(report(tables, judgements), ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
