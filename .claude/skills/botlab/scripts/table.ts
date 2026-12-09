// Builds a decision table: for every position, what each listed option (a player spec) would play, and how good each
// of those turns really is by Monte Carlo judging, as two independent halves `a` and `b` so that a chooser can be
// scored on the half it did not see. The table is the cheap test bench for every "who should pick among these"
// question: read it with ladder.ts, ask models about it with ask.ts.
//   node <kit>/table.ts --game <id> --positions <file.jsonl> --options a,b,c --out <table.jsonl>
//        (an option is a player spec, or alias=spec to give it a short name)
//        [--playouts 60] [--budget 100] [--workers N] [--limit N]
//        [--where feature=value[,feature=value]]   only positions whose features match (one kind of decision)
//        [--noise 0.25]   how often the playout's cheap policy strays (0.15 by default with --policy)
//        [--policy <player spec>[,<spec>…] [--policy-budget 3]]   playouts by that player instead of the game's
//        cheap policy: needed when the options are stronger than the cheap policy (see judge.ts). With several
//        specs the playouts are shared between them: `a` and `b` are the means, and every option also gets `worst`,
//        its value against the rival it does worst against. Where seats choose in secret or at the same time, the
//        playout player IS the assumed opponent: list more than one.
//        [--commit]   with --policy: after an option's turn the seat keeps playing as that option to the end (rivals
//        play as --policy). Use it for styles and whole strategies, where the question is "which one suits this
//        position", and where a shared playout player would favour the option most like itself.
// Rows already in --out are kept when they were built from the same position, options and judging flags, so an
// interrupted run resumes; anything else is rebuilt.
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { NOISE, judge, judgeBy } from './judge.ts';
import { flags, loadLab, option } from './labs.ts';
import { seeded, seen } from './types.ts';

const args = flags(process.argv.slice(2));
const game = args.get('game');
if (!game) throw new Error('missing --game');
const options = (args.get('options') ?? '').split(',').filter(Boolean).map(option);
const names = options.map((entry) => entry.name);
if (names.length < 2) throw new Error('--options needs at least two player specs');
const positions = args.get('positions');
if (!positions) throw new Error('missing --positions');
const out = args.get('out') ?? positions.replace(/\.jsonl$/, '.table.jsonl');
const playouts = Number(args.get('playouts') ?? '60');
const budgetMs = Number(args.get('budget') ?? '100');
const limit = Number(args.get('limit') ?? '1000000');
const rivals = (args.get('policy') ?? '').split(',').filter(Boolean);
const policyBudget = Number(args.get('policy-budget') ?? '3');
const noise = Number(args.get('noise') ?? (rivals.length ? '0.15' : String(NOISE)));
const commit = args.has('commit');
if (commit && !rivals.length) throw new Error('--commit needs --policy (the player the rivals are played by)');
const where = (args.get('where') ?? '').split(',').filter(Boolean).map((pair) => pair.split('=') as [string, string]);
/** How the row was built: a row built another way is not reused. */
const how = JSON.stringify({ options: options.map((entry) => `${entry.name}=${entry.spec}`), playouts, noise, rivals, policyBudget, commit });
const lines = (file: string): string[] => (existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : []);
interface Built {
  id: string;
  state: unknown;
  how?: string;
}
const reusable = (line: string, state: unknown): boolean => {
  const row = JSON.parse(line) as Built;
  return row.how === how && JSON.stringify(row.state) === JSON.stringify(state);
};

