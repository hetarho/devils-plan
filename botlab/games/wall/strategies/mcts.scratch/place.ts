import { SETUP, duelBoard, trioBoard, legalTurns, play, type Board } from '../../core.ts';
import { placements } from '../../expert.ts';
import make from '../mcts.ts';
let seed = 3;
const rnd = (): number => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
for (const place of ['0', '1']) {
  const strat = make({ place });
  for (const trio of [false, true]) {
    const b: Board = trio ? trioBoard() : duelBoard(0);
    const memo = {};
    const out: string[] = [];
    while (b.phase === SETUP) {
      const t0 = performance.now();
      const turn = strat.decide(b, { seat: b.turn, budgetMs: 100, random: rnd, memo }) as { place: number; kind: number };
      const ms = performance.now() - t0;
      if (!legalTurns(b).some((x) => x.place === turn.place && x.kind === turn.kind)) throw new Error('illegal placement');
      out.push(`${turn.place}/${turn.kind} ${ms.toFixed(0)}ms (expert top ${placements(b, b.turn)[0]!.cell})`);
      play(b, turn);
    }
    console.log(`place=${place} ${trio ? 'trio' : 'duel'}: ${out.join(', ')}`);
  }
}
