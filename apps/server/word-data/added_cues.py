#!/usr/bin/env python3
"""Prepare everything the scorer reads for the added hint words, from the sources the reference words were made from.

    added_cues.py make --work DIR [--stage NAME ...] --vectors ... (README, "Evidence of the added hint words")
    added_cues.py report --work DIR [--words 버스기사 너 ...]

`make` writes a work folder outside the repository. Its vocabulary is the 165,038 reference words, then the `added`
words of the headword list in list order, so row k of every file belongs to one word:

    words.json, vectors.npy, compounds.json     the vocabulary and its unit vectors
    dictionary.json.gz                          definitions, relations and categories
    glosses.json.gz, gloss-vectors.npy          the definition texts and their sentence vectors
    prepared/graphs/*.npz, prepared/evidence-*  dictionary and page links, sentence lists (`Channels`)
    articles-offsets.npy, articles-words.npy    the words of each article
    cloze/                                      masked-word rows of every answer (`CachedCloze`)
    added-cues.manifest.json                    the digest of the list, of every source and of every output

Each stage makes the reference words' part again by the same path and stops when it is not what the released scores
were made from. A finished stage is kept while its sources and outputs have the recorded digests, so the same command
continues after an interruption. `read_sources` gives the folder to the library.
"""

import argparse
import gzip
import json
import multiprocessing
import os
import re
import sqlite3
import sys
import time
import zlib
from array import array
from collections import Counter, defaultdict
from collections.abc import Mapping
from functools import lru_cache
from itertools import chain
from pathlib import Path
from typing import NamedTuple

import numpy as np
from scipy import sparse

import association_build
import headwords
import library  # noqa: F401  (finds word_similarity)
import presenter_hints
import score_shards
from word_similarity import profile as profiles, signals, sources as source_files, vocabulary as word_vectors
from word_similarity.articles import ArticleAssociations
from word_similarity.directional import GRAPHS, UNSCORED, CachedCloze, Channels, ClozeSource, KlueCloze, Postings
from word_similarity.directional import torch_predict
from word_similarity.glosses import GlossNeighbors, encode_definitions, encode_glosses
from word_similarity.scorer import Sources

DATA_DIR = Path(__file__).resolve().parent
# The edition whose words the evidence extends. It left the tree with T444; README says how to restore it.
EDITION = DATA_DIR / "editions" / "expanded-2012-v2-tenths"
MANIFEST = "added-cues.manifest.json"
FORMAT = {"format": "hidden-word-added-cues", "version": 1}
# The answers of the earlier search whose masked-word rows are checked by name.
CONTROLS = "고무 양궁 모내기 안방 사과 김치 별자리 결혼식 바다 고양이 학교".split()
WORDS_SHOWN = "버스기사 버스터미널 버스정류장 택시기사 너 그녀 누구 무엇 이것".split()
SHARDS = 4  # a word's sentence list is in the shard of its ID modulo 4


class CuesError(Exception):
    pass


class Vocabulary:
    """The reference words, then the added ones."""

    def __init__(self, reference_words, added):
        self.words = [*reference_words, *added]
        self.reference = len(reference_words)
        self.known = frozenset(reference_words)
        self.indices = {word: index for index, word in enumerate(self.words)}
        if len(self.indices) != len(self.words):
            raise CuesError("a word is listed twice, or an added word is a reference word")

    def __len__(self):
        return len(self.words)


def read_added(path):
    """The `added` words of the headword list, in list order."""
    with gzip.open(path, "rt", encoding="utf-8") as stream:
        header, *rows = (line.rstrip("\n").split("\t") for line in stream)
    if tuple(header) != headwords.COLUMNS:
        raise CuesError(f"{path} is not a headword list")
    return [row[0] for row in rows if row[header.index("status")] == "added"]


# --- Wikipedia text ---------------------------------------------------------------------------


class Text(NamedTuple):
    """The words of the sentences that hold a reference word, and of every article. Sentence k of these is the
    reference's sentence k."""
    sentence_sizes: np.ndarray
    sentence_words: np.ndarray
    article_sizes: np.ndarray
    article_words: np.ndarray
    alone: int  # sentences with added words only, which have no number


def scan(articles, vocabulary, lookup=None):
    """The word IDs of each sentence and each article, read as `signals.count_sentences` and `articles.article_terms`
    read them."""
    lookup = lookup or token_lookup(vocabulary)
    found = [array("i") for _ in range(4)]
    sentence_sizes, sentence_words, article_sizes, article_words = found
    alone = 0
    for article in articles:
        held = sorted(set(chain.from_iterable(map(lookup, signals.WORD.findall(article[:10000])))))
        article_words.extend(held)
        article_sizes.append(len(held))
        for sentence in signals.SENTENCE_END.split(article):
            held = sorted(set(chain.from_iterable(map(lookup, signals.WORD.findall(sentence)))))
            if held and held[0] < vocabulary.reference:
                sentence_words.extend(held)
                sentence_sizes.append(len(held))
            else:
                alone += bool(held)
    return Text(*(np.frombuffer(part, np.int32) if part else np.zeros(0, np.int32) for part in found), alone)


