#!/usr/bin/env python3
"""Shortlist new Hidden Word answers, those with many everyday hints first (GAMES-22). Nothing released changes.

    screen_answers.py screen --columns FOLDER [--out FILE] [--evidence TSV]
        count the hints of every target in a folder of new 0.1-point score columns
    screen_answers.py record [--evidence TSV] [--record MD]
        check the reviewed list and its ten examples against the evidence TSV

A hint qualifies when it scores above 95.0 and does not contain the answer, the rule of `fine_scale.py`. It is everyday
under the rank in `presenter_hints.py`, or when it is an answer of the current edition. A target never makes a hint
everyday. Standard library only.
"""

import argparse
import re
import sys
import unicodedata
from array import array
from pathlib import Path

import presenter_hints
import score_shards

DATA_DIR = Path(__file__).resolve().parent
REPOSITORY = DATA_DIR.parents[2]
# The hint order and the catalogue the record was made on. It left the tree with T444; README says how to restore it.
CURRENT = DATA_DIR / "editions" / "expanded-2012-v2-tenths"
EVIDENCE = REPOSITORY / "spec" / "reports" / "261216-word-expansion.tsv"
RECORD = REPOSITORY / "spec" / "ideation" / "done" / "word-expansion.md"
COLUMNS = ("answer", "group", "everyday", "qualifying", "everyday_hints_percent", "other_hints_percent")
GROUPS = ("priority", "general", "below")
STEPS = 10  # cells per point of the columns
GUESS, EXACT = presenter_hints.GUESS * STEPS, 100 * STEPS
DEAL_HINTS = presenter_hints.DEAL_HINTS
HINT = re.compile(r"(\S+)\((\d+\.\d)\)")
EXAMPLES = 10  # everyday hints the record shows for a reviewed answer


class ScreenError(Exception):
    pass


def normalized(word):
    """One form per displayed word, as `validate-answers.py` counts answers."""
    return unicodedata.normalize("NFC", word).replace(" ", "")


def group_of(everyday, qualifying):
    """`priority`: enough everyday hints. `general`: enough hints only with rarer ones. `below`: not enough."""
    if everyday >= DEAL_HINTS:
        return "priority"
    return "general" if qualifying >= DEAL_HINTS else "below"


def read_current(edition):
    """The hint words in their order and the set of catalogue answers."""
    words, answers = score_shards.read_table(Path(edition) / score_shards.TABLE)
    return words, {normalized(answer) for answer in answers}


def is_everyday(row, word, catalogue):
    return row < presenter_hints.EVERYDAY_RANK or word in catalogue


def screen(words, catalogue, targets, columns):
    """One entry per target that is not in the catalogue, and the targets that are.

    `columns` yields, for each target in order, its scores in tenths against every word of `words`, the current hint
    order. An entry has the qualifying hints as `(word, tenths)` pairs, best first, split into `everyday` and `other`."""
    names = [normalized(target) for target in targets]
    repeated = sorted({name for name in names if names.count(name) > 1})
    if repeated:
        raise ScreenError(f"duplicate targets after normalization: {', '.join(repeated)}")
    vocabulary = set(words)
    entries, existing = [], []
    for name, column in zip(names, columns, strict=True):
        if len(column) != len(words):
            raise ScreenError(f"{name}: {len(column)} scores for {len(words)} hints")
        above = [(row, int(score)) for row, score in enumerate(column) if score > GUESS]
        if any(score > EXACT for _, score in above):
            raise ScreenError(f"{name}: a score above 100.0, these are not 0.1-point scores")
        exact = [words[row] for row, score in above if score == EXACT]
        if exact != ([name] if name in vocabulary else []):
            raise ScreenError(f"{name}: 100.0 is at {', '.join(exact) or 'no hint'}, not at the answer alone")
        if name in catalogue:
            existing.append(name)
            continue
        hints = sorted(((row, score) for row, score in above if name not in words[row]),
                       key=lambda pair: (-pair[1], pair[0]))
        everyday = [(words[row], score) for row, score in hints if is_everyday(row, words[row], catalogue)]
        other = [(words[row], score) for row, score in hints if not is_everyday(row, words[row], catalogue)]
        entries.append({"answer": name, "group": group_of(len(everyday), len(hints)), "everyday": everyday,
                        "other": other})
    entries.sort(key=lambda entry: (GROUPS.index(entry["group"]), -len(entry["everyday"]), -len(entry["other"]),
                                    entry["answer"]))
    return entries, existing


