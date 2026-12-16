"""Checkpointed build of a candidate score edition, kept apart from every released table.

`build.py --candidate-profile --work` supplies the scoring. This module decides what a run may reuse, keeps each batch
of finished columns and publishes only a complete table:

    <work>/<key>/identity.json                 what the key was made from
    <work>/<key>/batches/batch-NNNN.npz        score bytes, nearest hints and bot lists of one batch of answers
    <work>/<key>/scores/                       the assembled scores.bin and association.json.gz
    <work>/<key>/editions/expanded-2012-v3/    the edition written by score_shards.py
    <work>/<key>/output.manifest.json          written last: the output digests

The key is the digest of the identity: every input file, the vocabulary order, the answer order and the settings. A run
with any other input gets another key, so it starts from nothing. A slice (a few answers) writes `slice/` in place of
`scores/` and `editions/`, so it can never pass for an edition.
"""

import hashlib
import json
import os
import shutil
import tempfile
import zipfile
from pathlib import Path

import numpy as np

import score_shards

FORMAT = "hidden-word-candidate"
VERSION = 1
EDITION = "expanded-2012-v3"
# Answers per checkpoint: an interrupted run loses at most this many columns (about 0.3 s each).
BATCH_ANSWERS = 50
EXACT = 200  # 100% in half points
OUTPUT = "output.manifest.json"


class BuildError(SystemExit):
    pass


def check_work_folder(work, data_dir):
    """The resolved work folder. It may lie neither in the game's data folder nor inside any released table."""
    work = Path(work).resolve()
    if work.is_relative_to(Path(data_dir).resolve()):
        raise BuildError(f"{work} is inside the game's data folder; choose a work folder outside it")
    for folder in (work, *work.parents):
        if (folder / score_shards.MANIFEST).exists() or (folder / "scores.bin").exists():
            raise BuildError(f"{folder} holds a released table; a candidate is never written into one")
    return work


def write_atomic(path, data):
    """`path` either keeps what it held or holds all of `data`."""
    handle = tempfile.NamedTemporaryFile(dir=path.parent, prefix=f".{path.name}.", suffix=".partial", delete=False)
    try:
        with handle:
            handle.write(data) if isinstance(data, bytes) else data(handle)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(handle.name, path)
    except BaseException:
        Path(handle.name).unlink(missing_ok=True)
        raise


def encoded(value):
    return (json.dumps(value, ensure_ascii=False, indent=1, sort_keys=True) + "\n").encode()


def check_columns(matrix, words, names, rows):
    """Each column has one exact 100%, on the answer's own row, and only lower half points elsewhere."""
    if matrix.dtype != np.uint8 or matrix.shape != (len(words), len(names)):
        raise BuildError(f"score columns have shape {matrix.shape} and type {matrix.dtype}")
    for column, answer in enumerate(names):
        if np.flatnonzero(matrix[:, column] >= EXACT).tolist() != [rows[answer]] or matrix[rows[answer], column] != EXACT:
            raise BuildError(f"{answer}: the column needs exactly one 100%, on the answer's own row")


def load_batch(path, key, words, names, rows):
    """One finished batch, refused unless it is whole and was made under this key for these answers."""
    try:
        with np.load(path, allow_pickle=False) as data:
            meta = json.loads(data["meta"].tobytes())
            matrix = data["scores"]
        same = meta["key"] == key and meta["answers"] == names and set(meta["lookup"]) == set(names)
    except (OSError, ValueError, KeyError, zipfile.BadZipFile) as error:
        raise BuildError(f"{path} is damaged ({error}); delete it and rerun") from None
    if not same:
        raise BuildError(f"{path} belongs to another build; it cannot be reused")
    check_columns(matrix, words, names, rows)
    return meta["lookup"], matrix


def save_batch(path, key, names, lookup, matrix):
    meta = np.frombuffer(encoded({"key": key, "answers": names, "lookup": lookup}), np.uint8)
    write_atomic(path, lambda out: np.savez(out, scores=matrix, meta=meta))


def score_batches(folder, key, words, batches, load_scorer, max_batches=None):
    """Scores the batches that have no checkpoint yet and returns how many are still missing. The finished ones are
    checked first. `load_scorer()`, the slow read of the sources, is called only when there is something to score."""
    rows = {word: row for row, word in enumerate(words)}
    paths = [folder / "batches" / f"batch-{number:04d}.npz" for number in range(len(batches))]
    (folder / "batches").mkdir(exist_ok=True)
    pending = []
    for number, path in enumerate(paths):
        if path.exists():
            load_batch(path, key, words, batches[number], rows)
        else:
            pending.append(number)
    print(f"{len(batches) - len(pending)} of {len(batches)} batches already finished", flush=True)
    todo = pending if max_batches is None else pending[:max_batches]
    if todo:
        score = load_scorer()
        for number in todo:
            names = batches[number]
            lookup, matrix = score(names)
            check_columns(matrix, words, names, rows)
            save_batch(paths[number], key, names, lookup, matrix)
            print(f"Batch {number + 1} of {len(batches)} finished", flush=True)
    return len(pending) - len(todo)


