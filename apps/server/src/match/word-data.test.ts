import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import {
  CURRENT_WORD_EDITION,
  isRejection,
  LEGACY_WORD_EDITION,
  loadEngine,
  setWordData,
} from '@archive/engine';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ASSOCIATION_FILE,
  MANIFEST_FILE,
  ROW_CACHE,
  SCORES_FILE,
  openWordData,
  openWordEditions,
} from './word-data.ts';

// A small fixture: 36 answers (the engine deals six envelopes of five), 200 vocabulary words, so the row
// cache of 128 is outgrown. The score of hint h against answer c is (h * 7 + c * 3) % 201 half points.
const ANSWERS = 36;
const VOCABULARY = 200;
const words = Array.from({ length: VOCABULARY }, (_, index) =>
  String.fromCodePoint(0xac00 + index),
);
const answerWords = words.slice(0, ANSWERS);
const score = (hint: number, column: number): number => (hint * 7 + column * 3) % 201;

const dirs: string[] = [];
const sha = (bytes: Buffer | string): string => createHash('sha256').update(bytes).digest('hex');
const tableBytes = (vocabulary: readonly string[] = words): Buffer =>
  gzipSync(
    JSON.stringify({
      words: vocabulary,
      answers: Object.fromEntries(answerWords.map((word) => [word, { nearest: [0, 1, 2] }])),
    }),
  );
const matrixOf = (salt = 0): Buffer => {
  const scores = Buffer.alloc(VOCABULARY * ANSWERS);
  for (let hint = 0; hint < VOCABULARY; hint += 1) {
    for (let column = 0; column < ANSWERS; column += 1) {
      scores[hint * ANSWERS + column] = (score(hint, column) + salt) % 201;
    }
  }
  return scores;
};
// The same table in two-byte tenths (manifest version 2): five tenths to each half point, and in the row of hint 150
// the literal cells score_shards.py's selftest packs. 94.9, 95.0 and 95.1 sit around the guessing threshold.
const EDGE_ROW = 150;
const EDGE = [949, 950, 951, 1000];
const EDGE_BYTES = Buffer.from('b503b603b703e803', 'hex');
const tenth = (hint: number, column: number, salt = 0): number =>
  (hint === EDGE_ROW ? EDGE[column] : undefined) ?? ((score(hint, column) + salt) % 201) * 5;
const tenthsMatrix = (salt = 0): Buffer => {
  const scores = Buffer.alloc(VOCABULARY * ANSWERS * 2);
  for (let hint = 0; hint < VOCABULARY; hint += 1) {
    for (let column = 0; column < ANSWERS; column += 1) {
      scores.writeUInt16LE(tenth(hint, column, salt), (hint * ANSWERS + column) * 2);
    }
  }
  EDGE_BYTES.copy(scores, EDGE_ROW * ANSWERS * 2);
  return scores;
};
const LAYOUTS = {
  halves: { version: 1, cellBytes: 1, fields: {}, matrix: matrixOf },
  tenths: {
    version: 2,
    cellBytes: 2,
    fields: { cell: 'u16le', steps: 10 },
    matrix: tenthsMatrix,
  },
};
type Layout = keyof typeof LAYOUTS;
const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'word-data-'));
  dirs.push(dir);
  return dir;
};

function fixture(matrix?: Buffer): string {
  const dir = tempDir();
  writeFileSync(join(dir, ASSOCIATION_FILE), tableBytes());
  writeFileSync(join(dir, SCORES_FILE), matrix ?? matrixOf());
  return dir;
}

/** An edition as score_shards.py writes it: uneven row-range shards, the manifest written last. */
function sharded(rowCounts: number[], edition = 'e1', salt = 0, layout: Layout = 'halves'): string {
  const { version, cellBytes, fields } = LAYOUTS[layout];
  const rowBytes = ANSWERS * cellBytes;
  const dir = tempDir();
  const table = tableBytes();
  const matrix = LAYOUTS[layout].matrix(salt);
  writeFileSync(join(dir, ASSOCIATION_FILE), table);
  let first = 0;
  const shards = rowCounts.map((rows, index) => {
    const bytes = matrix.subarray(first * rowBytes, (first + rows) * rowBytes);
    const path = `scores-${String(index).padStart(4, '0')}.bin`;
    writeFileSync(join(dir, path), bytes);
    const entry = { first, rows, path, bytes: bytes.length, sha256: sha(bytes) };
    first += rows;
    return entry;
  });
  const manifest = {
    format: 'hidden-word-scores',
    version,
    ...fields,
    edition,
    rows: VOCABULARY,
    width: ANSWERS,
    bytes: VOCABULARY * rowBytes,
    vocabulary: sha(words.join('\n')),
    answers: sha(answerWords.join('\n')),
    table: sha(table),
    shards,
  };
  writeFileSync(join(dir, MANIFEST_FILE), JSON.stringify(manifest));
  return dir;
}

