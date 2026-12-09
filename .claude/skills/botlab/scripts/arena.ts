// The arena: schedules matches, runs them across worker processes, and prints a markdown report.
//
//   node <kit>/arena.ts duel   --game <id> --a X --b Y [--pairs 50]
//   node <kit>/arena.ts league --game <id> --players a,b,c [--pairs 20]
//   node <kit>/arena.ts table  --game <id> --players a,b,c [--rounds 30]      one fixed table, seats rotated
//   node <kit>/arena.ts trio   --game <id> --focus X --field Y [--field2 Z] [--rounds 30]   = table X,Y,Z
// Common: [--opening book|own] [--budget 100] [--workers N] [--seed 1] [--out file.jsonl] [--quiet]
//         --out is written fresh on every run (an earlier file of that name is replaced, never appended to).
//
// A pair is one seed played from both sides, so an opening never favours one player. A table round plays one seed
// once per seat rotation, so every player sits in every seat of the same opening.
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { loadavg, availableParallelism } from 'node:os';
import { flags } from './labs.ts';
import { runMatches } from './pool.ts';
import { elo, meanInterval, pairedScore, percent, ratings, table, wilson } from './stats.ts';
import type { MatchResult, MatchSpec } from './types.ts';

const [command = '', ...rest] = process.argv.slice(2);
const args = flags(rest);
const text = (name: string, fallback?: string): string => {
  const value = args.get(name) ?? fallback;
  if (value === undefined) throw new Error(`missing --${name}`);
  return value;
};
const game = text('game');
const opening = text('opening', 'book') as 'book' | 'own';
const budgetMs = Number(text('budget', '100'));
const seed0 = Number(text('seed', '1'));
const workers = args.has('workers') ? Number(args.get('workers')) : undefined;
const out = args.get('out');
const quiet = args.has('quiet');

const spec = (id: string, players: string[], seed: number): MatchSpec => ({ id, game, players, seed, opening, budgetMs });

let fresh = true;
async function run(specs: MatchSpec[]): Promise<MatchResult[]> {
  const started = Date.now();
  if (out && fresh) {
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, '');
    fresh = false;
  }
  const results = await runMatches(specs, {
    ...(workers !== undefined && { workers }),
    onResult: (result, done, total) => {
      if (out) {
        mkdirSync(dirname(out), { recursive: true });
        appendFileSync(out, `${JSON.stringify(result)}\n`);
      }
      if (result.error) console.error(`match ${result.id} failed: ${result.error.split('\n')[0] ?? ''}`);
      if (!quiet && (done % Math.max(1, Math.floor(total / 10)) === 0 || done === total)) {
        process.stderr.write(`  ${String(done)}/${String(total)} matches, ${((Date.now() - started) / 1000).toFixed(0)} s\n`);
      }
    },
  });
  voided.push(...results.filter((result) => result.error));
  return results.filter((result) => !result.error);
}
/** Matches that gave no result (a thrown error, or hung and killed): not counted, but always reported. */
const voided: MatchResult[] = [];

/** Time and fault lines for every player that appeared, and how loaded the machine was. */
function conduct(results: readonly MatchResult[]): string {
  const stats = new Map<string, { n: number; total: number; cpu: number; max: number; maxCpu: number; faults: number; report: Record<string, number> }>();
  for (const result of results) {
    for (const [seat, name] of result.players.entries()) {
      const entry = stats.get(name) ?? { n: 0, total: 0, cpu: 0, max: 0, maxCpu: 0, faults: 0, report: {} };
      const decisions = result.decisions[seat] ?? 0;
      entry.n += decisions;
      entry.total += (result.meanMs[seat] ?? 0) * decisions;
      entry.cpu += (result.cpuMs?.[seat] ?? NaN) * decisions;
      entry.max = Math.max(entry.max, result.maxMs[seat] ?? 0);
      entry.maxCpu = Math.max(entry.maxCpu, result.maxCpuMs?.[seat] ?? NaN);
      entry.faults += result.faults[seat] ?? 0;
      // numbers a strategy left in memo.report (a chooser's turns, splits, failed) are summed
      const report = (result.detail.reports as (Record<string, unknown> | null)[] | undefined)?.[seat];
      for (const [key, value] of Object.entries(report ?? {})) {
        if (typeof value === 'number') entry.report[key] = (entry.report[key] ?? 0) + value;
      }
      stats.set(name, entry);
    }
  }
  const extra = [...new Set([...stats.values()].flatMap((entry) => Object.keys(entry.report)))];
  const lines = table(
    ['player', 'decisions', 'mean ms', 'mean CPU ms', 'max ms', 'max CPU ms', 'faults', ...extra],
    [...stats].map(([name, entry]) => [
      name,
      entry.n,
      entry.n ? (entry.total / entry.n).toFixed(1) : '—',
      entry.n && Number.isFinite(entry.cpu) ? (entry.cpu / entry.n).toFixed(1) : '—',
      entry.max.toFixed(0),
      entry.n && Number.isFinite(entry.maxCpu) ? entry.maxCpu.toFixed(0) : '—',
      entry.faults,
      ...extra.map((key) => entry.report[key] ?? ''),
    ]),
  );
  // how many games were really different: the same players producing the same detail is the same game again
  const seen = new Set(results.map((result) => JSON.stringify([result.players, { ...result.detail, reports: undefined }])));
  const same = results.length - seen.size;
  const repeat = same > results.length / 4 ? ` Only ${String(seen.size)} of ${String(results.length)} games differ: the sample is smaller than it looks (more openings, not more games).` : '';
  const load = loadavg()[0] ?? 0;
  const cores = availableParallelism();
  const warning = load > cores ? ' The machine was overloaded: wall-clock times are inflated and time-limited strategies searched less; rerun on a quiet machine before trusting close results.' : '';
  const lost = voided.length
    ? `\n\n**${String(voided.length)} match(es) gave no result and are not counted** (${[...new Set(voided.map((result) => `${result.players.join(' / ')}, seed ${String(result.seed)}: ${(result.error ?? '').split('\n')[0] ?? ''}`))].join('; ')}). Replay one alone to find the player that hangs or throws; an entry that does is not ranked.`
    : '';
  return `${lines}\n\nDistinct games: ${String(seen.size)} of ${String(results.length)}.${repeat} Load at the end: ${load.toFixed(1)} on ${String(cores)} cores.${warning}${lost}`;
}