def token_lookup(vocabulary):
    lookup = signals.words_lookup(vocabulary.indices, vocabulary.reference)
    return lru_cache(maxsize=200_000)(lambda token: tuple(vocabulary.indices[word] for word in lookup(token)))


def join(parts):
    *arrays, alone = zip(*parts)
    return Text(*map(np.concatenate, arrays), sum(alone))


def offsets(sizes):
    return np.r_[0, np.cumsum(sizes, dtype=np.int64)]


def sentence_lists(text, size):
    """(starts, sentences): the rising sentence numbers of word w are sentences[starts[w]:starts[w + 1]]."""
    members = np.ones(len(text.sentence_words), np.int8)
    by_sentence = sparse.csr_matrix((members, text.sentence_words, offsets(text.sentence_sizes)),
                                    shape=(len(text.sentence_sizes), size))
    by_word = by_sentence.tocsc()
    return by_word.indptr, by_word.indices


SCANNER = {}  # what a worker process keeps between its parts of the text


def start_scanner(vocabulary):
    SCANNER.update(vocabulary=vocabulary, lookup=token_lookup(vocabulary))


def scan_group(place):
    from pyarrow.parquet import ParquetFile

    path, group = place
    articles = ParquetFile(path).read_row_group(group, columns=["text"]).column(0).to_pylist()
    return scan(articles, **SCANNER)


def read_text(paths, vocabulary, processes):
    from pyarrow.parquet import ParquetFile

    places = [(path, group) for path in sorted(paths) for group in range(ParquetFile(path).num_row_groups)]
    with multiprocessing.get_context("fork").Pool(processes, start_scanner, (vocabulary,)) as pool:
        return join(pool.imap(scan_group, places))


# A prepared shard: for each word its rising sentence numbers as steps, and its page links.
SHARD_COLUMNS = {"id": "INTEGER PRIMARY KEY", "word": "TEXT NOT NULL", "sentence_count": "INTEGER NOT NULL",
                 "delta_docids_z": "BLOB NOT NULL", "targets_z": "BLOB NOT NULL", "link_weights_z": "BLOB NOT NULL",
                 "out_sum": "REAL NOT NULL"}


def create_shard(db):
    db.execute(f"CREATE TABLE words({', '.join(map(' '.join, SHARD_COLUMNS.items()))})")


def add_shard_row(db, row):
    db.execute(f"INSERT INTO words VALUES({','.join('?' * len(SHARD_COLUMNS))})", row)


def packed(values, kind):
    return zlib.compress(np.asarray(values, kind).tobytes(), 3) if len(values) else b""


def shard_row(ident, word, sentences, links):
    return (ident, word, len(sentences), packed(np.diff(sentences, prepend=0), "<u4"), packed(links.indices, "<u4"),
            packed(links.data, "<f4"), float(links.data.sum()))


def write_shards(prepared, out, vocabulary, lists, links):
    """The prepared sentence shards with the added words behind the reference ones. A reference word's row is copied as
    it is, once its list equals the list that this reading of the text gave. Returns what was compared."""
    starts, sentences = lists
    compared = Counter()
    for shard in range(SHARDS):
        target = out / f"evidence-{shard}.sqlite"
        target.unlink(missing_ok=True)
        with sqlite3.connect(target) as db, source_files.readonly(prepared / target.name) as source:
            create_shard(db)
            for row in source.execute(f"SELECT {','.join(SHARD_COLUMNS)} FROM words ORDER BY id"):
                ident, word, count, blob = row[:4]
                own = sentences[starts[ident]:starts[ident + 1]]
                listed = np.cumsum(source_files.decode(blob, "I"), dtype=np.int64)
                if vocabulary.words[ident] != word or len(own) != count or not np.array_equal(own, listed):
                    raise CuesError(f"{word}: the sentence list differs from the prepared one")
                compared.update(words=1, memberships=count)
                add_shard_row(db, row)
            first = vocabulary.reference + (shard - vocabulary.reference) % SHARDS
            for ident in range(first, len(vocabulary), SHARDS):
                own = sentences[starts[ident]:starts[ident + 1]]
                add_shard_row(db, shard_row(ident, vocabulary.words[ident], own, links[ident]))
    if compared["words"] != vocabulary.reference:
        raise CuesError(f"the prepared shards hold {compared['words']} of {vocabulary.reference} reference words")
    return dict(compared)