const openFiles = (): number =>
  existsSync('/proc/self/fd') ? readdirSync('/proc/self/fd').length : 0;

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('openWordData', () => {
  it('reads score rows on demand, past the size of its row cache', () => {
    expect(VOCABULARY).toBeGreaterThan(ROW_CACHE);
    const reader = openWordData(fixture());
    for (const hint of [0, 5, 127, 128, 199, 5, 0]) {
      for (const column of [0, 17, ANSWERS - 1]) {
        expect(reader.data.byte(hint, column)).toBe(score(hint, column));
      }
    }
    reader.close();
  });

  it('refuses a matrix that does not fit the table and a read after close', () => {
    expect(() => openWordData(fixture(Buffer.alloc(VOCABULARY * ANSWERS - 1)))).toThrow(
      /score matrix is 7199 bytes, expected 7200/,
    );
    const reader = openWordData(fixture());
    reader.close();
    reader.close();
    expect(() => reader.data.byte(0, 0)).toThrow(/closed/);
  });
});

const UNEVEN = [1, 127, 3, 64, 5]; // rows 0, 128 and 199 sit at or beside shard boundaries
const PYTHON = fileURLToPath(new URL('../../word-data/score_shards.py', import.meta.url));

describe('openWordData over a sharded edition', () => {
  it('reads every cell as the contiguous matrix does, through eviction and shard boundaries', () => {
    expect(UNEVEN.reduce((sum, rows) => sum + rows, 0)).toBe(VOCABULARY);
    const legacy = openWordData(fixture());
    const edition = openWordData(sharded(UNEVEN));
    expect(legacy.edition).toBeNull();
    expect(edition.edition).toBe('e1');
    expect(edition.data.words).toEqual(legacy.data.words);
    // forward, then backward, so the 128-row cache evicts and refills across every boundary
    const order = [...Array.from({ length: VOCABULARY }, (_, hint) => hint)];
    for (const hint of [...order, ...order.reverse(), 0, VOCABULARY - 1]) {
      for (let column = 0; column < ANSWERS; column += 1) {
        const expected = score(hint, column);
        expect(legacy.data.byte(hint, column)).toBe(expected);
        expect(edition.data.byte(hint, column)).toBe(expected);
      }
    }
    expect(() => edition.data.byte(VOCABULARY, 0)).toThrow(/outside the score matrix/);
    edition.close();
    legacy.close();
    expect(() => edition.data.byte(0, 0)).toThrow(/closed/);
  });

  it('does not hold the matrix in memory: only the row cache is resident', () => {
    const edition = openWordData(sharded([200]));
    for (let hint = 0; hint < VOCABULARY; hint += 1) edition.data.byte(hint, 0);
    // a second pass still answers from fresh reads, and the data object keeps no matrix
    expect(Object.keys(edition.data).sort()).toEqual(['answers', 'byte', 'steps', 'words']);
    edition.close();
  });

  it('reads two-byte tenths through eviction and shard boundaries', () => {
    const edition = openWordData(sharded(UNEVEN, 'e1', 0, 'tenths'));
    expect(edition.data.steps).toBe(10);
    const order = Array.from({ length: VOCABULARY }, (_, hint) => hint);
    for (const hint of [...order, ...order.reverse(), 0, VOCABULARY - 1]) {
      for (let column = 0; column < ANSWERS; column += 1) {
        expect(edition.data.byte(hint, column)).toBe(tenth(hint, column));
      }
    }
    expect(EDGE.map((_, column) => edition.data.byte(EDGE_ROW, column))).toEqual(EDGE);
    expect(edition.data.byte(0, ANSWERS)).toBe(0); // past the last column, as in the one-byte layout
    expect(() => edition.data.byte(VOCABULARY, 0)).toThrow(/outside the score matrix/);
    edition.close();
    expect(() => edition.data.byte(0, 0)).toThrow(/closed/);
  });

  const editManifest = (dir: string, edit: (manifest: Record<string, unknown>) => void): void => {
    const path = join(dir, MANIFEST_FILE);
    const manifest = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
    edit(manifest);
    writeFileSync(path, JSON.stringify(manifest));
  };
  const rejected: [string, (dir: string, layout: Layout) => void, RegExp][] = [
    [
      'a truncated shard',
      (dir) => {
        truncateSync(join(dir, 'scores-0003.bin'), 100);
      },
      /is 100 bytes/,
    ],
    [
      'a missing shard',
      (dir) => {
        rmSync(join(dir, 'scores-0002.bin'));
      },
      /ENOENT/,
    ],
    [
      'a shard of another edition',
      (dir, layout) => {
        const other = sharded(UNEVEN, 'e2', 5, layout);
        writeFileSync(join(dir, 'scores-0003.bin'), readFileSync(join(other, 'scores-0003.bin')));
      },
      /scores-0003.bin does not match its checksum/,
    ],
    [
      'a manifest of another edition',
      (dir, layout) => {
        const other = sharded(UNEVEN, 'e2', 5, layout);
        writeFileSync(join(dir, MANIFEST_FILE), readFileSync(join(other, MANIFEST_FILE)));
      },
      /does not match its checksum/,
    ],
    [
      'a table with another vocabulary order',
      (dir) => {
        const swapped = [...words];
        [swapped[3], swapped[4]] = [swapped[4] ?? '', swapped[3] ?? ''];
        writeFileSync(join(dir, ASSOCIATION_FILE), tableBytes(swapped));
      },
      /vocabulary order differs/,
    ],
    [
      'a shard path that leaves the folder',
      (dir) => {
        const manifest = JSON.parse(readFileSync(join(dir, MANIFEST_FILE), 'utf8')) as {
          shards: { path: string }[];
        };
        (manifest.shards[0] as { path: string }).path = '../scores-0000.bin';
        writeFileSync(join(dir, MANIFEST_FILE), JSON.stringify(manifest));
      },
      /leaves the edition folder/,
    ],
    [
      'a gap between shards',
      (dir) => {
        const manifest = JSON.parse(readFileSync(join(dir, MANIFEST_FILE), 'utf8')) as {
          shards: { first: number }[];
        };
        (manifest.shards[2] as { first: number }).first += 1;
        writeFileSync(join(dir, MANIFEST_FILE), JSON.stringify(manifest));
      },
      /starts at row/,
    ],
    [
      'a shard one byte short of its rows',
      (dir) => {
        const shard = join(dir, 'scores-0004.bin');
        truncateSync(shard, readFileSync(shard).length - 1);
      },
      /scores-0004.bin is \d+ bytes, expected/,
    ],
    [
      'reordered shards',
      (dir) => {
        editManifest(dir, (manifest) => (manifest.shards as unknown[]).reverse());
      },
      /starts at row/,
    ],
    [
      'an unknown manifest version',
      (dir) => {
        editManifest(dir, (manifest) => (manifest.version = 3));
      },
      /Unknown Hidden Word manifest format or version/,
    ],
    [
      'an unknown score cell',
      (dir) => {
        editManifest(dir, (manifest) =>
          Object.assign(manifest, { version: 2, cell: 'u16be', steps: 10 }),
        );
      },
      /Unknown Hidden Word manifest score cell/,
    ],
    [
      'the other layout over the same bytes',
      (dir, layout) => {
        const other = LAYOUTS[layout === 'halves' ? 'tenths' : 'halves'];
        editManifest(dir, (manifest) =>
          Object.assign(manifest, { version: other.version, ...other.fields }),
        );
      },
      /declares \d+ bytes for 1 rows/,
    ],
  ];
  describe.each(Object.keys(LAYOUTS) as Layout[])('in %s', (layout) => {
    it.each(rejected)('rejects %s and closes every handle', (_name, damage, message) => {
      const dir = sharded(UNEVEN, 'e1', 0, layout);
      damage(dir, layout);
      const before = openFiles();
      expect(() => openWordData(dir)).toThrow(message);
      expect(openFiles()).toBe(before);
    });
  });

  it('skips checksums only on request, but still checks sizes', () => {
    const dir = sharded(UNEVEN);
    const shard = join(dir, 'scores-0001.bin');
    const bytes = readFileSync(shard);
    bytes[0] = (bytes[0] ?? 0) ^ 0xff;
    writeFileSync(shard, bytes);
    expect(() => openWordData(dir)).toThrow(/checksum/);
    const reader = openWordData(dir, { checksums: false });
    reader.close();
    truncateSync(shard, 5);
    expect(() => openWordData(dir, { checksums: false })).toThrow(/is 5 bytes/);
  });

  it('survives a failed read: nothing stale is served, and the row reads again once the file is whole', () => {
    const dir = sharded(UNEVEN);
    const reader = openWordData(dir);
    const shard = join(dir, 'scores-0002.bin'); // rows 128 to 130
    const whole = readFileSync(shard);
    expect(reader.data.byte(1, 4)).toBe(score(1, 4)); // hint 1 fills cache slot 1
    truncateSync(shard, 0);
    // hint 129 shares cache slot 1 with hint 1 and cannot be read
    expect(() => reader.data.byte(129, 4)).toThrow(/Incomplete/);
    writeFileSync(shard, whole);
    expect(reader.data.byte(129, 4)).toBe(score(129, 4));
    expect(reader.data.byte(1, 4)).toBe(score(1, 4));
    reader.close();
  });

  it.skipIf(spawnSync('python3', ['-I', '-c', '1']).status !== 0)(
    'reads an edition score_shards.py wrote from the contiguous matrix',
    () => {
      const source = fixture();
      const out = join(tempDir(), 'edition');
      const run = spawnSync(
        'python3',
        ['-I', PYTHON, 'shard', '--data', source, '--out', out, '--edition', 'py1'],
        { encoding: 'utf8' },
      );
      expect(run.stderr).toBe('');
      expect(run.status).toBe(0);
      expect(spawnSync('python3', ['-I', PYTHON, 'verify', out]).status).toBe(0);
      const reader = openWordData(out);
      expect(reader.edition).toBe('py1');
      for (const hint of [0, 127, 128, 199]) {
        for (let column = 0; column < ANSWERS; column += 1) {
          expect(reader.data.byte(hint, column)).toBe(score(hint, column));
        }
      }
      reader.close();
      renameSync(out, `${out}-moved`); // an edition is a folder: moving it keeps it valid
      openWordData(`${out}-moved`).close();

      // two-byte tenths: the script takes the bytes as they are and the reader finds the same cells
      writeFileSync(join(source, SCORES_FILE), tenthsMatrix());
      const fine = join(tempDir(), 'edition');
      const args = ['--data', source, '--out', fine, '--edition', 'py2', '--cell', 'u16'];
      const write = spawnSync('python3', ['-I', PYTHON, 'shard', ...args], { encoding: 'utf8' });
      expect(write.stderr).toBe('');
      expect(spawnSync('python3', ['-I', PYTHON, 'verify', fine]).status).toBe(0);
      const tenths = openWordData(fine);
      expect([tenths.edition, tenths.data.steps]).toEqual(['py2', 10]);
      for (const hint of [0, 127, 128, EDGE_ROW, 199]) {
        for (let column = 0; column < ANSWERS; column += 1) {
          expect(tenths.data.byte(hint, column)).toBe(tenth(hint, column));
        }
      }
      tenths.close();
    },
  );
});

