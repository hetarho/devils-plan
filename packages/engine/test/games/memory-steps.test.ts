import { describe, expect, it } from 'vitest';
import { BOT_LEVEL_IDS } from '../../src/bots.ts';
import { pokerHelp } from '../../src/games/branch-choice.ts';
import engine, { recalledCards, type MemoryHandsState } from '../../src/games/memory-hands.ts';
import { GAME_LEVEL_IDS, levelValues, type GameLevel } from '../../src/levels.ts';
import { isRejection } from '../../src/types.ts';

// T209: Memory Poker deals 9, 12 or 16 face-up cards by step and shows them for 30, 30, 30, 25 or 20 seconds (GAMES-10).

const ROWS = {
  '1': { cards: 9, observe: 30, columns: 3 },
  '2': { cards: 12, observe: 30, columns: 4 },
  '3': { cards: 16, observe: 30, columns: 4 },
  '4': { cards: 16, observe: 25, columns: 4 },
  '5': { cards: 16, observe: 20, columns: 4 },
} as const;

const seats = [
  { name: 'seat0', bot: false },
  { name: 'seat1', bot: true, botDifficulty: 'easy' as const },
];

/** A duel under way at `level`, with the cards on show. */
function dealt(level: GameLevel, seed = 11): MemoryHandsState {
  const { state } = engine.create(
    { difficulty: level, ladderMode: 'stairs', botDifficulty: 'easy' },
    seed,
    seats,
    0,
  );
  return state;
}

describe('memory poker steps', () => {
  it('holds the five step rows of GAMES-10', () => {
    for (const level of GAME_LEVEL_IDS) {
      const { cards, observe } = levelValues('memory-hands', level);
      expect({ cards, observe }).toEqual({
        cards: ROWS[level].cards,
        observe: ROWS[level].observe,
      });
    }
  });

  it.each(GAME_LEVEL_IDS)(
    'step %s deals its grid, labelled, with shared cards from outside it',
    (level) => {
      const { cards, observe, columns } = ROWS[level];
      for (let seed = 1; seed <= 20; seed += 1) {
        const state = dealt(level, seed);
        expect(state.phase).toBe('observe');
        expect(state.open).toHaveLength(cards);
        expect(state.shared).toHaveLength(3);
        const faces = [...(state.open ?? []), ...(state.shared ?? [])].map(
          (card) => `${card.suit}${String(card.rank)}`,
        );
        expect(new Set(faces).size).toBe(cards + 3);
        expect((state.dueAt ?? 0) - 0).toBe(observe * 1000);
      }
      const view = engine.view(dealt(level), 0);
      const grid = view.boards.find((entry) => /^\d+장 게임판$/.test(entry.label));
      expect(grid?.label).toBe(`${String(cards)}장 게임판`);
      expect(grid?.columns).toBe(columns);
      expect(grid?.cells).toHaveLength(cards);
      // Positions A to the last letter, in order, on the face of each card.
      const places = (grid?.cells ?? []).map((cell) => String(cell.ariaLabel).split(' · ').at(-1));
      expect(places.join('')).toBe('ABCDEFGHIJKLMNOP'.slice(0, cards));
    },
  );

  it('labels step 1 as a 3×3 board of A to I and step 2 as 4×3 of A to L', () => {
    const one = engine.view(dealt('1'), 0);
    expect(one.boards.some((entry) => entry.label === '9장 게임판' && entry.columns === 3)).toBe(
      true,
    );
    const two = engine.view(dealt('2'), 0);
    const grid = two.boards.find((entry) => entry.label === '12장 게임판');
    expect(grid?.columns).toBe(4);
    expect((grid?.cells.length ?? 0) / (grid?.columns ?? 1)).toBe(3);
  });

  it('recalls the same share of the board at every step, as a share of 16', () => {
    const share = { beginner: 2, easy: 4, normal: 7, hard: 14, expert: 15 } as const;
    for (const level of BOT_LEVEL_IDS) {
      expect(recalledCards(level, 16)).toBe(share[level]);
      for (const cards of [9, 12, 16]) {
        const recalled = recalledCards(level, cards);
        // Within a card of the same share of the board, and always enough for a pair.
        expect(Math.abs(recalled - (share[level] * cards) / 16)).toBeLessThanOrEqual(1);
        expect(recalled).toBeGreaterThanOrEqual(2);
        expect(recalled).toBeLessThanOrEqual(cards);
      }
    }
    for (const cards of [9, 12, 16]) {
      const row = BOT_LEVEL_IDS.map((level) => recalledCards(level, cards));
      expect(row).toEqual([...row].sort((a, b) => a - b));
    }
  });

  it.each(['1', '2'] as const)('plays a table of computers to a result at step %s', (level) => {
    for (const botDifficulty of ['beginner', 'expert'] as const) {
      const table = [0, 1, 2].map((index) => ({
        name: `bot${String(index)}`,
        bot: true,
        botDifficulty,
      }));
      let step = engine.create({ difficulty: level, botDifficulty }, 5, table, 0);
      let now = 0;
      for (let guard = 0; guard < 2000 && step.deadline !== null; guard += 1) {
        now = Math.max(now, step.deadline);
        step = engine.advance(step.state, now);
      }
      expect(step.state.phase).toBe('finished');
      expect(engine.result(step.state)?.scores).toHaveLength(3);
    }
  });

  it('refuses a mark beyond the smaller board', () => {
    const step = engine.advance(dealt('1'), 30000);
    expect(step.state.phase).toBe('mark');
    const refused = engine.act(step.state, 0, { type: 'mark', index: 9 }, 30000);
    expect(isRejection(refused)).toBe(true);
    const accepted = engine.act(step.state, 0, { type: 'mark', index: 8 }, 30000);
    expect(isRejection(accepted)).toBe(false);
    expect(isRejection(accepted) ? [] : accepted.state.marks?.p0).toEqual([8]);
  });

  it("names the step's card count and seconds in Either Or's rule", () => {
    for (const level of GAME_LEVEL_IDS) {
      const { cards, observe } = ROWS[level];
      expect(pokerHelp(level)).toContain(`${String(cards)}장을 ${String(observe)}초 동안`);
    }
    // The older names mean steps 1, 3 and 5.
    expect(pokerHelp('easy')).toContain('9장을 30초');
    expect(pokerHelp('normal')).toContain('16장을 30초');
    expect(pokerHelp('hard')).toContain('16장을 20초');
  });
});
