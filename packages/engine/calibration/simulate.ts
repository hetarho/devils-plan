/// <reference types="node" />
// Bot level calibration (GAMES-20): one bot seat against reference seats over seeded matches, per bot level, on the
// workspace engines. Ported from games/calibration/simulate.mjs.
// Usage: pnpm calibrate <game> [--matches 400] [--seed 1] [--levels beginner,normal] [--seats N] [--variant V]
//   [--step 1–5, default 3]
// Several values of one bot constant in one command: pnpm calibrate:sweep (calibration/sweep.ts).
// Not part of `pnpm test`; a full run takes minutes. The output depends only on the arguments.
//
// One adapter per game names its engine, table size, create options and the reference player (ported by T186–T189).
// `demo` runs the harness with a first-control player.

import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { BOT_LEVEL_IDS, isBotLevel, type BotLevel } from '../src/bots.ts';
import { GAME_LEVEL_IDS, type GameLevel } from '../src/levels.ts';
import { createRng, shuffle } from '../src/rng.ts';
import { range } from '../src/toolkit.ts';
import type { Millis, SeatInfo } from '../src/types.ts';
import { createGomokuReference } from './reference-gomoku.ts';
import {
  createPiggyReference,
  createWordReference,
  loadWordData,
  wordEditionFromEnv,
} from './reference-bluff-word.ts';
import { createCodeReference, createCardMemoryReference } from './reference-cards-memory.ts';
import { createGemReference, createHitReference } from './reference-cards-trade.ts';
import { createEitherReference } from './reference-either.ts';
import { createEquationReference, createGradationReference } from './reference-duels.ts';
import { createFenceReference, createTowerReference } from './reference-logic.ts';
import { createAuctionReference, createMarketReference } from './reference-market-auction.ts';
import {
  createCubeReference,
  createCubeSeatReference,
  createFlagSeatReference,
} from './reference-quiz.ts';
import { createJanggiReference, createLinkReference } from './reference-arena-duels.ts';
import { createPieceReference, createSymmetryReference } from './reference-pieces.ts';
import { createHeavyReference } from './reference-heavy.ts';
import { createRectReference, createSpotReference } from './reference-arena-races.ts';
import {
  createClassicWallReference,
  createHiLoReference,
  createHoldReference,
  createLoneReference,
} from './reference-legend.ts';
import { createRouletteReference } from './reference-roulette.ts';
import { createWallReference } from './reference-wall.ts';
import { runRegistry, runStages, type Adapter, type Reference, type Scores } from './harness.ts';

export { percent, signed, wilson } from './harness.ts';

const BOT = 'bot';

// One on one, the bot leads the even matches and follows in the odd ones. The engine draws the order from the seed
// by shuffling the two seats, so the seats go in the order that puts the bot where the match needs it.
const alternateLead: NonNullable<Adapter['players']> = (_seats, level, index, seed) => {
  const players: SeatInfo[] = [
    { name: BOT, bot: true, botDifficulty: level },
    { name: 'r1', bot: false },
  ];
  const botFirst = shuffle(createRng(seed), [0, 1])[0] === 0;
  return botFirst === (index % 2 === 0) ? players : players.reverse();
};

/** Demo reference for the harness: it plays the first control its own view offers and waits otherwise. It shows
 *  the loop works; it is not an average player and its rates are not calibration results. */
const createFirstControlReference = (): Reference => ({
  plan(view: unknown, now: Millis) {
    const groups = (
      view as { groups?: { controls?: { action?: unknown; disabled?: boolean }[] }[] }
    ).groups;
    const control = (groups ?? [])
      .flatMap((group) => group.controls ?? [])
      .find((entry) => entry.action && !entry.disabled);
    return control ? { at: now, move: control.action } : null;
  },
});

// The room's piece ledger for one match: every seat starts with the room default of one piece (GAMES-6).
const withPieces = (seats: number): Record<string, unknown> => ({
  pieces: range(seats).map(() => 1),
});