describe('Hidden Word with registered data', () => {
  it.each([
    ['half points', () => fixture(), [0], [(score(EDGE_ROW, 0) / 2).toFixed(1)]],
    [
      'tenths',
      () => sharded(UNEVEN, 'e1', 0, 'tenths'),
      [0, 1, 2, 3],
      ['100.0', '95.1', '95.0', '94.9'], // the newest lookup first
    ],
  ])('shows a known hint in %s, again after a restore', async (_name, dir, columns, expected) => {
    const reader = openWordData(dir());
    setWordData(reader.data);
    const engine = await loadEngine('word-compass');
    const seats = [
      { name: '가', bot: false },
      { name: '나', bot: false },
    ];
    const start = engine.create({}, 7, seats, 0);
    expect(start.state).toMatchObject({ phase: 'practice' });
    const hint = words[EDGE_ROW] ?? '';
    let state = start.state;
    for (const column of columns) {
      const answer = answerWords[column] ?? '';
      const lookup = engine.act(state, 0, { type: 'practice', answer, hint }, 2);
      if (isRejection(lookup)) throw new Error(lookup.reason);
      state = lookup.state;
    }

    const texts = (value: unknown): string[] =>
      JSON.stringify(value).match(/"detail":"[0-9.]+%"/g) ?? [];
    const live = texts(engine.view(state, 0));
    expect(live).toEqual(expected.map((percent) => `"detail":"${percent}%"`));

    const restored = JSON.parse(JSON.stringify(state)) as unknown;
    expect(texts(engine.view(restored, 0))).toEqual(live);
    reader.close();
  });
});