if (!args.has('shard')) {
  // the parent: split the work across processes, then gather the shards in position order
  const workers = Math.max(1, Number(args.get('workers') ?? Math.max(1, availableParallelism() - 2)));
  const started = Date.now();
  await Promise.all(
    Array.from({ length: workers }, (_, shard) =>
      new Promise<void>((resolve, reject) => {
        const child = spawn(process.execPath, [...process.argv.slice(1), '--shard', `${String(shard)}/${String(workers)}`], {
          stdio: ['ignore', 'inherit', 'inherit'],
        });
        child.on('error', reject);
        child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`table shard exited ${String(code)}`))));
      }),
    ),
  );
  const rows = new Map<string, string>();
  for (const line of lines(out)) rows.set((JSON.parse(line) as Built).id, line);
  // every shard file of this table, including those a run with more workers left behind
  for (const part of Array.from({ length: 64 }, (_, shard) => `${out}.${String(shard)}`)) {
    for (const line of lines(part)) rows.set((JSON.parse(line) as Built).id, line);
    if (existsSync(part)) rmSync(part);
  }
  const wanted = lines(positions).slice(0, limit).map((line) => JSON.parse(line) as Built);
  const kept = wanted
    .map((position) => rows.get(position.id))
    .filter((line, index): line is string => line !== undefined && reusable(line, (wanted[index] as Built).state));
  writeFileSync(out, kept.length ? `${kept.join('\n')}\n` : '');
  console.log(`${String(kept.length)} rows → ${out} (${((Date.now() - started) / 1000).toFixed(0)} s)`);
} else {
  const [shard, shards] = (args.get('shard') as string).split('/').map(Number) as [number, number];
  const lab = await loadLab(game);
  const { model } = lab;
  const strategies = await Promise.all(options.map((entry) => lab.strategy(entry.spec)));
  const yardsticks = await Promise.all(rivals.map((spec) => lab.strategy(spec)));
  const part = `${out}.${String(shard)}`;
  const built = new Map<string, string>();
  for (const line of [...lines(out), ...lines(part)]) built.set((JSON.parse(line) as Built).id, line);
  for (const [index, line] of lines(positions).slice(0, limit).entries()) {
    if (index % shards !== shard) continue;
    const { id, seats, state: packed } = JSON.parse(line) as { id: string; seats: number; state: unknown };
    const old = built.get(id);
    if (old !== undefined && reusable(old, packed)) continue;
    const state = model.unpack(packed);
    const seat = model.turn(state);
    const features = model.features(state, seat);
    if (where.some(([feature, value]) => String(features[feature]) !== value)) continue;
    const proposals: { name: string; key: string }[] = [];
    const turns = new Map<string, unknown>();
    for (const [which, strategy] of strategies.entries()) {
      // every option decides on its own copy of what the seat may see, with its own seeded random
      const turn = await strategy.decide(seen(model, state, seat), { seat, budgetMs, random: seeded(index * 131 + which + 1), memo: {} });
      const key = model.key(turn);
      turns.set(key, turn);
      proposals.push({ name: names[which] as string, key });
    }
    const half = Math.max(1, Math.floor(playouts / 2));
    const random = seeded(index * 7919 + 17);
    // with --commit every option is judged on its own continuation, even when two of them propose the same turn here
    const judged = commit ? proposals : [...turns.keys()].map((key) => ({ name: '', key }));
    const list = judged.map((entry) => turns.get(entry.key));
    const own = commit ? strategies.map((strategy) => ({ strategy, budgetMs })) : undefined;
    let values: { a: number; b: number; worst?: number }[];
    if (yardsticks.length) {
      const each = Math.max(1, Math.floor(half / yardsticks.length));
      const perRival: { a: number[]; b: number[] }[] = [];
      for (const yardstick of yardsticks) {
        perRival.push({
          a: await judgeBy(model, yardstick, policyBudget, state, seat, list, each, random, noise, own),
          b: await judgeBy(model, yardstick, policyBudget, state, seat, list, each, random, noise, own),
        });
      }
      values = list.map((_, which) => {
        const a = perRival.reduce((sum, rival) => sum + (rival.a[which] as number), 0) / perRival.length;
        const b = perRival.reduce((sum, rival) => sum + (rival.b[which] as number), 0) / perRival.length;
        const worst = Math.min(...perRival.map((rival) => ((rival.a[which] as number) + (rival.b[which] as number)) / 2));
        return perRival.length > 1 ? { a, b, worst } : { a, b };
      });
    } else {
      const a = judge(model, state, seat, list, half, random, noise);
      const b = judge(model, state, seat, list, half, random, noise);
      values = list.map((_, which) => ({ a: a[which] as number, b: b[which] as number }));
    }
    const byKey = new Map(judged.map((entry, which) => [entry.key, values[which] as { a: number; b: number }]));
    const row = proposals.map((entry, which) => ({ ...entry, ...(commit ? (values[which] as { a: number; b: number }) : (byKey.get(entry.key) as { a: number; b: number })) }));
    appendFileSync(part, `${JSON.stringify({ id, seats, seat, state: packed, features, options: row, how })}\n`);
  }
}
