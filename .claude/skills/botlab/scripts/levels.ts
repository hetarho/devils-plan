// Finds a difficulty ladder: which players to offer as levels so that every level clearly beats the one below it.
//
// Candidates come in families, each one way of making a player weaker or stronger (the engine's own levels, a
// search budget, mixed-in slips, different algorithms…). All candidates play a league; their results give one
// strength scale (Bradley–Terry ratings, in Elo points). The ladder is the set of N candidates, from the floor to
// the top, whose smallest step between neighbours is the largest. It is then confirmed on fresh openings: each level
// against the one below it, and a ladder counts as clear only when every such interval lies above 50%.
//
//   node <kit>/levels.ts --game <id> [--pool "family:name=spec,…"] [--levels 5] [--names a,b,c,d,e]
//        [--pairs 6] [--confirm 40] [--seed 1] [--budget 100] [--opening book] [--workers N]
//        [--floor <name>] [--top <name>] [--ladder a,b,c] [--max-ms 300] [--tables 0] [--out <file.json>] [--resume]
// --pool (or the lab's `levels.pool`): each family weakest first. --names: the level names to fill, weakest first.
// --ladder (or the lab's `levels.ladder`): candidate names, weakest first, of a ladder that is already decided (the
//   levels a product ships). It is checked as it is; the ladder the pool would give is reported beside it.
// --max-ms: a candidate whose slowest decision took longer is not offered as a level (it still plays the league).
// --tables R: for games with three or more seats, also seat each level beside two of the level below, R rounds.
// --resume keeps the league games already in <out>.league.jsonl and plays only the missing ones.
// Output: <file.json> for report.ts, and the summary as Markdown on stdout.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { flags, loadLab } from './labs.ts';
import { runMatches } from './pool.ts';
import { pairedScore, percent, ratings, table, wilson } from './stats.ts';
import { seeded, type MatchResult, type MatchSpec } from './types.ts';

const args = flags(process.argv.slice(2));
const game = args.get('game');
if (!game) throw new Error('missing --game');
const lab = await loadLab(game);
const entries = (args.get('pool')?.split(',') ?? lab.levels?.pool ?? []).map((entry) => entry.trim()).filter(Boolean);
if (entries.length < 3) throw new Error('levels: give --pool "family:name=spec,…" or set `levels.pool` in the lab (three candidates or more)');

interface Candidate {
  family: string;
  name: string;
  spec: string;
}
const candidates: Candidate[] = entries.map((entry) => {
  const colon = entry.indexOf(':');
  const equals = entry.indexOf('=', colon);
  if (colon < 1 || equals < 0) throw new Error(`levels: "${entry}" is not family:name=spec`);
  return { family: entry.slice(0, colon), name: entry.slice(colon + 1, equals), spec: entry.slice(equals + 1) };
});
const count = candidates.length;
for (const key of ['name', 'spec'] as const) {
  if (new Set(candidates.map((candidate) => candidate[key])).size !== count) throw new Error(`levels: every candidate needs its own ${key}`);
}
const index = (name: string | undefined, what: string): number | undefined => {
  if (name === undefined) return undefined;
  const at = candidates.findIndex((candidate) => candidate.name === name);
  if (at < 0) throw new Error(`levels: --${what} "${name}" is not a candidate name`);
  return at;
};
const names = (args.get('names')?.split(',') ?? lab.levels?.names ?? []).filter(Boolean);
const fixed = (args.get('ladder')?.split(',') ?? lab.levels?.ladder ?? []).map((name) => name.trim()).filter(Boolean);
const wanted = fixed.length || Number(args.get('levels') ?? (names.length || 5));
if (wanted < 2 || wanted > count) throw new Error(`levels: cannot pick ${String(wanted)} levels from ${String(count)} candidates`);
const pairs = Number(args.get('pairs') ?? '6');
const confirmPairs = Number(args.get('confirm') ?? '40');
const seed0 = Number(args.get('seed') ?? '1');
const budgetMs = Number(args.get('budget') ?? '100');
const opening = (args.get('opening') ?? 'book') as 'book' | 'own';
const workers = args.has('workers') ? Number(args.get('workers')) : undefined;
const maxMs = Number(args.get('max-ms') ?? '300');
const tableRounds = Number(args.get('tables') ?? '0');
const out = args.get('out') ?? `botlab/games/${game}/results/levels.json`;
const leagueFile = out.replace(/\.json$/, '.league.jsonl');
const floorAt = index(args.get('floor') ?? lab.levels?.floor, 'floor');
const topAt = index(args.get('top') ?? lab.levels?.top, 'top');
mkdirSync(dirname(out), { recursive: true });

