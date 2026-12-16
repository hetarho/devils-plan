import {
  closeSync,
  existsSync,
  fstatSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { LEGACY_WORD_EDITION, type WordData, type WordTable } from '@archive/engine';

// The Hidden Word association data (GAMES-16), read here at the server boundary and handed to the engine
// (ARCH-7). The gzip table is parsed once; the score matrix stays on disk, one cell per vocabulary word
// and answer, and a row is fetched when a hint asks for it. The matrix is either the original contiguous
// `scores.bin` or an edition of row-range shards ending in `scores.manifest.json` (word-data/score_shards.py
// writes it), in one-byte half points or two-byte tenths; all answer `byte(hint, column)` with the raw cell.

export const ASSOCIATION_FILE = 'association.json.gz';
export const SCORES_FILE = 'scores.bin';
export const MANIFEST_FILE = 'scores.manifest.json';
/** Score rows kept in memory; a hint finds its row by vocabulary index modulo this, as the legacy reader. */
export const ROW_CACHE = 128;
/** A shard is strictly smaller than this, far from the repository host's 100 MiB file limit. */
export const SHARD_LIMIT = 64 * 1024 * 1024;

const MANIFEST_FORMAT = 'hidden-word-scores';
/** The score cells of each manifest version: version 1 half points, version 2 little-endian tenths of a point. */
const CELLS = {
  1: { bytes: 1, steps: 2 },
  2: { bytes: 2, steps: 10, name: 'u16le' },
} as const;
type Cell = (typeof CELLS)[keyof typeof CELLS];
const HASH_CHUNK = 1024 * 1024;

export interface WordDataReader {
  data: WordData;
  /** The manifest's edition id, or null for the original contiguous matrix. */
  edition: string | null;
  close(): void;
}

export interface OpenWordDataOptions {
  /** Hash every shard against its manifest digest while opening (default true; one pass, a 1 MiB buffer). */
  checksums?: boolean;
}

interface Shard {
  first: number;
  rows: number;
  path: string;
  bytes: number;
  sha256: string;
}

interface Manifest {
  edition: string;
  cell: Cell;
  rows: number;
  width: number;
  bytes: number;
  vocabulary: string;
  answers: string;
  table: string;
  shards: Shard[];
}

interface Segment {
  first: number;
  rows: number;
  file: number;
}

const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function integer(value: unknown, name: string, min: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min) {
    throw new Error(`Hidden Word manifest ${name} is not an integer of at least ${String(min)}`);
  }
  return value;
}

function text(value: unknown, name: string): string {
  if (typeof value !== 'string' || value === '') {
    throw new Error(`Hidden Word manifest ${name} is not text`);
  }
  return value;
}

function cellOf(raw: Record<string, unknown>): Cell {
  if (raw.version === 1) return CELLS[1];
  if (raw.version !== 2) throw new Error('Unknown Hidden Word manifest format or version');
  if (raw.cell !== CELLS[2].name || raw.steps !== CELLS[2].steps) {
    throw new Error('Unknown Hidden Word manifest score cell');
  }
  return CELLS[2];
}

function parseManifest(source: string): Manifest {
  const raw: unknown = JSON.parse(source);
  if (!isRecord(raw) || raw.format !== MANIFEST_FORMAT) {
    throw new Error('Unknown Hidden Word manifest format or version');
  }
  const cell = cellOf(raw);
  if (!Array.isArray(raw.shards) || raw.shards.length === 0) {
    throw new Error('Hidden Word manifest lists no shards');
  }
  const shards = (raw.shards as unknown[]).map((entry, index): Shard => {
    if (!isRecord(entry)) throw new Error(`Hidden Word manifest shard ${String(index)} is invalid`);
    const path = text(entry.path, 'shard path');
    if (path !== path.replace(/[\\/]/g, '') || path === '.' || path === '..') {
      throw new Error(`Hidden Word manifest shard path ${path} leaves the edition folder`);
    }
    return {
      first: integer(entry.first, 'shard first', 0),
      rows: integer(entry.rows, 'shard rows', 1),
      path,
      bytes: integer(entry.bytes, 'shard bytes', 1),
      sha256: text(entry.sha256, 'shard sha256'),
    };
  });
  return {
    edition: text(raw.edition, 'edition'),
    cell,
    rows: integer(raw.rows, 'rows', 1),
    width: integer(raw.width, 'width', 1),
    bytes: integer(raw.bytes, 'bytes', 1),
    vocabulary: text(raw.vocabulary, 'vocabulary'),
    answers: text(raw.answers, 'answers'),
    table: text(raw.table, 'table'),
    shards,
  };
}

