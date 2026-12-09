#!/usr/bin/env python3
"""Versioned, bounded score-row shards for the Hidden Word matrix (GAMES-16, GAMES-22).

The matrix has one row per vocabulary word and one byte per answer, in answer order: the byte at
row * width + column is the half-point percentage (0-200) of that hint against that answer. The contiguous
`scores.bin` is the original edition. An edition directory splits the same bytes into row-range shards, each
below 64 MiB, so no tracked file nears the repository host's 100 MiB limit, and ends in one manifest:

    <edition>/association.json.gz   the word table the matrix belongs to
    <edition>/scores-NNNN.bin       raw rows [first, first + rows), no header, uneven lengths allowed
    <edition>/scores.manifest.json  written last; its presence means the edition is complete

Standard library only. The server reads the same layout in apps/server/src/match/word-data.ts.

    score_shards.py shard --data DIR --out EDITION --edition ID   split DIR/scores.bin into an edition
    score_shards.py verify EDITION                                check every shard, size and digest
    score_shards.py check-sizes PATH [--tracked]                  fail on any file at the host's limit
    score_shards.py size [--rows N] [--width N]                   expected sizes for a matrix
    score_shards.py selftest                                      round trip and rejection checks
"""

import argparse
import gzip
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

FORMAT = "hidden-word-scores"
VERSION = 1
MANIFEST = "scores.manifest.json"
TABLE = "association.json.gz"
SHARD_LIMIT = 64 * 1024 * 1024  # a shard is strictly smaller
HOST_LIMIT = 100 * 1024 * 1024  # the repository host's file limit
CHUNK = 1024 * 1024
VOCABULARY_ROWS = 165_038
ANSWER_COLUMNS = 2_000


class ShardError(Exception):
    pass


def digest_words(words):
    """The digest of an ordered word list: the order is part of the format."""
    return hashlib.sha256("\n".join(words).encode("utf-8")).hexdigest()


