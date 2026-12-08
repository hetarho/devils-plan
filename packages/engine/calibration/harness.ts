// Shared calibration harness (GAMES-20) over the workspace engines: one bot seat among reference seats, driven
// through the engine's own create, view, act and advance as the room server does (ARCH-7). Ported from
// games/calibration/harness.mjs; the clock, the seat rotation, the seeds and the table text are the legacy ones.
//
// A reference: `adapter.reference(seat, seed, context)` returns `{ plan(view, now) }`. `plan` returns null or
// `{ at, move }`, where `at ≥ now` is when the seat acts. A reference sees only `engine.view(state, seat)` of its
// own seat, never the state.

import { BOT_LEVEL_IDS, type BotLevel } from '../src/bots.ts';
import { DEFAULT_GAME_LEVEL, type GameLevel } from '../src/levels.ts';
import { createRng, int } from '../src/rng.ts';
import { loadEngine, type GameId } from '../src/registry.ts';
import { isRejection, type AnyEngine, type Millis, type SeatInfo } from '../src/types.ts';

const STEP_CAP = 200000;
const DEFAULT_TICK = 500;

export interface Plan {
  at: Millis;
  move: unknown;
}

export interface Reference {
  plan(view: unknown, now: Millis): Plan | null;
}

export interface ReferenceContext {
  seats: number;
  variant: string | undefined;
  /** The seat's own name, which some views use to label what belongs to it. */
  name: string;
  /** The game step the match is dealt at (GAMES-10), so a reference reads the step's public rules. */
  step: GameLevel;
}

/** The score of every seat by seat index for a finished game. */
export type Scores = readonly number[];

export interface Adapter {
  /** The catalogue game the match runs on. */
  game: GameId;
  /** The calibration table size. */
  seats: number;
  /** A reference player for a seat index, seeded. */
  reference(seat: number, seed: number, context: ReferenceContext): Reference;
  /** The engine's create options besides difficulty and the bot level; called once per match. */
  options?(seats: number): Record<string, unknown>;
  /** The clock steps by at most this many ms; Infinity jumps straight to the next planned time. */
  tick?: number;
  /** Header words of a room-flow game: what the replay is called and what is measured. */
  header?: { replay: string; measure: string };
  /**
   * `rank` (default) reads the engine result. `survival` reads `survived` against `average`. `duel` is a one-on-one
   * win rate, draws counting half; `table` is `survival` printed as the table game's own survival table.
   */
  measure?: 'rank' | 'survival' | 'duel' | 'table';
  /** Overrides the outcome order of a finished state. */
  scores?(state: unknown, engine: AnyEngine): Scores;
  /** The bot's index in the scores the adapter returns, when they are not by seat (team tables). */
  scoreBot?: number;
  /** Survival measure: did the bot survive, and the table's survival share. */
  survived?(state: unknown, engine: AnyEngine, bot: number): boolean;
  average?(state: unknown, engine: AnyEngine): number;
  /** Team tables: bots per team; the table must have `seats` seats. */
  teamSize?: number;
  /** Seat the match from the rotation index; default is the bot at `index % seats` among references. */
  players?(seats: number, level: BotLevel, index: number, seed: number): SeatInfo[];
  /** Runs before the first step, e.g. to join teams; returns the state to play on. */
  prepare?(engine: AnyEngine, state: unknown, seats: readonly SeatInfo[], index: number): unknown;
  /** Stages measured besides the match: the outcome order of each stage from the finished state. */
  stages?: Record<string, (state: unknown) => Scores>;
  /** A measure of its own, run in place of this adapter: variants by name. */
  variants?: Record<string, Adapter>;
}

const need = <T>(value: T | undefined, what: string): T => {
  if (value === undefined) throw new Error(`missing ${what}`);
  return value;
};

/** The bot's seat index in a rotation. */
export const botSeat = (seats: number, match: number): number => match % seats;

// The bot's relative rank from a match's scores: the seats it beats plus half the seats it ties, over the other seats.
// With two seats this is the win rate with draws counting half.
export function relativeRank(scores: Scores, bot: number): number {
  const own = need(scores[bot], 'bot score');
  const others = scores.filter((_, seat) => seat !== bot);
  if (!others.length) throw new Error('a relative rank needs at least two seats');
  return (
    others.reduce((total, score) => total + (own > score ? 1 : own === score ? 0.5 : 0), 0) /
    others.length
  );
}