const seatKey = (index: number): string => `p${String(index)}`;
const byIndex = (seats: number, values: Record<string, number>): Scores =>
  range(seats).map((index) => values[seatKey(index)] ?? 0);

// Rectangle Count places as scores: a winner scores above every seat that did not win, the earlier winner higher.
interface RectLike {
  seats: { team?: string; left?: boolean }[];
  teams: { id: string; won: number; score: number; members: number[] }[];
  needed: number;
}
const rectPlaces = (state: unknown): Scores => {
  const game = state as RectLike;
  return game.seats.map((seat) => {
    const team = game.teams.find((entry) => entry.id === seat.team);
    return seat.left ? -1 : team?.won ? 1000 - team.won : (team?.score ?? 0);
  });
};

const rectReference = createRectReference;

// Two complete three-person teams, one all bots and one all reference players. Rotate the seats and table numbers.
const rectTeams: Adapter = {
  game: 'rect-sum',
  seats: 6,
  teamSize: 3,
  reference: rectReference,
  players(seats, level, index) {
    const order = [BOT, 'r1', 'bot2', 'r2', 'bot3', 'r3'];
    const from = index % seats;
    return [...order.slice(from), ...order.slice(0, from)].map((name): SeatInfo => ({
      name,
      bot: name.startsWith(BOT),
      botDifficulty: level,
    }));
  },
  prepare(engine, state, seats, index) {
    let current = state;
    for (const [seat, player] of seats.entries()) {
      const team = (Number(player.bot) + index) % 2;
      const outcome = engine.act(current, seat, { type: 'join', team }, 0);
      if ('reason' in outcome) throw new Error(`Could not seat ${player.name}: ${outcome.reason}`);
      current = outcome.state;
    }
    return current;
  },
  // The bot's team first, then the reference team, each by its win order or score.
  scores(state) {
    const game = state as RectLike & { seats: { name: string }[] };
    const own = (team: RectLike['teams'][number]): boolean =>
      team.members.some((member) => game.seats[member]?.name === BOT);
    const value = (team: RectLike['teams'][number]): number =>
      team.won ? 1000 - team.won : team.score;
    return [...game.teams.filter(own), ...game.teams.filter((team) => !own(team))].map(value);
  },
  scoreBot: 0,
};

