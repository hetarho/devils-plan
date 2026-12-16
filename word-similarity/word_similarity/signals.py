"""Compute the meaning, co-occurrence and relationship signals of one target word against every hint."""

import json
import re
from collections import Counter, defaultdict
from dataclasses import dataclass
from functools import lru_cache
from itertools import chain
from zipfile import ZipFile

import numpy as np


WORD = re.compile(r"[가-힣]+")
SENTENCE_END = re.compile(r"[.!?。！？\n]+")
USES = re.compile(r"([가-힣]+)(?:을|를|에) (?:쓰|사용|이용|위한|할 [때수]|가리키|측정|나타내|막|방지|잠그|여는)")
PARTICLES = (
    "에서부터", "으로부터", "에게서는", "에까지", "로부터", "에서는", "에게는", "에게서",
    "으로는", "으로도", "부터", "까지", "처럼", "보다", "에서", "에게", "한테", "으로",
    "이나", "이며", "이고", "이란", "에는", "에도", "과는", "와는", "만을", "로는", "라고", "이라고",
    "은", "는", "이", "가", "을", "를", "의", "에", "도", "만", "와", "과", "로", "나",
)
# A noun followed by the copula, as in the gloss "수도는 파리이다".
COPULAS = ("이었다", "이라는", "이다", "이자", "인")
DIRECT_RELATIONS = {
    "유의어": 1.0, "동의어": 1.0, "비슷한말": 1.0, "상위어": 0.85, "하위어": 0.85,
    "반의어": 0.65, "반대말": 0.65, "참고어": 0.45, "참고어휘": 0.45,
}
GENERIC_HEADS = {"것", "곳", "때", "말", "사람", "상태", "수", "종류", "정도", "모습", "물건", "부분", "행동", "의미"}
COOCCURRENCE_WEIGHT = 1.3125
COOCCURRENCE_SMOOTHING = 3
HEAD_STRENGTH = 0.75


def entries(value):
    if isinstance(value, list):
        return value
    return [value] if value else []


def fields(value):
    return {item["att"]: item["val"] for item in entries(value) if "val" in item}


class Relations:
    """Lexical links. A sense keeps the links it declares; `shared` holds the links read from the other side."""

    def __init__(self):
        self.senses = defaultdict(list)
        self.shared = defaultdict(dict)

    def add_sense(self, word):
        self.senses[word].append({})

    def declare(self, word, sense, other, strength):
        if word == other:
            return
        links = self.senses[word][sense]
        links[other] = max(strength, links.get(other, 0))
        self.share(other, word, strength)

    def share(self, word, other, strength):
        if word != other:
            self.shared[word][other] = max(strength, self.shared[word].get(other, 0))


def read_dictionary(path, vocabulary):
    definitions = defaultdict(list)
    categories = defaultdict(list)
    relations = Relations()
    with ZipFile(path) as archive:
        for member in sorted(archive.namelist()):
            if not member.endswith(".json"):
                continue
            with archive.open(member) as source:
                lexicon = json.load(source)["LexicalResource"]["Lexicon"]
            for entry in entries(lexicon["LexicalEntry"]):
                lemmas = entries(entry.get("Lemma"))
                if not lemmas:
                    continue
                word = fields(lemmas[0]["feat"]).get("writtenForm")
                metadata = fields(entry.get("feat"))
                if word not in vocabulary or metadata.get("partOfSpeech") != "명사":
                    continue
                for sense in entries(entry.get("Sense")):
                    definition = fields(sense.get("feat")).get("definition")
                    slot = None
                    if definition:
                        definitions[word].append(definition)
                        categories[word].append(metadata.get("semanticCategory", ""))
                        relations.add_sense(word)
                        slot = len(definitions[word]) - 1
                    for related in entries(sense.get("SenseRelation")):
                        relation = fields(related["feat"])
                        kind = relation.get("type")
                        other = relation.get("lemma")
                        if kind in DIRECT_RELATIONS and other in vocabulary and other != word:
                            if slot is None:
                                relations.share(word, other, DIRECT_RELATIONS[kind])
                                relations.share(other, word, DIRECT_RELATIONS[kind])
                            else:
                                relations.declare(word, slot, other, DIRECT_RELATIONS[kind])
    return definitions, relations, categories