describe('openWordEditions', () => {
  const SHIPPED = fileURLToPath(new URL('../../word-data/', import.meta.url));
  const EXTENDED = 'expanded-2112-v2-tenths';

  /** The original data folder with a sharded edition copied under editions/<id>/. */
  function withEdition(id: string, folderName = id, layout: Layout = 'halves'): string {
    const dir = fixture();
    const edition = sharded([60, 140], id, 5, layout);
    const target = join(dir, 'editions', folderName);
    mkdirSync(target, { recursive: true });
    for (const name of readdirSync(edition)) renameSync(join(edition, name), join(target, name));
    return dir;
  }

  it('opens the original and each edition folder side by side, each with its own scores', () => {
    const dir = withEdition('e2');
    mkdirSync(join(dir, 'editions', '.partial'), { recursive: true });
    const open = openWordEditions(dir);
    try {
      expect([...open.editions.keys()]).toEqual([LEGACY_WORD_EDITION, 'e2']);
      const legacy = open.editions.get(LEGACY_WORD_EDITION);
      const next = open.editions.get('e2');
      for (const [hint, column] of [
        [0, 0],
        [150, 7],
        [199, 35],
      ] as const) {
        expect(legacy?.byte(hint, column)).toBe(score(hint, column));
        expect(next?.byte(hint, column)).toBe((score(hint, column) + 5) % 201);
      }
    } finally {
      open.close();
    }
  });

  it('opens a tenths edition beside the half-point original, each with its own steps', () => {
    const open = openWordEditions(withEdition('fine', 'fine', 'tenths'));
    const legacy = open.editions.get(LEGACY_WORD_EDITION);
    const fine = open.editions.get('fine');
    expect([legacy?.steps, fine?.steps]).toEqual([2, 10]);
    expect(legacy?.byte(EDGE_ROW, 1)).toBe(score(EDGE_ROW, 1));
    expect(EDGE.map((_, column) => fine?.byte(EDGE_ROW, column))).toEqual(EDGE);
    expect(fine?.byte(199, 35)).toBe(tenth(199, 35, 5));
    open.close();
  });

  it('opens only the original when no edition folder exists', () => {
    const open = openWordEditions(fixture());
    expect([...open.editions.keys()]).toEqual([LEGACY_WORD_EDITION]);
    open.close();
  });

  it('refuses a folder holding another edition and leaves no file open', () => {
    const dir = withEdition('e2', 'e3');
    const before = openFiles();
    expect(() => openWordEditions(dir)).toThrow(/e3 holds edition e2/);
    expect(openFiles()).toBe(before);
  });

  it(
    'opens the shipped editions side by side with every digest checked, the 2,112-answer one included',
    { timeout: 120_000 },
    () => {
      const open = openWordEditions(SHIPPED);
      try {
        expect([...open.editions.keys()]).toEqual(
          expect.arrayContaining([LEGACY_WORD_EDITION, CURRENT_WORD_EDITION, EXTENDED]),
        );
        const data = open.editions.get(EXTENDED);
        if (!data) throw new Error(`${EXTENDED} is not shipped`);
        const answers = Object.keys(data.answers);
        expect([data.steps, data.words.length, answers.length]).toEqual([10, 233_272, 2112]);
        expect(data.spaced?.버스기사).toEqual(['버스 기사']);
        // Each answer's own cell is 100.0: the row cache, the shard search and the column width fit the larger table.
        const rowOf = new Map(data.words.map((word, index) => [word, index]));
        expect(
          answers.filter((answer, column) => data.byte(rowOf.get(answer) ?? -1, column) !== 1000),
        ).toEqual([]);
        // The last row is in the last shard; a row past it is refused.
        expect(data.byte(data.words.length - 1, answers.length - 1)).toBeLessThan(1000);
        expect(() => data.byte(data.words.length, 0)).toThrow(/outside the score matrix/);
      } finally {
        open.close();
      }
    },
  );
});
