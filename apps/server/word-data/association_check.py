"""Compare two score editions on the frozen Korean association comparisons (GAMES-31). Nothing here fits anything.

    python3 association_check.py report --baseline <dir> --candidate <dir> [--judgements judgements.tsv]
        [--fitted pairs.tsv.gz] [--observed observed-associations.sqlite] [--ws353 ws353.csv] [--out report.json]
    python3 association_check.py sheet --out-dir <dir> [--judgements judgements.tsv]   # blind sheet and import example
    python3 association_check.py import --sheet filled.tsv --source TEXT --out judgements.tsv
    python3 association_check.py lock                                                  # split, group counts, digests

A table folder holds what `evaluate_direction.Table` reads. `association-cases.tsv` holds two sets that are never mixed:
public reference cases (diagnostics, known in advance) and the frozen independent comparisons (unseen answers, judged by
people). `report` exits 0 on pass, 1 on fail and 3 on insufficient evidence; see association-check.md.
"""

import argparse
import csv
import gzip
import hashlib
import json
import sys
from pathlib import Path

import library  # noqa: F401  (finds word_similarity)
import evaluate_direction
import score_shards
from word_similarity import evaluate

HERE = Path(__file__).parent
CASES = HERE / "association-cases.tsv"
ORDERINGS = HERE / "orderings.tsv"
BROADCAST = (HERE / "broadcast-scores.tsv", HERE / "broadcast-holdout.tsv")
GROUPS = ("direct", "indirect")
ROLES = ("direct", "rival", "report")
HIGH = 95.0
QUALIFYING = 5  # an answer is dealt with at least this many other words at HIGH or more (GAMES-22)
JUDGEMENT_COLUMNS = ("target", "closer", "farther", "group", "source", "bridge")
SHEET_COLUMNS = ("item", "target", "hint_a", "hint_b", "choice")
SHEET_SEED = "t425"
EXIT = {"pass": 0, "fail": 1, "insufficient-evidence": 3}


def digest(path):
    return score_shards.file_digest(path)


def read_tsv(path, columns):
    with Path(path).open(encoding="utf-8-sig", newline="") as source:
        rows = csv.DictReader(source, delimiter="\t")
        missing = [name for name in columns if name not in (rows.fieldnames or ())]
        if missing:
            raise ValueError(f"{Path(path).name}: the header needs the columns {', '.join(missing)}")
        return [{name: (row[name] or "").strip() for name in columns} for row in rows]


def tsv(columns, rows):
    return "".join("\t".join(str(cell) for cell in row) + "\n" for row in (columns, *rows))


def load_cases(path=CASES):
    """(public rows, frozen independent items). A frozen item is one target and an unordered pair of hints."""
    public, frozen, seen = [], {}, set()
    for row in read_tsv(path, ("set", "group", "target", "hint", "other", "role", "v2", "kind", "bridge")):
        if row["set"] == "public":
            if row["role"] not in ROLES or not row["target"] or not row["hint"]:
                raise ValueError(f"bad public case {row['target']} {row['hint']}")
            if (row["target"], row["hint"]) in seen:
                raise ValueError(f"the public case {row['target']} {row['hint']} is listed twice")
            seen.add((row["target"], row["hint"]))
            public.append({**row, "v2": float(row["v2"])})
        elif row["set"] == "independent":
            key = (row["target"], frozenset((row["hint"], row["other"])))
            if row["group"] not in GROUPS or len(key[1]) != 2 or not all(key[1]) or not row["target"]:
                raise ValueError(f"bad frozen comparison {row['target']} {row['hint']} {row['other']}")
            if key in frozen:
                raise ValueError(f"the comparison {row['target']} {row['hint']} {row['other']} is frozen twice")
            frozen[key] = row
        else:
            raise ValueError(f"unknown set {row['set']!r}")
    return public, frozen