def file_digest(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while chunk := f.read(CHUNK):
            h.update(chunk)
    return h.hexdigest()


def rows_per_shard(width, limit=SHARD_LIMIT):
    rows = (limit - 1) // width
    if rows < 1:
        raise ShardError(f"a row of {width} bytes does not fit a shard below {limit} bytes")
    return rows


def shard_name(index):
    return f"scores-{index:04d}.bin"


def read_table(path):
    with gzip.open(path, "rb") as f:
        table = json.loads(f.read().decode("utf-8"))
    return table["words"], list(table["answers"])


def write_edition(out, edition, table_path, rows, max_shard_bytes=SHARD_LIMIT):
    """Writes `rows` (an iterable of `width` bytes per vocabulary word, in order) as the edition directory `out`.

    Everything goes to a temporary sibling first and the manifest is written last, so an interrupted run leaves
    no half edition at `out`. An existing edition is never replaced.
    """
    out = Path(out)
    if out.exists():
        raise ShardError(f"{out} already exists; editions are immutable")
    words, answers = read_table(table_path)
    width = len(answers)
    per_shard = rows_per_shard(width, max_shard_bytes)
    out.parent.mkdir(parents=True, exist_ok=True)
    temp = Path(tempfile.mkdtemp(prefix=f".{out.name}.partial-", dir=out.parent))
    try:
        shutil.copyfile(table_path, temp / TABLE)
        shards, first, handle, hasher, count = [], 0, None, None, 0

        def finish():
            nonlocal handle, hasher, count
            if handle is None:
                return
            handle.close()
            name = shard_name(len(shards))
            shards.append({"first": first - count, "rows": count, "path": name,
                           "bytes": count * width, "sha256": hasher.hexdigest()})
            handle, hasher, count = None, None, 0

        for row in rows:
            row = bytes(row)
            if len(row) != width:
                raise ShardError(f"row {first} has {len(row)} bytes, expected {width}")
            if handle is None:
                handle = open(temp / shard_name(len(shards)), "wb")
                hasher = hashlib.sha256()
            handle.write(row)
            hasher.update(row)
            count += 1
            first += 1
            if count == per_shard:
                finish()
        finish()
        if first != len(words):
            raise ShardError(f"{first} rows for a vocabulary of {len(words)} words")
        manifest = {
            "format": FORMAT, "version": VERSION, "edition": edition,
            "rows": first, "width": width, "bytes": first * width,
            "vocabulary": digest_words(words), "answers": digest_words(answers),
            "table": file_digest(temp / TABLE), "shards": shards,
        }
        (temp / MANIFEST).write_text(json.dumps(manifest, indent=1) + "\n", encoding="utf-8")
        os.chmod(temp, 0o755)  # mkdtemp is private; the container's node user reads the staged copy
        os.rename(temp, out)
    except BaseException:
        shutil.rmtree(temp, ignore_errors=True)
        raise
    return manifest


def contiguous_rows(path, width):
    size = os.path.getsize(path)
    if size % width:
        raise ShardError(f"{path} holds {size} bytes, not a whole number of {width}-byte rows")
    with open(path, "rb") as f:
        while row := f.read(width):
            yield row


def verify(edition):
    """Checks a published edition completely; returns its manifest or raises ShardError."""
    edition = Path(edition)
    try:
        manifest = json.loads((edition / MANIFEST).read_text(encoding="utf-8"))
    except FileNotFoundError:
        raise ShardError(f"{edition} has no {MANIFEST}: the edition is incomplete") from None
    if manifest.get("format") != FORMAT or manifest.get("version") != VERSION:
        raise ShardError("unknown manifest format or version")
    words, answers = read_table(edition / TABLE)
    width, total = manifest["width"], manifest["rows"]
    if len(words) != total or len(answers) != width:
        raise ShardError(f"table is {len(words)} x {len(answers)}, manifest {total} x {width}")
    if digest_words(words) != manifest["vocabulary"]:
        raise ShardError("vocabulary order differs from the manifest")
    if digest_words(answers) != manifest["answers"]:
        raise ShardError("answer column order differs from the manifest")
    if file_digest(edition / TABLE) != manifest["table"]:
        raise ShardError("word table digest differs from the manifest")
    expect_first, listed = 0, set()
    for shard in manifest["shards"]:
        name = shard["path"]
        if os.path.basename(name) != name or name in listed:
            raise ShardError(f"bad shard path {name!r}")
        listed.add(name)
        if shard["first"] != expect_first or shard["rows"] < 1:
            raise ShardError(f"{name} starts at row {shard['first']}, expected {expect_first}")
        if shard["bytes"] != shard["rows"] * width or shard["bytes"] >= SHARD_LIMIT:
            raise ShardError(f"{name} declares {shard['bytes']} bytes for {shard['rows']} rows")
        path = edition / name
        if not path.is_file():
            raise ShardError(f"{name} is missing")
        if path.stat().st_size != shard["bytes"]:
            raise ShardError(f"{name} is {path.stat().st_size} bytes, expected {shard['bytes']}")
        if file_digest(path) != shard["sha256"]:
            raise ShardError(f"{name} does not match its checksum")
        expect_first += shard["rows"]
    if expect_first != total or manifest["bytes"] != total * width:
        raise ShardError("shards do not cover the matrix exactly")
    stray = sorted(p.name for p in edition.glob("scores-*.bin") if p.name not in listed)
    if stray:
        raise ShardError(f"unreferenced shards: {', '.join(stray)}")
    return manifest


def oversize(path, tracked=False, limit=HOST_LIMIT):
    """Files at or above the host's limit under `path`, among the tracked files when `tracked` is set."""
    path = Path(path)
    if tracked:
        listed = subprocess.run(["git", "-C", str(path), "ls-files", "-z", "--", "."],
                                capture_output=True, check=True).stdout.split(b"\0")
        files = [path / os.fsdecode(name) for name in listed if name]
    else:
        files = [p for p in path.rglob("*") if p.is_file()]
    return sorted((p for p in files if p.is_file() and p.stat().st_size >= limit), key=str)


def sizes(rows, width):
    raw = rows * width
    per = rows_per_shard(width)
    return {"rows": rows, "width": width, "raw_bytes": raw, "rows_per_shard": per,
            "shards": -(-rows // per), "largest_shard_bytes": min(rows, per) * width}


def selftest():
    with tempfile.TemporaryDirectory() as root:
        root = Path(root)
        words = [chr(0xAC00 + i) for i in range(23)]
        answers = [chr(0xB000 + i) for i in range(7)]
        table = root / TABLE
        table.write_bytes(gzip.compress(json.dumps(
            {"words": words, "answers": {a: {"nearest": [0]} for a in answers}}).encode(), mtime=0))
        matrix = bytes((r * 7 + c * 3) % 201 for r in range(len(words)) for c in range(len(answers)))
        rows = lambda: (matrix[r * 7:(r + 1) * 7] for r in range(len(words)))
        manifest = write_edition(root / "ed", "t", table, rows(), max_shard_bytes=7 * 5 + 1)
        assert [s["rows"] for s in manifest["shards"]] == [5, 5, 5, 5, 3], manifest["shards"]
        assert verify(root / "ed")["bytes"] == len(matrix)
        joined = b"".join((root / "ed" / s["path"]).read_bytes() for s in manifest["shards"])
        assert joined == matrix
        try:
            write_edition(root / "ed", "t", table, rows())
            raise AssertionError("an existing edition was replaced")
        except ShardError:
            pass
        shard = root / "ed" / "scores-0002.bin"
        data = shard.read_bytes()
        for broken in (data[:-1], data[:-1] + b"\xff", b""):
            shard.write_bytes(broken)
            try:
                verify(root / "ed")
                raise AssertionError("a damaged shard passed")
            except ShardError:
                pass
        shard.write_bytes(data)
        verify(root / "ed")
        (root / "ed" / MANIFEST).unlink()
        try:
            verify(root / "ed")
            raise AssertionError("an edition without a manifest passed")
        except ShardError:
            pass
        assert not list(root.glob(".ed.partial-*")), "a temporary edition was left behind"
    full = sizes(VOCABULARY_ROWS, ANSWER_COLUMNS)
    assert full["raw_bytes"] == 330_076_000 and full["largest_shard_bytes"] < SHARD_LIMIT, full
    print("selftest ok")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    p = sub.add_parser("shard")
    p.add_argument("--data", required=True, help="folder holding association.json.gz and scores.bin")
    p.add_argument("--out", required=True, help="new edition folder")
    p.add_argument("--edition", required=True)
    p = sub.add_parser("verify")
    p.add_argument("edition")
    p = sub.add_parser("check-sizes")
    p.add_argument("path")
    p.add_argument("--tracked", action="store_true", help="only files git tracks under path")
    p = sub.add_parser("size")
    p.add_argument("--rows", type=int, default=VOCABULARY_ROWS)
    p.add_argument("--width", type=int, default=ANSWER_COLUMNS)
    sub.add_parser("selftest")
    args = parser.parse_args(argv)
    try:
        if args.command == "shard":
            data = Path(args.data)
            width = len(read_table(data / TABLE)[1])
            manifest = write_edition(args.out, args.edition, data / TABLE, contiguous_rows(data / "scores.bin", width))
            print(f"{args.out}: {manifest['rows']} x {manifest['width']}, {len(manifest['shards'])} shards")
        elif args.command == "verify":
            manifest = verify(args.edition)
            print(f"{args.edition}: edition {manifest['edition']}, {manifest['rows']} x {manifest['width']}, "
                  f"{len(manifest['shards'])} shards ok")
        elif args.command == "check-sizes":
            big = oversize(args.path, args.tracked)
            for p in big:
                print(f"{p}: {p.stat().st_size} bytes", file=sys.stderr)
            return 1 if big else 0
        elif args.command == "size":
            print(json.dumps(sizes(args.rows, args.width), indent=1))
        else:
            selftest()
    except ShardError as error:
        print(f"error: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
