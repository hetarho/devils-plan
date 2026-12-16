"""Check the envelope answer catalogue: count, order, vocabulary and clue coverage.

python3 validate-answers.py [--minimum 2000] [--list-problems]
Reads answers.txt, reviewed-clues.tsv and the vocabulary in association.json.gz. Exits 1 on any error.
"""

import argparse
import gzip
import json
import sys
import unicodedata
from pathlib import Path

import score_shards

DATA = Path(__file__).parent
STABLE_PREFIX = 500  # the first answers keep their order; the original catalogue
PREVIOUS_PREFIX = 2012  # the answers before the last addition keep their words and order
# `score_shards.digest_words` of those answers, the `answers` digest of the `expanded-2012-v2-tenths` manifest.
PREVIOUS_DIGEST = "681264c045503956da0f90b691af564b2a01341d664165daf8fc2d97988aae71"


def normal(word):
    return unicodedata.normalize("NFC", word).replace(" ", "")


def load():
    answers = [word for line in (DATA / "answers.txt").read_text(encoding="utf-8").splitlines() for word in line.split()]
    association = json.load(gzip.open(DATA / "association.json.gz", "rt", encoding="utf-8"))
    rows = [line.split("\t") for line in (DATA / "reviewed-clues.tsv").read_text(encoding="utf-8").splitlines()[1:] if line]
    return answers, association, rows


def check(minimum=2000):
    answers, association, rows = load()
    vocabulary = set(association["words"])
    errors, problems = [], []
    forms = [normal(word) for word in answers]
    seen = {}
    for position, form in enumerate(forms):
        if form in seen:
            errors.append(f"duplicate answer {form} at {seen[form]} and {position}")
        seen[form] = position
    if len(set(forms)) < minimum:
        errors.append(f"{len(set(forms))} distinct answers, minimum {minimum}")
    stable = list(association["answers"])[:STABLE_PREFIX]
    if sorted(forms[:STABLE_PREFIX]) != sorted(stable):
        errors.append("the first 500 answers differ from the shipped catalogue")
    if score_shards.digest_words(forms[:PREVIOUS_PREFIX]) != PREVIOUS_DIGEST:
        errors.append(f"the first {PREVIOUS_PREFIX} answers or their order changed")
    for form in forms:
        if form not in vocabulary:
            errors.append(f"{form} has no supported hint row (not in the noun vocabulary)")
    clues = {}
    for row in rows:
        if len(row) != 3:
            errors.append(f"malformed clue row {row}")
            continue
        answer = normal(row[0])
        if answer in clues:
            errors.append(f"duplicate clue row for {answer}")
        clues[answer] = row
        if answer not in seen:
            errors.append(f"clue row for {answer}, which is not an answer")
    for form in forms[STABLE_PREFIX:]:
        row = clues.get(form)
        if row is None:
            errors.append(f"{form} has no reviewed clue row")
            continue
        for name, text in (("opening", row[1]), ("decisive", row[2])):
            words = text.split()
            if not words:
                errors.append(f"{form} has no {name} clue")
            for word in words:
                if word == form or (len(form) > 1 and form in word) or (len(word) > 1 and word in form and len(word) == len(form)):
                    problems.append(f"{form} {name}: {word} repeats the answer")
                elif word not in vocabulary:
                    problems.append(f"{form} {name}: {word} is not a supported noun")
        if len(row[1].split()) + len(row[2].split()) < 3:
            errors.append(f"{form} has fewer than 3 clue words")
    return len(set(forms)), errors, problems


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--minimum", type=int, default=2000)
    parser.add_argument("--list-problems", action="store_true")
    args = parser.parse_args()
    count, errors, problems = check(args.minimum)
    print(f"{count} distinct answers, {len(errors)} errors, {len(problems)} bot-clue candidates to review")
    for line in errors[:50]:
        print("error:", line)
    if args.list_problems:
        for line in problems:
            print("clue:", line)
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