# --- dictionary and page links ----------------------------------------------------------------

# How strongly a typed relation links, next to a definition of n nouns, which gives each of them 1 / sqrt(n).
RELATION_WEIGHTS = {"synonyms": 1.0, "antonyms": 0.7, "related": 0.6, "derived": 0.35}
OTHER_RELATION = 0.8
WIKTIONARY_RELATIONS = ("synonyms", "hypernyms", "hyponyms", "antonyms", "related", "derived")


def graph_of(rows, vocabulary):
    """{cue: {response: weight}} as a matrix, cue × reference word."""
    listed = [sorted(rows.get(index, {}).items()) for index in range(len(vocabulary))]
    links = list(chain.from_iterable(listed))
    return sparse.csr_matrix((np.array([weight for _, weight in links], np.float32),
                              np.array([other for other, _ in links], np.int32),
                              offsets(list(map(len, listed)))), shape=(len(vocabulary), vocabulary.reference))


def dictionary_graph(entries, vocabulary):
    """Links from each entry's word to the reference nouns in its definitions and to its related reference words.
    `entries` gives (word, definitions, [(relation, other word)])."""
    lookup, known = signals.noun_lookup(vocabulary.known), vocabulary.known
    rows = defaultdict(dict)

    def link(word, other, weight):
        row = rows[vocabulary.indices[word]]
        index = vocabulary.indices[other]
        row[index] = max(weight, row.get(index, 0))

    for word, definitions, relations in entries:
        if word not in vocabulary.indices:
            continue
        for definition in definitions:
            terms = set(map(lookup, signals.WORD.findall(definition))) - {None, word} - signals.GENERIC_HEADS
            for term in terms:
                link(word, term, 1 / len(terms) ** 0.5)
        for kind, other in relations:
            if other in known and other != word:
                link(word, other, RELATION_WEIGHTS.get(kind, OTHER_RELATION))
    return graph_of(rows, vocabulary)


def lemma(text):
    return re.sub(r"[0-9]+$", "", (text or "").replace("-", ""))


def standard_entry(item):
    """An item of 표준국어대사전: the definitions and relations of its senses as a noun."""
    senses = [sense for part in item.iterfind("word_info/pos_info") if part.findtext("pos") == "명사"
              for sense in part.iterfind(".//sense_info")]
    return (lemma(item.findtext("word_info/word")), [sense.findtext("definition") or "" for sense in senses],
            [(related.findtext("type"), lemma(related.findtext("word")))
             for sense in senses for related in sense.iterfind("lexical_info")])


def wiktionary_entries(path):
    with gzip.open(path, "rt", encoding="utf-8") as stream:
        for row in map(json.loads, stream):
            noun = row.get("pos") in ("noun", "name", "proper-noun") or (
                row.get("pos") == "unknown" and "한국어 명사" in row.get("categories", []))
            if noun and row.get("lang_code") == "ko":
                glosses = [gloss for sense in row.get("senses", []) for gloss in sense.get("glosses", [])]
                yield (row.get("word"), glosses,
                       [(kind, related["word"]) for kind in WIKTIONARY_RELATIONS for related in row.get(kind, [])])


PAGE = re.compile(rb"^\((\d+),(-?\d+),'((?:[^'\\]|\\.)*)'(?:,(\d))?")
PAGE_LINK = re.compile(rb"^\((\d+),0,(\d+)\)")


def page_graph(page, redirect, linktarget, pagelinks, vocabulary):
    """Links from the articles titled with a word to the articles titled with a reference word. Each argument gives the
    lines of one dump. An article's n links weigh 1 / sqrt(n) each, so that a long one does not outweigh a short one."""
    pages, titles, redirects = {}, {}, {}
    for number, space, title, redirects_on in filter(None, map(page_fields, page)):
        index = vocabulary.indices.get(title.split("_(", 1)[0])
        if space != 0 or index is None:
            continue
        if not redirects_on:
            pages[number] = index
        if index < vocabulary.reference:  # nothing links to an added word
            titles[title] = index
            if redirects_on:
                redirects[number] = title
    for number, space, title, _ in filter(None, map(page_fields, redirect)):
        if space == 0 and number in redirects and title in titles:
            titles[redirects[number]] = titles[title]
    targets = {number: titles[title] for number, space, title, _ in filter(None, map(page_fields, linktarget))
               if space == 0 and title in titles}
    sources, responses = array("i"), array("i")
    for match in filter(None, map(PAGE_LINK.match, pagelinks)):
        number = int(match[1])
        other = targets.get(int(match[2])) if number in pages else None
        if other is not None and other != pages[number]:
            sources.append(number)
            responses.append(other)
    owner = np.zeros(max(pages, default=0) + 1, np.int32)
    owner[list(pages)] = list(pages.values())
    number = np.array(sources, np.int32)
    weights = 1 / np.maximum(1, np.bincount(number, minlength=len(owner))[number]) ** 0.5
    graph = sparse.coo_matrix((np.asarray(weights, np.float32), (owner[number], np.array(responses, np.int32))),
                              shape=(len(vocabulary), vocabulary.reference)).tocsr()
    graph.sum_duplicates()
    return graph