const match = (id: string, players: string[], seed: number): MatchSpec => ({ id, game, players, seed, opening, budgetMs });
const progress = (label: string) => (_: MatchResult, done: number, total: number) => {
  if (done % Math.max(1, Math.floor(total / 10)) === 0 || done === total) console.error(`${label}: ${String(done)}/${String(total)}`);
};

// ---- 1. the league ----
const leagueSpecs: MatchSpec[] = [];
for (let a = 0; a < count; a += 1) {
  for (let b = a + 1; b < count; b += 1) {
    for (let pair = 0; pair < pairs; pair += 1) {
      const seed = seed0 + pair;
      const tag = `L|${String(a)}|${String(b)}|${String(pair)}`;
      leagueSpecs.push(
        match(`${tag}|ab`, [(candidates[a] as Candidate).spec, (candidates[b] as Candidate).spec], seed),
        match(`${tag}|ba`, [(candidates[b] as Candidate).spec, (candidates[a] as Candidate).spec], seed),
      );
    }
  }
}
const sameMatch = (result: MatchResult, spec: MatchSpec): boolean =>
  result.seed === spec.seed && result.opening === spec.opening && result.players.join('\n') === spec.players.join('\n') && !result.error;
const kept = new Map<string, MatchResult>();
if (args.has('resume') && existsSync(leagueFile)) {
  for (const line of readFileSync(leagueFile, 'utf8').split('\n').filter(Boolean)) {
    const result = JSON.parse(line) as MatchResult;
    const spec = leagueSpecs.find((entry) => entry.id === result.id);
    if (spec && sameMatch(result, spec)) kept.set(result.id, result);
  }
}
writeFileSync(leagueFile, [...kept.values()].map((result) => `${JSON.stringify(result)}\n`).join(''));
const missing = leagueSpecs.filter((spec) => !kept.has(spec.id));
const played = await runMatches(missing, {
  ...(workers !== undefined && { workers }),
  onResult: (result, done, total) => {
    appendFileSync(leagueFile, `${JSON.stringify(result)}\n`);
    progress('league')(result, done, total);
  },
});
const league = [...kept.values(), ...played].filter((result) => !result.error);
const voided = played.filter((result) => result.error).length;