def read_columns(folder, words):
    """The targets of a score-shard folder whose hint words are exactly `words`, and their 0.1-point columns."""
    folder = Path(folder)
    manifest = score_shards.verify(folder)  # every row is there, in the layout and digests the manifest states
    if score_shards.cell_bytes(manifest) != 2:
        raise ScreenError(f"{folder}: scores are half points, not 0.1 points")
    found, targets = score_shards.read_table(folder / score_shards.TABLE)
    if found != words:
        raise ScreenError(f"{folder}: its {len(found)} hint words are not the {len(words)} of the current edition in "
                          "their order")
    matrix = array("H")
    for shard in manifest["shards"]:
        matrix.frombytes((folder / shard["path"]).read_bytes())
    if sys.byteorder == "big":
        matrix.byteswap()
    width = len(targets)
    return targets, (matrix[column::width] for column in range(width))


def write_entries(entries, stream):
    def listed(pairs):
        return " ".join(f"{word}({score / 10:.1f})" for word, score in pairs) or "-"

    print(*COLUMNS, sep="\t", file=stream)
    for entry in entries:
        everyday, other = entry["everyday"], entry["other"]
        print(entry["answer"], entry["group"], len(everyday), len(everyday) + len(other), listed(everyday),
              listed(other), sep="\t", file=stream)


def read_evidence(path):
    """The evidence TSV by answer, in file order: its group, counts and qualifying hints with scores in tenths."""
    header, *lines = Path(path).read_text(encoding="utf-8").splitlines()
    names = header.split("\t")
    if not set(COLUMNS) <= set(names):
        raise ScreenError(f"{path}: needs the columns {', '.join(COLUMNS)}")

    def pairs(text, answer):
        matches = [HINT.fullmatch(item) for item in text.split()] if text != "-" else []
        if not all(matches):
            raise ScreenError(f"{path}: {answer} has a hint that is not written word(score)")
        return [(match[1], round(float(match[2]) * 10)) for match in matches]

    evidence = {}
    for line in lines:
        row = dict(zip(names, line.split("\t")))
        answer = normalized(row["answer"])
        if answer in evidence:
            raise ScreenError(f"{path}: {answer} is listed twice")
        evidence[answer] = {"group": row["group"], "counts": (int(row["everyday"]), int(row["qualifying"])),
                            "everyday": pairs(row["everyday_hints_percent"], answer),
                            "other": pairs(row["other_hints_percent"], answer)}
    return evidence


def read_reviewed_record(path):
    """The reviewed answers of the ideation record, in order, with their counts and examples in tenths; and the
    subject headings whose count differs from their rows."""
    reviewed, headings, section = {}, {}, None
    for line in Path(path).read_text(encoding="utf-8").splitlines():
        heading = re.fullmatch(r"#### (.+) \((\d+)\)", line)
        row = re.fullmatch(r"\| \*\*(.+?)\*\* \| (\d+) \| (\d+) \| (.+) \|", line)
        if heading:
            section = heading[1]
            headings[section] = [int(heading[2]), 0]
        elif row:
            answer = normalized(row[1])
            if answer in reviewed:
                raise ScreenError(f"{path}: {answer} is listed twice")
            examples = [item.rsplit(" ", 1) for item in re.split(r" · |<br>", row[4])]
            reviewed[answer] = {"counts": (int(row[2]), int(row[3])),
                                "examples": [(word, round(float(score) * 10)) for word, score in examples]}
            headings[section][1] += 1
    wrong = [f"{name}: heading says {said} answers, {found} rows" for name, (said, found) in headings.items()
             if said != found]
    return reviewed, wrong


def check_evidence(evidence, words, catalogue):
    """What the evidence TSV says that does not follow from its own hints and the current edition."""
    rows = {word: row for row, word in enumerate(words)}
    problems = []
    for answer, entry in evidence.items():
        everyday, other = entry["everyday"], entry["other"]
        hints = [word for word, _ in everyday + other]
        if answer in catalogue:
            problems.append(f"{answer}: already in the catalogue")
        if entry["counts"] != (len(everyday), len(hints)):
            problems.append(f"{answer}: counts {entry['counts']}, but {(len(everyday), len(hints))} hints listed")
        expected = group_of(len(everyday), len(hints))
        if entry["group"] != expected and not (entry["group"] == "reviewed" and expected == "priority"):
            problems.append(f"{answer}: group {entry['group']}, its hints make it {expected}")
        if len(set(hints)) != len(hints):
            problems.append(f"{answer}: a hint is listed twice")
        for word, score in everyday + other:
            if not GUESS < score < EXACT or answer in word or word not in rows:
                problems.append(f"{answer}: {word}({score / 10:.1f}) does not qualify")
            elif is_everyday(rows[word], word, catalogue) != ((word, score) in everyday):
                problems.append(f"{answer}: {word} is on the wrong side of the everyday rule")
    return problems