/** The manifest's claims against the word table: sizes, column order and the shards' coverage of the rows. */
function checkManifest(manifest: Manifest, table: WordTable, tableDigest: string): void {
  const answerWords = Object.keys(table.answers);
  const { width, rows } = manifest;
  const rowBytes = width * manifest.cell.bytes;
  if (table.words.length !== rows || answerWords.length !== width) {
    throw new Error(
      `Hidden Word table is ${String(table.words.length)} words × ${String(answerWords.length)} answers, manifest ${String(rows)} × ${String(width)}`,
    );
  }
  if (sha256(table.words.join('\n')) !== manifest.vocabulary) {
    throw new Error('Hidden Word vocabulary order differs from its score manifest');
  }
  if (sha256(answerWords.join('\n')) !== manifest.answers) {
    throw new Error('Hidden Word answer column order differs from its score manifest');
  }
  if (tableDigest !== manifest.table) {
    throw new Error('Hidden Word table is not the one its score manifest was made for');
  }
  let next = 0;
  for (const shard of manifest.shards) {
    if (shard.first !== next) {
      throw new Error(
        `Hidden Word shard ${shard.path} starts at row ${String(shard.first)}, expected ${String(next)}`,
      );
    }
    if (shard.bytes !== shard.rows * rowBytes || shard.bytes >= SHARD_LIMIT) {
      throw new Error(
        `Hidden Word shard ${shard.path} declares ${String(shard.bytes)} bytes for ${String(shard.rows)} rows`,
      );
    }
    next += shard.rows;
  }
  if (next !== rows || manifest.bytes !== rows * rowBytes) {
    throw new Error('Hidden Word shards do not cover the score matrix exactly');
  }
}

function digestOf(file: number, bytes: number): string {
  const hash = createHash('sha256');
  const chunk = Buffer.alloc(Math.min(HASH_CHUNK, bytes));
  for (let position = 0; position < bytes;) {
    const length = Math.min(chunk.length, bytes - position);
    if (readSync(file, chunk, 0, length, position) !== length) {
      throw new Error('Incomplete Hidden Word shard while checking its checksum');
    }
    hash.update(chunk.subarray(0, length));
    position += length;
  }
  return hash.digest('hex');
}

/**
 * Opens `<dir>/association.json.gz` with either `<dir>/scores.manifest.json` and its shards or the contiguous
 * `<dir>/scores.bin`. Throws, with every file it opened closed again, when the matrix does not fit the table:
 * wrong size, a missing, truncated or foreign shard, or a different vocabulary or column order.
 */