def noun_lookup(vocabulary):
    @lru_cache(maxsize=200_000)
    def lookup(token):
        if token in vocabulary:
            return token
        # Strip one ending, and only when what remains is a vocabulary word.
        for suffix in PARTICLES + COPULAS:
            if token.endswith(suffix):
                noun = token[:-len(suffix)]
                if noun in vocabulary:
                    return noun
        return None

    return lookup


def reference_size(reference, size):
    """How many of `size` words, counted from the first, are reference words: all of them unless `reference` says
    otherwise. The words after them are added hint words (README.md, "Add hint words")."""
    if reference is None:
        return size
    if not 0 < reference <= size:
        raise ValueError(f"reference is {reference} for a vocabulary of {size} words")
    return reference


def words_lookup(vocabulary, reference=None):
    """For a token, the words it stands for: none, one, or a reference word and an added one.

    The reference words are looked up among themselves, so that an added word never takes a token from one of them:
    with 사과 in the reference and 사과나 added, the token 사과나 stands for both."""
    words = list(vocabulary)
    every = noun_lookup(vocabulary)
    known = noun_lookup(set(words[:reference])) if reference_size(reference, len(words)) < len(words) else every

    @lru_cache(maxsize=200_000)
    def lookup(token):
        return tuple(dict.fromkeys(word for word in (known(token), every(token)) if word))

    return lookup


def split_product(matrix, other, split):
    """`matrix @ other`, with the rows from `split` on multiplied on their own. BLAS works through the rows in blocks
    and shares them among threads, so rows added below can change the last digit of the rows above."""
    return np.concatenate([matrix[:split] @ other, matrix[split:] @ other])


def count_sentences(paths, vocabulary, targets, reference=None):
    """(sentences of each word, words beside each target, sentences in all). Only a sentence that holds a reference
    word exists: one with added words alone is counted nowhere."""
    from pyarrow.parquet import ParquetFile

    added = set(list(vocabulary)[reference_size(reference, len(vocabulary)):])
    if not added.isdisjoint(targets):
        raise ValueError(f"added hint words cannot be targets: {', '.join(sorted(added.intersection(targets)))}")
    lookup = words_lookup(vocabulary, reference)
    frequencies = Counter()
    pairs = {word: Counter() for word in targets}
    sentence_count = 0
    for path in sorted(paths):
        for batch in ParquetFile(path).iter_batches(columns=["text"], batch_size=512):
            for article in batch.column(0).to_pylist():
                for sentence in SENTENCE_END.split(article):
                    nouns = set(chain.from_iterable(map(lookup, WORD.findall(sentence))))
                    if nouns <= added:
                        continue
                    sentence_count += 1
                    frequencies.update(nouns)
                    for target in nouns.intersection(pairs):
                        pairs[target].update(nouns)
    return frequencies, pairs, sentence_count


def meaning_vectors(words, vectors, definitions, frequencies, relations, reference=None):
    """A vector per definition, from the reference words in it. Adds the links that a definition's wording gives."""
    lookup = noun_lookup(set(words[:reference]))
    senses = []
    owners = []
    slots = []
    for index, word in enumerate(words):
        for slot, definition in enumerate(definitions.get(word, ())):
            terms = WORD.findall(definition)
            nouns = [noun for noun in map(lookup, terms) if noun and noun != word]
            if not nouns:
                continue
            weights = [1 / np.sqrt(np.log2(2 + frequencies[noun])) for noun in nouns]
            vector = np.average([vectors[noun] for noun in nouns], axis=0, weights=weights)
            norm = np.linalg.norm(vector)
            if not norm:
                continue
            senses.append(vector / norm)
            owners.append(index)
            slots.append(slot)
            if terms[-1] in vectors and terms[-1] not in GENERIC_HEADS:
                relations.declare(word, slot, terms[-1], 0.7)
            for other in USES.findall(definition):
                if other in vectors and other not in GENERIC_HEADS:
                    relations.declare(word, slot, other, 0.6)
    return (np.asarray(senses, dtype=np.float32), np.asarray(owners, dtype=np.intp),
            np.asarray(slots, dtype=np.intp))


