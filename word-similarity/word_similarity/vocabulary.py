"""Read the words that can be scored: the nouns of a dictionary list that have a fastText vector."""

import csv
import gzip
import re
from collections import defaultdict

import numpy as np


KOREAN_WORD = re.compile(r"[가-힣]{1,15}\Z")


def read_nouns(paths):
    """The common and proper nouns of MeCab-Ko-Dic CSV files, and the parts of each compound."""
    nouns = set()
    compounds = defaultdict(set)
    for path in paths:
        with open(path, encoding="utf-8") as source:
            for row in csv.reader(source):
                if len(row) < 5 or row[4] not in {"NNG", "NNP"} or not KOREAN_WORD.fullmatch(row[0]):
                    continue
                nouns.add(row[0])
                if len(row) > 11 and row[8] == "Compound":
                    for part in row[11].split("+"):
                        word, _, _ = part.partition("/")
                        compounds[row[0]].add(word)
    return nouns, compounds


def normalized(vector):
    norm = np.linalg.norm(vector)
    return vector / norm if norm else None


def read_vectors(path, nouns):
    """Unit vectors of the listed nouns from a fastText `.vec` or `.vec.gz` file, in file order."""
    vectors = {}
    opener = gzip.open if path.endswith(".gz") else open
    with opener(path, "rb") as source:
        _, dimensions = map(int, next(source).split())
        for line in source:
            word, _, values = line.partition(b" ")
            word = word.decode("utf-8", errors="replace")
            if word not in nouns or word in vectors:
                continue
            raw = np.fromstring(values.decode("ascii"), sep=" ", dtype=np.float32)
            if raw.size == dimensions:
                vector = normalized(raw)
                if vector is not None:
                    vectors[word] = vector
    return vectors


def add_compound_vectors(vectors, nouns, compounds):
    """Some standalone nouns occur in the corpus only as a part of compounds. They take the mean vector of those."""
    sources = defaultdict(list)
    for compound, parts in compounds.items():
        if compound in vectors:
            for part in sorted(parts):
                if part in nouns and part not in vectors:
                    sources[part].append(vectors[compound])
    for word, examples in sources.items():
        vector = examples[0] if len(examples) == 1 else normalized(np.mean(examples, axis=0))
        if vector is not None:
            vectors[word] = vector


def read_vocabulary(vectors_path, noun_paths):
    """The vectors of every noun that can be scored, in vocabulary order, and the parts of each compound."""
    nouns, compounds = read_nouns(noun_paths)
    vectors = read_vectors(str(vectors_path), nouns)
    add_compound_vectors(vectors, nouns, compounds)
    return vectors, compounds