def page_fields(line):
    """(number, namespace, title, whether it is a redirect) of a dump line that holds a page, else None."""
    match = PAGE.match(line)
    return match and (int(match[1]), int(match[2]), match[3].decode(), match[4] == b"1")


def extend_graph(name, made, prepared, vocabulary):
    """The prepared graph with the added rows behind it, once its own rows came out the same."""
    prepared = prepared.tocsr()
    prepared.sort_indices()
    own = made[:vocabulary.reference]
    same = prepared.shape == (vocabulary.reference,) * 2 and all(
        np.array_equal(getattr(own, part), getattr(prepared, part)) for part in ("indptr", "indices", "data"))
    if not same:
        raise CuesError(f"{name}: the links of the reference words differ from the prepared graph")
    return sparse.vstack([prepared, made[vocabulary.reference:]], format="csr")


# --- masked words -----------------------------------------------------------------------------


def token_means(values, study):
    """The mean over the tokens of each answer (rows × tokens × answers), as float32. With three tokens the last digit
    depends on how it is taken. The answers marked `study` are added up and multiplied by 1 / tokens, as the study did
    on its GPU, and the others are divided, as the library's `KlueCloze` does."""
    rows, tokens, answers = values.shape
    together = np.ascontiguousarray(values.swapaxes(1, 2)).reshape(-1, tokens).mean(axis=1).reshape(rows, answers)
    return np.where(study, values.sum(axis=1) * np.float32(1 / tokens), together)


def masked_rows(model, answers, study=frozenset()):
    """(mean log probability of each answer after each hint, as half floats; the same after the neutral cue; the
    answers that the model has no tokens for). `model` is a `KlueCloze`; answers of one token count share its calls,
    which gives the values of its `row`, or for an answer in `study` those of the study's table. An answer without
    tokens is `UNSCORED` after every hint, as there."""
    groups, unwritten = defaultdict(list), []
    for number, answer in enumerate(answers):
        tokens = model.tokenizer(answer, add_special_tokens=False)["input_ids"]
        if not tokens or model.tokenizer.unk_token_id in tokens:
            unwritten.append(answer)
        else:
            groups[len(tokens)].append((number, tokens))
    table = np.full((len(answers), len(model.cues)), UNSCORED, np.float16)
    neutral = np.zeros(len(answers), np.float32)
    for length, group in sorted(groups.items()):
        numbers = [number for number, _ in group]
        tokens = [list(place) for place in zip(*(tokens for _, tokens in group))]
        from_study = np.array([answers[number] in study for number in numbers])
        call = lambda cues: token_means(np.asarray(
            model.predict([model.sequence(cue, length) for cue in cues], tokens), np.float32), from_study)
        neutral[numbers] = call([model.neutral_cue])[0]
        for batch in model.batches:
            table[numbers, batch] = call(model.cues[batch]).T
        print(f"  {len(group)} answers of {length} tokens", flush=True)
    return table, neutral, unwritten


# --- the work folder --------------------------------------------------------------------------


def described(path):
    """What the manifest keeps of a source: a file, or a folder of XML files."""
    path = Path(path)
    if path.is_dir():
        files = headwords.xml_files(path)
        return {"files": len(files), "bytes": sum(file.stat().st_size for file in files),
                "sha256": headwords.files_digest(files)}
    if not path.is_file():
        raise CuesError(f"{path} is missing")
    return {"file": path.name, "bytes": path.stat().st_size, "sha256": score_shards.file_digest(path)}


def read_json(path):
    data = Path(path).read_bytes()
    return json.loads(gzip.decompress(data) if str(path).endswith(".gz") else data)


def write_json(path, value):
    data = json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode()
    path.write_bytes(gzip.compress(data, compresslevel=6, mtime=0) if path.suffix == ".gz" else data)