/** The bot's share of first place, split between the seats tied for it. */
export function winShare(scores: Scores, bot: number): number {
  const high = Math.max(...scores);
  return scores[bot] === high ? 1 / scores.filter((value) => value === high).length : 0;
}

/** Mean of per-match values with a normal 95% interval: mean ± 1.96 × sd / √n. */
export function meanInterval(values: readonly number[], z = 1.96) {
  const n = values.length;
  const mean = values.reduce((total, value) => total + value, 0) / n;
  const variance =
    n > 1 ? values.reduce((total, value) => total + (value - mean) ** 2, 0) / (n - 1) : 0;
  const spread = z * Math.sqrt(variance / n);
  return { mean, low: Math.max(0, mean - spread), high: Math.min(1, mean + spread) };
}

/** 95% Wilson score interval for a rate over n matches. */
export function wilson(rate: number, n: number, z = 1.96): [number, number] {
  const center = rate + (z * z) / (2 * n);
  const spread = z * Math.sqrt((rate * (1 - rate)) / n + (z * z) / (4 * n * n));
  const scale = 1 + (z * z) / n;
  return [Math.max(0, (center - spread) / scale), Math.min(1, (center + spread) / scale)];
}

export const percent = (value: number): string => (value * 100).toFixed(1).padStart(5);
export const signed = (value: number): string =>
  (value >= 0 ? '+' : '-') + (Math.abs(value) * 100).toFixed(1).padStart(4);

/** The match seeds of a run: every level meets the same ones, so the levels differ only in the bot. */
export function matchSeeds(seed: number, matches: number): number[] {
  const rng = createRng(seed);
  return Array.from({ length: matches }, () => int(rng, 1, 2147483646));
}

/** The seats of a match: reference seats fill in order and the bot sits at `index % seats`. */
export function seatPlayers(seats: number, level: BotLevel, match: number): SeatInfo[] {
  const players: SeatInfo[] = Array.from({ length: seats - 1 }, (_, index) => ({
    name: `r${String(index + 1)}`,
    bot: false,
  }));
  players.splice(botSeat(seats, match), 0, { name: 'bot', bot: true, botDifficulty: level });
  return players;
}

/** The settled scores by seat index from the engine's `result`, else the plain `result` of the state. */
export function resultScores(engine: AnyEngine, state: unknown): Scores | null {
  const result = (engine as { result?: (state: unknown) => { scores: number[] } | null }).result;
  if (result) return result.call(engine, state)?.scores ?? null;
  const plain = (state as { result?: { scores?: Record<string, number> | number[] } | null })
    .result;
  if (!plain?.scores) return null;
  if (Array.isArray(plain.scores)) return plain.scores;
  const keyed = plain.scores;
  const seats = (state as { seats?: unknown[] }).seats?.length ?? Object.keys(keyed).length;
  return Array.from({ length: seats }, (_, index) => keyed[`p${String(index)}`] ?? 0);
}

export interface MatchRun {
  state: unknown;
  engine: AnyEngine;
  bot: number;
}

/** The scores of a finished run. */
const settled = (run: MatchRun): Scores =>
  need(resultScores(run.engine, run.state) ?? undefined, 'result');

export interface MatchSpec {
  level: BotLevel;
  seed: number;
  index: number;
  seats: number;
  variant: string | undefined;
  /** The game step; step 3 when absent (GAMES-20 measures at step 3). */
  step?: GameLevel | undefined;
}

/**
 * Plays one match. The clock moves to the earliest of the references' planned times, the engine's next deadline
 * and now + tick; the match advances to it, then each due reference acts on its current view. Stops once the
 * engine reports a result.
 */