function duelSpecs(a: string, b: string, pairs: number, tag: string): MatchSpec[] {
  const specs: MatchSpec[] = [];
  for (let pair = 0; pair < pairs; pair += 1) {
    const seed = seed0 + pair;
    specs.push(spec(`${tag}|${String(pair)}|ab`, [a, b], seed), spec(`${tag}|${String(pair)}|ba`, [b, a], seed));
  }
  return specs;
}

/** A's results against B from a duel's matches: win/draw/loss, the paired score and its interval. */
function duelSummary(all: readonly MatchResult[], a: string) {
  // a pair counts only when both of its games gave a result: half a pair would favour whoever sat in the lost game
  const halves = new Map<string, number>();
  for (const result of all) {
    const pair = result.id.slice(0, result.id.lastIndexOf('|'));
    halves.set(pair, (halves.get(pair) ?? 0) + 1);
  }
  const results = all.filter((result) => halves.get(result.id.slice(0, result.id.lastIndexOf('|'))) === 2);
  const sums = new Map<string, number>();
  let wins = 0;
  let draws = 0;
  let losses = 0;
  for (const result of results) {
    const seat = result.id.endsWith('|ab') ? 0 : 1;
    if (result.players[seat] !== a) throw new Error('duel seat mismatch');
    const score = result.score[seat] ?? 0;
    if (score === 1) wins += 1;
    else if (score === 0) losses += 1;
    else draws += 1;
    const pair = result.id.slice(0, result.id.lastIndexOf('|'));
    sums.set(pair, (sums.get(pair) ?? 0) + score);
  }
  const complete = [...sums.values()];
  const paired = pairedScore(complete);
  const games = wins + draws + losses;
  const split = games > 0 && complete.every((sum) => sum === 1);
  if (games > 0 && !split && paired.high - paired.low < 1e-9) {
    // every pair ended the same way (40 losses of 40): the spread between pairs is zero, which is not certainty
    const [low, high] = wilson(paired.mean, games);
    return { wins, draws, losses, games, split, ...paired, low, high };
  }
  return { wins, draws, losses, games, split, ...paired };
}