class Work:
    """The folder, its manifest and the stages. A stage is a method that returns (its output files, its facts)."""

    STAGES = {  # name -> the source arguments it reads
        "vectors": ("vectors", "nouns"),
        "dictionary": ("dictionary",),
        "glosses": ("gloss_model", "gloss_tokenizer"),
        "graphs": ("prepared", "stdict", "wiktionary", "links"),
        "text": ("prepared", "corpus"),
        "cloze": ("cloze_model", "cloze_cache"),
    }
    MADE = {"glosses": ["dictionary.json.gz"], "graphs": ["dictionary.json.gz"],
            "text": ["prepared/graphs/wikilinks.npz"]}  # outputs of earlier stages that a stage reads

    def __init__(self, args):
        self.args, self.folder = args, association_build.check_work_folder(args.work, DATA_DIR)
        reference_words, answers = score_shards.read_table(args.table)
        self.vocabulary = Vocabulary(reference_words, read_added(args.list))
        # The answers of the table in its order, then the new ones.
        self.answers = list(dict.fromkeys([*answers, *Path(args.answers).read_text(encoding="utf-8").split()]))
        self.manifest = {
            **FORMAT, "list": {**described(args.list), "added": len(self.vocabulary) - self.vocabulary.reference},
            "reference": {"words": self.vocabulary.reference, "sha256": score_shards.digest_words(reference_words)},
            "answers": {"count": len(self.answers), "sha256": score_shards.digest_words(self.answers)}, "stages": {}}
        (self.folder / "prepared" / "graphs").mkdir(parents=True, exist_ok=True)
        (self.folder / "cloze").mkdir(exist_ok=True)
        path = self.folder / MANIFEST
        if path.exists():
            earlier = read_json(path)
            if {**earlier, "stages": {}} != self.manifest:
                raise CuesError(f"{self.folder} was made for another list, vocabulary or answers; take a new folder")
            self.manifest = earlier

    def sources(self, stage):
        """label -> path of everything the stage reads."""
        paths = {name: self.folder / name for name in self.MADE.get(stage, ())}
        for name in self.STAGES[stage]:
            value = getattr(self.args, name)
            if value is None:
                raise CuesError(f"the stage {stage} needs --{name.replace('_', '-')}")
            if name == "prepared":
                files = ([f"graphs/{graph}.npz" for graph in GRAPHS] if stage == "graphs"
                         else [*(f"evidence-{shard}.sqlite" for shard in range(SHARDS)), "evidence.json"])
                paths |= {f"prepared/{file}": Path(value) / file for file in files}
            elif name == "links":
                paths |= {f"links/{kind}": self.dump(kind) for kind in ("page", "redirect", "linktarget", "pagelinks")}
            elif name == "cloze_model":
                paths |= {f"{name}/{file}": Path(value) / file
                          for file in ("config.json", "model.safetensors", "tokenizer.json", "tokenizer_config.json")}
            elif name == "cloze_cache":
                paths |= {f"{name}/{file}": Path(value) / file
                          for file in ("cloze-answers.json", "cloze-lp.npy", "cloze-neutral.npy")}
            elif isinstance(value, list):
                paths |= {f"{name}/{number}": path for number, path in enumerate(value)}
            else:
                paths[name] = value
        return paths

    def dump(self, kind):
        found = sorted(Path(self.args.links).glob(f"kowiki-*-{kind}.sql.gz"))
        if len(found) != 1:
            raise CuesError(f"{self.args.links} needs exactly one {kind} dump")
        return found[0]

    def make(self, stage):
        began = time.monotonic()
        sources = {label: described(path) for label, path in self.sources(stage).items()}
        done = self.manifest["stages"].get(stage)
        if done and done["sources"] == sources and not self.changed(done["outputs"]):
            print(f"{stage}: finished before, kept", flush=True)
            return
        print(f"{stage}: started", flush=True)
        outputs, facts = getattr(self, stage)()
        self.manifest["stages"][stage] = {
            "sources": sources, "outputs": {name: described(self.folder / name) for name in outputs}, "facts": facts}
        presenter_hints.replace(self.folder / MANIFEST, association_build.encoded(self.manifest))
        print(f"{stage}: {time.monotonic() - began:.0f} s, {json.dumps(facts, ensure_ascii=False)}", flush=True)

    def changed(self, outputs):
        return [name for name, want in outputs.items()
                if not (self.folder / name).is_file() or described(self.folder / name) != want]

    def vectors(self):
        """One pass over the vectors for both kinds of words. The reference vocabulary has to come out as it is."""
        vocabulary = self.vocabulary
        nouns, compounds = word_vectors.read_nouns(self.args.nouns)
        added = vocabulary.words[vocabulary.reference:]
        found = word_vectors.read_vectors(str(self.args.vectors), nouns | set(added))
        vectors = {word: vector for word, vector in found.items() if word in nouns}
        word_vectors.add_compound_vectors(vectors, nouns, compounds)
        if list(vectors) != vocabulary.words[:vocabulary.reference] or not found.keys() >= set(added):
            raise CuesError("the vectors and nouns do not give the reference vocabulary, or lack an added word")
        np.save(self.folder / "vectors.npy", np.stack([*vectors.values(), *(found[word] for word in added)]))
        write_json(self.folder / "words.json", {"reference": vocabulary.reference, "words": vocabulary.words})
        write_json(self.folder / "compounds.json", {word: sorted(parts) for word, parts in sorted(compounds.items())})
        return ("words.json", "vectors.npy", "compounds.json"), {
            "reference vocabulary in order": vocabulary.reference, "added vectors": len(added),
            "added words with compound parts": len(compounds.keys() & set(added))}

    def dictionary(self):
        vocabulary = self.vocabulary
        definitions, relations, categories = signals.read_dictionary(self.args.dictionary, vocabulary.indices)
        known = vocabulary.known
        before, links, kinds = signals.read_dictionary(self.args.dictionary, known)
        own = lambda values: {word: value for word, value in values.items() if word in known}
        inside = lambda senses: {word: [own(sense) for sense in found] for word, found in own(senses).items()}
        shared = {word: own(others) for word, others in own(relations.shared).items() if own(others)}
        if (list(own(definitions).items()) != list(before.items()) or own(categories) != kinds
                or inside(relations.senses) != links.senses or shared != links.shared):
            raise CuesError("the added words change what the dictionary says of the reference words")
        write_json(self.folder / "dictionary.json.gz", {
            "definitions": definitions, "categories": categories, "senses": relations.senses,
            "shared": relations.shared})
        return ("dictionary.json.gz",), {
            "reference words with a definition": len(before),
            "added words with a definition": len(definitions.keys() - known),
            "added words in a relation": len(relations.shared.keys() - known)}

    def glosses(self):
        definitions = read_json(self.folder / "dictionary.json.gz")["definitions"]
        encode = lambda part: encode_glosses(part, self.args.gloss_model, self.args.gloss_tokenizer)
        vectors = encode_definitions(encode, definitions, self.vocabulary.known)
        write_json(self.folder / "glosses.json.gz", list(vectors))
        np.save(self.folder / "gloss-vectors.npy", np.stack(list(vectors.values())))
        known = {text for word, texts in definitions.items() if word in self.vocabulary.known for text in texts}
        return ("glosses.json.gz", "gloss-vectors.npy"), {
            "reference texts": len(known), "texts of added words alone": len(vectors) - len(known)}

    def graphs(self):
        definitions = read_json(self.folder / "dictionary.json.gz")["definitions"]
        dumps = [gzip.open(self.dump(kind), "rb") for kind in ("page", "redirect", "linktarget", "pagelinks")]
        basic = ((word, texts, ()) for word, texts in definitions.items())
        standard = headwords.read_entries(headwords.xml_files(self.args.stdict), standard_entry)
        make = {
            "basic": lambda: dictionary_graph(basic, self.vocabulary),
            "standard": lambda: dictionary_graph(standard, self.vocabulary),
            "wiktionary": lambda: dictionary_graph(wiktionary_entries(self.args.wiktionary), self.vocabulary),
            "wikilinks": lambda: page_graph(*dumps, self.vocabulary),
        }
        facts = {}
        for name in GRAPHS:
            prepared = sparse.load_npz(Path(self.args.prepared) / "graphs" / f"{name}.npz")
            graph = extend_graph(name, make[name](), prepared, self.vocabulary)
            sparse.save_npz(self.folder / "prepared" / "graphs" / f"{name}.npz", graph)
            rows = np.diff(graph.indptr)[self.vocabulary.reference:]
            facts[name] = {"reference links equal": int(prepared.nnz), "added links": int(rows.sum()),
                           "added words with a link": int(np.count_nonzero(rows))}
            print(f"  {name}: {facts[name]}", flush=True)
        for dump in dumps:
            dump.close()
        return [f"prepared/graphs/{name}.npz" for name in GRAPHS], facts

    def text(self):
        vocabulary, prepared = self.vocabulary, Path(self.args.prepared)
        text = read_text(self.args.corpus, vocabulary, self.args.processes)
        print(f"  {len(text.article_sizes)} articles read", flush=True)
        np.save(self.folder / "articles-offsets.npy", offsets(text.article_sizes))
        np.save(self.folder / "articles-words.npy", text.article_words)
        lists = sentence_lists(text, len(vocabulary))
        links = sparse.load_npz(self.folder / "prepared" / "graphs" / "wikilinks.npz")
        compared = write_shards(prepared, self.folder / "prepared", vocabulary, lists, links)
        counts = {"sentences": len(text.sentence_sizes), "memberships": compared["memberships"]}
        recorded = read_json(prepared / "evidence.json")
        if any(recorded[name] != count for name, count in counts.items()):
            raise CuesError(f"the text has {counts}, the prepared evidence {recorded}")
        counts |= {"words": len(vocabulary), "reference": vocabulary.reference,
                   "added memberships": len(text.sentence_words) - compared["memberships"]}
        write_json(self.folder / "prepared" / "evidence.json", counts)
        outputs = ["articles-offsets.npy", "articles-words.npy", "prepared/evidence.json",
                   *(f"prepared/evidence-{shard}.sqlite" for shard in range(SHARDS))]
        return outputs, {**counts, "reference lists equal": compared["words"], "articles": len(text.article_sizes),
                         "sentences with added words alone, left out": text.alone}

    def cloze(self):
        folder, vocabulary = self.folder / "cloze", self.vocabulary
        tokenizer, predict = torch_predict(self.args.cloze_model)
        model = KlueCloze(tokenizer, predict, vocabulary.words, vocabulary.reference)
        cache = CachedCloze(self.args.cloze_cache)
        # The cache holds the study's rows with their neutral values, and later answers as finished rows without one.
        study = {answer for answer in cache.names if cache.prior(answer)}
        table, neutral, unwritten = masked_rows(model, self.answers, study)
        for answer in cache.names.keys() & set(unwritten):
            # The study kept another neutral value for these than the library does. The added hints follow the cache.
            neutral[self.answers.index(answer)] = cache.prior(answer)
        np.save(folder / "cloze-lp.npy", table)
        np.save(folder / "cloze-neutral.npy", neutral)
        write_json(folder / "cloze-answers.json", self.answers)
        made = CachedCloze(folder)
        differing = {answer: int(np.sum(made.row(answer)[:vocabulary.reference] != cache.row(answer)))
                     for answer in cache.names if answer in made.names}
        controls = [answer for answer in CONTROLS if differing.get(answer) == 0]
        if sum(differing.values()):
            moved = {answer: count for answer, count in differing.items() if count}
            raise CuesError(f"masked-word cells differ from the cache: {json.dumps(moved, ensure_ascii=False)}")
        return [f"cloze/{name}" for name in ("cloze-answers.json", "cloze-lp.npy", "cloze-neutral.npy")], {
            "answers": len(self.answers), "answers equal to the cache": len(differing), "differing cells": 0,
            "controls equal": controls, "answers the model cannot write": unwritten}