// ---- 2. one strength scale ----
/** Points each candidate took off each other, by mirrored pair: unit[a][b] lists [points of a, points of b] per pair. */
const units = new Map<string, { a: number; b: number; rows: Map<string, [number, number]> }>();
const time = candidates.map(() => ({ decisions: 0, ms: 0, cpu: 0, max: 0, faults: 0 }));
const bySpec = new Map(candidates.map((candidate, at) => [candidate.spec, at]));
for (const result of league) {
  const [, a, b, pair] = result.id.split('|').map(Number) as [number, number, number, number];
  const key = `${String(a)}|${String(b)}`;
  const unit = units.get(key) ?? { a, b, rows: new Map<string, [number, number]>() };
  units.set(key, unit);
  const row = unit.rows.get(String(pair)) ?? [0, 0];
  unit.rows.set(String(pair), row);
  result.players.forEach((spec, seat) => {
    const who = bySpec.get(spec) as number;
    row[who === a ? 0 : 1] += result.score[seat] ?? 0;
    const entry = time[who] as (typeof time)[number];
    const decisions = result.decisions[seat] ?? 0;
    entry.decisions += decisions;
    entry.ms += (result.meanMs[seat] ?? 0) * decisions;
    entry.cpu += (result.cpuMs?.[seat] ?? 0) * decisions;
    entry.max = Math.max(entry.max, result.maxMs[seat] ?? 0);
    entry.faults += result.faults[seat] ?? 0;
  });
}
function scale(pick: (rows: [number, number][]) => [number, number][]): { wins: number[][]; games: number[][]; rating: number[] } {
  const wins = candidates.map(() => Array<number>(count).fill(0));
  const games = candidates.map(() => Array<number>(count).fill(0));
  for (const unit of units.values()) {
    for (const [a, b] of pick([...unit.rows.values()])) {
      (wins[unit.a] as number[])[unit.b] = ((wins[unit.a] as number[])[unit.b] as number) + a;
      (wins[unit.b] as number[])[unit.a] = ((wins[unit.b] as number[])[unit.a] as number) + b;
      (games[unit.a] as number[])[unit.b] = ((games[unit.a] as number[])[unit.b] as number) + a + b;
      (games[unit.b] as number[])[unit.a] = ((games[unit.b] as number[])[unit.a] as number) + a + b;
    }
  }
  return { wins, games, rating: ratings(candidates.map((candidate) => candidate.name), wins) };
}
const { wins, games, rating } = scale((rows) => rows);
// intervals: the league again with its mirrored pairs redrawn, 200 times
const random = seeded(seed0 * 7919 + 31);
const draws = Array.from({ length: 200 }, () => scale((rows) => rows.map(() => rows[Math.floor(random() * rows.length)] as [number, number])).rating);
const interval = candidates.map((_, at) => {
  const sorted = draws.map((draw) => draw[at] as number).sort((a, b) => a - b);
  return [sorted[4] as number, sorted[194] as number] as const;
});
const expected = (a: number, b: number): number => 1 / (1 + 10 ** (((rating[b] as number) - (rating[a] as number)) / 400));
// how well one number per player explains the results: where it does not, strength is not one scale
let squares = 0;
let total = 0;
const upsets: { a: string; b: string; observed: number; expected: number; games: number }[] = [];
for (let a = 0; a < count; a += 1) {
  for (let b = a + 1; b < count; b += 1) {
    const n = (games[a] as number[])[b] as number;
    if (!n) continue;
    const observed = ((wins[a] as number[])[b] as number) / n;
    const model = expected(a, b);
    squares += n * (observed - model) ** 2;
    total += n;
    const spread = Math.sqrt(Math.max(model * (1 - model), 0.02) / n);
    if (Math.abs(observed - model) > 2.5 * spread) {
      upsets.push({ a: (candidates[a] as Candidate).name, b: (candidates[b] as Candidate).name, observed, expected: model, games: n });
    }
  }
}
const fit = Math.sqrt(squares / Math.max(1, total));

// ---- 3. the ladder: N candidates whose smallest step is the largest ----
const eligible = candidates.map((_, at) => at).filter((at) => (time[at] as (typeof time)[number]).max <= maxMs);
const order = [...eligible].sort((a, b) => (rating[a] as number) - (rating[b] as number));
const tooClose = new Set<string>();
const gap = (lower: number, upper: number): number => (rating[upper] as number) - (rating[lower] as number);
function choose(pool: readonly number[], size: number, low?: number, high?: number): number[] | null {
  const sorted = [...pool].sort((a, b) => (rating[a] as number) - (rating[b] as number));
  const first = low ?? (sorted[0] as number);
  const last = high ?? (sorted.at(-1) as number);
  const between = sorted.filter((at) => at !== first && at !== last && gap(first, at) > 0 && gap(at, last) > 0);
  if (size < 2 || between.length < size - 2 || gap(first, last) <= 0) return null;
  let best: number[] | null = null;
  let bestKey: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  const walk = (start: number, chosen: number[]): void => {
    if (chosen.length === size - 2) {
      const ladder = [first, ...chosen, last];
      const steps = ladder.slice(1).map((at, step) => gap(ladder[step] as number, at));
      if (ladder.slice(1).some((at, step) => tooClose.has(`${String(ladder[step])}|${String(at)}`))) return;
      const mean = steps.reduce((sum, value) => sum + value, 0) / steps.length;
      const uneven = steps.reduce((sum, value) => sum + (value - mean) ** 2, 0) / steps.length;
      const families = new Set(ladder.map((at) => (candidates[at] as Candidate).family)).size;
      // the smallest step first; then even steps; then few families, so the levels feel like one opponent
      const key: [number, number, number] = [Math.min(...steps), -uneven, -families];
      if (key[0] > bestKey[0] + 1e-9 || (Math.abs(key[0] - bestKey[0]) <= 1e-9 && (key[1] > bestKey[1] + 1e-9 || (Math.abs(key[1] - bestKey[1]) <= 1e-9 && key[2] > bestKey[2])))) {
        best = ladder;
        bestKey = key;
      }
      return;
    }
    for (let at = start; at < between.length; at += 1) walk(at + 1, [...chosen, between[at] as number]);
  };
  walk(0, []);
  return best;
}

