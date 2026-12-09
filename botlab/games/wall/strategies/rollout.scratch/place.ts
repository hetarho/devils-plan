import { duelBoard, trioBoard, play, SETUP, legalTurns } from '../../core.ts';
import { seeded } from '../../../../kit/types.ts';
import rollout from '../rollout.ts';
const s = rollout({});
const random = seeded(3);
for (const b of [duelBoard(0), trioBoard()]) {
  while (b.phase === SETUP) {
    const t0 = performance.now();
    const turn = s.decide(b, { seat: b.turn, budgetMs: 100, random, memo: {} }) as { place: number; kind: number };
    const ms = performance.now() - t0;
    const ok = legalTurns(b).some((x) => x.place === turn.place && x.kind === turn.kind);
    console.log(b.seats, 'seat', b.turn, 'place', turn.place, 'kind', turn.kind, ok ? 'legal' : 'ILLEGAL', ms.toFixed(0), 'ms');
    play(b, turn);
  }
}
