import { duelBoard, play, SETUP, NEIGHBOR, EDGE, type Board } from '../../core.ts';
import { placements } from '../../expert.ts';
import { seeded } from '../../../../kit/types.ts';
import { fromBoard, voronoi, VCOUNT, type Pos } from '../rollout.fast.ts';
const b = duelBoard(0);
const rr = seeded(3);
while (b.phase === SETUP) { const pool = placements(b, b.turn).slice(0, 8); play(b, { place: pool[Math.floor(rr() * pool.length)]!.cell, kind: 0 }); }
const pos = fromBoard(b);
// variant: adjacency lists, Int32 arrays
const AN = new Int32Array(49), AC = new Int32Array(196), AE = new Int32Array(196);
for (let c = 0; c < 49; c++) { let k = 0; for (let d = 0; d < 4; d++) { const n = NEIGHBOR[c * 4 + d]!; if (n >= 0) { AC[c * 4 + k] = n; AE[c * 4 + k] = EDGE[c * 4 + d]!; k++; } } AN[c] = k; }
const D = new Int32Array(49), O = new Int32Array(49), Q = new Int32Array(49), CNT = new Int32Array(3);
function vor2(p: Pos): void {
  const w = p.walls;
  D.fill(127);
  CNT[0] = 0; CNT[1] = 0; CNT[2] = 0;
  let head = 0, tail = 0;
  for (let i = 0; i < p.np; i++) { const c = p.pc[i]!; D[c] = 0; O[c] = p.po[i]!; Q[tail++] = c; }
  while (head < tail) {
    const c = Q[head++]!; const nd = D[c]! + 1; const o = O[c]!;
    const b4 = c << 2, end = b4 + AN[c]!;
    for (let j = b4; j < end; j++) {
      if (w[AE[j]!] === 1) continue;
      const to = AC[j]!; const dt = D[to]!;
      if (dt === 127) { D[to] = nd; O[to] = o; Q[tail++] = to; }
      else if (dt === nd && O[to] !== o) O[to] = -2;
    }
  }
  for (let i = 0; i < tail; i++) { const o = O[Q[i]!]!; if (o >= 0) CNT[o]++; }
}
// bitboard variant: lo = cells 0..27, hi = cells 28..48
const LOM = (1 << 28) - 1, HIM = (1 << 21) - 1;
function masks(p: Pos) {
  let eL = 0, eH = 0, sL = 0, sH = 0, wL = 0, wH = 0, nL = 0, nH = 0;
  for (let c = 0; c < 49; c++) {
    const x = c % 7, y = (c / 7) | 0;
    const set = (lo: number, hi: number, cond: boolean): [number, number] => cond ? (c < 28 ? [lo | (1 << c), hi] : [lo, hi | (1 << (c - 28))]) : [lo, hi];
    [eL, eH] = set(eL, eH, x < 6 && p.walls[EDGE[c * 4]!] !== 1);
    [sL, sH] = set(sL, sH, y < 6 && p.walls[EDGE[c * 4 + 1]!] !== 1);
    [wL, wH] = set(wL, wH, x > 0 && p.walls[EDGE[c * 4 + 2]!] !== 1);
    [nL, nH] = set(nL, nH, y > 0 && p.walls[EDGE[c * 4 + 3]!] !== 1);
  }
  return { eL, eH, sL, sH, wL, wH, nL, nH };
}
const M = masks(pos);
const pc32 = (v: number) => { v = v - ((v >>> 1) & 0x55555555); v = (v & 0x33333333) + ((v >>> 2) & 0x33333333); return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24; };
function vor3(p: Pos): void {
  const { eL, eH, sL, sH, wL, wH, nL, nH } = M;
  let aL = 0, aH = 0, bL = 0, bH = 0;
  for (let i = 0; i < p.np; i++) { const c = p.pc[i]!; const isA = p.po[i] === 0; if (c < 28) { if (isA) aL |= 1 << c; else bL |= 1 << c; } else { if (isA) aH |= 1 << (c - 28); else bH |= 1 << (c - 28); } }
  let oaL = aL, oaH = aH, obL = bL, obH = bH;
  for (;;) {
    let t1 = aL & sL, t2 = aH & nH;
    const naL = (aL | ((aL & eL) << 1) | ((aL & wL) >>> 1) | ((t1 << 7) & LOM) | ((aL & nL) >>> 7) | ((t2 & 127) << 21)) ;
    const naH = (aH | ((aH & eH) << 1) | ((aH & wH) >>> 1) | (((aH & sH) << 7) & HIM) | (t2 >>> 7) | (t1 >>> 21));
    t1 = bL & sL; t2 = bH & nH;
    const nbL = (bL | ((bL & eL) << 1) | ((bL & wL) >>> 1) | ((t1 << 7) & LOM) | ((bL & nL) >>> 7) | ((t2 & 127) << 21));
    const nbH = (bH | ((bH & eH) << 1) | ((bH & wH) >>> 1) | (((bH & sH) << 7) & HIM) | (t2 >>> 7) | (t1 >>> 21));
    if (naL === aL && naH === aH && nbL === bL && nbH === bH) break;
    // newly reached this step by A only (not reached by B after this step) -> A owns
    oaL |= naL & ~aL & ~nbL; oaH |= naH & ~aH & ~nbH;
    obL |= nbL & ~bL & ~naL; obH |= nbH & ~bH & ~naH;
    aL = naL; aH = naH; bL = nbL; bH = nbH;
  }
  CNT[0] = pc32(oaL) + pc32(oaH); CNT[1] = pc32(obL) + pc32(obH);
}
voronoi(pos); console.log('v1', VCOUNT[0], VCOUNT[1]);
vor2(pos); console.log('v2', CNT[0], CNT[1]);
vor3(pos); console.log('v3', CNT[0], CNT[1]);
for (const [name, f] of [['v1', () => voronoi(pos)], ['v2', () => vor2(pos)], ['v3', () => vor3(pos)]] as [string, () => void][]) {
  for (let i = 0; i < 100000; i++) f();
  const t = performance.now(); const N = 2000000;
  for (let i = 0; i < N; i++) f();
  console.log(name, ((performance.now() - t) / N * 1e6).toFixed(0), 'ns');
}
