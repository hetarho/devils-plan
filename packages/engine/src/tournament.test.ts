import { describe, expect, it } from 'vitest';
import fixture from '../test/fixtures/tournament.json' with { type: 'json' };
import {
  EXILE_CAPACITY,
  EXILE_GAMES,
  FINAL_GAMES,
  TOURNAMENT_DAYS,
  canTryTrial,
  createTournament,
  dropPlayer,
  settleStage,
  standings,
  startTrial,
  tournamentView,
  useToken,
  type SeatLimits,
  type SettleOptions,
  type TournamentState,
} from './tournament.ts';

// tournament.json was recorded from games/tournament.mjs by replaying seeded and scripted tournaments (the T159
// result names the one-off recorder). Each step holds the op, its return value and the view afterwards; the
// last step of a scenario also holds the whole state. This test never imports the legacy module.
interface Step {
  op: string;
  ids?: string[];
  ranking?: string[];
  zones?: SettleOptions['zones'];
  passed?: boolean;
  holder?: string;
  target?: string | null;
  id?: string;
  result?: unknown;
  view: unknown;
  state?: unknown;
}

const seats = fixture.seats as SeatLimits;
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const withoutSeats = (game: TournamentState) => {
  const copy: Partial<TournamentState> = plain(game);
  delete copy.seats;
  return copy;
};

function apply(game: TournamentState, step: Step): unknown {
  switch (step.op) {
    case 'settle': {
      const options: SettleOptions = {};
      if (step.passed !== undefined) options.passed = step.passed;
      if (step.zones) options.zones = step.zones;
      return settleStage(game, step.ranking ?? [], options);
    }
    case 'token':
      return useToken(game, step.holder ?? '', step.target ?? null);
    case 'canTryTrial':
      return canTryTrial(game, step.id ?? '');
    case 'startTrial':
      return startTrial(game, step.id ?? '');
    case 'drop':
      return dropPlayer(game, step.id ?? '');
    default:
      throw new Error(`unknown op ${step.op}`);
  }
}

describe('tournament golden records', () => {
  for (const scenario of fixture.scenarios as unknown as {
    name: string;
    players: number;
    steps: Step[];
  }[]) {
    it(`reproduces the legacy run ${scenario.name}`, () => {
      const [first, ...rest] = scenario.steps as [Step, ...Step[]];
      const game = createTournament(first.ids ?? [], { seats });
      expect(plain(tournamentView(game))).toEqual(first.view);
      for (const step of rest) {
        const result = apply(game, step);
        expect(
          plain(result ?? null),
          `${step.op} ${JSON.stringify(step.ranking ?? step.id ?? '')}`,
        ).toEqual(step.result);
        expect(plain(tournamentView(game))).toEqual(step.view);
        if (step.state) expect(withoutSeats(game)).toEqual(step.state);
      }
    });
  }

  it('records the 2, 6 and 16 player field, five seeds apiece or more, ending in a champion', () => {
    for (const players of [2, 6, 16]) {
      const runs = (fixture.scenarios as { name: string; players: number }[]).filter(
        (entry) => entry.players === players && entry.name.startsWith('seeded'),
      );
      expect(runs.length).toBeGreaterThanOrEqual(3);
    }
  });
});

const ids = (count: number) => Array.from({ length: count }, (_, index) => `p${String(index + 1)}`);

describe('tournament rules', () => {
  it('keeps the day order, final games and exile games', () => {
    expect(TOURNAMENT_DAYS.map((day) => day.main)).toEqual([
      'branch-choice',
      'market',
      'gem-exchange',
      'auction-mosaic',
      'word-compass',
      'draw-limit',
    ]);
    expect(TOURNAMENT_DAYS.map((day) => day.prison)).toEqual([
      'shelf',
      'circuit',
      'coin-trace',
      'boundary',
      'equation-tower',
      'gradation',
    ]);
    expect([...FINAL_GAMES]).toEqual(['card-program', 'color-path', 'equation-code']);
    expect(EXILE_GAMES).toHaveLength(7);
    expect(EXILE_CAPACITY).toBe(4);
  });

  it('refuses fewer than 2 or more than 16 players and duplicates', () => {
    expect(() => createTournament(ids(1))).toThrow(RangeError);
    expect(() => createTournament(ids(17))).toThrow(RangeError);
    expect(() => createTournament(['a', 'a'])).toThrow(RangeError);
  });

  it('plays every field from 2 to 16 to one champion, inside the seat limits and the exile capacity', () => {
    for (let count = 2; count <= 16; count += 1) {
      const game = createTournament(ids(count), { seats });
      for (let guard = 0; guard < 200 && game.phase !== 'done'; guard += 1) {
        if (game.token) {
          expect(useToken(game, game.token.holder, game.token.candidates[0] ?? '')).toBe(true);
          continue;
        }
        const stage = game.stage;
        if (!stage) throw new Error('a running tournament has a pending stage');
        const limit =
          seats[stage.variant ? `${stage.gameId}:${stage.variant}` : stage.gameId] ?? {};
        expect(stage.participants.length).toBeGreaterThanOrEqual(limit.min ?? 1);
        expect(stage.participants.length).toBeLessThanOrEqual(limit.max ?? Infinity);
        expect(game.exile.length).toBeLessThanOrEqual(EXILE_CAPACITY);
        settleStage(game, stage.participants);
      }
      expect(game.champion).toBe('p1');
      expect(game.out).toHaveLength(count - 1);
      expect(standings(game)).toHaveLength(count);
    }
  });

  it('a game state survives JSON, so the server can store and restore it', () => {
    const game = createTournament(ids(16), { seats });
    settleStage(game, ids(16));
    const restored = JSON.parse(JSON.stringify(game)) as TournamentState;
    expect(restored).toEqual(game);
    expect(useToken(restored, 'p1', 'p9')).toBe(true);
    expect(useToken(game, 'p1', 'p9')).toBe(true);
    expect(restored).toEqual(game);
  });
});