if (command === 'duel') {
  const a = text('a');
  const b = text('b');
  const pairs = Number(text('pairs', '50'));
  const results = await run(duelSpecs(a, b, pairs, `${a} vs ${b}`));
  const s = duelSummary(results, a);
  console.log(`## ${a} vs ${b} — ${String(s.games)} games (${String(pairs)} mirrored openings, opening ${opening}, budget ${String(budgetMs)} ms)\n`);
  console.log(table(['A', 'wins', 'draws', 'losses', 'score', '95% interval', 'Elo'], [[a, s.wins, s.draws, s.losses, percent(s.mean), `${percent(s.low)} – ${percent(s.high)}`, Number.isFinite(elo(s.mean)) ? elo(s.mean).toFixed(0) : s.games === 0 ? '—' : s.mean > 0.5 ? '+∞' : '−∞']]));
  if (s.split) console.log('\nEvery pair split one game each: on these openings the two players are exactly equal (for deterministic players this is the self-play gate passing).');
  console.log(`\n${conduct(results)}`);
} else if (command === 'league') {
  const players = text('players').split(',');
  const pairs = Number(text('pairs', '20'));
  const specs: MatchSpec[] = [];
  for (let i = 0; i < players.length; i += 1) {
    for (let j = i + 1; j < players.length; j += 1) {
      specs.push(...duelSpecs(players[i] as string, players[j] as string, pairs, `${players[i] as string} vs ${players[j] as string}`));
    }
  }
  const results = await run(specs);
  const wins = players.map(() => players.map(() => 0));
  const cells = players.map(() => players.map(() => '—'));
  for (let i = 0; i < players.length; i += 1) {
    for (let j = i + 1; j < players.length; j += 1) {
      const tag = `${players[i] as string} vs ${players[j] as string}|`;
      const s = duelSummary(results.filter((result) => result.id.startsWith(tag)), players[i] as string);
      (wins[i] as number[])[j] = s.wins + s.draws / 2;
      (wins[j] as number[])[i] = s.losses + s.draws / 2;
      (cells[i] as string[])[j] = percent(s.mean, 0);
      (cells[j] as string[])[i] = percent(1 - s.mean, 0);
    }
  }
  const rated = ratings(players, wins);
  const order = players.map((_, index) => index).sort((x, y) => (rated[y] as number) - (rated[x] as number));
  console.log(`## League — ${String(players.length)} players, ${String(pairs * 2)} games a pairing (opening ${opening}, budget ${String(budgetMs)} ms)\n`);
  console.log(
    table(
      ['#', 'player', 'rating', 'score', ...order.map((index) => String(order.indexOf(index) + 1))],
      order.map((i, rank) => {
        const total = (wins[i] as number[]).reduce((sum, value) => sum + value, 0);
        const games = pairs * 2 * (players.length - 1);
        return [rank + 1, players[i] as string, (rated[i] as number).toFixed(0), percent(total / games), ...order.map((j) => (cells[i] as string[])[j] as string)];
      }),
    ),
  );
  console.log(`\nA pairing of ${String(pairs * 2)} games has a 95% interval of about ±${percent(1.96 * Math.sqrt(0.25 / (pairs * 2)), 0)}.\n\n${conduct(results)}`);
} else if (command === 'trio' || command === 'table') {
  const rounds = Number(text('rounds', '30'));
  const lineup = command === 'trio' ? [text('focus'), text('field'), args.get('field2') ?? text('field')] : text('players').split(',');
  const seats = lineup.length;
  if (seats < 3) throw new Error('a table needs three or more players (use duel for two)');
  const specs: MatchSpec[] = [];
  for (let round = 0; round < rounds; round += 1) {
    for (let shift = 0; shift < seats; shift += 1) {
      const players = lineup.map((_, seat) => lineup[(seat + shift) % seats] as string);
      specs.push(spec(`t|${String(round)}|${String(shift)}`, players, seed0 + round));
    }
  }
  const results = await run(specs);
  // per lineup slot: the score, and every mark the lab reports
  const markNames = [...new Set(results.flatMap((result) => Object.keys(result.marks ?? {})))];
  const slots = lineup.map(() => ({ score: [] as number[], marks: markNames.map(() => [] as number[]) }));
  for (const result of results) {
    const shift = Number(result.id.split('|')[2]);
    for (let seat = 0; seat < seats; seat += 1) {
      const slot = slots[(seat + shift) % seats] as (typeof slots)[number];
      slot.score.push(result.score[seat] ?? 0);
      markNames.forEach((name, which) => (slot.marks[which] as number[]).push(result.marks?.[name]?.[seat] ?? 0));
    }
  }
  const even = (values: number[][]): string => percent(values.flat().reduce((sum, value) => sum + value, 0) / Math.max(1, values.flat().length));
  console.log(`## Table of ${String(seats)}: ${String(results.length)} games (${String(rounds)} seeds × ${String(seats)} seat rotations, opening ${opening}, budget ${String(budgetMs)} ms)\n`);
  console.log(
    table(
      ['slot', 'player', 'games', `score (even = ${even(slots.map((slot) => slot.score))})`, '95% interval', ...markNames.flatMap((name, which) => [`${name} (even = ${even(slots.map((slot) => slot.marks[which] as number[]))})`, '95% interval'])],
      slots.map((slot, index) => {
        const cell = (values: number[]): [string, string] => {
          const mean = meanInterval(values).mean;
          const [low, high] = wilson(mean, values.length);
          return [percent(mean), `${percent(low)} – ${percent(high)}`];
        };
        return [index + 1, lineup[index] as string, slot.score.length, ...cell(slot.score), ...markNames.flatMap((_, which) => cell(slot.marks[which] as number[]))];
      }),
    ),
  );
  console.log(`\n${conduct(results)}`);
} else {
  console.error('usage: arena.ts duel|league|table|trio --game <id> … (see the header of this file)');
  process.exit(2);
}
