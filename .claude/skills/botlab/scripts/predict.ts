// How predictable a player is: asks it the same position several times, each time with a fresh memory and another
// random seed, and counts how often the answers agree. A player that always answers the same can be read by anyone
// who knows its code. Where seats choose in secret or at the same time (bids, hidden picks) that is a weakness to
// measure before anything else; in open games it says whether a rival can win by predicting its replies.
//   node <kit>/predict.ts --game <id> --positions <file.jsonl> --player <spec> [--repeats 6] [--limit 100] [--budget 100]
import { readFileSync } from 'node:fs';
import { flags, loadLab } from './labs.ts';
import { percent } from './stats.ts';
import { seeded, seen } from './types.ts';

const args = flags(process.argv.slice(2));
const game = args.get('game');
if (!game) throw new Error('missing --game');
const positions = args.get('positions');
if (!positions) throw new Error('missing --positions');
const spec = args.get('player');
if (!spec) throw new Error('missing --player');
const repeats = Math.max(2, Number(args.get('repeats') ?? '6'));
const limit = Number(args.get('limit') ?? '100');
const budgetMs = Number(args.get('budget') ?? '100');
const lab = await loadLab(game);
const { model } = lab;
const player = await lab.strategy(spec);

let rows = 0;
let fixed = 0;
let modal = 0;
let distinct = 0;
for (const [index, line] of readFileSync(positions, 'utf8').split('\n').filter(Boolean).slice(0, limit).entries()) {
  const state = model.unpack((JSON.parse(line) as { state: unknown }).state);
  const seat = model.turn(state);
  const counts = new Map<string, number>();
  for (let repeat = 0; repeat < repeats; repeat += 1) {
    const turn = await player.decide(seen(model, state, seat), { seat, budgetMs, random: seeded(index * 7919 + repeat * 104729 + 1), memo: {} });
    const key = model.key(turn);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  rows += 1;
  if (counts.size === 1) fixed += 1;
  modal += Math.max(...counts.values()) / repeats;
  distinct += counts.size;
}
if (rows === 0) throw new Error('no positions');
console.log(`## How predictable is ${spec}: ${String(rows)} positions, asked ${String(repeats)} times each\n`);
console.log(`- always the same answer on ${percent(fixed / rows)} of positions`);
console.log(`- its most common answer is given ${percent(modal / rows)} of the time (a rival guessing it is right that often)`);
console.log(`- ${(distinct / rows).toFixed(1)} different answers a position on average`);
console.log(
  fixed / rows > 0.9
    ? '\nThis player can be predicted almost always: measure it against a rival that knows its code before trusting its results against rivals that do not.'
    : '',
);
