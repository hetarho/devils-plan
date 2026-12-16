import { closeSync, fstatSync, openSync, readFileSync, readSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import {
  LEGACY_WORD_EDITION,
  setWordData,
  wordDataFrom,
  type WordData,
  type WordTable,
} from '../src/games/word-compass.ts';

// The Node-side reader of the Hidden Word score data for tests, fixtures and the calibration harness (GAMES-16,
// ARCH-7). The engine reads no file; this hands it one edition at a time. The original edition is the contiguous
// `scores.bin` beside `association.json.gz`; any other edition is a folder `editions/<id>/` holding its own table, row
// shards and the manifest that apps/server/word-data/score_shards.py writes last. An edition that is not there is
// refused, never swapped for another. The live server has its own reader (apps/server/src/match/word-data.ts): the
// engine package cannot import the server, and the server cannot import calibration code.

/** The server's data folder, where both layouts live. */
export const WORD_DATA_DIR = fileURLToPath(
  new URL('../../../apps/server/word-data/', import.meta.url),
);
const MANIFEST_FORMAT = 'hidden-word-scores';
/** Bytes and cells per point of each manifest version: one-byte half points, or little-endian two-byte tenths. */
const CELLS = { 1: { bytes: 1, steps: 2 }, 2: { bytes: 2, steps: 10 } } as const;
const ROW_CACHE = 128;
const HASH_CHUNK = 1024 * 1024;

export interface LoadedWordEdition {
  edition: string;
  table: WordTable;
  data: WordData;
  /** Closes the shard files; the original edition holds its matrix in memory and has nothing to close. */
  close(): void;
}

export interface LoadWordEditionOptions {
  dir?: string;
  /** Hash every shard against its manifest digest (default true). */
  checksums?: boolean;
}

interface ShardEntry {
  first: number;
  rows: number;
  path: string;
  bytes: number;
  sha256: string;
}

const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

function readTable(path: string): { table: WordTable; bytes: Buffer } {
  const bytes = readFileSync(path);
  return { table: JSON.parse(gunzipSync(bytes).toString('utf8')) as WordTable, bytes };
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

function loadEditionFolder(edition: string, folder: string, checksums: boolean): LoadedWordEdition {
  let source: string;
  try {
    source = readFileSync(join(folder, 'scores.manifest.json'), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error(`Hidden Word score edition ${edition} is not available`, { cause: error });
    }
    throw error;
  }
  const manifest = JSON.parse(source) as {
    format?: unknown;
    version?: unknown;
    cell?: unknown;
    steps?: unknown;
    edition?: unknown;
    rows: number;
    width: number;
    bytes: number;
    vocabulary: string;
    answers: string;
    table: string;
    shards: ShardEntry[];
  };
  if (
    manifest.format !== MANIFEST_FORMAT ||
    (manifest.version !== 1 && manifest.version !== 2) ||
    (manifest.version === 2 && (manifest.cell !== 'u16le' || manifest.steps !== CELLS[2].steps))
  ) {
    throw new Error('Unknown Hidden Word manifest format, version or score cell');
  }
  const cell = CELLS[manifest.version];
  if (manifest.edition !== edition) {
    throw new Error(
      `Hidden Word edition folder holds ${String(manifest.edition)}, not the requested ${edition}`,
    );
  }
  const { table, bytes: tableBytes } = readTable(join(folder, 'association.json.gz'));
  const answerWords = Object.keys(table.answers);
  if (
    table.words.length !== manifest.rows ||
    answerWords.length !== manifest.width ||
    sha256(table.words.join('\n')) !== manifest.vocabulary ||
    sha256(answerWords.join('\n')) !== manifest.answers ||
    createHash('sha256').update(tableBytes).digest('hex') !== manifest.table
  ) {
    throw new Error(`Hidden Word table of edition ${edition} does not match its score manifest`);
  }
  const { width } = manifest;
  const rowBytes = width * cell.bytes;
  const files: number[] = [];
  const close = () => {
    for (const file of files.splice(0)) closeSync(file);
  };
  try {
    let next = 0;
    for (const shard of manifest.shards) {
      if (shard.first !== next || shard.bytes !== shard.rows * rowBytes) {
        throw new Error(`Hidden Word shard ${shard.path} does not continue the score matrix`);
      }
      next += shard.rows;
      const file = openSync(join(folder, shard.path), 'r');
      files.push(file);
      const size = fstatSync(file).size;
      if (size !== shard.bytes) {
        throw new Error(
          `Hidden Word shard ${shard.path} is ${String(size)} bytes, expected ${String(shard.bytes)}`,
        );
      }
      if (checksums && digestOf(file, size) !== shard.sha256) {
        throw new Error(`Hidden Word shard ${shard.path} does not match its checksum`);
      }
    }
    if (next !== manifest.rows) throw new Error('Hidden Word shards do not cover the score matrix');
  } catch (error) {
    close();
    throw error;
  }
  const cache = new Map<number, Buffer>();
  const data: WordData = {
    ...table,
    steps: cell.steps,
    byte(hint, column) {
      let row = cache.get(hint);
      if (!row) {
        const index = manifest.shards.findIndex(
          (shard) => hint >= shard.first && hint < shard.first + shard.rows,
        );
        const shard = manifest.shards[index];
        const file = files[index];
        if (!shard || file === undefined)
          throw new Error(`Hidden Word row ${String(hint)} is outside the score matrix`);
        row = Buffer.alloc(rowBytes);
        if (readSync(file, row, 0, rowBytes, (hint - shard.first) * rowBytes) !== rowBytes) {
          throw new Error('Incomplete Hidden Word score row');
        }
        const oldest = cache.keys().next();
        if (cache.size >= ROW_CACHE && !oldest.done) cache.delete(oldest.value);
        cache.set(hint, row);
      }
      if (cell.bytes === 1) return row[column] ?? 0;
      return column < width ? row.readUInt16LE(column * cell.bytes) : 0;
    },
  };
  return { edition, table, data, close };
}

/**
 * Reads one edition of the score data: the original contiguous matrix for `LEGACY_WORD_EDITION`, otherwise the
 * `editions/<id>/` folder. Throws when that edition is not there or does not fit its own table.
 */
export function readWordEdition(
  edition: string = LEGACY_WORD_EDITION,
  options: LoadWordEditionOptions = {},
): LoadedWordEdition {
  const dir = options.dir ?? WORD_DATA_DIR;
  if (edition !== LEGACY_WORD_EDITION) {
    if (!/^[\w.-]+$/.test(edition))
      throw new Error(`Hidden Word edition id ${edition} is not valid`);
    return loadEditionFolder(edition, join(dir, 'editions', edition), options.checksums ?? true);
  }
  const { table } = readTable(join(dir, 'association.json.gz'));
  const scores = readFileSync(join(dir, 'scores.bin'));
  const expected = table.words.length * Object.keys(table.answers).length;
  if (scores.length !== expected) {
    throw new Error(
      `Hidden Word score matrix is ${String(scores.length)} bytes, expected ${String(expected)}`,
    );
  }
  return { edition, table, data: wordDataFrom(table, scores), close: () => undefined };
}

const registered = new Map<string, LoadedWordEdition>();

/** Reads an edition once and hands it to the engine under its own id; a later call returns the same load. */
export function registerWordEdition(
  edition: string = LEGACY_WORD_EDITION,
  options: LoadWordEditionOptions = {},
): LoadedWordEdition {
  let loaded = registered.get(edition);
  if (!loaded) {
    loaded = readWordEdition(edition, options);
    setWordData(loaded.data, edition);
    registered.set(edition, loaded);
  }
  return loaded;
}