export async function playMatch(adapter: Adapter, spec: MatchSpec): Promise<MatchRun> {
  const { level, seed, index, seats, variant } = spec;
  const step = spec.step ?? DEFAULT_GAME_LEVEL;
  const engine = await loadEngine(adapter.game);
  const players = adapter.players?.(seats, level, index, seed) ?? seatPlayers(seats, level, index);
  const options = {
    difficulty: step,
    botDifficulty: level,
    ...adapter.options?.(seats),
    ...(variant && { matchVariant: variant }),
  };
  const context = `${adapter.game} match ${String(seed)} at ${level}, step ${step}`;
  let { state, deadline } = engine.create(options, seed, players, 0);
  if (adapter.prepare) {
    state = adapter.prepare(engine, state, players, index);
    ({ state, deadline } = engine.advance(state, 0));
  }
  const bot = players.findIndex((player) => player.bot && player.botDifficulty === level);
  const run: MatchRun = { state, engine, bot: bot < 0 ? botSeat(seats, index) : bot };
  const references = players
    .map((player, seat) => ({ player, seat }))
    .filter(({ player }) => !player.bot)
    .map(({ player, seat }, order) => ({
      seat,
      reference: adapter.reference(seat, seed * 7 + order + 1, {
        seats,
        variant,
        name: player.name,
        step,
      }),
    }));
  const tick = adapter.tick ?? DEFAULT_TICK;
  let now = 0;
  const finished = (): boolean => resultScores(engine, state) !== null;
  for (let turn = 0; turn < STEP_CAP; turn += 1) {
    ({ state, deadline } = engine.advance(state, now));
    run.state = state;
    if (finished()) return run;
    let acted = false;
    const later: number[] = [];
    for (const { seat, reference } of references) {
      const plan = reference.plan(engine.view(state, seat), now);
      if (!plan) continue;
      if (plan.at > now) {
        later.push(plan.at);
        continue;
      }
      const outcome = engine.act(state, seat, plan.move, now);
      if (isRejection(outcome)) {
        throw new Error(
          `${context}: reference ${String(seat)} move ${JSON.stringify(plan.move)} rejected: ${outcome.reason}`,
        );
      }
      ({ state, deadline } = outcome);
      run.state = state;
      acted = true;
      if (finished()) return run;
    }
    // A reference that acted lets the match settle at the same moment before the clock moves.
    if (acted) continue;
    const due = deadline !== null && Number.isFinite(deadline) && deadline > now ? [deadline] : [];
    now = Math.min(now + tick, ...later, ...due);
  }
  throw new Error(`${context} did not finish in ${String(STEP_CAP)} steps`);
}

export interface RunOptions {
  name: string;
  matches: number;
  seed: number;
  levels: readonly BotLevel[];
  seats?: number | undefined;
  variant?: string | undefined;
  /** The game step every match is dealt at; step 3 when absent. */
  step?: GameLevel | undefined;
}

/** The header lines of a registry table, as the legacy simulator printed them. */
export function tableHeader(adapter: Adapter, options: RunOptions & { seats: number }): string[] {
  const { name, matches, seed, seats, variant } = options;
  const measure = adapter.measure ?? 'rank';
  const total = `matches ${String(matches)} per level | seed ${String(seed)}`;
  const rotation = `bot seat index rotates 0–${String(seats - 1)} among ${String(seats - 1)} reference seats`;
  if (measure === 'duel') {
    return [
      `game ${name} | ${total} | bot seat alternates first and second`,
      'level     wins draws losses  rate   95% interval',
    ];
  }
  if (measure === 'table') {
    return [
      `game ${name} | ${total} | ${rotation}`,
      'level     survived  rate  table   diff   95% interval',
    ];
  }
  const units = adapter.teamSize ? seats / adapter.teamSize : seats;
  const table = adapter.teamSize
    ? `${String(seats)} seats, ${String(adapter.teamSize)} bots vs ${String(adapter.teamSize)} reference players, rotating seats and tables`
    : `${String(seats)} seats, ${rotation}`;
  const lines = [
    `game ${name} (${adapter.header?.replay ?? `${adapter.game}${variant ? ` ${variant}` : ''}`}) | ${total} | ` +
      `${table} | measure ${adapter.header?.measure ?? measure}`,
  ];
  if (measure === 'survival') lines.push('level     survived  rate target   diff   95% interval');
  else lines.push(`level      rate target   95% interval${units > 2 ? '   1/N wins share' : ''}`);
  return lines;
}

/** One level's row of a rank table. */
export function rankRow(
  level: string,
  scores: readonly Scores[],
  bots: readonly number[],
  units: number,
): string {
  const { mean, low, high } = meanInterval(
    scores.map((row, index) => relativeRank(row, need(bots[index], 'bot seat'))),
  );
  let line = `${level.padEnd(9)} ${percent(mean)}% ${percent(0.5)}% ${percent(low)}–${percent(high)}%`;
  if (units > 2) {
    const wins =
      scores.reduce(
        (total, row, index) => total + winShare(row, need(bots[index], 'bot seat')),
        0,
      ) / scores.length;
    line += ` ${percent(wins)}% ${percent(1 / units)}%`;
  }
  return line;
}

/**
 * Runs every level over the same match seeds and prints each level's measure against its target.
 * measure "rank" (default): relative rank from the engine result, or adapter.scores(state) when the adapter
 * overrides it. measure "survival": adapter.survived for the bot seat against adapter.average, the table's share.
 */
