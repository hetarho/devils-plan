import { describe, expect, it } from 'vitest';
import legacy from '../test/fixtures/catalog.json' with { type: 'json' };
import { BOT_LEVEL_IDS, BOT_LEVELS } from './bots.ts';
import {
  BROADCAST_ROUNDS,
  CATEGORIES,
  GAME_BY_ID,
  GAMES,
  GOMOKU_ID,
  HEAVY_ID,
  ROULETTE_ID,
  WALL_ID,
  gameOrigin,
  practiceSeatCount,
  seatLimit,
} from './catalog.ts';
import {
  DIFFICULTIES,
  GAME_LEVEL_IDS,
  GAME_LEVELS,
  LEVEL_LABELS,
  levelRows,
  levelValues,
} from './levels.ts';
import { MAX_STARTING_PIECES, PIECE_BONUS, PIECE_REWARDS, STARTING_PIECES } from './pieces.ts';

// catalog.json was recorded from public/catalog.js, pieces.js, bot-levels.js, game-levels.js and puzzles.js
// (see the one-off script note in the T130 result); this test never imports the legacy files.
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const game = (id: string) => {
  const found = GAME_BY_ID.get(id);
  if (!found) throw new Error(`unknown game ${id}`);
  return found;
};

describe('catalogue', () => {
  it('keeps every entry, order, seat limit, format, category and multiplayer-only flag', () => {
    expect(plain(GAMES)).toEqual(legacy.games);
  });

  it('keeps the id constants, categories and regulation rounds', () => {
    expect({
      rouletteId: ROULETTE_ID,
      gomokuId: GOMOKU_ID,
      wallId: WALL_ID,
      heavyId: HEAVY_ID,
    }).toEqual(legacy.ids);
    expect(plain(CATEGORIES)).toEqual(legacy.categories);
    expect(plain(BROADCAST_ROUNDS)).toEqual(legacy.broadcastRounds);
  });

  it('indexes every game by id', () => {
    expect([...GAME_BY_ID.keys()]).toEqual(legacy.games.map((entry) => entry.id));
  });

  it('keeps practice seat counts, seat limits and origins', () => {
    for (const entry of legacy.games) {
      const counts = legacy.practiceSeatCounts[entry.id as keyof typeof legacy.practiceSeatCounts];
      expect(practiceSeatCount(game(entry.id))).toBe(counts.plain);
      expect(practiceSeatCount(game(entry.id), 'exile')).toBe(counts.exile);
      expect(gameOrigin(game(entry.id))).toBe(
        legacy.origins[entry.id as keyof typeof legacy.origins],
      );
    }
    for (const { games, limit } of legacy.seatLimits) expect(seatLimit(games)).toBe(limit);
  });

  it('rejects an unknown game in a seat limit', () => {
    expect(() => seatLimit(['no-such-game'])).toThrow('Unknown game');
  });
});

describe('pieces and bot levels', () => {
  it('keeps the piece constants', () => {
    expect({ STARTING_PIECES, MAX_STARTING_PIECES, PIECE_BONUS, PIECE_REWARDS }).toEqual(
      legacy.pieces,
    );
  });

  it('keeps the bot level ids and labels', () => {
    expect(plain(BOT_LEVELS)).toEqual(legacy.botLevels);
    expect([...BOT_LEVEL_IDS]).toEqual(legacy.botLevelIds);
  });
});

describe('game levels', () => {
  it('keeps the level ids and labels', () => {
    expect([...GAME_LEVEL_IDS]).toEqual(legacy.gameLevelIds);
    expect(LEVEL_LABELS).toEqual(legacy.levelLabels);
  });

  it('has a level table for every catalogue game', () => {
    expect(Object.keys(GAME_LEVELS).sort()).toEqual(GAMES.map((entry) => entry.id).sort());
  });

  it('keeps every value each rule plays with', () => {
    for (const entry of legacy.games) {
      for (const level of GAME_LEVEL_IDS) {
        expect(levelValues(entry.id, level)).toEqual(
          legacy.levelValues[entry.id as keyof typeof legacy.levelValues][level],
        );
      }
    }
  });

  it('shows the same rows, comparisons and random spans', () => {
    for (const entry of legacy.games) {
      const recorded = legacy.levelRows[entry.id as keyof typeof legacy.levelRows] as Record<
        string,
        Record<string, unknown>
      >;
      for (const [level, variants] of Object.entries(recorded)) {
        for (const [name, rows] of Object.entries(variants)) {
          const options = name.startsWith('from_') ? { previous: name.slice(5) } : {};
          expect(plain(levelRows(entry.id, level, options))).toEqual(rows);
        }
      }
    }
  });

  it('keeps the cube-count difficulty options', () => {
    expect(plain(DIFFICULTIES)).toEqual(legacy.cubeDifficulties);
  });

  it('keeps its refusals and the empty rows of an unknown game', () => {
    expect(() => levelValues('nope', 'easy')).toThrow(legacy.errors.levelValuesUnknownGame.error);
    expect(() => levelValues('cube-count', 'x')).toThrow(
      legacy.errors.levelValuesUnknownLevel.error,
    );
    expect(levelValues('shelf', 'easy')).toEqual(legacy.errors.levelValuesSame.ok);
    expect(() => levelRows('cube-count', 'x')).toThrow(legacy.errors.levelRowsUnknownLevel.error);
    expect(levelRows('nope', 'easy')).toEqual(legacy.unknownGameRows);
  });
});