export function openWordData(dir: string, options: OpenWordDataOptions = {}): WordDataReader {
  const tableBytes = readFileSync(join(dir, ASSOCIATION_FILE));
  const table = JSON.parse(gunzipSync(tableBytes).toString('utf8')) as WordTable;
  const width = Object.keys(table.answers).length;
  const files: number[] = [];
  const segments: Segment[] = [];
  let edition: string | null = null;
  let cell: Cell = CELLS[1];
  try {
    let manifestSource: string | undefined;
    try {
      manifestSource = readFileSync(join(dir, MANIFEST_FILE), 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    if (manifestSource === undefined) {
      const file = openSync(join(dir, SCORES_FILE), 'r');
      files.push(file);
      const expected = table.words.length * width;
      const size = fstatSync(file).size;
      if (size !== expected) {
        throw new Error(
          `Hidden Word score matrix is ${String(size)} bytes, expected ${String(expected)} (${String(table.words.length)} words × ${String(width)} answers)`,
        );
      }
      segments.push({ first: 0, rows: table.words.length, file });
    } else {
      const manifest = parseManifest(manifestSource);
      checkManifest(manifest, table, createHash('sha256').update(tableBytes).digest('hex'));
      edition = manifest.edition;
      cell = manifest.cell;
      for (const shard of manifest.shards) {
        const file = openSync(join(dir, shard.path), 'r');
        files.push(file);
        const size = fstatSync(file).size;
        if (size !== shard.bytes) {
          throw new Error(
            `Hidden Word shard ${shard.path} is ${String(size)} bytes, expected ${String(shard.bytes)}`,
          );
        }
        if ((options.checksums ?? true) && digestOf(file, size) !== shard.sha256) {
          throw new Error(`Hidden Word shard ${shard.path} does not match its checksum`);
        }
        segments.push({ first: shard.first, rows: shard.rows, file });
      }
    }
  } catch (error) {
    for (const file of files) closeSync(file);
    throw error;
  }

  const segmentOf = (hint: number): Segment | undefined => {
    let low = 0;
    let high = segments.length - 1;
    while (low <= high) {
      const middle = (low + high) >> 1;
      const segment = segments[middle];
      if (!segment) return undefined;
      if (hint < segment.first) high = middle - 1;
      else if (hint >= segment.first + segment.rows) low = middle + 1;
      else return segment;
    }
    return undefined;
  };

  const rowBytes = width * cell.bytes;
  const rows = Array.from({ length: ROW_CACHE }, () => ({
    index: -1,
    scores: Buffer.alloc(rowBytes),
  }));
  let open = true;
  const data: WordData = {
    ...table,
    steps: cell.steps,
    byte(hint, column) {
      if (!open) throw new Error('Hidden Word score file is closed');
      const row = rows[hint % ROW_CACHE];
      if (!row) return 0;
      if (row.index !== hint) {
        const segment = segmentOf(hint);
        if (!segment)
          throw new Error(`Hidden Word row ${String(hint)} is outside the score matrix`);
        // A failed read leaves the slot empty rather than half one row and half another.
        row.index = -1;
        if (
          readSync(segment.file, row.scores, 0, rowBytes, (hint - segment.first) * rowBytes) !==
          rowBytes
        ) {
          throw new Error('Incomplete Hidden Word score row');
        }
        row.index = hint;
      }
      if (cell.bytes === 1) return row.scores[column] ?? 0;
      return column < width ? row.scores.readUInt16LE(column * cell.bytes) : 0;
    },
  };
  return {
    data,
    edition,
    close() {
      if (!open) return;
      open = false;
      for (const file of files) closeSync(file);
    },
  };
}

export const EDITIONS_DIR = 'editions';

export interface WordEditions {
  /** Every loaded edition's data by id: the original under `LEGACY_WORD_EDITION`, then each folder of `editions/`. */
  editions: Map<string, WordData>;
  close(): void;
}

/**
 * Opens the original edition in `dir` and every complete edition folder in `dir/editions/<id>/`, all side by side,
 * each with its own table and bounded row cache. A folder without a manifest is an unfinished write and is ignored;
 * one whose manifest names another edition than its folder fails the boot with every file closed. A match pins the
 * edition it was dealt with (ARCH-7), so nothing here is "the" current edition.
 */
export function openWordEditions(dir: string, options: OpenWordDataOptions = {}): WordEditions {
  const readers: WordDataReader[] = [];
  const editions = new Map<string, WordData>();
  const close = () => {
    for (const reader of readers.splice(0)) reader.close();
  };
  try {
    const original = openWordData(dir, options);
    readers.push(original);
    editions.set(original.edition ?? LEGACY_WORD_EDITION, original.data);
    const root = join(dir, EDITIONS_DIR);
    const folders = existsSync(root)
      ? readdirSync(root, { withFileTypes: true })
          .filter(
            (entry) => entry.isDirectory() && existsSync(join(root, entry.name, MANIFEST_FILE)),
          )
          .map((entry) => entry.name)
          .sort()
      : [];
    for (const folder of folders) {
      const reader = openWordData(join(root, folder), options);
      readers.push(reader);
      if (reader.edition !== folder || editions.has(folder)) {
        throw new Error(
          `Hidden Word edition folder ${folder} holds edition ${String(reader.edition)}`,
        );
      }
      editions.set(folder, reader.data);
    }
  } catch (error) {
    close();
    throw error;
  }
  return { editions, close };
}