def excluded_targets(public, orderings=ORDERINGS, observed=None, ws353=None):
    """Words of every inspected set, by set. A frozen target must be in none of them."""
    found = {"public": {case["target"] for case in public}}
    found["broadcast"] = {row[0] for path in BROADCAST for row in evaluate.read_rows(path, ("answer",))[0]}
    found["orderings"] = {row[0] for row in evaluate.read_rows(orderings, ("answer",))[0]}
    if observed:
        rows = evaluate_direction.load_observed(observed)
        found["survey"] = {word for items in rows.values() for cue, response, _ in items for word in (cue, response)}
    if ws353:
        found["ws353"] = {word for row in evaluate.read_numbers(ws353, ("word 1", "word 2", "kor_score"))
                          for word in row[:2]}
    return found


def fitted_overlap(path, frozen):
    """Frozen targets that the pairs used for fitting hold as a target, or as the reverse of a frozen pair."""
    opener = gzip.open if str(path).endswith(".gz") else open
    with opener(path, "rt", encoding="utf-8-sig", newline="") as source:
        rows = csv.DictReader(source, delimiter="\t")
        if not {"hint", "target"} <= set(rows.fieldnames or ()):
            raise ValueError(f"{Path(path).name}: the header needs the columns hint, target")
        targets = {target for target, _ in frozen}
        reversed_pairs = {(target, hint) for target, hints in frozen for hint in hints}  # (hint, target) of a row
        found = set()
        for row in rows:
            if row["target"] in targets:
                found.add(row["target"])
            if (row["hint"], row["target"]) in reversed_pairs:
                found.add(row["hint"])
    return found


def table_digests(folder):
    """The digests a decision is bound to. An edition's shards are checked against its manifest first."""
    folder = Path(folder)
    out = {"table": digest(folder / score_shards.TABLE)}
    if (folder / score_shards.MANIFEST).exists():
        score_shards.verify(folder)
        out["manifest"] = digest(folder / score_shards.MANIFEST)
    else:
        out["scores"] = digest(folder / "scores.bin")
    return out


def qualifying_hints(table, target, words):
    """Every word other than the answer that scores HIGH or more, as [word, percent], strongest first."""
    column = table.answers.get(target)
    if column is None:
        return []
    rows = (table.matrix[:, column] >= HIGH * 2).nonzero()[0]
    found = [[words[row], float(table.matrix[row, column]) / 2] for row in rows if words[row] != target]
    return sorted(found, key=lambda item: (-item[1], item[0]))


def check_public(tables, public):
    """GAMES-31's reference cases: every direct clue rises and beats every rival of its answer."""
    failures, gaps, cases = [], [], []
    for case in public:
        scores = {name: table.percent(case["hint"], case["target"]) for name, table in tables.items()}
        cases.append({"target": case["target"], "hint": case["hint"], "role": case["role"], "v2": case["v2"], **scores})
        pair = f"{case['hint']} → {case['target']}"
        unread = [name for name, score in scores.items() if score is None]
        if unread:
            gaps.append(f"reference case {pair} is missing from {', '.join(unread)}")
        if scores["baseline"] is not None and scores["baseline"] != case["v2"]:
            gaps.append(f"the baseline does not reproduce the reference score of {pair}")
    answers = sorted({case["target"] for case in public if case["role"] == "direct"})
    qualifying = {}
    for answer in answers:
        mine = [case for case in cases if case["target"] == answer]
        for clue in (case for case in mine if case["role"] == "direct" and case["candidate"] is not None):
            if clue["baseline"] is not None and clue["candidate"] <= clue["baseline"]:
                failures.append(f"{clue['hint']} → {answer} did not rise")
            for rival in (case for case in mine if case["role"] == "rival" and case["candidate"] is not None):
                if clue["candidate"] <= rival["candidate"]:
                    failures.append(f"{clue['hint']} → {answer} does not beat {rival['hint']}")
        qualifying[answer] = {}
        for name, table in tables.items():
            words = list(table.words)
            qualifying[answer][name] = qualifying_hints(table, answer, words)
        count = len(qualifying[answer]["candidate"])
        if count < QUALIFYING:
            failures.append(f"{answer} has {count} qualifying hints and needs {QUALIFYING} to be dealt")
    return {"cases": cases, "qualifying": qualifying}, failures, gaps