# --- reading the folder -----------------------------------------------------------------------


class SharedSentences(Mapping):
    """The words beside each target, as `signals.count_sentences` counts them, from the sentence lists."""

    def __init__(self, postings, words, targets):
        self.postings, self.words = postings, words
        rows = {word: row for row, word in enumerate(words)}
        self.targets = {target: rows[target] for target in targets}

    def __getitem__(self, target):
        shared = self.postings.shared(self.targets[target])
        return {self.words[row]: int(shared[row]) for row in np.flatnonzero(shared)}

    def __iter__(self):
        return iter(self.targets)

    def __len__(self):
        return len(self.targets)


def read_relations(stored):
    relations = signals.Relations()
    relations.senses.update(stored["senses"])
    relations.shared.update(stored["shared"])
    return relations


def read_articles(folder, size):
    words, starts = np.load(folder / "articles-words.npy"), np.load(folder / "articles-offsets.npy")
    return sparse.csr_matrix((np.ones(len(words), np.float32), words, starts), shape=(len(starts) - 1, size))


def read_sources(folder, targets):
    """The finished folder as the library's `Sources`, with the reference size and the directional channels set."""
    folder = Path(folder)
    listed = read_json(folder / "words.json")
    words, reference = listed["words"], listed["reference"]
    stored = read_json(folder / "dictionary.json.gz")
    definitions, relations = stored["definitions"], read_relations(stored)
    compounds = read_json(folder / "compounds.json")
    postings = Postings.read(folder / "prepared", len(words), reference)
    frequencies = Counter(dict(zip(words, postings.counts.astype(int).tolist())))
    associations = signals.AssociationSignals(
        dict(zip(words, np.load(folder / "vectors.npy"))), definitions, relations, compounds,
        (frequencies, SharedSentences(postings, words, targets), postings.total), reference)
    articles = ArticleAssociations(read_articles(folder, len(words)), associations, definitions)
    vectors = dict(zip(read_json(folder / "glosses.json.gz"), np.load(folder / "gloss-vectors.npy")))
    glosses = GlossNeighbors(definitions, associations.indices, vectors, reference)
    channels = Channels(folder / "prepared", len(words), ClozeSource(folder / "cloze"), postings, reference=reference)
    return Sources(associations, articles, glosses, definitions, stored["categories"], compounds, channels)


