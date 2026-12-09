import { MOVE, SETUP, duelBoard, legalTurns, play, type Board } from '../../core.ts';
import { prospects } from '../../expert.ts';
import { advance, fromBoard, genTurns, make, scan, unmake, contested } from '../mcts.fast.ts';
let seed = 99;
const rnd = (): number => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
const boards: Board[] = [];
for (let g = 0; g < 200; g += 1) {
  const b = duelBoard(g % 2);
  while (b.phase === SETUP) { let c = Math.floor(rnd() * 49); while (b.occupied[c]) c = Math.floor(rnd() * 49); play(b, { place: c, kind: 0 }); }
  const stop = Math.floor(rnd() * 25);
  for (let k = 0; k < stop && b.phase === MOVE; k += 1) { const l = legalTurns(b); play(b, l[Math.floor(rnd() * l.length)]!); }
  if (b.phase === MOVE) boards.push(b);
}
const out = new Int32Array(1024);
for (let pass = 0; pass < 2; pass += 1) {
  let t0 = performance.now(); let evals = 0;
  for (let rep = 0; rep < 20; rep += 1) for (const b of boards) {
    const p = fromBoard(b); const n = genTurns(p, b.turn, out);
    for (let i = 0; i < n; i += 1) { const t = out[i]!; make(p, t); advance(p, b.turn); unmake(p, t); evals += 1; }
  }
  const ms = performance.now() - t0;
  console.log(`fast child evals: ${evals} in ${ms.toFixed(0)} ms = ${(ms * 1000 / evals).toFixed(2)} us each`);
}
const t0 = performance.now(); let pe = 0;
for (const b of boards) { pe += prospects(b, b.turn, true).length; }
const ms = performance.now() - t0;
console.log(`expert prospects: ${pe} in ${ms.toFixed(0)} ms = ${(ms * 1000 / pe).toFixed(2)} us each`);
const ps = boards.map((b) => fromBoard(b));
const bench = (name: string, f: (p: ReturnType<typeof fromBoard>, b: Board) => void, reps = 2000): void => {
  const t = performance.now();
  for (let r = 0; r < reps; r += 1) for (let i = 0; i < ps.length; i += 1) f(ps[i]!, boards[i]!);
  console.log(`${name}: ${(((performance.now() - t) * 1e6) / (reps * ps.length)).toFixed(0)} ns`);
};
bench('genTurns', (p, b) => { genTurns(p, b.turn, out); });
bench('scan', (p) => { scan(p); });
bench('scan+contested', (p) => { scan(p); contested(p); });
bench('advance', (p, b) => { advance(p, b.turn); p.turn = b.turn; });
