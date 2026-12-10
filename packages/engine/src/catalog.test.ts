import { describe, expect, it } from 'vitest';
import legacy from '../test/fixtures/catalog.json' with { type: 'json' };
import { BOT_LEVEL_IDS, BOT_LEVELS } from './bots.ts';
import {
  BROADCAST_ROUNDS,
  BUNDLES,
  GAME_BY_ID,
  GAMES,
  GOMOKU_ID,
  HEAVY_ID,
  ROULETTE_ID,
  WALL_ID,
  gameOrigin,
  gamesOf,
  practiceSeatCount,
  seatLimit,
} from './catalog.ts';
import {
  DEFAULT_GAME_LEVEL,
  DIFFICULTIES,
  GAME_LEVEL_IDS,
  GAME_LEVELS,
  LEVEL_LABELS,
  hasSteps,
  levelRows,
  levelValues,
  stepBotLevel,
  toGameLevel,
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
  it('keeps every entry, order, seat limit, format and multiplayer-only flag', () => {
    // The bundle and season fields are new (GAMES-23); the recorded fields stay as they were.
    const added = new Set(['bundle', 'season', 'engine', 'variant', 'inducted']);
    const recorded = plain(gamesOf('season3')).map((entry) =>
      Object.fromEntries(Object.entries(entry).filter(([key]) => !added.has(key))),
    );
    expect(recorded).toEqual(legacy.games);
  });

  it('puts every recorded game in 데블스 플랜 3 and lists the legend entries after them', () => {
    expect(gamesOf('season3').every((entry) => entry.season === 3)).toBe(true);
    expect(gamesOf('season3')).toEqual(GAMES.filter((entry) => entry.bundle === 'season3'));
    expect(gamesOf('season3').map((entry) => entry.id)).toEqual(
      legacy.games.map((entry) => entry.id),
    );
    expect(gamesOf('legend').every((entry) => entry.bundle === 'legend')).toBe(true);
  });

  it('lists the season 2 Wall Go rules as a legend entry on the boundary engine (GAMES-23, T296)', () => {
    const entry = game('boundary-classic');
    expect(entry).toMatchObject({
      bundle: 'legend',
      season: 2,
      episode: 10,
      match: '5일차 감옥 매치',
      name: '벽바둑 (시즌 2 규칙)',
      seats: 4,
      minSeats: 2,
      engine: 'boundary',
      variant: 'classic',
    });
    expect(entry.inducted).not.toBe('');
    expect(gameOrigin(entry)).toBe('시즌 2 · 10화 · 5일차 감옥 매치');
    expect(practiceSeatCount(game('boundary'), 'classic')).toBe(4);
    expect(practiceSeatCount(game('boundary'))).toBe(3);
  });

  it('lists the two bundles in picker order with title, intro and cover', () => {
    expect(BUNDLES.map(({ id, title }) => [id, title])).toEqual([
      ['legend', '1·2 레전드 게임'],
      ['season3', '데블스 플랜 3'],
    ]);
    for (const bundle of BUNDLES) {
      expect(bundle.intro).not.toBe('');
      expect(bundle.cover).toBe(`/assets/covers/bundle-${bundle.id}.webp`);
    }
  });

  it('reads a legend origin with its season and leaves a season 3 origin as it was', () => {
    const entry = game('shelf');
    expect(gameOrigin(entry)).toBe('2화 · 감옥 매치');
    expect(
      gameOrigin({ ...entry, bundle: 'legend', season: 1, episode: 10, match: '6일차 메인 매치' }),
    ).toBe('시즌 1 · 10화 · 6일차 메인 매치');
    // a match that ran over two episodes shows the range (T329)
    expect(gameOrigin(game('hi-lo'))).toBe('시즌 1 · 10~11화 · 6일차 메인 매치');
    expect(game('boundary-classic').lastEpisode).toBeUndefined();
  });

  it('keeps the id constants and regulation rounds', () => {
    expect({
      rouletteId: ROULETTE_ID,
      gomokuId: GOMOKU_ID,
      wallId: WALL_ID,
      heavyId: HEAVY_ID,
    }).toEqual(legacy.ids);
    // 외로운 숫자 plays 18 rounds on a seven-seat table (T304); every other row is recorded
    expect(plain(BROADCAST_ROUNDS)).toEqual({
      ...legacy.broadcastRounds,
      'lone-number': 18,
      'hold-bid': 19,
      'hi-lo': 10,
    });
  });

  it('indexes every game by id', () => {
    // The legend entries are indexed after the recorded games.
    expect([...GAME_BY_ID.keys()].filter((id) => game(id).bundle === 'season3')).toEqual(
      legacy.games.map((entry) => entry.id),
    );
    expect(GAME_BY_ID.size).toBe(GAMES.length);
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
  const NO_STEPS = [
    'boundary-classic',
    'lone-number',
    'hold-bid',
    'hi-lo',
    'shelf',
    'market',
    'circuit',
    'gem-exchange',
    'coin-trace',
    'auction-mosaic',
    'boundary',
    'word-compass',
    'link-auction',
    'draw-limit',
    'gradation',
    'card-program',
  ];
  const EARLIER = { easy: '1', normal: '3', hard: '5' } as const;

  it('keeps the five step ids and labels', () => {
    expect([...GAME_LEVEL_IDS]).toEqual(['1', '2', '3', '4', '5']);
    expect(LEVEL_LABELS).toEqual(legacy.levelLabels);
    expect(Object.values(LEVEL_LABELS)).toEqual([
      '1 입문',
      '2 쉬움',
      '3 보통',
      '4 어려움',
      '5 방송',
    ]);
    expect(DEFAULT_GAME_LEVEL).toBe('3');
  });

  it('turns the older names into steps and refuses anything else', () => {
    expect(toGameLevel('easy')).toBe('1');
    expect(toGameLevel('normal')).toBe('3');
    expect(toGameLevel('hard')).toBe('5');
    for (const step of GAME_LEVEL_IDS) expect(toGameLevel(step)).toBe(step);
    for (const other of ['random', 'x', '', '6', 3, null, undefined]) {
      expect(toGameLevel(other)).toBeNull();
    }
  });

  it('maps the steps to bot levels', () => {
    expect(GAME_LEVEL_IDS.map(stepBotLevel)).toEqual(['easy', 'easy', 'normal', 'hard', 'hard']);
  });

  it('has a level table for every catalogue game', () => {
    expect(Object.keys(GAME_LEVELS).sort()).toEqual(GAMES.map((entry) => entry.id).sort());
  });

  it('keeps every value each rule plays with at step 3, and the earlier values at the other steps', () => {
    for (const entry of GAMES.filter((row) => row.bundle === 'season3')) {
      const recorded = legacy.levelValues[entry.id as keyof typeof legacy.levelValues];
      for (const level of GAME_LEVEL_IDS) {
        expect(levelValues(entry.id, level)).toEqual(recorded[level]);
      }
      expect(levelValues(entry.id, 'normal')).toEqual(levelValues(entry.id, '3'));
      for (const [name, step] of Object.entries(EARLIER)) {
        expect(levelValues(entry.id, name)).toEqual(levelValues(entry.id, step));
      }
    }
  });

  it('declares a direction for every row and never makes a higher step easier', () => {
    const rank = (value: unknown, harder: string): number => {
      const number = Array.isArray(value) ? Number(value[1]) : Number(value);
      return harder === 'down' ? -number : number;
    };
    for (const [id, table] of Object.entries(GAME_LEVELS)) {
      if (!('values' in table)) continue;
      for (const row of table.values) {
        expect(['up', 'down', 'on']).toContain(row.harder);
        expect(row.steps).toHaveLength(5);
        // A text value, such as a piece name, has no order of its own.
        if (typeof row.steps[0] === 'string') continue;
        // GAMES-10's table gives Count the Rectangles a blank share that moves with the board: 0, 50, 40, 40, 60%.
        if (id === 'rect-sum' && row.key === 'blank') continue;
        // Spot the Difference shows its absolute marks (5, 6, 6, 6, 5); its spare marks fall and spot-diff.test.ts checks them.
        if (id === 'spot-diff' && row.key === 'marks') continue;
        // GAMES-10 gives Secret Code's step 1 three or four equalities with one card's number on a 12-card deck, and
        // step 3 six on 26 cards; its other rows rise, and code-steps.test.ts checks each step's mix.
        if (id === 'secret-code' && row.key === 'conditions') continue;
        // GAMES-10 places 0, 8, 0, 12 and 0 tiles on the Divine Test's 3×3, 5×5, 5×5, 7×7 and 7×7 squares.
        if (id === 'magic' && row.key === 'given') continue;
        for (let step = 1; step < 5; step += 1) {
          // A step named in words, such as an irregular board, is not on the numeric scale.
          if (typeof row.steps[step] === 'string') continue;
          expect(
            rank(row.steps[step], row.harder),
            `${id} ${row.key} step ${String(step + 1)}`,
          ).toBeGreaterThanOrEqual(rank(row.steps[step - 1], row.harder));
        }
      }
    }
  });

  it('marks the games without steps and keeps Either Or on its stages', () => {
    for (const id of NO_STEPS) {
      expect(hasSteps(id), id).toBe(false);
      for (const level of GAME_LEVEL_IDS) {
        expect(levelRows(id, level)).toEqual({ none: true, rows: [] });
      }
    }
    for (const entry of GAMES.filter(({ id }) => !NO_STEPS.includes(id))) {
      expect(hasSteps(entry.id), entry.id).toBe(true);
    }
    expect(hasSteps('nope')).toBe(false);
    for (const level of GAME_LEVEL_IDS) {
      const either = levelRows('branch-choice', level);
      expect(either.none).toBe(false);
      expect(new Set(either.rows.map((row) => row.stage))).toEqual(
        new Set(['cube-count', 'rect-sum', 'memory-hands']),
      );
    }
  });

  it('shows the same rows, comparisons and random ranges under the older names', () => {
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

  it('shows each value from step 1 to step 5 for a random level', () => {
    const rows = levelRows('cube-count', 'random').rows;
    expect(rows.map((row) => row.text)).toEqual(['3~10칸', '2~10층', '5~400개']);
    expect(levelRows('loop-fence', 'random').rows.at(-1)?.text).toBe('15~60분');
    expect(levelRows('loop-fence', '5').rows.at(-1)?.text).toBe('60분');
  });

  it('keeps the cube-count difficulty options per step', () => {
    expect(plain(DIFFICULTIES)).toEqual(legacy.cubeDifficulties);
  });

  it('keeps its refusals and the empty rows of an unknown game', () => {
    expect(() => levelValues('nope', 'easy')).toThrow(legacy.errors.levelValuesUnknownGame.error);
    expect(() => levelValues('cube-count', 'x')).toThrow(
      legacy.errors.levelValuesUnknownLevel.error,
    );
    expect(levelValues('shelf', '1')).toEqual(legacy.errors.levelValuesSame.ok);
    expect(() => levelRows('cube-count', 'x')).toThrow(legacy.errors.levelRowsUnknownLevel.error);
    expect(levelRows('nope', '1')).toEqual(legacy.unknownGameRows);
  });
});