def coverage(folder):
    """For every added word, how much of each kind of evidence it has: {kind: one number per word}."""
    listed = read_json(folder / "words.json")
    words, reference = listed["words"], listed["reference"]
    stored = read_json(folder / "dictionary.json.gz")
    sentences = np.zeros(len(words), np.int64)
    for shard in range(SHARDS):
        with source_files.readonly(folder / "prepared" / f"evidence-{shard}.sqlite") as db:
            for ident, count in db.execute("SELECT id,sentence_count FROM words"):
                sentences[ident] = count
    links = {name: np.diff(sparse.load_npz(folder / "prepared" / "graphs" / f"{name}.npz").indptr) for name in GRAPHS}
    table = np.load(folder / "cloze" / "cloze-lp.npy", mmap_mode="r")
    found = {
        "definition": np.array([len(stored["definitions"].get(word, ())) for word in words]),
        "dictionary relation": np.array([len(stored["shared"].get(word, ())) for word in words]),
        "sentences": sentences,
        "articles": np.bincount(np.load(folder / "articles-words.npy"), minlength=len(words)),
        "dictionary links": sum(links[name] for name in GRAPHS if name != "wikilinks"),
        "page links": links["wikilinks"],
        "masked-word rows": np.sum(np.isfinite(table), axis=0),
    }
    return words[reference:], {name: values[reference:] for name, values in found.items()}