export async function runRegistry(adapter: Adapter, options: RunOptions): Promise<string> {
  const { name, matches, seed, levels, variant } = options;
  const seats = options.seats ?? adapter.seats;
  if (!Number.isInteger(seats) || seats < 2)
    throw new Error('a calibration table needs at least two seats');
  if (adapter.teamSize && seats !== adapter.seats) {
    throw new Error(`${name} ${variant ?? ''} requires ${String(adapter.seats)} seats`);
  }
  const units = adapter.teamSize ? seats / adapter.teamSize : seats;
  const seeds = matchSeeds(seed, matches);
  const lines = tableHeader(adapter, { ...options, seats });
  for (const level of levels) {
    const runs: MatchRun[] = [];
    for (const [index, match] of seeds.entries()) {
      runs.push(
        await playMatch(adapter, { level, seed: match, index, seats, variant, step: options.step }),
      );
    }
    if (adapter.measure === 'duel') {
      let wins = 0;
      let draws = 0;
      for (const run of runs) {
        const outcome = relativeRank(settled(run), run.bot);
        if (outcome === 1) wins += 1;
        else if (outcome > 0) draws += 1;
      }
      const rate = (wins + draws / 2) / matches;
      const [low, high] = wilson(rate, matches);
      lines.push(
        `${level.padEnd(9)} ${String(wins).padStart(4)} ${String(draws).padStart(5)} ${String(matches - wins - draws).padStart(6)} ${percent(rate)}% ${percent(low)}–${percent(high)}%`,
      );
      continue;
    }
    if (adapter.measure === 'survival' || adapter.measure === 'table') {
      const survived = runs.filter((run) =>
        adapter.survived?.(run.state, run.engine, run.bot),
      ).length;
      const rate = survived / matches;
      const target =
        runs.reduce((total, run) => total + (adapter.average?.(run.state, run.engine) ?? 0), 0) /
        matches;
      const [low, high] = wilson(rate, matches);
      lines.push(
        `${level.padEnd(9)} ${String(survived).padStart(8)} ${percent(rate)}% ${percent(target)}% ${signed(rate - target)} ${percent(low)}–${percent(high)}%`,
      );
      continue;
    }
    const scores = runs.map((run) => adapter.scores?.(run.state, run.engine) ?? settled(run));
    lines.push(
      rankRow(
        level,
        scores,
        runs.map((run) => adapter.scoreBot ?? run.bot),
        units,
      ),
    );
  }
  return lines.join('\n');
}

/** A registry match with measured stages: per level the match rank and the bot's rank in each stage. */
export async function runStages(adapter: Adapter, options: RunOptions): Promise<string> {
  const { name, matches, seed, levels } = options;
  const seats = options.seats ?? adapter.seats;
  const stages = adapter.stages ?? {};
  const seeds = matchSeeds(seed, matches);
  const lines = [
    `game ${name} | matches ${String(matches)} per level | seed ${String(seed)} | ${String(seats)} seats, bot seat index rotates ` +
      `0–${String(seats - 1)} among ${String(seats - 1)} reference seats | measure rank, stages ${Object.keys(stages).join(', ')}`,
    'level     measure    rate target   95% interval   1/N wins share',
  ];
  for (const level of levels) {
    const runs: MatchRun[] = [];
    for (const [index, match] of seeds.entries()) {
      runs.push(
        await playMatch(adapter, {
          level,
          seed: match,
          index,
          seats,
          variant: undefined,
          step: options.step,
        }),
      );
    }
    const measures: [string, (run: MatchRun) => Scores][] = [
      ['match', (run) => settled(run)],
      ...Object.entries(stages).map(([stage, scoresOf]): [string, (run: MatchRun) => Scores] => [
        stage,
        (run) => scoresOf(run.state),
      ]),
    ];
    for (const [measure, scoresOf] of measures) {
      const scores = runs.map(scoresOf);
      const bots = runs.map((run) => run.bot);
      const { mean, low, high } = meanInterval(
        scores.map((row, index) => relativeRank(row, need(bots[index], 'bot seat'))),
      );
      const wins =
        scores.reduce(
          (total, row, index) => total + winShare(row, need(bots[index], 'bot seat')),
          0,
        ) / matches;
      lines.push(
        `${level.padEnd(9)} ${measure.padEnd(8)} ${percent(mean)}% ${percent(0.5)}% ${percent(low)}–${percent(high)}% ${percent(wins)}% ${percent(1 / seats)}%`,
      );
    }
  }
  return lines.join('\n');
}

export { BOT_LEVEL_IDS };