// ---- 4. confirmation on fresh openings: each level against the one below ----
interface Check {
  upper: string;
  lower: string;
  score: number;
  low: number;
  high: number;
  games: number;
  clear: boolean;
  table?: { upper: number; lower: number; games: number };
}
const checks = new Map<string, Check>();
async function confirm(ladder: readonly number[]): Promise<Check[]> {
  const todo = ladder.slice(1).map((upper, step) => [ladder[step] as number, upper] as const).filter(([lower, upper]) => !checks.has(`${String(lower)}|${String(upper)}`));
  const specs: MatchSpec[] = [];
  for (const [lower, upper] of todo) {
    for (let pair = 0; pair < confirmPairs; pair += 1) {
      const seed = seed0 + 104729 + pair;
      const tag = `C|${String(upper)}|${String(lower)}|${String(pair)}`;
      specs.push(
        match(`${tag}|ab`, [(candidates[upper] as Candidate).spec, (candidates[lower] as Candidate).spec], seed),
        match(`${tag}|ba`, [(candidates[lower] as Candidate).spec, (candidates[upper] as Candidate).spec], seed),
      );
    }
    for (let round = 0; round < tableRounds; round += 1) {
      for (let shift = 0; shift < 3; shift += 1) {
        const lineup = [upper, lower, lower].map((_, seat) => [upper, lower, lower][(seat + shift) % 3] as number);
        specs.push(match(`T|${String(upper)}|${String(lower)}|${String(round)}|${String(shift)}`, lineup.map((at) => (candidates[at] as Candidate).spec), seed0 + 224737 + round));
      }
    }
  }
  const results = (await runMatches(specs, { ...(workers !== undefined && { workers }), onResult: progress('confirm') })).filter((result) => !result.error);
  for (const [lower, upper] of todo) {
    const sums = new Map<string, number[]>();
    let seatedUpper = 0;
    let seatedLower = 0;
    let tableGames = 0;
    for (const result of results) {
      const [kind, a, b, unit, shift] = result.id.split('|');
      if (Number(a) !== upper || Number(b) !== lower) continue;
      if (kind === 'C') {
        const at = result.players.indexOf((candidates[upper] as Candidate).spec);
        sums.set(unit as string, [...(sums.get(unit as string) ?? []), result.score[at] ?? 0]);
      } else {
        // the lineup [upper, lower, lower] turned by `shift`: the upper level sits where (seat + shift) % 3 is 0
        const at = (3 - Number(shift)) % 3;
        tableGames += 1;
        seatedUpper += result.score[at] ?? 0;
        seatedLower += ((result.score[(at + 1) % 3] ?? 0) + (result.score[(at + 2) % 3] ?? 0)) / 2;
      }
    }
    const complete = [...sums.values()].filter((scores) => scores.length === 2).map((scores) => (scores[0] as number) + (scores[1] as number));
    const paired = pairedScore(complete);
    const n = complete.length * 2;
    // every pair ending the same way gives a zero-width interval, which is not certainty
    const [low, high] = paired.high - paired.low < 1e-9 ? wilson(paired.mean, n) : [paired.low, paired.high];
    checks.set(`${String(lower)}|${String(upper)}`, {
      upper: (candidates[upper] as Candidate).name,
      lower: (candidates[lower] as Candidate).name,
      score: paired.mean,
      low,
      high,
      games: n,
      clear: low > 0.5,
      ...(tableGames > 0 && { table: { upper: seatedUpper / tableGames, lower: seatedLower / tableGames, games: tableGames } }),
    });
  }
  return ladder.slice(1).map((upper, step) => checks.get(`${String(ladder[step])}|${String(upper)}`) as Check);
}