def report(args):
    folder = Path(args.work)
    manifest = read_json(folder / MANIFEST)
    missing = [stage for stage in Work.STAGES if stage not in manifest["stages"]]
    for stage, done in manifest["stages"].items():
        for name, want in done["outputs"].items():
            if not (folder / name).is_file() or described(folder / name) != want:
                missing.append(f"{stage} ({name})")
    if missing:
        raise CuesError(f"not finished or changed since: {', '.join(missing)}")
    print(f"manifest {score_shards.file_digest(folder / MANIFEST)}, every output as recorded\n")
    words, found = coverage(folder)
    print("| evidence | added words that have it | median among them |\n|---|---:|---:|")
    for name, values in found.items():
        held = values[values > 0]
        print(f"| {name} | {len(held):,} | {np.median(held) if len(held) else 0:,.0f} |")
    textual = [values for name, values in found.items() if name != "masked-word rows"]
    print(f"| vector and masked-word row alone | {int(np.sum(sum(textual) == 0)):,} | |\n")
    print(f"| word | {' | '.join(found)} |\n|---|{'---:|' * len(found)}")
    for word in args.words:
        if word not in words:
            raise CuesError(f"{word} is not an added word")
        print(f"| {word} | {' | '.join(f'{int(values[words.index(word)]):,}' for values in found.values())} |")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    make = commands.add_parser("make")
    make.add_argument("--work", required=True, help="work folder outside the repository")
    make.add_argument("--stage", nargs="+", choices=Work.STAGES, default=list(Work.STAGES), help="default: all")
    make.add_argument("--list", default=headwords.OUT, help="headword list (headwords.py)")
    make.add_argument("--table", default=EDITION / score_shards.TABLE, help="word table of the edition to extend")
    make.add_argument("--answers", default=DATA_DIR / "answers.txt")
    make.add_argument("--vectors", help="Korean fastText .vec.gz file")
    make.add_argument("--nouns", nargs="+", help="MeCab-Ko-Dic seed CSV files, in the order of the build")
    make.add_argument("--dictionary", help="Korean Basic Dictionary JSON ZIP")
    make.add_argument("--gloss-model", help="quantized multilingual-e5-small ONNX model")
    make.add_argument("--gloss-tokenizer", help="its tokenizer JSON")
    make.add_argument("--prepared", help="prepared inputs of the reference words (evidence shards, graphs/*.npz)")
    make.add_argument("--stdict", help="folder of the 표준국어대사전 XML export")
    make.add_argument("--wiktionary", help="Korean Wiktionary extract, .jsonl.gz")
    make.add_argument("--links", help="folder of the Korean Wikipedia page, redirect, linktarget and pagelinks dumps")
    make.add_argument("--corpus", nargs="+", help="Korean Wikipedia parquet shards")
    make.add_argument("--processes", type=int, default=max(1, (os.cpu_count() or 2) - 2), help="for the text")
    make.add_argument("--cloze-model", help="local KLUE RoBERTa folder; this stage needs torch and a GPU")
    make.add_argument("--cloze-cache", help="masked-word table of the reference words")
    show = commands.add_parser("report")
    show.add_argument("--work", required=True)
    show.add_argument("--words", nargs="+", default=WORDS_SHOWN)
    args = parser.parse_args(argv)
    try:
        if args.command == "report":
            report(args)
        else:
            if args.prepared:
                profiles.verify_inputs(profiles.load_profile(profiles.PROFILE), args.prepared)
            work = Work(args)
            for stage in Work.STAGES:
                if stage in args.stage:
                    work.make(stage)
    except (CuesError, headwords.HeadwordError) as error:
        sys.exit(str(error))


if __name__ == "__main__":
    main()
