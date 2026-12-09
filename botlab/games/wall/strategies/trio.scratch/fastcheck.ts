// Parity + speed of trio.fast.ts against expert.ts on positions from expert games (3-seat and duel boards).
import { DONE, SETUP, duelBoard, play, setupKinds, trioBoard, type Board, type Turn } from '../../core.ts';
import { expertTurn, placements, prospects } from '../../expert.ts';
import { seeded, type Random } from '../../../../kit/types.ts';
import { expertMoveFast, listAt, prospectsFast, toPos } from '../trio.fast.ts';

const games = Number(process.argv[2] ?? 6);
let checked = 0, slowMs = 0, fastMs = 0, pchecked = 0;
for (let g = 0; g < games; g += 1) {
  const seed = 500 + g;
  const r = seeded(seed);
  const b = g % 3 === 2 ? duelBoard(0) : trioBoard();
  // randomise a bit: sometimes play a random legal turn to diversify positions
  while (b.phase !== DONE) {
    let turn: Turn;
    if (b.phase === SETUP) {
      const kinds = setupKinds(b);
      const pool = placements(b, b.turn).slice(0, 8);
      turn = { kind: kinds[Math.floor(r() * kinds.length)] as number, place: (pool[Math.floor(r() * pool.length)] as { cell: number }).cell };
    } else {
      let t = performance.now();
      const slow = expertTurn(b);
      slowMs += performance.now() - t;
      t = performance.now();
      const fast = expertMoveFast(toPos(b), b.turn);
      fastMs += performance.now() - t;
      checked += 1;
      const a = JSON.stringify(slow);
      const c = JSON.stringify(fast ? { from: fast.from, to: fast.to, brk: fast.brk, wall: fast.wall } : null);
      if (a !== c) { console.log(`MISMATCH game ${String(g)} turn ${String(b.built)}: slow ${a} fast ${c}`); process.exit(1); }
      // prospects parity (full order of top 12)
      const ps = prospects(b, b.turn, true).slice(0, 12).map((x) => `${String(x.turn.from)}>${String(x.turn.to)}b${String(x.turn.brk)}w${String(x.turn.wall)}:${x.value.toFixed(6)}`);
      const L = listAt(9);
      const k = prospectsFast(toPos(b), b.turn, true, L, 12);
      const pf: string[] = [];
      for (let i = 0; i < k; i += 1) { const j = L.order[i] as number; pf.push(`${String(L.t[j*4])}>${String(L.t[j*4+1])}b${String(L.t[j*4+2])}w${String(L.t[j*4+3])}:${(L.value[j] as number).toFixed(6)}`); }
      if (ps.join() !== pf.join()) { console.log('PROSPECT MISMATCH', ps, pf); process.exit(1); }
      pchecked += 1;
      turn = r() < 0.15 ? (() => { const ls = prospects(b, b.turn, true); return (ls[Math.floor(r() * Math.min(6, ls.length))] as { turn: Turn }).turn; })() : slow;
    }
    play(b, turn);
  }
}
console.log(`ok ${String(checked)} moves identical; expert ${(slowMs / checked).toFixed(2)} ms, fast ${(fastMs / checked).toFixed(2)} ms; prospects ${String(pchecked)}`);
