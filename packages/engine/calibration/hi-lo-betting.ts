/// <reference types="node" />
// 하나와 스물 betting measure (GAMES-26 r48, T338): how often a first betting round reaches the cap, how long a match
// lasts and how many seats go all-in, over whole matches played through the workspace engine on fixed seeds.
// Usage: node packages/engine/calibration/hi-lo-betting.ts [--matches 200] [--seed 1] [--level normal]
// Two tables are measured: six computers at the level, and the host's observed table of two seats that only call (or
// check) with four computers at the level. A call-only seat is a scripted seat here, not a bot level: its betting
// steps are played by this script and everything else (discards, equations) by the computer at the level.
// Not part of `pnpm test`. No clock and no randomness outside the engine's seeded RNG: the output depends only on the
// arguments. T339 reuses `measure`.

import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { isBotLevel, type BotLevel } from '../src/bots.ts';
import engine, { type HiLoState } from '../src/games/hi-lo.ts';
import { isRejection, type SeatInfo } from '../src/types.ts';

export interface BettingMeasure {
  matches: number;
  /** Betting rounds measured: every round whose first betting round opened with a stake possible. */
  rounds: number;
  cappedFirstRounds: number;
  /** Rounds played in each match, sorted. */
  lengths: number[];
  /** Seats with no chips left that were still in when the equations opened, over the rounds that reached them. */
  allInSeats: number;
  equationRounds: number;
}

export interface Table {
  /** How many seats only call or check, taken from the last seat backwards. */
  callOnly: number;
  seats: number;
  level: BotLevel;
}

const MAX_STEPS = 200_000;

/** Plays one match to its end and adds what it shows to `into`. */
function playMatch(table: Table, seed: number, into: BettingMeasure): void {
  const seats: SeatInfo[] = Array.from({ length: table.seats }, (_, index) => ({
    name: `컴퓨터 ${String(index + 1)}`,
    bot: true,
    botDifficulty: table.level,
  }));
  const scripted = (index: number) => index >= table.seats - table.callOnly;
  const first = engine.create({}, seed, seats, 0);
  let state: HiLoState = first.state;
  let next = first.deadline;
  let now = 0;
  const capped = new Set<number>();
  const betRound = new Set<number>();
  const counted = new Set<number>();
  for (let step = 0; next !== null && step < MAX_STEPS; step += 1) {
    now = next;
    if (state.phase === 'bet' && state.actor !== null && scripted(state.actor)) {
      const seat = state.seats[state.actor];
      if (seat) {
        const action = state.bet > seat.put ? { type: 'call' } : { type: 'check' };
        // a hair before the seat's own think time, so the engine has not yet played its step for it
        const moved = engine.act(state, state.actor, action, Math.max(now - 1, 0));
        if (!isRejection(moved)) {
          state = moved.state;
          next = moved.deadline;
        }
      }
    } else {
      const moved = engine.advance(state, now);
      state = moved.state;
      next = moved.deadline;
    }
    if (state.phase === 'bet' && state.betting === 1) {
      betRound.add(state.round);
      if (state.cap >= 1 && state.bet >= state.cap) capped.add(state.round);
    }
    if (state.phase === 'equation' && !counted.has(state.round)) {
      counted.add(state.round);
      into.equationRounds += 1;
      into.allInSeats += state.seats.filter(
        (seat) => seat.dealt && !seat.folded && seat.chips === 0,
      ).length;
    }
  }
  into.matches += 1;
  into.rounds += betRound.size;
  into.cappedFirstRounds += capped.size;
  into.lengths.push(state.round);
}

/** Plays `matches` matches of `table` on seeds `seed`, `seed + 1`, … */
export function measure(table: Table, matches: number, seed: number): BettingMeasure {
  const out: BettingMeasure = {
    matches: 0,
    rounds: 0,
    cappedFirstRounds: 0,
    lengths: [],
    allInSeats: 0,
    equationRounds: 0,
  };
  for (let index = 0; index < matches; index += 1) playMatch(table, seed + index, out);
  out.lengths.sort((a, b) => a - b);
  return out;
}

const quantile = (sorted: readonly number[], share: number): number => {
  if (!sorted.length) return 0;
  const position = (sorted.length - 1) * share;
  const low = Math.floor(position);
  const high = Math.ceil(position);
  return (sorted[low] ?? 0) + ((sorted[high] ?? 0) - (sorted[low] ?? 0)) * (position - low);
};

export function report(label: string, result: BettingMeasure): string {
  const percent = (part: number, whole: number) =>
    whole ? `${((part / whole) * 100).toFixed(1)}%` : '-';
  const [q1, median, q3] = [0.25, 0.5, 0.75].map((share) => quantile(result.lengths, share));
  return [
    `${label}: ${String(result.matches)} matches, ${String(result.rounds)} rounds measured`,
    `  first betting round at the cap: ${String(result.cappedFirstRounds)} (${percent(result.cappedFirstRounds, result.rounds)})`,
    `  match length in rounds: median ${String(median)}, quartiles ${String(q1)}–${String(q3)}`,
    `  all-in seats per round: ${(result.allInSeats / Math.max(1, result.equationRounds)).toFixed(2)} over ${String(result.equationRounds)} rounds that reached the equations`,
  ].join('\n');
}

function main(): void {
  const args = process.argv.slice(2);
  const value = (name: string, fallback: string) => {
    const at = args.indexOf(`--${name}`);
    return at >= 0 ? (args[at + 1] ?? fallback) : fallback;
  };
  const matches = Number(value('matches', '200'));
  const seed = Number(value('seed', '1'));
  const level = value('level', 'normal');
  if (!isBotLevel(level)) throw new Error(`unknown bot level ${level}`);
  console.log(`level ${level}, seeds ${String(seed)}–${String(seed + matches - 1)}`);
  console.log(report('six computers', measure({ seats: 6, callOnly: 0, level }, matches, seed)));
  console.log(
    report(
      'host table: two call-only seats and four computers',
      measure({ seats: 6, callOnly: 2, level }, matches, seed),
    ),
  );
}

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(realpathSync(entry)).href) main();
