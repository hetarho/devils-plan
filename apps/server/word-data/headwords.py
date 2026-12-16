#!/usr/bin/env python3
"""List the dictionary headwords that can join the Hidden Word hints (GAMES-30). No score or released table changes.

    headwords.py build --opendict DIR --stdict DIR --vectors VEC.GZ --table JSON.GZ [--pronouns NP.csv] [--out TSV.GZ]

DIR holds the XML export of 우리말샘 (`--opendict`) or 표준국어대사전 (`--stdict`). The word table gives the vocabulary
that is supported already. The list gets one row per game form, in the frequency order of the source vectors, and the
counts for the README go to standard output. README, "Dictionary headwords for new hints", has the rules and columns.

Standard library only. The list holds words and entry numbers, never a definition or an example.
"""

import argparse
import gzip
import hashlib
import re
import unicodedata
from collections import Counter
from pathlib import Path
from typing import NamedTuple
from xml.etree import ElementTree

import presenter_hints
import score_shards

DATA_DIR = Path(__file__).resolve().parent
OUT = DATA_DIR / "hint-headwords.tsv.gz"
COLUMNS = ("form", "status", "spaced", "sources", "pos", "place", "everyday")

WORD_UNITS = {"어휘", "단어"}  # 우리말샘 and 표준국어대사전 name a single word differently
PHRASE = "구"
# A mixed label such as 수·관·명 is admitted by any of its parts. 의존 명사 is another part of speech.
POS = {"명사": "명사", "명": "명사", "대명사": "대명사", "대": "대명사", "수사": "수사", "수": "수사"}
NO_POS = {"", "품사 없음"}
GENERAL = "일반어"  # the other types are 방언, 북한어 and 옛말
FORM = re.compile("[가-힣]{1,15}")
HOMONYM = re.compile(r"(?<=\D)\d\d$")

# The checks in the order an entry meets them. A form left out counts under the last check that any entry of it reached.
UNIT, OTHER_POS, REGISTER, SHAPE, VECTOR = REASONS = (
    "proverb or idiom", "other part of speech", "only dialect, North Korean or archaic senses",
    "not Hangul or over 15 syllables", "no vector")
EXAMPLES = 10


class HeadwordError(Exception):
    pass


class Entry(NamedTuple):
    source: str  # opendict or stdict
    code: int
    word: str  # as the dictionary writes it
    unit: str
    senses: list  # (part of speech, type) of every sense


class Form(NamedTuple):
    """What the admitted entries of one game form say together."""
    sources: set
    pos: set
    spaced: set


def opendict_entry(item):
    """An item of 우리말샘 is one sense: homonyms and senses of one word are items of their own."""
    return Entry("opendict", int(item.findtext("target_code")), item.findtext("wordInfo/word"),
                 item.findtext("wordInfo/word_unit"),
                 [(sense.findtext("pos") or "", sense.findtext("type")) for sense in item.iterfind("senseInfo")])


def stdict_entry(item):
    """An item of 표준국어대사전 is one numbered headword with all its parts of speech and senses."""
    return Entry("stdict", int(item.findtext("target_code")), item.findtext("word_info/word"),
                 item.findtext("word_info/word_unit"),
                 [(part.findtext("pos") or "", sense.findtext("type"))
                  for part in item.iterfind("word_info/pos_info") for sense in part.iter("sense_info")])


def xml_files(folder):
    files = sorted(Path(folder).glob("*.xml"))
    if not files:
        raise HeadwordError(f"{folder}: no XML file")
    return files


def read_entries(files, parse):
    """Every entry, one file in memory at a time."""
    for path in files:
        for item in ElementTree.parse(path).getroot().iterfind("item"):
            yield parse(item)


def files_digest(files):
    """SHA-256 of the `sha256sum` lines of the files in name order."""
    lines = hashlib.sha256()
    for path in files:
        lines.update(f"{score_shards.file_digest(path)}  {path.name}\n".encode())
    return lines.hexdigest()


def headword(word):
    """The dictionary's spelling without the homonym number."""
    return HOMONYM.sub("", unicodedata.normalize("NFC", word).strip())


