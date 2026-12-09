import { MOVE, SETUP, duelBoard, trioBoard, legalTurns, play, setupKinds, type Board } from '../../core.ts';
import { DEFAULTS, decideMove } from '../mcts.ts';
let seed = 7;
const rnd = (): number => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
const P = { ...DEFAULTS, reuse: 0, alpha: Number(process.argv[2] ?? 0) };
for (const trio of [false, true]) {
  const its: number[] = [];
  for (let g = 0; g < 10; g += 1) {
    const b: Board = trio ? trioBoard() : duelBoard(0);
    while (b.phase === SETUP) { const k = setupKinds(b); let c = Math.floor(rnd() * 49); while (b.occupied[c]) c = Math.floor(rnd() * 49); play(b, { place: c, kind: k[0] }); }
    const stop = Math.floor(rnd() * 20);
    for (let k = 0; k < stop && b.phase === MOVE; k += 1) { const l = legalTurns(b); play(b, l[Math.floor(rnd() * l.length)]!); }
    if (b.phase !== MOVE) continue;
    const st = { iters: 0 };
    const t = performance.now();
    const turn = decideMove(b, b.turn, P, {}, st);
    const legal = legalTurns(b).some((x) => x.from === turn.from && x.to === turn.to && x.brk === turn.brk && x.wall === turn.wall);
    its.push(st.iters);
    if (!legal) throw new Error('illegal');
    void t;
  }
  console.log(trio ? 'trio' : 'duel', 'iters', its.join(' '));
}