def check_record(reviewed, evidence):
    """Differences between the record's reviewed answers and the evidence rows marked `reviewed`."""
    marked = [answer for answer, entry in evidence.items() if entry["group"] == "reviewed"]
    problems = [f"{answer}: reviewed in the TSV, missing from the record" for answer in marked if answer not in reviewed]
    problems += [f"{answer}: in the record, not reviewed in the TSV" for answer in reviewed if answer not in marked]
    for answer, entry in reviewed.items():
        if answer not in evidence:
            continue
        counts, everyday = evidence[answer]["counts"], dict(evidence[answer]["everyday"])
        if entry["counts"] != counts:
            problems.append(f"{answer}: record counts {entry['counts']}, TSV {counts}")
        words = [word for word, _ in entry["examples"]]
        if len(set(words)) != EXAMPLES or len(words) != EXAMPLES:
            problems.append(f"{answer}: {len(set(words))} distinct examples of {len(words)}, not {EXAMPLES}")
        for word, score in entry["examples"]:
            if word not in everyday:
                problems.append(f"{answer}: example {word} is not an everyday hint in the TSV")
            elif everyday[word] != score:
                problems.append(f"{answer}: example {word} is {score / 10:.1f}, TSV {everyday[word] / 10:.1f}")
    return problems


def compare(entries, evidence):
    """Differences between screened entries and the evidence rows of the same answers."""
    found = {entry["answer"]: entry for entry in entries}
    problems = [f"{answer}: reviewed in the TSV, not among the screened targets"
                for answer, entry in evidence.items() if entry["group"] == "reviewed" and answer not in found]
    for answer, entry in found.items():
        if answer not in evidence:
            continue
        for side in ("everyday", "other"):
            old, new = dict(evidence[answer][side]), dict(entry[side])
            for word in sorted(old.keys() | new.keys()):
                if old.get(word) != new.get(word):
                    shown = [f"{score / 10:.1f}" if score else "-" for score in (old.get(word), new.get(word))]
                    problems.append(f"{answer}: {side} hint {word}: TSV {shown[0]}, columns {shown[1]}")
    return problems


def summary(entries, existing):
    counts = {group: sum(entry["group"] == group for entry in entries) for group in GROUPS}
    return (f"{len(entries)} new targets: {counts['priority'] + counts['general']} pass the general rule, "
            f"{counts['priority']} of them with {DEAL_HINTS} everyday hints (priority), "
            f"{counts['general']} general only, {counts['below']} below\n"
            f"{len(existing)} already in the catalogue: {' '.join(existing) or '-'}")


def run_screen(args):
    if args.out and Path(args.out).resolve().is_relative_to(DATA_DIR):
        raise ScreenError(f"{args.out}: keep reports outside {DATA_DIR}")
    words, catalogue = read_current(args.current)
    targets, columns = read_columns(args.columns, words)
    entries, existing = screen(words, catalogue, targets, columns)
    if args.out:
        with open(args.out, "w", encoding="utf-8") as stream:
            write_entries(entries, stream)
    else:
        write_entries(entries, sys.stdout)
    print(summary(entries, existing), file=sys.stderr)
    return compare(entries, read_evidence(args.evidence)) if args.evidence else []


def run_record(args):
    words, catalogue = read_current(args.current)
    evidence = read_evidence(args.evidence)
    reviewed, headings = read_reviewed_record(args.record)
    groups = [entry["group"] for entry in evidence.values()]
    problems = headings + check_evidence(evidence, words, catalogue) + check_record(reviewed, evidence)
    print(f"{len(evidence)} targets: " + ", ".join(f"{groups.count(group)} {group}" for group in ("reviewed",) + GROUPS))
    print(f"{len(reviewed)} reviewed answers, {sum(len(entry['examples']) for entry in reviewed.values())} examples, "
          f"{len(problems)} mismatches")
    return problems


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    p = commands.add_parser("screen")
    p.add_argument("--columns", required=True, help="score-shard folder of the new targets, 0.1-point cells")
    p.add_argument("--out", help="TSV to write outside this folder (default: standard output)")
    p.add_argument("--evidence", help="evidence TSV to compare the same answers with")
    p = commands.add_parser("record")
    p.add_argument("--evidence", default=EVIDENCE)
    p.add_argument("--record", default=RECORD)
    for command in commands.choices.values():
        command.add_argument("--current", default=CURRENT, help="edition with the hint order and catalogue")
    args = parser.parse_args(argv)
    try:
        problems = {"screen": run_screen, "record": run_record}[args.command](args)
    except (ScreenError, score_shards.ShardError, OSError) as error:
        problems = [error]
    for problem in problems:
        print(f"error: {problem}", file=sys.stderr)
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