def game_form(word):
    return re.sub(r"[\s^-]", "", word)


def spaced_pattern(word):
    """Every place where the dictionary writes or allows a space, as a space. A hyphen only marks a morpheme."""
    return " ".join(re.sub(r"\^", " ", word.replace("-", "")).split())


def admitted_pos(unit, pos):
    """The parts of speech of the list that a sense's label gives a headword, none when it is another."""
    if unit == PHRASE:
        return {PHRASE} if pos in NO_POS else set()
    return {POS[part] for part in pos.split("·") if part in POS}


def judge(entry, form):
    """The admitted parts of speech of an entry, and the check that leaves it out or None."""
    if entry.unit != PHRASE and entry.unit not in WORD_UNITS:
        return set(), UNIT
    labelled = [(admitted_pos(entry.unit, pos), kind) for pos, kind in entry.senses]
    if not any(pos for pos, _ in labelled):
        return set(), OTHER_POS
    general = set().union(*(pos for pos, kind in labelled if kind == GENERAL))
    if not general:
        return set(), REGISTER
    return (general, None) if FORM.fullmatch(form) else (set(), SHAPE)


class Headwords:
    """The game forms of every entry added so far."""

    def __init__(self):
        self.entries = Counter()
        self.forms = {}
        self.left = {}  # form -> (check, headword) of the entry that got furthest; also holds forms admitted later

    def add(self, entry):
        self.entries[entry.source] += 1
        word = headword(entry.word)
        form = game_form(word)
        pos, reason = judge(entry, form)
        if reason:
            known = self.left.get(form)
            if known is None or REASONS.index(reason) > REASONS.index(known[0]):
                self.left[form] = (reason, word)
            return
        found = self.forms.setdefault(form, Form(set(), set(), set()))
        found.sources.add((entry.source, entry.code))
        found.pos.update(pos)
        pattern = spaced_pattern(word)
        if pattern != form:
            found.spaced.add(pattern)

    def distinct(self):
        return self.forms.keys() | self.left.keys()


def read_places(path, wanted):
    """The 0-based line of each wanted word in the vectors file, after its header."""
    places = {}
    with gzip.open(path, "rb") as stream:
        stream.readline()
        for place, line in enumerate(stream):
            word = line.split(b" ", 1)[0].decode("utf-8", errors="replace")
            if word in wanted:
                places.setdefault(word, place)
    return places


def everyday_limit(vocabulary, places):
    """The place of the last everyday word of the earlier vocabulary. The vocabulary is in the order of the vectors; at
    its end it has compounds whose vector was made from their parts."""
    order = [places[word] for word in vocabulary if word in places]
    common = vocabulary[:presenter_hints.EVERYDAY_RANK]
    if any(after <= before for before, after in zip(order, order[1:])) or not all(word in places for word in common):
        raise HeadwordError("the vocabulary is not in the frequency order of these vectors")
    return places[common[-1]]


def list_rows(headwords, vocabulary, places):
    """The rows of the list: every new form with a vector, and the supported words that can be typed with spaces."""
    limit = everyday_limit(vocabulary, places)
    supported = set(vocabulary)
    rows = []
    for form, found in headwords.forms.items():
        if form not in places or (form in supported and not found.spaced):
            continue
        rows.append({
            "form": form,
            "status": "supported" if form in supported else "added",
            "spaced": "|".join(sorted(found.spaced)),
            "sources": " ".join(f"{source}:{code}" for source, code in sorted(found.sources)),
            "pos": " ".join(sorted(found.pos)),
            "place": places[form],
            "everyday": int(places[form] < limit),
        })
    return sorted(rows, key=lambda row: row["place"])


def write_list(path, rows):
    lines = ["\t".join(COLUMNS), *("\t".join(str(row[column]) for column in COLUMNS) for row in rows)]
    presenter_hints.replace(Path(path), gzip.compress(("\n".join(lines) + "\n").encode(), compresslevel=9, mtime=0))


