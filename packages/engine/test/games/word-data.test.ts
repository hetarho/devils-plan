/// <reference types="node" />
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
import { LEGACY_WORD_EDITION, type WordTable } from '../../src/games/word-compass.ts';
import { readWordEdition, WORD_DATA_DIR } from '../../calibration/word-data.ts';

// The calibration reader opens the original contiguous edition and a sharded one through the same
// `byte(hint, column)`, and refuses an edition that is not there (GAMES-16, ARCH-7).

const ROWS = 9;
const WIDTH = 4;
const words = Array.from({ length: ROWS }, (_, index) => String.fromCodePoint(0xac00 + index));
const table: WordTable = {
  words,
  answers: Object.fromEntries(words.slice(0, WIDTH).map((word) => [word, { nearest: [1, 2] }])),
};
const cell = (hint: number, column: number) => (hint * 31 + column * 7) % 251;
const matrix = Uint8Array.from({ length: ROWS * WIDTH }, (_, at) =>
  cell(Math.floor(at / WIDTH), at % WIDTH),
);
const sha = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');

const root = mkdtempSync(join(tmpdir(), 'word-data-'));
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

function write(dir: string, edition: string, cuts: number[]) {
  const folder = join(dir, 'editions', edition);
  mkdirSync(folder, { recursive: true });
  const tableBytes = gzipSync(JSON.stringify(table));
  writeFileSync(join(folder, 'association.json.gz'), tableBytes);
  let first = 0;
  const shards = cuts.map((rows, index) => {
    const bytes = matrix.slice(first * WIDTH, (first + rows) * WIDTH);
    const path = `scores-${String(index).padStart(4, '0')}.bin`;
    writeFileSync(join(folder, path), bytes);
    const entry = { first, rows, path, bytes: bytes.length, sha256: sha(bytes) };
    first += rows;
    return entry;
  });
  writeFileSync(
    join(folder, 'scores.manifest.json'),
    JSON.stringify({
      format: 'hidden-word-scores',
      version: 1,
      edition,
      rows: ROWS,
      width: WIDTH,
      bytes: ROWS * WIDTH,
      vocabulary: sha(words.join('\n')),
      answers: sha(Object.keys(table.answers).join('\n')),
      table: sha(tableBytes),
      shards,
    }),
  );
  return folder;
}

describe('word score edition reader', () => {
  it('reads the original contiguous edition from the server data folder', () => {
    const loaded = readWordEdition(LEGACY_WORD_EDITION);
    expect(loaded.edition).toBe(LEGACY_WORD_EDITION);
    expect(loaded.data.words).toHaveLength(loaded.table.words.length);
    expect(loaded.data.byte(0, 0)).toBeGreaterThanOrEqual(0);
    expect(WORD_DATA_DIR.endsWith('apps/server/word-data/')).toBe(true);
  });

  it('reads every cell of uneven shards, first and last rows and the shard boundaries included', () => {
    write(root, 'trial', [1, 3, 4, 1]);
    const loaded = readWordEdition('trial', { dir: root });
    try {
      for (let hint = 0; hint < ROWS; hint++) {
        for (let column = 0; column < WIDTH; column++) {
          expect(loaded.data.byte(hint, column)).toBe(cell(hint, column));
        }
      }
      expect(() => loaded.data.byte(ROWS, 0)).toThrow(/outside/);
    } finally {
      loaded.close();
    }
  });

  it('reads the two-byte tenths of a version-2 edition and refuses an unknown cell', () => {
    const folder = write(root, 'tenths', [4, 5]);
    const tenths = (hint: number, column: number) => 700 + hint * 31 + column * 7;
    const path = join(folder, 'scores.manifest.json');
    const manifest = JSON.parse(readFileSync(path, 'utf8')) as {
      shards: { first: number; rows: number; path: string; bytes: number; sha256: string }[];
    };
    for (const shard of manifest.shards) {
      const bytes = Buffer.alloc(shard.rows * WIDTH * 2);
      for (let at = 0; at < shard.rows * WIDTH; at += 1)
        bytes.writeUInt16LE(tenths(shard.first + Math.floor(at / WIDTH), at % WIDTH), at * 2);
      writeFileSync(join(folder, shard.path), bytes);
      Object.assign(shard, { bytes: bytes.length, sha256: sha(bytes) });
    }
    const save = (extra: object) => {
      writeFileSync(path, JSON.stringify({ ...manifest, version: 2, steps: 10, ...extra }));
    };
    save({ cell: 'u16le' });
    const loaded = readWordEdition('tenths', { dir: root });
    try {
      expect(loaded.data.steps).toBe(10);
      for (let hint = 0; hint < ROWS; hint++)
        for (let column = 0; column < WIDTH; column++)
          expect(loaded.data.byte(hint, column)).toBe(tenths(hint, column));
    } finally {
      loaded.close();
    }
    save({ cell: 'u16be' });
    expect(() => readWordEdition('tenths', { dir: root })).toThrow(/score cell/);
  });

  it('refuses an edition that is not there and one whose folder holds another', () => {
    expect(() => readWordEdition('nothing', { dir: root })).toThrow(/not available/);
    expect(() => readWordEdition('../trial', { dir: root })).toThrow(/not valid/);
    write(root, 'mislabeled', [9]);
    const folder = join(root, 'editions', 'mislabeled');
    const other = join(root, 'editions', 'renamed');
    mkdirSync(other);
    for (const name of ['association.json.gz', 'scores.manifest.json', 'scores-0000.bin']) {
      writeFileSync(join(other, name), readFileSync(join(folder, name)));
    }
    expect(() => readWordEdition('renamed', { dir: root })).toThrow(
      /mislabeled, not the requested renamed/,
    );
  });

  it('hands on the optional table fields and refuses a table changed after its manifest', () => {
    const folder = write(root, 'spaced', [4, 5]);
    const path = join(folder, 'scores.manifest.json');
    const manifest = JSON.parse(readFileSync(path, 'utf8')) as object;
    const extra = { spaced: { [words[8] ?? '']: ['가 나'] }, added: { first: 7, everyday: 1 } };
    const bytes = gzipSync(JSON.stringify({ ...table, ...extra }));
    writeFileSync(join(folder, 'association.json.gz'), bytes);
    expect(() => readWordEdition('spaced', { dir: root })).toThrow(/does not match its score/);
    writeFileSync(path, JSON.stringify({ ...manifest, table: sha(bytes) }));
    const loaded = readWordEdition('spaced', { dir: root });
    expect(loaded.data).toMatchObject(extra);
    loaded.close();
  });

  it('rejects a truncated shard and a changed one', () => {
    const folder = write(root, 'short', [4, 5]);
    truncateSync(join(folder, 'scores-0001.bin'), 3);
    expect(() => readWordEdition('short', { dir: root })).toThrow(/is 3 bytes/);
    const changed = write(root, 'changed', [4, 5]);
    writeFileSync(join(changed, 'scores-0000.bin'), new Uint8Array(4 * WIDTH));
    expect(() => readWordEdition('changed', { dir: root })).toThrow(/checksum/);
  });
});