def check_orderings(tables, path):
    """Zero reversals in the candidate. A tie is not a reversal. Both editions are read on the same pairs."""
    failures, gaps = [], []
    rows, _ = evaluate.read_rows(path, ("answer", "closer", "farther"))
    choices = [(answer, (closer, answer), (farther, answer)) for answer, closer, farther in rows]
    credits = {name: evaluate.choice_credits(table.percent, choices) for name, table in tables.items()}
    out = {"pairs": len(choices)}
    for name, table in tables.items():
        out[name] = evaluate_direction.score_orderings(table, path)
    shared = [i for i in range(len(choices)) if all(credits[name][i] is not None for name in tables)]
    out["shared"] = {"pairs": len(shared)}
    for name in tables:
        out["shared"][name] = {
            "reversed": [list(rows[i]) for i in shared if credits[name][i] == 0],
            "ties": [list(rows[i]) for i in shared if credits[name][i] == 0.5],
        }
    if out["candidate"]["reversed"]:
        failures.append(f"the candidate reverses {out['candidate']['reversed']} everyday orderings")
    lost = sum(b is not None and c is None for b, c in zip(credits["baseline"], credits["candidate"]))
    if lost:
        gaps.append(f"the candidate cannot read {lost} orderings that the baseline reads")
    if not shared:
        gaps.append("no everyday ordering can be read by both editions")
    return out, failures, gaps


def read_judgements(path, frozen):
    """The judgements that can be used, in a fixed order, and what is wrong with the rest."""
    gaps, kept, contradicted = [], {}, set()
    for row in read_tsv(path, JUDGEMENT_COLUMNS[:5]):
        label = f"{row['target']}: {row['closer']} over {row['farther']}"
        key = (row["target"], frozenset((row["closer"], row["farther"])))
        item = frozen.get(key)
        if item is None or item["group"] != row["group"] or not row["source"]:
            gaps.append(f"judgement {label} is no frozen comparison of the group {row['group']!r} with a source")
        elif key in kept and kept[key]["closer"] != row["closer"]:
            contradicted.add(key)
            gaps.append(f"judgement {label} contradicts an earlier one")
        elif key in kept:
            gaps.append(f"judgement {label} is listed twice")
        else:
            kept[key] = row
    used = [row for key, row in kept.items() if key not in contradicted]
    return sorted(used, key=lambda row: (row["target"], row["closer"], row["farther"])), gaps


def paired(choices, base, cand):
    """Agreement of both editions on the same choices, and the change with its interval over whole targets."""
    if not choices:
        return {"n": 0}
    before = evaluate.choice_agreement(choices, base)
    after = evaluate.choice_agreement(choices, cand)
    change = evaluate.choice_agreement(choices, [c - b for b, c in zip(base, cand)])
    return {"n": before["read"], "targets": before["cues"], "baseline": before["agreement"],
            "candidate": after["agreement"], "change": change["agreement"], "change_interval95": change["interval95"]}