@dataclass
class Association:
    """One target's word-level signals and, for each dictionary sense, its sense-bound signals."""

    cosine: np.ndarray
    cooccurrence: np.ndarray
    head: np.ndarray
    meaning: np.ndarray
    relation: np.ndarray
    has_meaning: bool


class AssociationSignals:
    def __init__(self, vectors, definitions, relations, compounds, corpus, reference=None):
        """`corpus` is what `count_sentences` gives. The words from `reference` on are added hint words: they get a
        row for every target, and are never a target."""
        self.words = list(vectors)
        self.reference = reference_size(reference, len(self.words))
        self.indices = {word: index for index, word in enumerate(self.words)}
        self.vectors = np.stack(list(vectors.values()))
        frequencies, self.pairs, self.sentence_count = corpus
        self.frequencies = np.asarray([frequencies[word] for word in self.words], dtype=np.float32)
        self.definitions, self.owners, self.slots = meaning_vectors(
            self.words, vectors, definitions, frequencies, relations, self.reference,
        )
        self.reference_senses = int(np.count_nonzero(self.owners < self.reference))  # they come first
        self.sense_indices = defaultdict(list)
        for index, owner in enumerate(self.owners):
            self.sense_indices[owner].append(index)
        self.covered = np.bincount(self.owners, minlength=len(self.words)) > 0
        self.sense_counts = {self.indices[word]: len(senses) for word, senses in definitions.items()}
        self.relations = relations
        # A compound whose last part is a noun of its own links to that head.
        self.head_of = {}
        self.compounds_of = defaultdict(list)
        for word, parts in compounds.items():
            head = max((part for part in parts if part != word and word.endswith(part)), key=len, default=None)
            if word in self.indices and head in self.indices and head not in GENERIC_HEADS and len(head) > 1:
                self.head_of[self.indices[word]] = self.indices[head]
                self.compounds_of[self.indices[head]].append(self.indices[word])

    def for_target(self, target):
        if self.indices.get(target, 0) >= self.reference:
            raise LookupError(f"{target} is an added hint word and cannot be a target")
        if target not in self.pairs:
            raise LookupError(f"{target} was not among the targets whose sentences were counted")
        index = self.indices[target]
        size = len(self.words)
        cosine = split_product(self.vectors, self.vectors[index], self.reference)

        # The corpus corroborates the fastText signal. Discount scarce observations.
        cooccurrence = np.zeros(size, dtype=np.float32)
        cooccurring = self.pairs[target]
        if cooccurring:
            neighbors = np.fromiter((self.indices[word] for word in cooccurring), dtype=np.intp)
            counts = np.fromiter(cooccurring.values(), dtype=np.float32)
            expected = self.frequencies[index] * self.frequencies[neighbors] / self.sentence_count
            npmi = np.log(counts / expected) / np.log(self.sentence_count / counts)
            cooccurrence[neighbors] = np.maximum(0, npmi) * counts / (counts + COOCCURRENCE_SMOOTHING)

        head = np.zeros(size, dtype=np.float32)
        if index in self.head_of:
            head[self.head_of[index]] = 1
        head[self.compounds_of.get(index, [])] = 1

        # Each dictionary sense of the target keeps its own meaning match and relations.
        count = max(1, self.sense_counts.get(index, 0))
        meaning = np.zeros((count, size), dtype=np.float32)
        relation = np.zeros((count, size), dtype=np.float32)
        owned = self.sense_indices.get(index)
        if owned:
            pairs = split_product(self.definitions, self.definitions[owned].T, self.reference_senses)
            for column, sense in enumerate(owned):
                best = np.zeros(size, dtype=np.float32)
                np.maximum.at(best, self.owners, pairs[:, column])
                meaning[self.slots[sense]] = best
        for slot, links in enumerate(self.relations.senses.get(target, ())):
            for other, strength in links.items():
                relation[slot, self.indices[other]] = strength
        for other, strength in self.relations.shared.get(target, {}).items():
            column = self.indices[other]
            relation[:, column] = np.maximum(relation[:, column], strength)
        return Association(cosine, cooccurrence, head, meaning, relation, bool(owned))
