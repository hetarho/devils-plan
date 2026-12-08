import { describe, expect, it } from 'vitest';
import engine, { type FitState } from '../../src/games/piece-fit.ts';
import { levelValues, GAME_LEVEL_IDS } from '../../src/levels.ts';
import { defined } from './replay.ts';
import { placementCells, type Cell } from '../../src/games/shared/fit.ts';

const PIECES = [4, 5, 6, 7, 8];
const LIMITS_MS = [15, 15, 15, 30, 60].map((minutes) => minutes * 60_000);
const SEEDS = 200;

const deal = (level: string, seed: number): FitState =>
  engine.create({ difficulty: level, botDifficulty: 'easy' }, seed, [{ name: 'a', bot: false }], 0)
    .state;

function connected(cells: readonly Cell[]): boolean {
  const key = (x: number, y: number) => `${String(x)},${String(y)}`;
  const left = new Set(cells.map(([x, y]) => key(x, y)));
  const first = cells[0];
  if (!first) return false;
  const stack: Cell[] = [first];
  left.delete(key(first[0], first[1]));
  while (stack.length) {
    const [x, y] = defined(stack.pop());
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const next = key(x + dx, y + dy);
      if (left.delete(next)) stack.push([x + dx, y + dy]);
    }
  }
  return left.size === 0;
}

describe('piece-fit steps', () => {
  it('reads the pieces and the race cap from the level table', () => {
    expect(GAME_LEVEL_IDS.map((level) => levelValues('piece-fit', level).pieces)).toEqual(PIECES);
    expect(GAME_LEVEL_IDS.map((level) => levelValues('piece-fit', level).limit)).toEqual([
      15, 15, 15, 30, 60,
    ]);
  });

  it.each(GAME_LEVEL_IDS.map((level, index) => [level, index] as const))(
    'step %s deals its pieces into one silhouette over many seeds, with the step cap',
    (level, index) => {
      const count = defined(PIECES[index]);
      for (let seed = 1; seed <= SEEDS; seed += 1) {
        const game = deal(level, seed);
        const panel = game.panels[0];
        if (!panel) throw new Error('no panel');
        expect(game.dueAt).toBe(LIMITS_MS[index]);
        expect(panel.pieces).toHaveLength(count);
        // Every piece, set back on its solution, covers cells of the target and together they tile it exactly.
        const covered: number[] = [];
        for (const piece of panel.pieces) {
          const cells = placementCells(panel, piece.piece, piece.solution);
          expect(cells.every((cell) => cell >= 0)).toBe(true);
          expect(
            connected(
              cells.map((cell): Cell => [cell % panel.width, Math.floor(cell / panel.width)]),
            ),
          ).toBe(true);
          covered.push(...cells);
        }
        expect([...covered].sort((a, b) => a - b)).toEqual([...panel.target].sort((a, b) => a - b));
      }
    },
  );

  it('names the step piece count in the texts', () => {
    const words = ['넷', '다섯', '여섯', '일곱', '여덟'];
    GAME_LEVEL_IDS.forEach((level, index) => {
      const game = deal(level, 7);
      expect(JSON.stringify(engine.view(game, 0))).toContain(`조각 ${defined(words[index])} 개`);
      const buzzed = engine.act(game, 0, { type: 'buzz' }, 0);
      expect(JSON.stringify(engine.view('state' in buzzed ? buzzed.state : game, 0))).toContain(
        `조각 ${defined(words[index])} 개를 모두`,
      );
    });
  });
});