def check_independent(tables, frozen, judgements):
    failures, gaps = [], []
    rows = []
    if judgements:
        rows, gaps = read_judgements(judgements, frozen)
    judged = {(row["target"], frozenset((row["closer"], row["farther"]))) for row in rows}
    if len(judged) < len(frozen):
        gaps.append(f"{len(frozen) - len(judged)} of {len(frozen)} frozen comparisons have no usable human judgement")
    choices = [(row["target"], (row["closer"], row["target"]), (row["farther"], row["target"])) for row in rows]
    credits = {name: evaluate.choice_credits(table.percent, choices) for name, table in tables.items()}
    readable = [i for i in range(len(rows)) if all(credits[name][i] is not None for name in tables)]
    if len(readable) < len(rows):
        gaps.append(f"{len(rows) - len(readable)} judged comparisons have a missing cell in one of the editions")

    def part(indexes):
        return paired([choices[i] for i in indexes], *([credits[name][i] for i in indexes] for name in tables))

    out = {"frozen": {group: sum(item["group"] == group for item in frozen.values()) for group in GROUPS},
           "overall": part(readable)}
    for group in GROUPS:
        out[group] = part([i for i in readable if rows[i]["group"] == group])
        if not out[group]["n"]:
            gaps.append(f"no {group} comparison is judged and readable")
    for name, strict in (("overall", True), ("direct", True), ("indirect", False)):
        if out[name]["n"]:
            change = out[name]["change"]
            if change < 0 or (strict and change == 0):
                wanted = "is not higher" if strict else "is lower"
                failures.append(f"{name} agreement {wanted} than the baseline's")

    # The hint people did not choose is the weak control of its comparison. Each pair counts once.
    weak = sorted({choices[i][2] for i in readable})
    high = {name: [pair for pair in weak if table.percent(*pair) >= HIGH] for name, table in tables.items()}
    out["weak_controls"] = {
        "n": len(weak),
        **{name: {"high": len(found), "rate": len(found) / len(weak) if weak else None}
           for name, found in high.items()},
        "newly_high": [list(pair) for pair in high["candidate"] if pair not in high["baseline"]],
    }
    if len(high["candidate"]) > len(high["baseline"]):
        failures.append("a higher share of weak controls starts guessing")
    return out, failures, gaps


def report(baseline, candidate, judgements=None, fitted=None, observed=None, ws353=None, cases=CASES,
           orderings=ORDERINGS):
    """The whole decision. Equal inputs give equal output: it holds no path and no time."""
    public, frozen = load_cases(cases)
    folders = {"baseline": Path(baseline), "candidate": Path(candidate)}
    digests = {name: table_digests(folder) for name, folder in folders.items()}
    tables = {"baseline": evaluate_direction.Table(folders["baseline"])}
    same = folders["baseline"].resolve() == folders["candidate"].resolve()
    tables["candidate"] = tables["baseline"] if same else evaluate_direction.Table(folders["candidate"])

    out, failures, gaps = {}, [], []
    for name, result in (("public", check_public(tables, public)),
                         ("orderings", check_orderings(tables, orderings)),
                         ("independent", check_independent(tables, frozen, judgements))):
        out[name], failed, missing = result
        failures += failed
        gaps += missing

    targets = {target for target, _ in frozen}
    excluded = excluded_targets(public, orderings, observed, ws353)
    overlap = {name: sorted(targets & words) for name, words in excluded.items()}
    if fitted:
        overlap["fitted"] = sorted(fitted_overlap(fitted, frozen))
    for name, words in overlap.items():
        if words:
            gaps.append(f"{len(words)} frozen targets overlap the {name} set")
    out["overlap"] = overlap

    out["verdict"] = "fail" if failures else "insufficient-evidence" if gaps else "pass"
    out["promote"] = out["verdict"] == "pass"
    out["failures"], out["gaps"] = failures, gaps
    inputs = {"judgements": judgements, "fitted": fitted, "observed": observed, "ws353": ws353}
    binding = {**digests, "cases": digest(cases), "orderings": digest(orderings),
               **{name: digest(path) for name, path in inputs.items() if path}}
    bound = json.dumps({"inputs": binding, "verdict": out["verdict"]}, sort_keys=True)
    out["binding"] = {**binding, "decision": hashlib.sha256(bound.encode()).hexdigest()}
    return out


def sheet_rows(frozen, judged=()):
    """The blind sheet: no score, group or bridge. Item order and the A/B side come from a hash, so they are stable."""
    mixed = []
    for key, item in frozen.items():
        if key in judged:
            continue
        hints = sorted(key[1])
        mark = hashlib.sha256("|".join((SHEET_SEED, item["target"], *hints)).encode()).hexdigest()
        if int(mark[-1], 16) % 2:
            hints.reverse()
        mixed.append((mark, item["target"], *hints))
    return [(number, target, a, b, "") for number, (_, target, a, b) in enumerate(sorted(mixed), 1)]


