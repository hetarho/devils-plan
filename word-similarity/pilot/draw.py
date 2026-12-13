"""Draw the pairs to label from a word game's score table, keeping human-tested targets out of training.

    python3 -m pilot.draw --table TABLE_FOLDER --held-out held-out.tsv --fasttext cc.ko.300.vec.gz --out pairs-to-label.tsv

--table is the folder of the game's shipped score table (see `common.read_table`). It supplies the vocabulary, the
answers and each answer's scores, so that pairs are spread over high, middle and low scores of the table.
--held-out lists what people have rated, one line per pair as `hint<TAB>target`, or a bare target. Every such target and
120 more answers drawn at random become the `test` split, and the listed pairs are never drawn in either direction. A
pair that people rated but the list does not name can still be drawn.
--fasttext is fastText's Korean vector file (cc.ko.300.vec.gz); --cache keeps the vectors of the vocabulary as a .npy.
The seed is fixed, so the same inputs draw the same pairs."""

import argparse
import csv
import gzip
from pathlib import Path

import numpy as np

from . import common


def read_held_out(path):
    """The targets and the exact pairs that people have rated."""
    targets, pairs = set(), set()
    for line in Path(path).read_text(encoding="utf-8").splitlines():
        cells = line.split("\t")
        if cells[0].strip() and len(cells) == 1:
            targets.add(cells[0])
        elif len(cells) >= 2:
            targets.add(cells[1])
            pairs |= {(cells[0], cells[1]), (cells[1], cells[0])}
    return targets, pairs


def fasttext_vectors(path, words):
    """Unit vectors of the vocabulary from a fastText .vec.gz file; a word without one gets a zero row."""
    index = {word: i for i, word in enumerate(words)}
    vectors, seen = np.zeros((len(words), 300), np.float32), np.zeros(len(words), bool)
    with gzip.open(path, "rt", encoding="utf-8", errors="ignore") as stream:
        stream.readline()
        for line in stream:
            word, _, rest = line.partition(" ")
            i = index.get(word)
            if i is not None and not seen[i]:
                vectors[i], seen[i] = np.array(rest.split(), np.float32), True
    return vectors / np.maximum(np.linalg.norm(vectors, axis=1, keepdims=True), 1e-9)


def draw(words, answers, answer_table, scores, vectors, held_targets, held_pairs):
    """Rows of (hint, target, split)."""
    rng = np.random.default_rng(11)
    index = {word: i for i, word in enumerate(words)}
    free = [answer for answer in answers if answer not in held_targets]
    test = held_targets | set(rng.choice(free, 120, replace=False))
    # Familiar words have a vector and appear among the closest 400 hints of at least three answers.
    near = np.zeros(len(words), int)
    for answer in answers:
        near[answer_table[answer]["nearest"][:400]] += 1
    familiar = np.flatnonzero(near >= 3)
    print("familiar words", len(familiar), "test answers", len(test))
    drawn = {}

    def add(hint, target, split):
        if hint != target and (hint, target) not in held_pairs:
            drawn.setdefault((hint, target), split)

    for column, answer in enumerate(answers):
        split = "test" if answer in test else "train"
        for low, high, count in ((95, 100, 2), (90, 95, 3), (80, 90, 3), (50, 80, 2), (0, 50, 0)):
            rows = np.flatnonzero((scores[:, column] >= low) & (scores[:, column] < high) & (near > 0))
            if len(rows) and count:
                for i in rng.choice(rows, min(count, len(rows)), replace=False):
                    add(words[i], answer, split)
        similarity = vectors @ vectors[index[answer]]
        similarity[index[answer]] = -1
        for i in rng.choice(np.argsort(-similarity)[:60], 2, replace=False):
            add(words[i], answer, split)
        for i in rng.choice(familiar, 3, replace=False):
            add(words[i], answer, split)
    # Targets outside the answer pool, so the model is not tied to the game's list.
    pool = [i for i in familiar if words[i] not in test and words[i] not in answer_table]
    for i in rng.choice(pool, min(2500, len(pool)), replace=False):
        order = familiar[np.argsort(-(vectors[familiar] @ vectors[i]))]
        for j in [*rng.choice(order[1:40], 3, replace=False), *rng.choice(order[40:600], 2, replace=False),
                  rng.choice(familiar)]:
            add(words[j], words[i], "train")
    keys = [tuple(map(str, key)) for key in drawn]
    rng.shuffle(keys)
    return [(hint, target, drawn[(hint, target)]) for hint, target in keys]


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--table", required=True)
    parser.add_argument("--held-out", required=True)
    parser.add_argument("--fasttext")
    parser.add_argument("--cache", help="a .npy of the vocabulary's vectors; read if it exists, written if not")
    parser.add_argument("--out", required=True)
    args = parser.parse_args()
    words, answers, answer_table, scores = common.read_table(args.table)
    if args.cache and Path(args.cache).exists():
        vectors = np.load(args.cache)
    elif args.fasttext:
        vectors = fasttext_vectors(args.fasttext, words)
        if args.cache:
            np.save(args.cache, vectors)
    else:
        parser.error("give --fasttext, or a --cache that exists")
    rows = draw(words, answers, answer_table, scores, vectors, *read_held_out(args.held_out))
    with open(args.out, "w", encoding="utf-8", newline="") as stream:
        writer = csv.writer(stream, delimiter="\t", lineterminator="\n")
        writer.writerow(["hint", "target", "split"])
        writer.writerows(rows)
    print("pairs", len(rows), "test", sum(split == "test" for _, _, split in rows))


if __name__ == "__main__":
    main()
