#!/usr/bin/env python3
"""Build the offline dictionary and link index from prepared inputs (build-only, no network).

    python3 -m word_similarity.sources import --inputs DIR --vocabulary FILE --out DIR [--stop-after STAGE]
    python3 -m word_similarity.sources report --index DIR/index.sqlite

DIR holds the prepared files listed in source-versions.json. FILE is gzipped JSON whose `words` list is the
reference vocabulary: a word's ID is its place in that list. Every file is checked against its digest before it
is read. The import writes `index.partial.sqlite` one stage at a time, records each finished stage, resumes
after an interruption and renames the file to `index.sqlite` once complete. Rows enter in a fixed order, so a
second import gives identical counts and IDs.
"""

import argparse
import gzip
import hashlib
import json
from pathlib import Path
import sqlite3
import sys
import zlib
from array import array

MANIFEST = Path(__file__).resolve().parents[1] / "source-versions.json"
SOURCE_ORDER = ("basic", "standard", "urimalsaem", "wiktionary")
STAGES = ("vocab", "senses", "relations", "wiki")

SCHEMA = """
CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT) WITHOUT ROWID;
CREATE TABLE vocab(id INTEGER PRIMARY KEY, word TEXT NOT NULL UNIQUE);
CREATE TABLE senses(id INTEGER PRIMARY KEY, source TEXT NOT NULL, word_id INTEGER NOT NULL,
  sense_ref TEXT NOT NULL, gloss TEXT NOT NULL, domain TEXT NOT NULL);
CREATE INDEX senses_by_word ON senses(word_id, id);
CREATE TABLE relations(id INTEGER PRIMARY KEY, source TEXT NOT NULL, word_id INTEGER NOT NULL,
  sense_ref TEXT NOT NULL, kind TEXT NOT NULL, target TEXT NOT NULL, target_sense TEXT NOT NULL);
CREATE INDEX relations_from ON relations(word_id, kind, target);
CREATE TABLE wiki_edges(src INTEGER NOT NULL, dst INTEGER NOT NULL, weight REAL NOT NULL,
  PRIMARY KEY(src, dst)) WITHOUT ROWID;
CREATE TABLE sentence_totals(word_id INTEGER PRIMARY KEY, sentences INTEGER NOT NULL,
  out_sum REAL NOT NULL);
"""


def sha256(path):
    hasher = hashlib.sha256()
    with Path(path).open("rb") as stream:
        for block in iter(lambda: stream.read(1 << 20), b""):
            hasher.update(block)
    return hasher.hexdigest()


def manifest():
    return json.loads(MANIFEST.read_text(encoding="utf-8"))


def verify_inputs(inputs, spec):
    """Reject a missing file, a wrong size or a wrong digest before anything is read."""
    for name, want in spec["prepared"].items():
        path = Path(inputs) / name
        if not path.is_file():
            raise SystemExit(f"입력 파일이 없습니다: {name}")
        if path.stat().st_size != want["bytes"] or sha256(path) != want["sha256"]:
            raise SystemExit(f"입력 지문 불일치: {name}")


def vocabulary(path, spec):
    """The ordered reference words, from the one file the prepared inputs were made with."""
    if sha256(path) != spec["vocabulary"]["sha256"]:
        raise SystemExit("기준 어휘 지문 불일치")
    with gzip.open(path, "rt", encoding="utf-8") as stream:
        words = json.load(stream)["words"]
    if len(words) != spec["vocabulary"]["words"] or len(set(words)) != len(words):
        raise SystemExit("기준 어휘 크기가 다릅니다")
    return words


def readonly(path):
    return sqlite3.connect(f"{Path(path).resolve().as_uri()}?mode=ro", uri=True)


def decode(blob, typecode):
    values = array(typecode)
    if blob:
        values.frombytes(zlib.decompress(blob))
        if sys.byteorder != "little":
            values.byteswap()
    return values


def stage_vocab(db, inputs, words, spec):
    db.executemany("INSERT INTO vocab VALUES(?,?)", enumerate(words))


def stage_senses(db, inputs, words, spec):
    ids = {w: i for i, w in enumerate(words)}
    rows = []
    with readonly(Path(inputs) / "lexicon.sqlite") as lex:
        for source, word, ref, gloss in lex.execute(
            "SELECT source,word,reference,gloss FROM senses"
        ):
            rows.append((source, ids[word], str(ref), gloss, ""))
    with readonly(Path(inputs) / "urimalsaem.sqlite") as open_dict:
        for word, sense, gloss, domain in open_dict.execute(
            "SELECT word,sense_id,gloss,domain FROM senses"
        ):
            rows.append(("urimalsaem", ids[word], str(sense), gloss, domain))
    rank = {s: i for i, s in enumerate(SOURCE_ORDER)}
    rows.sort(key=lambda r: (rank[r[0]], r[1], r[2].zfill(12), r[3]))
    db.executemany(
        "INSERT INTO senses(source,word_id,sense_ref,gloss,domain) VALUES(?,?,?,?,?)", rows
    )


def stage_relations(db, inputs, words, spec):
    """Typed relations keep their direction: word (sense) --kind--> target (sense)."""
    ids = {w: i for i, w in enumerate(words)}
    rows = []
    with readonly(Path(inputs) / "urimalsaem.sqlite") as open_dict:
        for word, sense, kind, target, target_sense in open_dict.execute(
            "SELECT word,sense_id,kind,target,target_sense FROM links"
        ):
            rows.append(("urimalsaem", ids[word], str(sense), kind, target, str(target_sense)))
    with readonly(Path(inputs) / "lexicon.sqlite") as lex:
        for source, word, kind, target in lex.execute(
            "SELECT source,word,kind,target FROM relations"
        ):
            rows.append((source, ids[word], "", kind, target, ""))
    rank = {s: i for i, s in enumerate(SOURCE_ORDER)}
    rows.sort(key=lambda r: (rank[r[0]], r[1], r[2].zfill(12), r[3], r[4], r[5].zfill(12)))
    db.executemany(
        "INSERT INTO relations(source,word_id,sense_ref,kind,target,target_sense) "
        "VALUES(?,?,?,?,?,?)",
        rows,
    )