export const adapters: Record<string, Adapter> = {
  demo: { game: 'draw-limit', seats: 4, reference: createFirstControlReference },
  // HIT, STAY turns each piece into a chip before the first hand; Gem Black Market opens with the first-seat auction.
  'draw-limit': {
    game: 'draw-limit',
    seats: 4,
    reference: createHitReference,
    options: withPieces,
  },
  'gem-exchange': {
    game: 'gem-exchange',
    seats: 4,
    reference: createGemReference,
    options: withPieces,
  },
  // Mystery Exchange: 24 rounds. Auction Bingo: seven named-box auctions over the public card.
  market: {
    game: 'market',
    seats: 4,
    reference: createMarketReference,
    options: withPieces,
  },
  'auction-mosaic': {
    game: 'auction-mosaic',
    seats: 4,
    reference: createAuctionReference,
    options: withPieces,
  },
  // Rectangle Count, individual: every seat plays alone, ranked by the match's own order. `--variant exile` swaps in
  // the exile match: one correct call survives, measured as survival against that share. Team mode is a two-team
  // win rate, a tie counting half.
  'rect-sum': {
    game: 'rect-sum',
    seats: 4,
    reference: rectReference,
    options: (seats) => ({ rectSolo: range(seats) }),
    scores: rectPlaces,
    variants: {
      team: rectTeams,
      exile: {
        game: 'rect-sum',
        seats: 4,
        reference: rectReference,
        measure: 'survival',
        survived: (state, engine, bot) =>
          ((engine as { result?: (state: unknown) => { scores: number[] } | null }).result?.(state)
            ?.scores[bot] ?? 0) >= 1,
        average: (state) => (state as RectLike).needed / (state as RectLike).seats.length,
      },
    },
  },
  // Spot the Difference: three scenes, five changed cells each, the two lowest seats out.
  'spot-diff': { game: 'spot-diff', seats: 4, reference: createSpotReference },
  // Card Janggi, best of three, and Color Link, best of five; the measure is the match winner.
  'card-program': {
    game: 'card-program',
    seats: 2,
    reference: createJanggiReference,
    options: () => ({ leadSeated: true }),
  },
  'color-path': {
    game: 'color-path',
    seats: 2,
    reference: createLinkReference,
    options: () => ({ leadSeated: true }),
  },
  // Piggy Bank: the clock steps by at most 1 s, since a beginner match can run past 50 000 s of table time.
  'coin-trace': {
    game: 'coin-trace',
    seats: 4,
    reference: createPiggyReference,
    tick: 1000,
  },
  'word-compass': {
    game: 'word-compass',
    seats: 4,
    reference: createWordReference,
    // The engine reads the association data handed in once, before its first match.
    options: (seats) => {
      const edition = wordEditionFromEnv();
      loadWordData(edition);
      return { ...withPieces(seats), ...(edition !== undefined && { edition }) };
    },
    tick: 1000,
  },
  gradation: { game: 'gradation', seats: 3, reference: createGradationReference },
  'equation-code': { game: 'equation-code', seats: 2, reference: createEquationReference },
  // Exile races: every match deals its own board, so N matches are N legal boards.
  'piece-fit': {
    game: 'piece-fit',
    seats: 4,
    reference: createPieceReference,
    tick: 250,
  },
  symmetric: {
    game: 'symmetric',
    seats: 3,
    reference: createSymmetryReference,
    tick: 250,
  },
  'loop-fence': {
    game: 'loop-fence',
    seats: 4,
    reference: createFenceReference,
    tick: Infinity,
  },
  'equation-tower': {
    game: 'equation-tower',
    seats: 3,
    reference: createTowerReference,
    tick: 1000,
  },
  'memory-hands': {
    game: 'memory-hands',
    seats: 4,
    reference: createCardMemoryReference,
    tick: 250,
  },
  'secret-code': {
    game: 'secret-code',
    seats: 4,
    reference: createCodeReference,
    tick: 250,
  },
  // Either Or, four seats: the match measure is the relative rank of the final ranking; `stages` adds the bot's rank
  // in the cube stage (solve order, unsolved seats last) and in Garden (its settled Garden points).
  'branch-choice': {
    game: 'branch-choice',
    seats: 4,
    reference: createEitherReference(createCubeReference),
    options: withPieces,
    tick: 250,
    stages: {
      cube: (state) => {
        const game = state as { rank: string[]; players: unknown[] };
        return byIndex(
          game.players.length,
          Object.fromEntries(game.rank.map((id, index) => [id, -index])),
        );
      },
      garden: (state) => {
        const game = state as {
          garden: { seats: { id: string; points: number }[] };
          players: unknown[];
        };
        return byIndex(
          game.players.length,
          Object.fromEntries(game.garden.seats.map((seat) => [seat.id, seat.points])),
        );
      },
    },
  },
  // Room-flow games: the legacy simulator replayed the server's race and scoring rules; here the engine itself runs.
  'cube-count': {
    game: 'cube-count',
    seats: 4,
    reference: createCubeSeatReference,
    header: { replay: 'room flow replay', measure: 'rank by solve order' },
  },
  'flag-memory': {
    game: 'flag-memory',
    seats: 3,
    reference: createFlagSeatReference,
    header: { replay: 'room flow replay', measure: 'rank by match score' },
  },
  // Heavy 13, four seats: two sets of seven rounds on three shared stands, ranked by fewest penalties.
  shelf: {
    game: 'shelf',
    seats: 4,
    reference: createHeavyReference,
    header: { replay: 'table engine', measure: 'rank by penalties and their order' },
  },
  wall: {
    game: 'boundary',
    seats: 2,
    reference: createWallReference,
    measure: 'duel',
    players: alternateLead,
  },
  // The legend games (T303): relative rank at a table of N, the bot among scripted reference seats.
  'hi-lo': {
    game: 'hi-lo',
    seats: 4,
    reference: createHiLoReference,
    tick: Infinity,
    header: { replay: 'table engine', measure: 'rank by chips' },
  },
  'lone-number': {
    game: 'lone-number',
    seats: 5,
    reference: createLoneReference,
    tick: Infinity,
    header: { replay: 'table engine', measure: 'rank by the survival order' },
  },
  'hold-bid': {
    game: 'hold-bid',
    seats: 4,
    reference: createHoldReference,
    tick: Infinity,
    header: { replay: 'table engine', measure: 'rank by 표식 and remaining budget' },
  },
  // Wall Go season 2 rules: two seats are a duel, three seats a table.
  'wall-classic': {
    game: 'boundary',
    seats: 2,
    reference: createClassicWallReference,
    options: () => ({ variant: 'classic' }),
    measure: 'duel',
    players: alternateLead,
  },
  'wall-classic-3': {
    game: 'boundary',
    seats: 3,
    reference: createClassicWallReference,
    options: () => ({ variant: 'classic' }),
    header: { replay: 'table engine', measure: 'rank by the area ranking' },
  },
  gomoku: {
    game: 'link-auction',
    seats: 2,
    reference: createGomokuReference,
    measure: 'duel',
    players: alternateLead,
  },
  // Six seats; survival of the bot seat against the table's share of safe tiles.
  roulette: {
    game: 'circuit',
    seats: 6,
    reference: createRouletteReference,
    measure: 'table',
    survived() {
      throw new Error('Russian Roulette survival is read once its engine is ported (T136)');
    },
  },
};

