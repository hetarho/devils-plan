#!/usr/bin/env python3
"""Put everyday words first in an edition's presenter shortlists, and take out words that contain the answer (GAMES-30).

A computer presenter and the automatic clue read `botHints` of the edition's word table from the front. This rewrites
each list from the edition alone, its table and its scores:

    1. the words that start guessing (95.0 or more) and are everyday words
    2. the rarer words that start guessing
    3. the words below 95.0

Each part keeps the relevance order `bot_clues.py` gave it. No word is added: `nearest` also holds names and rare forms
that were never checked as presenter words. The vocabulary is in the frequency order of the source word vectors, so a
word's place in it says how common the word is.

    presenter_hints.py apply EDITION                      rewrite the lists and the manifest's table digest
    presenter_hints.py check EDITION                      fail on a list that is not in this order
    presenter_hints.py report EDITION [--words 안방,바다]   everyday words above 95.0 per dealable answer, and whole lists

Standard library only. `apply` keeps the order it finds inside each part, so applying it again changes nothing. To try
another EVERYDAY_RANK, start from the table `bot_clues.py` ordered (README).
"""

import argparse
import gzip
import json
import os
import sys
from collections import Counter
from pathlib import Path

import score_shards

# A word is everyday when fewer than this many vocabulary words are more common, or when it is an answer itself.
# README, "Everyday words for computer presenters", has the values tried.
EVERYDAY_RANK = 40_000
GUESS = 95  # a hint at this score or higher starts guessing
DEAL_HINTS = 10  # GAMES-22: an answer is dealt with at least this many hints above GUESS
FEW = 3  # the report names the answers with fewer everyday words above GUESS than this


class Edition:
    """An edition folder: its table, and single scores read from the shards."""

    def __init__(self, path):
        self.path = Path(path)
        self.manifest = score_shards.verify(self.path)
        with gzip.open(self.path / score_shards.TABLE, "rb") as stream:
            self.table = json.loads(stream.read())
        self.words, self.answers = self.table["words"], self.table["answers"]
        self.size = score_shards.cell_bytes(self.manifest)
        self.guess = GUESS * self.manifest.get("steps", 2)
        self.columns = {answer: column for column, answer in enumerate(self.answers)}
        self.shards = [(shard["first"], open(self.path / shard["path"], "rb")) for shard in self.manifest["shards"]]

    def __enter__(self):
        return self

    def __exit__(self, *_):
        for _, stream in self.shards:
            stream.close()

    def cell(self, hint, answer):
        """The stored score of vocabulary word `hint` for `answer`, in the edition's own steps."""
        first, stream = next(shard for shard in reversed(self.shards) if shard[0] <= hint)
        stream.seek(((hint - first) * self.manifest["width"] + self.columns[answer]) * self.size)
        return int.from_bytes(stream.read(self.size), "little")

    def everyday(self, hint):
        return hint < EVERYDAY_RANK or self.words[hint] in self.answers

    def presenter_list(self, answer):
        """The shortlist of `answer` in the order above."""
        def part(hint):
            if self.cell(hint, answer) < self.guess:
                return 2
            return 0 if self.everyday(hint) else 1

        return sorted((hint for hint in self.answers[answer]["botHints"] if answer not in self.words[hint]), key=part)

    def everyday_above(self, answer):
        return [self.words[hint] for hint in self.answers[answer]["botHints"]
                if self.everyday(hint) and answer not in self.words[hint] and self.cell(hint, answer) > self.guess]

    def dealable(self, answer):
        """The deal rule as the engine reads it (word-compass/words.ts): `nearest` runs from the closest word down."""
        count = 0
        for hint in self.answers[answer]["nearest"]:
            if answer in self.words[hint]:
                continue
            if self.cell(hint, answer) <= self.guess:
                return False
            count += 1
            if count == DEAL_HINTS:
                return True
        return False


def apply(path):
    """Rewrites the table, then the manifest. A run that stops in between leaves an edition `verify` refuses."""
    with Edition(path) as edition:
        lists = {answer: edition.presenter_list(answer) for answer in edition.answers}
        before = {answer: entry["botHints"] for answer, entry in edition.answers.items()}
        print(f"{path}: {sum(lists[answer] != before[answer] for answer in lists)} of {len(lists)} lists changed, "
              f"{sum(len(before[answer]) - len(lists[answer]) for answer in lists)} words containing the answer removed")
        if lists == before:
            return
        for answer, hints in lists.items():
            edition.answers[answer]["botHints"] = hints
        data = json.dumps(edition.table, ensure_ascii=False, separators=(",", ":")).encode()
        replace(edition.path / score_shards.TABLE, gzip.compress(data, compresslevel=6, mtime=0))
        edition.manifest["table"] = score_shards.file_digest(edition.path / score_shards.TABLE)
        replace(edition.path / score_shards.MANIFEST, (json.dumps(edition.manifest, indent=1) + "\n").encode())


def replace(path, data):
    partial = path.with_name(f".{path.name}.partial")
    partial.write_bytes(data)
    os.replace(partial, path)


def check(path):
    """The answers whose shortlist breaks a rule of this script."""
    with Edition(path) as edition:
        broken = [answer for answer, entry in edition.answers.items()
                  if entry["botHints"] != edition.presenter_list(answer)]
        print(f"{path}: {len(edition.answers)} lists, {len(broken)} out of order or with a word containing the answer")
    return [f"{answer}: its presenter shortlist is not as apply writes it" for answer in broken]


def report(path, names):
    with Edition(path) as edition:
        everyday = {answer: edition.everyday_above(answer) for answer in edition.answers if edition.dealable(answer)}
        few = {answer: hints for answer, hints in everyday.items() if len(hints) < FEW}
        counts = Counter(len(hints) for hints in everyday.values())
        print(f"EVERYDAY_RANK {EVERYDAY_RANK}: {len(everyday)} dealable answers, {counts[0]} with no everyday word above "
              f"{GUESS}.0, {len(few)} with fewer than {FEW}")
        for answer, hints in few.items():
            print(f"  {answer}: {' '.join(hints) or '-'}")
        print("answers per count: " + ", ".join(f"{count}: {counts[count]}" for count in sorted(counts)))
        steps = edition.guess // GUESS
        for answer in names:
            print(f"{answer}: " + " ".join(f"{edition.words[hint]}({edition.cell(hint, answer) / steps:.1f})"
                                           for hint in edition.answers[answer]["botHints"]))


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    for name in ("apply", "check", "report"):
        commands.add_parser(name).add_argument("edition", help="edition folder")
    commands.choices["report"].add_argument("--words", default="", help="answers whose lists are printed, comma-separated")
    args = parser.parse_args(argv)
    try:
        if args.command == "report":
            report(args.edition, [word for word in args.words.split(",") if word])
            return 0
        problems = {"apply": apply, "check": check}[args.command](args.edition) or []
    except score_shards.ShardError as error:
        problems = [error]
    for problem in problems:
        print(f"error: {problem}", file=sys.stderr)
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