const widest = choose(order, wanted, floorAt, topAt);
let ladder = fixed.length ? fixed.map((name) => index(name, 'ladder') as number) : widest;
if (!ladder) throw new Error('levels: no ladder fits: fewer eligible candidates between the floor and the top than levels asked for');
let confirmed = await confirm(ladder);
const dropped: string[] = [];
// a ladder that was given is checked as it is; one that was picked is picked again around a step that fails
for (let attempt = 0; !fixed.length && attempt < 3 && confirmed.some((check) => !check.clear); attempt += 1) {
  // a step the fresh openings could not confirm is not a step: forbid it and pick again
  for (const [step, check] of confirmed.entries()) {
    if (!check.clear) {
      tooClose.add(`${String(ladder[step])}|${String(ladder[step + 1])}`);
      dropped.push(`${check.upper} over ${check.lower} (${percent(check.score)}, ${percent(check.low)}–${percent(check.high)})`);
    }
  }
  const next = choose(order, wanted, floorAt, topAt);
  if (!next) break;
  ladder = next;
  confirmed = await confirm(ladder);
}
const clear = confirmed.every((check) => check.clear);

// ---- 5. what each family could offer by itself ----
const families = [...new Set(candidates.map((candidate) => candidate.family))].map((family) => {
  const members = candidates.map((candidate, at) => ({ candidate, at })).filter((entry) => entry.candidate.family === family);
  const listed = members.map((entry) => rating[entry.at] as number);
  const monotone = listed.every((value, at) => at === 0 || value >= (listed[at - 1] as number));
  const own = choose(members.map((entry) => entry.at).filter((at) => eligible.includes(at)), Math.min(wanted, members.length));
  const steps = own ? own.slice(1).map((at, step) => gap(own[step] as number, at)) : [];
  return {
    family,
    members: members.map((entry) => entry.candidate.name),
    monotone,
    span: Math.max(...listed) - Math.min(...listed),
    ladder: own ? own.map((at) => (candidates[at] as Candidate).name) : [],
    smallestStep: steps.length ? Math.min(...steps) : 0,
  };
});

// ---- output ----
const levelNames = ladder.map((_, at) => names[at] ?? `level ${String(at + 1)}`);
const report = {
  game,
  seats: 2,
  made: new Date().toISOString(),
  settings: { pairs, confirmPairs, seed: seed0, budgetMs, opening, maxMs, tableRounds },
  candidates: candidates.map((candidate, at) => {
    const entry = time[at] as (typeof time)[number];
    return {
      ...candidate,
      rating: rating[at] as number,
      low: (interval[at] as readonly [number, number])[0],
      high: (interval[at] as readonly [number, number])[1],
      games: (games[at] as number[]).reduce((sum, value) => sum + value, 0),
      meanMs: entry.decisions ? entry.ms / entry.decisions : 0,
      cpuMs: entry.decisions ? entry.cpu / entry.decisions : 0,
      maxMs: entry.max,
      faults: entry.faults,
      eligible: eligible.includes(at),
    };
  }),
  matrix: wins.map((row, a) => row.map((value, b) => ({ points: value, games: (games[a] as number[])[b] as number }))),
  fit: { rms: fit, upsets },
  families,
  ladder: ladder.map((at, step) => ({ level: levelNames[step] as string, name: (candidates[at] as Candidate).name, family: (candidates[at] as Candidate).family, spec: (candidates[at] as Candidate).spec, rating: rating[at] as number })),
  confirmed,
  dropped,
  clear,
  voided,
  /** With a given ladder: the ladder this pool would have given, and the smallest rating step of each. */
  given: fixed.length
    ? {
        smallestStep: Math.min(...ladder.slice(1).map((at, step) => gap((ladder as number[])[step] as number, at))),
        widest: widest ? widest.map((at) => (candidates[at] as Candidate).name) : [],
        widestStep: widest ? Math.min(...widest.slice(1).map((at, step) => gap(widest[step] as number, at))) : 0,
      }
    : null,
};
writeFileSync(out, `${JSON.stringify(report, null, 1)}\n`);

