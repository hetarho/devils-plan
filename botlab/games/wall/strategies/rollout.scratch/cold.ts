// Time of module load and of the first decisions in a fresh process.
const t0 = performance.now();
const mod = await import('../rollout.ts');
const loadMs = performance.now() - t0;
import { duelBoard, play, SETUP, MOVE } from '../../core.ts';
import { seeded } from '../../../../kit/types.ts';
const s = mod.default({});
const b = duelBoard(0);
const random = seeded(5); const memo = {};
const times: number[] = [];
while (b.phase !== 2 && times.length < 8) {
  const t = performance.now();
  const turn = s.decide(b, { seat: b.turn, budgetMs: 100, random, memo });
  times.push(performance.now() - t);
  play(b, turn as never);
}
console.log('load', loadMs.toFixed(0), 'ms; first decisions', times.map((x) => x.toFixed(0)).join(' '));
