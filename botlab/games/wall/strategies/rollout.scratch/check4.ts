// placementValues vs expert placements on random setup positions
import { duelBoard, trioBoard, play, SETUP, setupKinds } from '../../core.ts';
import { placements } from '../../expert.ts';
import { fromBoard, placementValues } from '../rollout.fast.ts';
import { seeded } from '../../../../kit/types.ts';
const r = seeded(4);
let bad = 0, n = 0;
const out = new Float64Array(49);
for (let g = 0; g < 300; g++) {
  const b = g % 2 ? duelBoard(g % 4 === 1 ? 0 : 1) : trioBoard();
  while (b.phase === SETUP) {
    const pos = fromBoard(b);
    placementValues(pos, b.setup[b.setupAt]!, out);
    for (const p of placements(b, b.setup[b.setupAt]!)) { n++; if (Math.abs(p.value - out[p.cell]!) > 1e-9) bad++; }
    const kinds = setupKinds(b);
    let c; do { c = Math.floor(r() * 49); } while (b.occupied[c]);
    play(b, { place: c, kind: kinds[Math.floor(r() * kinds.length)]! });
  }
}
console.log('placement values checked', n, 'bad', bad);
