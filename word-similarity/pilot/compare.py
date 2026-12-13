"""Compare series of scores with people's ratings and with the broadcast, on the same pairs, and measure repetition.

    python3 -m pilot.compare judgements.json --table TABLE_FOLDER --series trained=scores.json \\
        --series gemma=live.json:google/gemma-4-31b-it@zero

judgements.json holds rows `[hint, target, [[tag, value], ...]]`, with these tags:
  ws      a human rating of how related two words are, on any scale
  fit     the percentage the broadcast gave the pair (clues a model may be fitted on)
  hold    the same, for clues that were held back
  closer  the value is a second hint: for this target, people found `hint` nearer than the second hint
A series is a JSON of scores by row number (as `pilot.train --score` and `pilot.label` write them), or `file:model@mode`
for one model of a `pilot.live` output. `--table` adds the score table of the game as the series `table`, and the report
compares each series with it on the pairs the table can read, with the 95% interval of the difference. Intervals draw
whole targets with replacement; with few targets they are a rough guide. `--blend` adds each series summed with the table
(both standardised). `--repeat a.json b.json model@mode` gives how often two live runs gave the same score."""

import argparse
import json

import numpy as np

from . import common

SETS = (("WS-353 style ratings", ("ws",)), ("broadcast, all", ("fit", "hold")), ("broadcast, fitting", ("fit",)),
        ("broadcast, held back", ("hold",)))


def read_series(spec, size):
    """A name and a float array of `size` scores, NaN where a row has none."""
    name, _, source = spec.partition("=")
    path, _, model = source.partition(":")
    with open(path, encoding="utf-8") as stream:
        data = json.load(stream)
    if model:
        return name, np.array([np.nan if r is None or r.get("v") is None else r["v"] for r in data[model]], float)
    return name, np.array([data.get(str(i), np.nan) for i in range(size)], float)


def table_series(folder, pairs):
    """The table's score of each pair, NaN where the hint or the target is not in the table."""
    words, answers, _, scores = common.read_table(folder)
    row, column = {w: i for i, w in enumerate(words)}, {a: i for i, a in enumerate(answers)}
    return np.array([scores[row[h], column[t]] if h in row and t in column else np.nan for h, t, _ in pairs])


def rows_with(pairs, tags):
    """(row, value, target) for every tagged value of those tags."""
    return [(i, value, pairs[i][1]) for i in range(len(pairs)) for tag, value in pairs[i][2] if tag in tags]


def orderings(pairs, series):
    """How many of the `closer` orderings a series reverses or ties; the second hint's pair is looked up by its words."""
    index = {(h, t): i for i, (h, t, _) in enumerate(pairs)}
    flips = ties = total = 0
    for i, (hint, target, tagged) in enumerate(pairs):
        for tag, farther in tagged:
            other = index.get((farther, target))
            if tag == "closer" and other is not None and not np.isnan(series[i] - series[other]):
                total, flips, ties = total + 1, flips + (series[i] < series[other]), ties + (series[i] == series[other])
    return int(flips), int(ties), total


def standardise(values):
    return (values - np.nanmean(values)) / np.nanstd(values)


def report(pairs, series, reference="table"):
    """Lines of text: per set, each series' rank correlation, its difference from the reference and the interval."""
    lines = []
    for label, tags in SETS:
        rows = rows_with(pairs, tags)
        if not rows:
            continue
        i, y, groups = (np.array([r[k] for r in rows]) for k in range(3))
        i = i.astype(int)
        y = y.astype(float)
        readable = ~np.isnan(series[reference][i]) if reference in series else np.ones(len(i), bool)
        i, y, groups = i[readable], y[readable], groups[readable]
        base = series[reference][i] if reference in series else None
        lines.append(f"{label}: {len(i)} pairs, {len(set(groups.tolist()))} targets")
        for name, values in series.items():
            x = values[i]
            if np.isnan(x).any():
                lines.append(f"  {name:28s} {int(np.isnan(x).sum())} pairs without a score, skipped")
                continue
            text = f"  {name:28s} rho {common.spearman(x, y):.3f}"
            if base is not None and name != reference:
                difference = lambda k: common.spearman(x[k], y[k]) - common.spearman(base[k], y[k])
                text += f"  against {reference} {difference(slice(None)):+.3f} {common.cluster_interval(difference, groups)}"
            lines.append(text)
    for name, values in series.items():
        flips, ties, total = orderings(pairs, values)
        lines.append(f"orderings {name}: {total} readable, {flips} flipped, {ties} tied")
    return lines


def repeat(first, second):
    """How often two runs of one model gave the same score for the same pair."""
    a, b = np.array(first, float), np.array(second, float)
    ok = ~np.isnan(a) & ~np.isnan(b)
    return f"same {np.mean(a[ok] == b[ok]):.3f} mean |difference| {np.mean(abs(a[ok] - b[ok])):.2f} " \
           f"max {np.max(abs(a[ok] - b[ok])):g} rho {common.spearman(a[ok], b[ok]):.3f} ({int(ok.sum())} pairs)"


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("judgements", nargs="?")
    parser.add_argument("--table")
    parser.add_argument("--series", action="append", default=[], metavar="NAME=FILE[:MODEL@MODE]")
    parser.add_argument("--blend", action="store_true")
    parser.add_argument("--repeat", nargs=3, metavar=("A", "B", "MODEL@MODE"))
    args = parser.parse_args()
    if args.repeat:
        first, second, model = args.repeat
        print(repeat(*(read_series(f"x={path}:{model}", 0)[1] for path in (first, second))))
    if not args.judgements:
        return
    with open(args.judgements, encoding="utf-8") as stream:
        pairs = [(h, t, tagged) for h, t, tagged in json.load(stream)]
    series = {}
    if args.table:
        series["table"] = table_series(args.table, pairs)
    for spec in args.series:
        name, values = read_series(spec, len(pairs))
        series[name] = values
    if args.blend and "table" in series:
        for name in [n for n in series if n != "table"]:
            series[name + "+table"] = np.where(np.isnan(series["table"]), np.nan,
                                               standardise(series[name]) + standardise(series["table"]))
    print("\n".join(report(pairs, series)))


if __name__ == "__main__":
    main()
