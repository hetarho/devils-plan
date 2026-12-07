import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { isRejection, loadEngine, setWordData } from '@archive/engine';
import { afterEach, describe, expect, it } from 'vitest';
import { ASSOCIATION_FILE, ROW_CACHE, SCORES_FILE, openWordData } from './word-data.ts';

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
function fixture(matrix?: Buffer): string {
  const dir = mkdtempSync(join(tmpdir(), 'word-data-'));
  dirs.push(dir);
  const table = {
    words,
    answers: Object.fromEntries(answerWords.map((word) => [word, { nearest: [0, 1, 2] }])),
  };
  writeFileSync(join(dir, ASSOCIATION_FILE), gzipSync(JSON.stringify(table)));
  const scores = Buffer.alloc(VOCABULARY * ANSWERS);
  for (let hint = 0; hint < VOCABULARY; hint += 1) {
    for (let column = 0; column < ANSWERS; column += 1) {
      scores[hint * ANSWERS + column] = score(hint, column);
    }
  }
  writeFileSync(join(dir, SCORES_FILE), matrix ?? scores);
  return dir;
}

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

describe('Hidden Word with registered data', () => {
  it('starts, reads the score of a known hint and reads it again after a restore', async () => {
    const reader = openWordData(fixture());
    setWordData(reader.data);
    const engine = await loadEngine('word-compass');
    const seats = [
      { name: '가', bot: false },
      { name: '나', bot: false },
    ];
    const start = engine.create({}, 7, seats, 0);
    let state = start.state as { envelopes: string[][]; phase: string };
    for (const seat of [0, 1]) {
      const taken = engine.act(state, seat, { type: 'envelope', index: seat }, 1);
      if (isRejection(taken)) throw new Error(taken.reason);
      state = taken.state as typeof state;
    }
    expect(state.phase).toBe('choose');
    const own = state.envelopes[0] ?? [];
    const hint = words[150] ?? '';
    const probed = engine.act(state, 0, { type: 'probe', value: hint }, 2);
    if (isRejection(probed)) throw new Error(probed.reason);

    const texts = (value: unknown): string[] =>
      JSON.stringify(value).match(/"text":"[0-9.]+%"/g) ?? [];
    const expected = own.map((answer) => {
      const column = answerWords.indexOf(answer);
      return `"text":"${(score(150, column) / 2).toFixed(1)}%"`;
    });
    const live = texts(engine.view(probed.state, 0));
    expect(live).toEqual(expect.arrayContaining(expected));

    const restored = JSON.parse(JSON.stringify(probed.state)) as unknown;
    expect(texts(engine.view(restored, 0))).toEqual(live);
    reader.close();
  });
});