def stage_wiki(db, inputs, words, spec):
    """Outgoing Wikipedia links: edge src -> dst is not the same as dst -> src."""
    for shard in range(4):
        with readonly(Path(inputs) / f"evidence-{shard}.sqlite") as ev:
            for ident, word, count, _, targets, weights, out_sum in ev.execute(
                "SELECT id,word,sentence_count,delta_docids_z,targets_z,link_weights_z,out_sum "
                "FROM words ORDER BY id"
            ):
                if words[ident] != word:
                    raise SystemExit("근거 DB와 기준 어휘의 순서가 다릅니다")
                db.execute("INSERT INTO sentence_totals VALUES(?,?,?)", (ident, count, out_sum))
                t, w = decode(targets, "I"), decode(weights, "f")
                db.executemany(
                    "INSERT INTO wiki_edges VALUES(?,?,?)",
                    ((ident, int(a), float(b)) for a, b in zip(t, w)),
                )


RUNNERS = {
    "vocab": stage_vocab,
    "senses": stage_senses,
    "relations": stage_relations,
    "wiki": stage_wiki,
}


def run_import(inputs, vocabulary_file, out, stop_after=None):
    spec = manifest()
    verify_inputs(inputs, spec)
    words = vocabulary(vocabulary_file, spec)
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    final, partial = out / "index.sqlite", out / "index.partial.sqlite"
    if final.exists():
        print("이미 완성된 색인이 있습니다:", final)
        return final
    fresh = not partial.exists()
    db = sqlite3.connect(partial, isolation_level=None)
    if fresh:
        db.executescript(SCHEMA)
    for stage in STAGES:
        done = db.execute("SELECT 1 FROM meta WHERE key=?", (f"stage:{stage}",)).fetchone()
        if done:
            continue
        db.execute("BEGIN")  # a stage and its marker commit together or not at all
        RUNNERS[stage](db, inputs, words, spec)
        db.execute("INSERT INTO meta VALUES(?, 'done')", (f"stage:{stage}",))
        db.execute("COMMIT")
        print("단계 완료:", stage)
        if stop_after == stage:
            db.close()
            print("중단 요청으로 멈춥니다")
            return None
    db.execute("INSERT OR REPLACE INTO meta VALUES('digest', ?)", (table_digest(db),))
    db.execute("INSERT OR REPLACE INTO meta VALUES('manifest', ?)", (sha256(MANIFEST),))
    db.close()
    partial.replace(final)
    return final


def table_digest(db):
    """One hash over every table's rows in ID order, so equal digests mean equal ordered IDs."""
    hasher = hashlib.sha256()
    for name, order in (
        ("vocab", "id"),
        ("senses", "id"),
        ("relations", "id"),
        ("wiki_edges", "src,dst"),
        ("sentence_totals", "word_id"),
    ):
        for row in db.execute(f"SELECT * FROM {name} ORDER BY {order}"):
            hasher.update(repr(row).encode("utf-8"))
    return hasher.hexdigest()


def coverage(db, spec=None):
    """Per-source and union coverage on the reference vocabulary, beside the research counts."""
    spec = spec or manifest()
    total = db.execute("SELECT COUNT(*) FROM vocab").fetchone()[0]
    per_source = {
        source: db.execute(
            "SELECT COUNT(DISTINCT word_id) FROM senses WHERE source=?", (source,)
        ).fetchone()[0]
        for source in SOURCE_ORDER
    }
    union_words = db.execute("SELECT COUNT(DISTINCT word_id) FROM senses").fetchone()[0]
    pairs = db.execute(
        "SELECT COUNT(*) FROM (SELECT DISTINCT word_id, gloss FROM senses)"
    ).fetchone()[0]
    typed = db.execute("SELECT COUNT(*) FROM relations WHERE source='urimalsaem'").fetchone()[0]
    result = {
        "vocabulary": total,
        "per_source_words": per_source,
        "per_source_share": {s: round(n / total, 4) for s, n in per_source.items()},
        "union_words": union_words,
        "union_share": round(union_words / total, 4),
        "word_gloss_pairs": pairs,
        "urimalsaem_typed_relations": typed,
        "wiki_directed_edges": db.execute("SELECT COUNT(*) FROM wiki_edges").fetchone()[0],
        "digest": (db.execute("SELECT value FROM meta WHERE key='digest'").fetchone() or [None])[0],
    }
    want = spec["expected"]
    result["matches_research"] = (
        union_words == want["definedWords"]
        and pairs == want["wordGlossPairs"]
        and typed == want["typedRelations"]
        and result["wiki_directed_edges"] == want["directedLinks"]
    )
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest="command", required=True)
    run = sub.add_parser("import")
    run.add_argument("--inputs", required=True)
    run.add_argument("--vocabulary", required=True, help="gzipped JSON with the ordered `words` list")
    run.add_argument("--out", required=True)
    run.add_argument("--stop-after", choices=STAGES)
    rep = sub.add_parser("report")
    rep.add_argument("--index", required=True)
    args = parser.parse_args()
    if args.command == "import":
        final = run_import(args.inputs, args.vocabulary, args.out, args.stop_after)
        if final is None:
            return
        args.index = final
    with readonly(args.index) as db:
        print(json.dumps(coverage(db), ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