export interface SimulateOptions {
  game: string;
  matches: number;
  seed: number;
  levels: readonly BotLevel[];
  seats?: number | undefined;
  variant?: string | undefined;
  step?: GameLevel | undefined;
}

export const knownGames = (): string[] => Object.keys(adapters);

export function parseOptions(argv: readonly string[]): SimulateOptions {
  const [game, ...rest] = argv;
  const flags: Record<string, string | undefined> = {
    matches: '400',
    seed: '1',
    levels: BOT_LEVEL_IDS.join(','),
    seats: undefined,
    variant: undefined,
    step: undefined,
  };
  for (let index = 0; index < rest.length; index += 2) {
    const name = (rest[index] ?? '').replace(/^--/, '');
    if (!Object.hasOwn(flags, name)) throw new Error(`unknown option ${rest[index] ?? ''}`);
    flags[name] = rest[index + 1];
  }
  if (!game || !adapters[game]) {
    throw new Error(`unknown game ${game ?? ''}; known: ${knownGames().join(', ')}`);
  }
  const levels = String(flags.levels).split(',');
  if (!levels.every(isBotLevel)) throw new Error(`levels are ${BOT_LEVEL_IDS.join(', ')}`);
  const step = GAME_LEVEL_IDS.find((id) => id === flags.step);
  if (flags.step !== undefined && !step) throw new Error(`steps are ${GAME_LEVEL_IDS.join(', ')}`);
  return {
    game,
    matches: Number(flags.matches),
    seed: Number(flags.seed),
    levels,
    ...(flags.seats !== undefined && { seats: Number(flags.seats) }),
    ...(flags.variant !== undefined && { variant: flags.variant }),
    ...(step && { step }),
  };
}

export async function simulate({
  game,
  matches,
  seed,
  levels,
  seats,
  variant,
  step,
}: SimulateOptions): Promise<string> {
  // A variant with its own measure has its own adapter.
  const base = adapters[game];
  if (!base) throw new Error(`unknown game ${game}`);
  const adapter = (variant ? base.variants?.[variant] : undefined) ?? base;
  const options = { name: game, matches, seed, levels, seats, variant, step };
  return adapter.stages ? runStages(adapter, options) : runRegistry(adapter, options);
}

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(realpathSync(entry)).href) {
  console.log(await simulate(parseOptions(process.argv.slice(2))));
}