def assemble(folder, key, words, batches):
    """The whole table in exact answer order. A missing or foreign batch stops it."""
    rows = {word: row for row, word in enumerate(words)}
    matrix = np.empty((len(words), sum(map(len, batches))), np.uint8)
    lookup, column = {}, 0
    for number, names in enumerate(batches):
        path = folder / "batches" / f"batch-{number:04d}.npz"
        if not path.is_file():
            raise BuildError(f"{path.name} is missing; rerun the build to score it")
        found, block = load_batch(path, key, words, names, rows)
        matrix[:, column:column + len(names)] = block
        lookup.update((answer, found[answer]) for answer in names)
        column += len(names)
    return lookup, matrix


def write_table(folder, words, lookup, matrix, write_lookup):
    """`folder` appears with both table files or not at all. An existing one must already hold the same bytes."""
    temp = Path(tempfile.mkdtemp(prefix=f".{folder.name}.partial-", dir=folder.parent))
    try:
        write_lookup(words, lookup, matrix, temp)
        if not folder.exists():
            temp.chmod(0o755)
            temp.rename(folder)
        else:
            for name in ("scores.bin", score_shards.TABLE):
                if score_shards.file_digest(folder / name) != score_shards.file_digest(temp / name):
                    raise BuildError(f"{folder / name} differs from the finished batches")
    finally:
        shutil.rmtree(temp, ignore_errors=True)


def export_edition(table, out):
    """Shards the assembled table into a new edition folder, or checks that the one there holds the same bytes."""
    width = len(score_shards.read_table(table / score_shards.TABLE)[1])
    try:
        if not out.exists():
            score_shards.write_edition(out, EDITION, table / score_shards.TABLE,
                                       score_shards.contiguous_rows(table / "scores.bin", width))
        manifest = score_shards.verify(out)
    except score_shards.ShardError as error:
        raise BuildError(str(error)) from None
    shards = hashlib.sha256()
    for shard in manifest["shards"]:
        shards.update((out / shard["path"]).read_bytes())
    if (manifest["edition"] != EDITION or shards.hexdigest() != score_shards.file_digest(table / "scores.bin")
            or manifest["table"] != score_shards.file_digest(table / score_shards.TABLE)):
        raise BuildError(f"{out} differs from the finished batches")
    return manifest


def build_candidate(work, data_dir, files, facts, words, answers, load_scorer, write_lookup, *, complete,
                    batch_answers=BATCH_ANSWERS, max_batches=None):
    """Builds or resumes one candidate under `work`.

    `files` maps a name to each input file and `facts` holds the other settings that can move a byte; both enter the
    key together with the vocabulary and answer order. `load_scorer()` returns `score(answers) -> (lookup, matrix)`.
    `write_lookup(words, lookup, matrix, folder)` writes the game's two table files. `complete` says that `answers` is
    the whole bank, which alone is exported as an edition. Returns the output manifest, or None while batches are left.
    """
    if batch_answers < 1 or (max_batches is not None and max_batches < 0):
        raise BuildError("a batch holds at least one answer, and the batch limit cannot be negative")
    work = check_work_folder(work, data_dir)
    identity = {
        "format": FORMAT, "version": VERSION, "edition": EDITION, "complete": complete, "batchAnswers": batch_answers,
        "vocabulary": score_shards.digest_words(words), "answers": score_shards.digest_words(answers), "facts": facts,
        "files": {name: score_shards.file_digest(path) for name, path in files.items()},
    }
    key = hashlib.sha256(encoded(identity)).hexdigest()
    folder = work / key[:16]
    folder.mkdir(parents=True, exist_ok=True)
    print(f"Candidate key {key[:16]} in {folder}", flush=True)
    write_atomic(folder / "identity.json", encoded(identity))

    batches = [list(answers[start:start + batch_answers]) for start in range(0, len(answers), batch_answers)]
    left = score_batches(folder, key, words, batches, load_scorer, max_batches)
    if left:
        print(f"{left} batches left; rerun the same command to resume", flush=True)
        return None
    lookup, matrix = assemble(folder, key, words, batches)
    table = folder / ("scores" if complete else "slice")
    write_table(table, words, lookup, matrix, write_lookup)
    result = {
        "format": FORMAT, "version": VERSION, "key": key, "complete": complete,
        "rows": len(words), "width": len(answers),
        "scores": score_shards.file_digest(table / "scores.bin"),
        "table": score_shards.file_digest(table / score_shards.TABLE),
    }
    if complete:
        (folder / "editions").mkdir(exist_ok=True)
        edition = export_edition(table, folder / "editions" / EDITION)
        result["edition"] = EDITION
        result["editionManifest"] = score_shards.file_digest(folder / "editions" / EDITION / score_shards.MANIFEST)
        result["shards"] = edition["shards"]
    write_atomic(folder / OUTPUT, encoded(result))
    print(f"Wrote {folder / OUTPUT}", flush=True)
    return result