console.log(`## Difficulty ladder for ${game}: ${clear ? 'every step confirmed' : 'NOT every step confirmed'}\n`);
console.log(
  table(
    ['level', 'player', 'family', 'rating', 'beats the level below (95%)', 'games', ...(tableRounds ? ['at a table of 3: it / each lower'] : []), 'mean ms', 'max ms'],
    report.ladder.map((level, step) => {
      const check = step > 0 ? confirmed[step - 1] : undefined;
      const entry = report.candidates.find((candidate) => candidate.name === level.name) as (typeof report.candidates)[number];
      return [
        level.level,
        level.name,
        level.family,
        level.rating.toFixed(0),
        check ? `${percent(check.score)} (${percent(check.low)}–${percent(check.high)})${check.clear ? '' : ' ✗'}` : '—',
        check ? check.games : '—',
        ...(tableRounds ? [check?.table ? `${percent(check.table.upper)} / ${percent(check.table.lower)}` : '—'] : []),
        entry.meanMs.toFixed(1),
        entry.maxMs.toFixed(0),
      ];
    }),
  ),
);
console.log(`\n### Every candidate on one scale (${String(league.length)} league games; a rating step of 100 is 64%, 200 is 76%, 400 is 91%)\n`);
console.log(
  table(
    ['player', 'family', 'rating (95%)', 'league score', 'mean ms', 'max ms', 'faults', 'note'],
    [...report.candidates]
      .sort((a, b) => b.rating - a.rating)
      .map((entry) => {
        const at = candidates.findIndex((candidate) => candidate.name === entry.name);
        const points = (wins[at] as number[]).reduce((sum, value) => sum + value, 0);
        return [entry.name, entry.family, `${entry.rating.toFixed(0)} (${entry.low.toFixed(0)}…${entry.high.toFixed(0)})`, percent(points / Math.max(1, entry.games)), entry.meanMs.toFixed(1), entry.maxMs.toFixed(0), entry.faults, entry.eligible ? '' : `over ${String(maxMs)} ms: not offered`];
      }),
  ),
);
console.log('\n### What each way of making levels offers by itself\n');
console.log(
  table(
    ['family', 'candidates', 'in order?', 'span', 'its own ladder', 'smallest step'],
    families.map((family) => [family.family, family.members.length, family.monotone ? 'yes' : 'NO', family.span.toFixed(0), family.ladder.join(' < ') || '—', family.smallestStep.toFixed(0)]),
  ),
);
console.log(`\nOne number per player explains the league to within ${percent(fit)} per pairing (root mean square).`);
if (upsets.length) console.log(`Pairings it does not explain (strength is not one scale there): ${upsets.map((upset) => `${upset.a} vs ${upset.b} ${percent(upset.observed)} against ${percent(upset.expected)} expected`).join('; ')}.`);
if (report.given) {
  console.log(
    `\nThe ladder was given. Its smallest step is ${report.given.smallestStep.toFixed(0)} rating points; the widest-stepped ladder of this pool is ${report.given.widest.join(' < ')} (smallest step ${report.given.widestStep.toFixed(0)}).`,
  );
}
if (dropped.length) console.log(`Steps the fresh openings did not confirm, and so replaced: ${dropped.join('; ')}.`);
if (voided) console.log(`${String(voided)} league game(s) gave no result and are not counted.`);
console.log(`\n→ ${out} (league games in ${leagueFile})`);
