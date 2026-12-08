import { describe, expect, it } from 'vitest';
import engine from '../../src/games/flag-memory.ts';
import { levelValues } from '../../src/levels.ts';

interface Cell {
  action?: string;
}
interface Created {
  quiz: { sample: string[]; view: { grids: { cells: Cell[]; columns: number }[] } }[];
}

const groups = [
  'at pl mc id lv',
  'nl lu fr ru sk si hr rs py',
  'de be ro md ad',
  'it ie ci gn ml ng mx sn cm',
  'gh bo lt bj mm et',
  'cl cz ph cu pr pa do',
  'no is fi se dk fo',
  'gb au nz fj ws us my lr',
  'uy ar sv hn ni gt cr gr',
  'co ec ve am bg hu ir in ne',
  'bd jp kr vn cn ch tn tr al br za es pt',
  'bh qa ae kw om jo ps so',
].map((g) => g.split(' '));

const deal = (
  step: string,
  seed: number,
): { options: string[]; solution: string[]; columns: number } => {
  const made = engine.create(
    { rounds: 1, difficulty: step, botDifficulty: 'easy' },
    seed,
    [{ name: 'a', bot: false }],
    0,
  );
  const state = made.state as unknown as Created;
  const quiz = state.quiz[0];
  const grid = quiz?.view.grids[0];
  if (!quiz || !grid) throw new Error('no puzzle');
  return {
    options: grid.cells.map((c) => c.action ?? ''),
    solution: quiz.sample,
    columns: grid.columns,
  };
};

describe('flag steps (GAMES-8, GAMES-10)', () => {
  it('holds the level rows', () => {
    const rows = ['1', '2', '3', '4', '5'].map((s) => levelValues('flag-memory', s));
    expect(rows.map((r) => r.seen)).toEqual([5, 6, 8, 10, 10]);
    expect(rows.map((r) => r.duration)).toEqual([2, 1.5, 1.2, 1, 1]);
    expect(rows.map((r) => r.repeats)).toEqual([3, 3, 3, 3, 3]);
    expect(rows.map((r) => r.choices)).toEqual([9, 12, 16, 25, 25]);
    expect(rows.map((r) => r.picks)).toEqual([3, 3, 4, 5, 5]);
    expect(rows.map((r) => Boolean(r.lookalike))).toEqual([false, false, false, false, true]);
  });

  it('always fills the board and sizes the columns', () => {
    const columns = [3, 4, 4, 5, 5];
    ['1', '2', '3', '4', '5'].forEach((step, i) => {
      const choices = levelValues('flag-memory', step).choices as number;
      for (let seed = 1; seed <= 200; seed++) {
        const d = deal(step, seed);
        expect(d.options.length).toBe(choices);
        expect(new Set(d.options).size).toBe(choices);
        expect(d.columns).toBe(columns[i]);
      }
    });
  });

  it('puts look-alikes of the targets on the step 5 board', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const d = deal('5', seed);
      const near = new Set(groups.filter((g) => g.some((c) => d.solution.includes(c))).flat());
      const alike = d.options.filter((c) => !d.solution.includes(c) && near.has(c));
      expect(alike.length).toBeGreaterThanOrEqual(3);
    }
  });
});
