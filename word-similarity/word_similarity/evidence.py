#!/usr/bin/env python3
"""Look up the evidence that links two words, one direction at a time, offline.

    python3 -m word_similarity.evidence lookup --index index.sqlite --inputs DIR 프랑스 파리
    python3 -m word_similarity.evidence check [--index index.sqlite --inputs DIR]

`index.sqlite` comes from `word_similarity.sources import`. Sentence postings stay in the prepared
`evidence-N.sqlite` shards (word ID modulo 4). Nothing here reads the network.
"""

import argparse
import json
from pathlib import Path
import sqlite3
import tempfile
import unicodedata

from . import sources


def word_id(db, word):
    row = db.execute("SELECT id FROM vocab WHERE word=?", (unicodedata.normalize("NFC", word),)).fetchone()
    if row is None:
        raise KeyError(f"기준 어휘에 없는 단어입니다: {word}")
    return row[0]


def senses(db, word):
    """Every sense of a word from every dictionary, in the fixed import order."""
    return [
        {"source": s, "sense_ref": ref, "gloss": gloss, "domain": domain}
        for s, ref, gloss, domain in db.execute(
            "SELECT source,sense_ref,gloss,domain FROM senses WHERE word_id=? ORDER BY id",
            (word_id(db, word),),
        )
    ]


def dictionary_edges(db, cue, response):
    """Typed relations that run from the cue's entry to the response; the reverse is separate."""
    return [
        {"source": s, "kind": kind, "from_sense": ref, "to_sense": target_sense}
        for s, kind, ref, target_sense in db.execute(
            "SELECT source,kind,sense_ref,target_sense FROM relations "
            "WHERE word_id=? AND target=? ORDER BY id",
            (word_id(db, cue), response),
        )
    ]


def wiki_link(db, cue, response):
    """Weight of the cue's outgoing Wikipedia links that point at the response, and its share."""
    a, b = word_id(db, cue), word_id(db, response)
    row = db.execute("SELECT weight FROM wiki_edges WHERE src=? AND dst=?", (a, b)).fetchone()
    total = db.execute("SELECT out_sum FROM sentence_totals WHERE word_id=?", (a,)).fetchone()[0]
    weight = row[0] if row else 0.0
    return {"weight": weight, "outgoing_total": total, "share": weight / total if total else None}


def postings(inputs, ident):
    """Sentence IDs holding a word, from the shard that owns it."""
    path = Path(inputs) / f"evidence-{ident % 4}.sqlite"
    with sources.readonly(path) as shard:
        count, blob = shard.execute(
            "SELECT sentence_count,delta_docids_z FROM words WHERE id=?", (ident,)
        ).fetchone()
    docs = sources.decode(blob, "I")
    for i in range(1, len(docs)):
        docs[i] += docs[i - 1]
    return count, docs


def sentence_overlap(db, inputs, cue, response):
    """Both denominators and the shared sentence count. Conditional score of a direction is
    shared / denominator of its cue, so the two directions differ when the denominators do."""
    a, b = word_id(db, cue), word_id(db, response)
    count_a, docs_a = postings(inputs, a)
    count_b, docs_b = postings(inputs, b)
    shared = len(set(docs_a) & set(docs_b))
    return {
        "cue_sentences": count_a,
        "response_sentences": count_b,
        "shared": shared,
        "cue_to_response": shared / count_a if count_a else None,
        "response_to_cue": shared / count_b if count_b else None,
    }


def lookup(db, inputs, cue, response):
    result = {"cue": cue, "response": response}
    result["senses"] = {w: senses(db, w) for w in (cue, response)}
    result["sentences"] = sentence_overlap(db, inputs, cue, response)
    result["directions"] = {
        f"{a}->{b}": {"dictionary": dictionary_edges(db, a, b), "wiki": wiki_link(db, a, b)}
        for a, b in ((cue, response), (response, cue))
    }
    return result


# --- checks -------------------------------------------------------------------------------


def fixture_db():
    """A small asymmetric index: 도시 lists 파리 as a hyponym and links to it; 파리 does not."""
    db = sqlite3.connect(":memory:")
    db.executescript(sources.SCHEMA)
    words = ["도시", "파리", "곤충"]
    db.executemany("INSERT INTO vocab VALUES(?,?)", enumerate(words))
    db.executemany(
        "INSERT INTO senses(source,word_id,sense_ref,gloss,domain) VALUES(?,?,?,?,?)",
        [
            ("urimalsaem", 1, "1", "프랑스의 수도.", ""),
            ("urimalsaem", 1, "2", "집파릿과의 곤충.", "동물"),
            ("basic", 1, "1", "날아다니는 작은 곤충.", ""),
        ],
    )
    db.execute(
        "INSERT INTO relations(source,word_id,sense_ref,kind,target,target_sense) "
        "VALUES('urimalsaem',0,'7','하위어','파리','1')"
    )
    db.execute("INSERT INTO wiki_edges VALUES(0,1,3.0)")
    db.executemany("INSERT INTO sentence_totals VALUES(?,?,?)", [(0, 10, 4.0), (1, 4, 0.0), (2, 1, 0.0)])
    return db


def check_fixture():
    db = fixture_db()
    kinds = {s["domain"] or s["source"] for s in senses(db, "파리")}
    assert kinds == {"urimalsaem", "동물", "basic"}, kinds
    assert [e["kind"] for e in dictionary_edges(db, "도시", "파리")] == ["하위어"]
    assert dictionary_edges(db, "파리", "도시") == []
    forward, back = wiki_link(db, "도시", "파리"), wiki_link(db, "파리", "도시")
    assert forward["share"] == 0.75 and back["weight"] == 0.0 and back["share"] is None
    try:
        word_id(db, "없는말")
    except KeyError:
        pass
    else:
        raise AssertionError("an unknown word must be refused")
    with tempfile.TemporaryDirectory() as tmp:
        bad = Path(tmp)
        (bad / "lexicon.sqlite").write_bytes(b"not the pinned file")
        try:
            sources.verify_inputs(bad, sources.manifest())
        except SystemExit:
            pass
        else:
            raise AssertionError("a wrong digest must be refused")
    print("fixture checks passed")


def check_pinned(db, inputs):
    """The numbers recorded for the pinned corpus."""
    paris = senses(db, "파리")
    glosses = " ".join(s["gloss"] for s in paris)
    assert "프랑스의 수도" in glosses or "프랑스 센강" in glosses, "city sense missing"
    assert "곤충" in glosses, "insect sense missing"
    overlap = sentence_overlap(db, inputs, "프랑스", "파리")
    assert (overlap["cue_sentences"], overlap["response_sentences"], overlap["shared"]) == (
        92863,
        19944,
        3641,
    ), overlap
    reverse = sentence_overlap(db, inputs, "파리", "프랑스")
    assert reverse["cue_sentences"] == 19944 and reverse["shared"] == 3641, reverse
    print("pinned checks passed", json.dumps(overlap, ensure_ascii=False))


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest="command", required=True)
    look = sub.add_parser("lookup")
    chk = sub.add_parser("check")
    for p in (look, chk):
        p.add_argument("--index")
        p.add_argument("--inputs")
    look.add_argument("cue")
    look.add_argument("response")
    args = parser.parse_args()
    if args.command == "check":
        check_fixture()
        if args.index and args.inputs:
            with sources.readonly(args.index) as db:
                check_pinned(db, args.inputs)
        return
    with sources.readonly(args.index) as db:
        print(json.dumps(lookup(db, args.inputs, args.cue, args.response), ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
