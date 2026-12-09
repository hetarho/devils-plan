// Builds a file of varied positions for offline analysis: noisy self-play with the game's playout policy, one
// position kept per game at a random askable turn (one per game, so the positions are independent).
//   node <kit>/positions.ts --game <id> --seats 2 --n 300 [--seed 1] [--noise 0.4] --out <file.jsonl>
//        [--where feature=value[,feature=value]]   keep only positions whose features match (a game with more than
//        one kind of decision: one file per kind)
// The file is written fresh. Position ids repeat from file to file: a table built from an older file is rebuilt.
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { flags, loadLab } from './labs.ts';
import { seeded } from './types.ts';

const args = flags(process.argv.slice(2));
const game = args.get('game');
if (!game) throw new Error('missing --game');
const seats = Number(args.get('seats') ?? '2');
const count = Number(args.get('n') ?? '300');
const noise = Number(args.get('noise') ?? '0.4');
const out = args.get('out') ?? `botlab/games/${game}/results/positions-${String(seats)}p.jsonl`;
const random = seeded(Number(args.get('seed') ?? '1') * 9973 + seats);
const { model } = await loadLab(game);
const where = (args.get('where') ?? '').split(',').filter(Boolean).map((pair) => pair.split('=') as [string, string]);
const wanted = (state: unknown): boolean => {
  if (!where.length) return true;
  const features = model.features(state, model.turn(state));
  return where.every(([feature, value]) => String(features[feature]) === value);
};

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, '');
let kept = 0;
let games = 0;
while (kept < count) {
  games += 1;
  if (games > count * 50) throw new Error('too few askable positions: check model.askable and model.policy');
  const state = model.start(seats, random);
  const line: unknown[] = [];
  let guard = 0;
  while (!model.over(state)) {
    guard += 1;
    if (guard > 5000) throw new Error('self-play did not end');
    if ((model.askable?.(state) ?? true) && wanted(state)) line.push(model.pack(model.clone(state)));
    model.play(state, model.policy(state, random, noise));
  }
  if (line.length === 0) continue;
  const at = Math.floor(random() * line.length);
  appendFileSync(out, `${JSON.stringify({ id: `${String(seats)}p-${String(games)}-${String(at)}`, seats, state: line[at] })}\n`);
  kept += 1;
}
console.log(`${String(kept)} positions from ${String(games)} games → ${out}`);
