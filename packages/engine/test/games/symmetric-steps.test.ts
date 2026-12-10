import { describe, expect, it } from 'vitest';
import engine, { type SymmetryState } from '../../src/games/symmetric.ts';
import { GAME_LEVEL_IDS, levelValues } from '../../src/levels.ts';
import {
  EASIER_GREEN_SETS,
  SYMMETRY_SETS,
  THREE_PIECE_SETS,
} from '../../src/games/symmetric/symmetry-sets.ts';
import { isRejection } from '../../src/types.ts';
import { defined } from './replay.ts';

const COLOURS = [1, 2, 3, 3, 3];
const PIECES = [3, 3, 3, 4, 4];
const LIMITS_MS = [15, 15, 15, 30, 60].map((minutes) => minutes * 60_000);
const COLOR = '화면에 표시된 색을 골라 주세요.';

const deal = (level: string, seed = 7): SymmetryState =>
  engine.create(
    { difficulty: level, botDifficulty: 'easy' },
    seed,
    [
      { name: 'a', bot: false },
      { name: 'b', bot: true, botDifficulty: 'easy' },
    ],
    0,
  ).state;

const ids = (sets: readonly { id: string }[]) => new Set(sets.map(({ id }) => id));

describe('symmetric steps', () => {
  it('reads colours, pieces, green set and race cap from the level table', () => {
    const column = (key: string) =>
      GAME_LEVEL_IDS.map((level) => levelValues('symmetric', level)[key]);
    expect(column('colours')).toEqual(COLOURS);
    expect(column('pieces')).toEqual(PIECES);
    expect(column('green')).toEqual(['없음', '없음', '3조각', '쉬운 4조각', '뾰족한 4조각']);
    expect(column('limit')).toEqual([15, 15, 15, 30, 60]);
  });

  it.each(GAME_LEVEL_IDS.map((level, index) => [level, index] as const))(
    'step %s deals its colours and pieces from the right library, with its cap',
    (level, index) => {
      for (let seed = 1; seed <= 40; seed += 1) {
        const game = deal(level, seed);
        expect(game.sets).toHaveLength(defined(COLOURS[index]));
        expect(game.dueAt).toBe(LIMITS_MS[index]);
        for (const set of game.sets) expect(set.pieces).toHaveLength(defined(PIECES[index]));
        const [blue, red, green] = game.sets;
        const library = index < 3 ? THREE_PIECE_SETS : SYMMETRY_SETS;
        expect(ids(library.blue).has(defined(blue).id)).toBe(true);
        if (red) expect(ids(library.red).has(red.id)).toBe(true);
        if (green) {
          const greens =
            index === 2
              ? THREE_PIECE_SETS.green
              : index === 3
                ? EASIER_GREEN_SETS
                : SYMMETRY_SETS.green;
          expect(ids(greens).has(green.id)).toBe(true);
        }
      }
    },
  );

  it('shows only the dealt colour tabs and refuses a colour that was not dealt', () => {
    const one = deal('1');
    const bench = (engine.view(one, 0) as { bench: { sets: { tone: string }[] } }).bench;
    expect(bench.sets.map(({ tone }) => tone)).toEqual(['blue']);
    for (const move of [
      { type: 'panel', set: 1 },
      { type: 'pose', set: 2, piece: 0, x: 1, y: 1, angle: 0 },
    ]) {
      const outcome = engine.act(one, 0, move, 0);
      expect(isRejection(outcome) && outcome.reason).toBe(COLOR);
    }
    expect((engine.view(deal('5'), 0) as { bench: { sets: unknown[] } }).bench.sets).toHaveLength(
      3,
    );
  });

  it('passes a step 1 seat at the buzzer once blue alone is symmetric', () => {
    let state = deal('1');
    for (const [piece, { home }] of defined(state.sets[0]).pieces.entries()) {
      const next = engine.act(
        state,
        0,
        { type: 'pose', set: 0, piece, x: 240 + home.x, y: 195 + home.y, angle: home.angle },
        0,
      );
      if (isRejection(next)) throw new Error(next.reason);
      state = next.state;
    }
    const done = engine.act(state, 0, { type: 'buzz' }, 0);
    if (isRejection(done)) throw new Error(done.reason);
    expect(done.state.order).toEqual(['p0']);
  });

  it('names the dealt colours and pieces in the texts', () => {
    const text = (level: string) => JSON.stringify(engine.view(deal(level), 0));
    expect(text('1')).toContain('조각 세 개');
    expect(text('1')).toContain('파랑으로');
    expect(text('2')).toContain('파랑과 빨강 두 색으로');
    expect(text('3')).toContain('세 색 모두');
    expect(text('4')).toContain('조각 네 개');
    const buzzed = engine.act(deal('2'), 0, { type: 'buzz' }, 0);
    if (isRejection(buzzed)) throw new Error(buzzed.reason);
    expect(JSON.stringify(engine.view(buzzed.state, 0))).toContain('두 가지 모양');
  });

  it('takes each set its own piece count: a bot over mixed set sizes poses all of them and buzzes', () => {
    // Step 2 sets are three pieces each; swap the second for a four-piece one and the bot must still finish.
    const game = deal('2');
    const four = defined(SYMMETRY_SETS.red[0]);
    game.sets[1] = four;
    const seat = defined(game.players[1]);
    seat.work[1] = four.pieces.map(() => ({ x: 0, y: 0, angle: 0 }));
    let state = game;
    let now = 0;
    for (let guard = 0; state.phase === 'work' && guard < 100; guard += 1) {
      const step = engine.advance(state, now);
      state = step.state;
      if (step.deadline === null) break;
      now = step.deadline;
    }
    expect(defined(state.players[1]).botMoves).toBe(3 + 4);
    expect(state.order).toContain('p1');
  });
});
