"""Compute meaning, co-occurrence, and relationship signals for Hidden Word."""

import json
import re
from collections import Counter, defaultdict
from functools import lru_cache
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
DIRECT_RELATIONS = {
    "유의어": 1.0, "동의어": 1.0, "비슷한말": 1.0, "상위어": 0.85, "하위어": 0.85,
    "반의어": 0.65, "반대말": 0.65, "참고어": 0.45, "참고어휘": 0.45,
}
GENERIC_HEADS = {"것", "곳", "때", "말", "사람", "상태", "수", "종류", "정도", "모습", "물건", "부분", "행동", "의미"}
COOCCURRENCE_WEIGHT = 1.3125
COOCCURRENCE_SMOOTHING = 3


def entries(value):
    if isinstance(value, list):
        return value
    return [value] if value else []


def fields(value):
    return {item["att"]: item["val"] for item in entries(value) if "val" in item}


def read_dictionary(path, vocabulary):
    definitions = defaultdict(list)
    categories = defaultdict(list)
    relations = defaultdict(dict)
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
                    if definition:
                        definitions[word].append(definition)
                        categories[word].append(metadata.get("semanticCategory", ""))
                    for related in entries(sense.get("SenseRelation")):
                        relation = fields(related["feat"])
                        kind = relation.get("type")
                        other = relation.get("lemma")
                        if kind in DIRECT_RELATIONS and other in vocabulary:
                            connect(relations, word, other, DIRECT_RELATIONS[kind])
    return definitions, relations, categories


def connect(relations, left, right, strength):
    if left == right:
        return
    for word, other in ((left, right), (right, left)):
        relations[word][other] = max(strength, relations[word].get(other, 0))


def noun_lookup(vocabulary):
    @lru_cache(maxsize=200_000)
    def lookup(token):
        if token in vocabulary:
            return token
        for suffix in PARTICLES:
            if token.endswith(suffix):
                noun = token[:-len(suffix)]
                if noun in vocabulary:
                    return noun
        return None

    return lookup


def count_sentences(paths, vocabulary, answers):
    from pyarrow.parquet import ParquetFile

    lookup = noun_lookup(vocabulary)
    frequencies = Counter()
    pairs = {word: Counter() for word in answers}
    sentence_count = 0
    for path in sorted(paths):
        for batch in ParquetFile(path).iter_batches(columns=["text"], batch_size=512):
            for article in batch.column(0).to_pylist():
                for sentence in SENTENCE_END.split(article):
                    nouns = set(map(lookup, WORD.findall(sentence)))
                    nouns.discard(None)
                    if not nouns:
                        continue
                    sentence_count += 1
                    frequencies.update(nouns)
                    for answer in nouns.intersection(pairs):
                        pairs[answer].update(nouns)
    return frequencies, pairs, sentence_count


def meaning_vectors(words, vectors, definitions, frequencies, relations, compounds):
    lookup = noun_lookup(vectors)
    senses = []
    owners = []
    for index, word in enumerate(words):
        for definition in definitions.get(word, ()):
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
            if terms[-1] in vectors and terms[-1] not in GENERIC_HEADS:
                connect(relations, word, terms[-1], 0.7)
            for other in USES.findall(definition):
                if other in vectors and other not in GENERIC_HEADS:
                    connect(relations, word, other, 0.6)
        head = max((part for part in compounds.get(word, ()) if part != word and word.endswith(part)),
                   key=len, default=None)
        if head in vectors and head not in GENERIC_HEADS and len(head) > 1:
            connect(relations, word, head, 0.75)
    return np.asarray(senses, dtype=np.float32), np.asarray(owners, dtype=np.intp)


class AssociationSignals:
    def __init__(self, vectors, definitions, relations, compounds, corpus):
        self.words = list(vectors)
        self.indices = {word: index for index, word in enumerate(self.words)}
        self.vectors = np.stack(list(vectors.values()))
        frequencies, self.pairs, self.sentence_count = corpus
        self.frequencies = np.asarray([frequencies[word] for word in self.words], dtype=np.float32)
        self.definitions, self.owners = meaning_vectors(
            self.words, vectors, definitions, frequencies, relations, compounds,
        )
        self.sense_indices = defaultdict(list)
        for index, owner in enumerate(self.owners):
            self.sense_indices[owner].append(index)
        # Give each word's best-aligned sense no cost and discount its less typical senses.
        alignment = np.einsum("ij,ij->i", self.definitions, self.vectors[self.owners])
        best_alignment = np.full(len(self.words), -np.inf, dtype=np.float32)
        np.maximum.at(best_alignment, self.owners, alignment)
        self.sense_costs = best_alignment[self.owners] - alignment
        self.relations = relations

    def for_answer(self, answer):
        index = self.indices[answer]
        distribution = self.vectors @ self.vectors[index]

        # Keep a weaker meaning signal when one side has no dictionary gloss.
        meaning = 0.75 * distribution
        unsupported_gloss = np.zeros(len(self.words), dtype=np.float32)
        senses = self.sense_indices.get(index)
        if senses:
            pairs = self.definitions @ self.definitions[senses].T
            costs = self.sense_costs[:, None] + self.sense_costs[senses]
            matches = (pairs - costs).max(axis=1)
            best = np.full(len(self.words), -np.inf, dtype=np.float32)
            unweighted = best.copy()
            np.maximum.at(best, self.owners, matches)
            np.maximum.at(unweighted, self.owners, pairs.max(axis=1))
            covered = np.isfinite(best)
            meaning[covered] = best[covered]
            unsupported_gloss[covered] = unweighted[covered] - best[covered]

        # The corpus corroborates the fastText context signal. Discount scarce observations.
        context = distribution.copy()
        cooccurring = self.pairs[answer]
        if cooccurring:
            neighbors = np.fromiter((self.indices[word] for word in cooccurring), dtype=np.intp)
            counts = np.fromiter(cooccurring.values(), dtype=np.float32)
            expected = self.frequencies[index] * self.frequencies[neighbors] / self.sentence_count
            npmi = np.log(counts / expected) / np.log(self.sentence_count / counts)
            context[neighbors] += COOCCURRENCE_WEIGHT * np.maximum(0, npmi) * counts / (counts + COOCCURRENCE_SMOOTHING)
            unsupported_gloss[neighbors] *= np.maximum(0, 1 - counts / 2)

        relationship = np.zeros(len(self.words), dtype=np.float32)
        for other, strength in self.relations.get(answer, {}).items():
            relationship[self.indices[other]] = strength
        unsupported_gloss *= np.maximum(0, 1 - relationship / 0.45)
        return np.asarray([meaning, context, relationship, unsupported_gloss], dtype=np.float32)
