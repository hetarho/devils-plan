import { closeSync, fstatSync, openSync, readFileSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import type { WordData, WordTable } from '@archive/engine';

// The Hidden Word association data (GAMES-16), read here at the server boundary and handed to the engine
// (ARCH-7). The gzip table is parsed once; the score matrix stays on disk, one byte per vocabulary word
// and answer, and a row is fetched when a hint asks for it.

export const ASSOCIATION_FILE = 'association.json.gz';
export const SCORES_FILE = 'scores.bin';
/** Score rows kept in memory; a hint finds its row by vocabulary index modulo this, as the legacy reader. */
export const ROW_CACHE = 128;

export interface WordDataReader {
  data: WordData;
  close(): void;
}

/** Opens `<dir>/association.json.gz` and `<dir>/scores.bin`; throws when the matrix does not fit the table. */
export function openWordData(dir: string): WordDataReader {
  const table = JSON.parse(
    gunzipSync(readFileSync(join(dir, ASSOCIATION_FILE))).toString('utf8'),
  ) as WordTable;
  const width = Object.keys(table.answers).length;
  const file = openSync(join(dir, SCORES_FILE), 'r');
  try {
    const expected = table.words.length * width;
    const size = fstatSync(file).size;
    if (size !== expected) {
      throw new Error(
        `Hidden Word score matrix is ${String(size)} bytes, expected ${String(expected)} (${String(table.words.length)} words × ${String(width)} answers)`,
      );
    }
  } catch (error) {
    closeSync(file);
    throw error;
  }

  const rows = Array.from({ length: ROW_CACHE }, () => ({
    index: -1,
    scores: Buffer.alloc(width),
  }));
  let open = true;
  const data: WordData = {
    ...table,
    byte(hint, column) {
      if (!open) throw new Error('Hidden Word score file is closed');
      const row = rows[hint % ROW_CACHE];
      if (!row) return 0;
      if (row.index !== hint) {
        if (readSync(file, row.scores, 0, width, hint * width) !== width) {
          throw new Error('Incomplete Hidden Word score row');
        }
        row.index = hint;
      }
      return row.scores[column] ?? 0;
    },
  };
  return {
    data,
    close() {
      if (!open) return;
      open = false;
      closeSync(file);
    },
  };
}