def example_judgements():
    """The import format, with placeholders only: it must never read as a judgement."""
    return tsv(JUDGEMENT_COLUMNS, [
        ("<target>", "<hint chosen>", "<other hint>", "direct", "<who judged, when, how>", ""),
        ("<target>", "<hint chosen>", "<other hint>", "indirect", "<who judged, when, how>", "<shared concept>"),
    ])


def export_sheet(out_dir, cases=CASES, judgements=None):
    _, frozen = load_cases(cases)
    judged = set()
    if judgements:
        rows, _ = read_judgements(judgements, frozen)
        judged = {(row["target"], frozenset((row["closer"], row["farther"]))) for row in rows}
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "blind-sheet.tsv").write_text(tsv(SHEET_COLUMNS, sheet_rows(frozen, judged)), encoding="utf-8")
    (out_dir / "judgements-example.tsv").write_text(example_judgements(), encoding="utf-8")


def import_sheet(sheet, source, out, cases=CASES):
    """Turns a filled sheet into the judgement format. An unanswered row is left out and so stays a gap."""
    _, frozen = load_cases(cases)
    rows = []
    for row in read_tsv(sheet, SHEET_COLUMNS):
        choice = row["choice"].upper()
        if not choice:
            continue
        item = frozen.get((row["target"], frozenset((row["hint_a"], row["hint_b"]))))
        if item is None or choice not in ("A", "B"):
            raise ValueError(f"item {row['item']}: needs a frozen comparison and the choice A or B")
        closer, farther = (row["hint_a"], row["hint_b"]) if choice == "A" else (row["hint_b"], row["hint_a"])
        rows.append((row["target"], closer, farther, item["group"], source, item["bridge"]))
    Path(out).write_text(tsv(JUDGEMENT_COLUMNS, rows), encoding="utf-8")


def lock_record(cases=CASES, orderings=ORDERINGS):
    public, frozen = load_cases(cases)
    targets = {target for target, _ in frozen}
    sheet = tsv(SHEET_COLUMNS, sheet_rows(frozen))
    return {
        "frozen_comparisons": {group: sum(item["group"] == group for item in frozen.values()) for group in GROUPS},
        "frozen_targets": {group: len({item["target"] for item in frozen.values() if item["group"] == group})
                           for group in GROUPS},
        "public_cases": len(public),
        "public_targets": sorted({case["target"] for case in public}),
        "overlap": {name: sorted(targets & words) for name, words in excluded_targets(public, orderings).items()},
        "cases_sha256": digest(cases),
        "orderings_sha256": digest(orderings),
        "blind_sheet_sha256": hashlib.sha256(sheet.encode()).hexdigest(),
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    one = sub.add_parser("report")
    one.add_argument("--baseline", required=True, type=Path)
    one.add_argument("--candidate", required=True, type=Path)
    for name in ("judgements", "fitted", "observed", "ws353", "out"):
        one.add_argument(f"--{name}", type=Path)
    two = sub.add_parser("sheet")
    two.add_argument("--out-dir", required=True, type=Path)
    two.add_argument("--judgements", type=Path)
    three = sub.add_parser("import")
    three.add_argument("--sheet", required=True, type=Path)
    three.add_argument("--source", required=True)
    three.add_argument("--out", required=True, type=Path)
    sub.add_parser("lock")
    args = parser.parse_args(argv)
    try:
        if args.command == "sheet":
            export_sheet(args.out_dir, judgements=args.judgements)
        elif args.command == "import":
            import_sheet(args.sheet, args.source, args.out)
        elif args.command == "lock":
            print(json.dumps(lock_record(), ensure_ascii=False, indent=1, sort_keys=True))
        else:
            found = report(args.baseline, args.candidate, args.judgements, args.fitted, args.observed, args.ws353)
            text = json.dumps(found, ensure_ascii=False, indent=1, sort_keys=True) + "\n"
            if args.out:
                args.out.write_text(text, encoding="utf-8")
            sys.stdout.write(text)
            return EXIT[found["verdict"]]
    except (OSError, ValueError, score_shards.ShardError) as error:
        parser.error(str(error))
    return 0


if __name__ == "__main__":
    sys.exit(main())