def left_out(headwords, vocabulary, places):
    """Headwords per reason, for every form that is neither supported nor added. The most common come first when they
    have vectors; the rest are in spelling order."""
    supported = set(vocabulary)
    reasons = {reason: [] for reason in REASONS}
    for form, (reason, word) in headwords.left.items():
        if form not in supported and form not in headwords.forms:
            reasons[reason].append((form, word))
    reasons[VECTOR] = [(form, form) for form in headwords.forms if form not in supported and form not in places]
    last = len(places) and max(places.values()) + 1
    return {reason: [word for form, word in sorted(found, key=lambda pair: (places.get(pair[0], last), pair))]
            for reason, found in reasons.items()}


def examples(words, common):
    """The first ten when the most common come first, otherwise ten spread over the whole list."""
    step = 1 if common else max(1, len(words) // EXAMPLES)
    return words[::step][:EXAMPLES]


def print_report(headwords, vocabulary, places, rows):
    supported, distinct = set(vocabulary), headwords.distinct()
    added = [row for row in rows if row["status"] == "added"]
    print("entries read: " + ", ".join(f"{source} {count:,}" for source, count in sorted(headwords.entries.items())))
    print(f"distinct game forms: {len(distinct):,}, {len(distinct & places.keys()):,} with a vector")
    print(f"already supported: {len(distinct & supported):,}, {len(rows) - len(added):,} with a spaced form to type")
    print(f"added: {len(added):,}, {sum(row['everyday'] for row in added):,} everyday, "
          f"{sum(bool(row['spaced']) for row in added):,} with a spaced form")
    for name, column in (("part of speech", "pos"), ("dictionaries", "sources")):
        counts = Counter(" ".join(sorted({value.split(":")[0] for value in row[column].split()})) for row in added)
        print(f"added by {name}: " + ", ".join(f"{value} {count:,}" for value, count in counts.most_common()))
    for reason, words in left_out(headwords, vocabulary, places).items():
        shown = examples(words, common=reason in (OTHER_POS, REGISTER))
        print(f"left out, {reason}: {len(words):,}: {', '.join(shown)}")


def print_pronouns(path, headwords, vocabulary, rows):
    """A cross-check only: the pronoun list of MeCab-Ko-Dic admits nothing."""
    with open(path, encoding="utf-8") as stream:
        pronouns = {line.split(",", 1)[0] for line in stream}
    supported = pronouns & set(vocabulary)
    added = pronouns & {row["form"] for row in rows} - supported
    left = pronouns & headwords.distinct() - supported - added
    absent = pronouns - supported - added - left
    print(f"{Path(path).name}: {len(pronouns)} words, {len(added)} added, {len(supported)} already supported, "
          f"{len(left)} left out: {' '.join(sorted(left))}; "
          f"{len(absent)} in neither dictionary: {' '.join(sorted(absent))}")


def build(args):
    headwords = Headwords()
    for name, folder, parse in (("opendict", args.opendict, opendict_entry), ("stdict", args.stdict, stdict_entry)):
        files = xml_files(folder)
        print(f"{name}: {len(files)} files, list digest {files_digest(files)}")
        for entry in read_entries(files, parse):
            headwords.add(entry)
    vocabulary, _ = score_shards.read_table(args.table)
    places = read_places(args.vectors, headwords.distinct() | set(vocabulary))
    rows = list_rows(headwords, vocabulary, places)
    write_list(args.out, rows)
    print_report(headwords, vocabulary, places, rows)
    if args.pronouns:
        print_pronouns(args.pronouns, headwords, vocabulary, rows)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    command = parser.add_subparsers(dest="command", required=True).add_parser("build")
    command.add_argument("--opendict", required=True, help="folder of the 우리말샘 XML export")
    command.add_argument("--stdict", required=True, help="folder of the 표준국어대사전 XML export")
    command.add_argument("--vectors", required=True, help="Korean fastText .vec.gz file")
    command.add_argument("--table", required=True, help="word table of the current edition")
    command.add_argument("--pronouns", help="MeCab-Ko-Dic NP.csv, to report which pronouns the list covers")
    command.add_argument("--out", default=OUT)
    args = parser.parse_args(argv)
    try:
        build(args)
    except HeadwordError as error:
        raise SystemExit(str(error)) from error


if __name__ == "__main__":
    main()
