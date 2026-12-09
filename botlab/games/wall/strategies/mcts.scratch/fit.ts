// Feature study: which readings of a position predict the winner of self-play games. Usage: node fit.ts data.json...
import { readFileSync } from 'node:fs';
import { duelBoard, type Board } from '../../core.ts';
import { CNT, GAPS, OWN, PAWN, RCH, fromBoard, scan, popcount, genTurns, type Pos } from '../mcts.fast.ts';

const LO = 0x0fffffff;
const HI = 0x1fffff;
let xl = 0, xh = 0;
function sh(o: Int32Array, d: number, l: number, h: number): void {
  if (d === 0) { xl = (l & o[0]!) << 1; xh = (h & o[1]!) << 1; }
  else if (d === 2) { xl = (l & o[2]!) >>> 1; xh = (h & o[3]!) >>> 1; }
  else if (d === 1) { const a = l & o[4]!; xl = (a << 7) & LO; xh = (a >>> 21) | ((h & o[5]!) << 7); }
  else { xl = ((l & o[6]!) >>> 7) | ((h & o[7]!) & 0x7f) << 21; xh = (h & o[7]!) >>> 7; }
}
function step(o: Int32Array, l: number, h: number): [number, number] {
  let rl = 0, rh = 0;
  for (let d = 0; d < 4; d++) { sh(o, d, l, h); rl |= xl; rh |= xh; }
  return [rl, rh];
}
// one turn of moves from sets of squares (sl,shh) and circles (cl,ch), into empty cells (el,eh)
function turnMoves(o: Int32Array, sl: number, shh: number, cl: number, ch: number, el: number, eh: number): [number, number, number, number] {
  let ol = 0, oh = 0, pl = 0, ph = 0;
  for (let d = 0; d < 4; d++) {
    sh(o, d, sl, shh); const al = xl & el, ah = xh & eh; ol |= al; oh |= ah;
    sh(o, d, al, ah); ol |= xl & el; oh |= xh & eh;
    sh(o, d, cl, ch); const bl = xl & el, bh = xh & eh; pl |= bl; ph |= bh;
    sh(o, (d + 1) & 3, bl, bh); pl |= xl & el; ph |= xh & eh;
    sh(o, (d + 3) & 3, bl, bh); pl |= xl & el; ph |= xh & eh;
  }
  return [ol, oh, pl, ph];
}
/** Exclusive cells by turns (pawn kinds, pawns block), per seat; ties to the seat to move when `tempo`. */
function turnVoronoi(p: Pos, tempo: boolean): [number, number] {
  const o = p.open;
  let occL = 0, occH = 0;
  const sq = [0, 0, 0, 0], ci = [0, 0, 0, 0];
  for (let i = 0; i < p.np; i++) {
    const c = p.cell[i]!; const s = p.owner[i]!;
    const arr = p.kind[i] === 0 ? sq : ci;
    if (c < 28) { occL |= 1 << c; arr[s * 2] |= 1 << c; } else { occH |= 1 << (c - 28); arr[s * 2 + 1] |= 1 << (c - 28); }
  }
  const el = ~occL & LO, eh = ~occH & HI;
  let vl = occL, vh = occH;
  const own = [sq[0]! | ci[0]!, sq[1]! | ci[1]!, sq[2]! | ci[2]!, sq[3]! | ci[3]!];
  for (let k = 0; k < 30; k++) {
    const a = turnMoves(o, sq[0]!, sq[1]!, ci[0]!, ci[1]!, el, eh);
    const b = turnMoves(o, sq[2]!, sq[3]!, ci[2]!, ci[3]!, el, eh);
    const n0l = (a[0] | a[2]) & ~vl, n0h = (a[1] | a[3]) & ~vh;
    const n1l = (b[0] | b[2]) & ~vl, n1h = (b[1] | b[3]) & ~vh;
    if ((n0l | n0h | n1l | n1h) === 0) break;
    if (tempo && p.turn === 0) { own[0] |= n0l; own[1] |= n0h; own[2] |= n1l & ~n0l; own[3] |= n1h & ~n0h; }
    else if (tempo) { own[2] |= n1l; own[3] |= n1h; own[0] |= n0l & ~n1l; own[1] |= n0h & ~n1h; }
    else { own[0] |= n0l & ~n1l; own[1] |= n0h & ~n1h; own[2] |= n1l & ~n0l; own[3] |= n1h & ~n0h; }
    vl |= n0l | n1l; vh |= n0h | n1h;
    // waves never pass a cell the other seat claimed alone
    sq[0] |= a[0] & ~own[2]!; sq[1] |= a[1] & ~own[3]!; ci[0] |= a[2] & ~own[2]!; ci[1] |= a[3] & ~own[3]!;
    sq[2] |= b[0] & ~own[0]!; sq[3] |= b[1] & ~own[1]!; ci[2] |= b[2] & ~own[0]!; ci[3] |= b[3] & ~own[1]!;
  }
  return [popcount(own[0]!) + popcount(own[1]!), popcount(own[2]!) + popcount(own[3]!)];
}
/** Cells in areas that hold pawns of one seat only. */
function sealed(p: Pos): [number, number] {
  const o = p.open;
  // closure of each seat's pawns
  const clo: number[] = [];
  for (let s = 0; s < 2; s++) {
    let l = PAWN[s * 2]!, h = PAWN[s * 2 + 1]!;
    for (;;) { const [a, b] = step(o, l, h); const nl = l | a, nh = h | b; if (nl === l && nh === h) break; l = nl; h = nh; }
    clo.push(l, h);
  }
  return [popcount(clo[0]! & ~clo[2]!) + popcount(clo[1]! & ~clo[3]!), popcount(clo[2]! & ~clo[0]!) + popcount(clo[3]! & ~clo[1]!)];
}
void OWN; void RCH;

const files = process.argv.slice(2);
type Row = { f: number[]; y: number; ply: number; walls: number };
const rows: Row[] = [];
const buf = new Int32Array(1024);
for (const file of files) {
  for (const game of JSON.parse(readFileSync(file, 'utf8')) as { owner: number[]; kind: number[]; positions: { walls: string; cell: number[]; turn: number }[]; win: number }[]) {
    const n = game.positions.length;
    game.positions.forEach((pos, ply) => {
      const b: Board = duelBoard(0);
      b.walls = Uint8Array.from(pos.walls, (ch) => Number(ch));
      b.cell = pos.cell; b.owner = game.owner; b.kind = game.kind; b.turn = pos.turn;
      b.occupied = new Uint8Array(49); for (const c of pos.cell) b.occupied[c] = 1;
      const p = fromBoard(b);
      scan(p);
      const [s0, s1] = sealed(p);
      const [t0, t1] = turnVoronoi(p, false);
      const [u0, u1] = turnVoronoi(p, true);
      const m0 = genTurns(p, 0, buf), m1 = genTurns(p, 1, buf);
      rows.push({ f: [CNT[0]! - CNT[1]!, GAPS[0]! - GAPS[1]!, s0 - s1, t0 - t1, u0 - u1, p.turn === 0 ? 1 : -1, Math.log((m0 + 1) / (m1 + 1))], y: game.win, ply: n - ply, walls: [...pos.walls].filter((c) => c === '1').length });
    });
  }
}
const NAMES = ['dVor', 'dGaps', 'dSealed', 'dTurnVor', 'dTurnVorTempo', 'stm', 'logMob'];
console.log(`${rows.length} positions`);
function fit(cols: number[], filter: (r: Row) => boolean): void {
  const data = rows.filter(filter);
  const train = data.filter((_, i) => i % 5 !== 0), test = data.filter((_, i) => i % 5 === 0);
  const k = cols.length;
  const w = new Float64Array(k);
  for (let it = 0; it < 25; it++) {
    const g = new Float64Array(k);
    const H = Array.from({ length: k }, () => new Float64Array(k));
    for (const r of train) {
      let z = 0; for (let a = 0; a < k; a++) z += w[a]! * r.f[cols[a]!]!;
      const p = 1 / (1 + Math.exp(-z));
      const q = p * (1 - p);
      for (let a = 0; a < k; a++) {
        const fa = r.f[cols[a]!]!;
        g[a] += (p - r.y) * fa;
        for (let c = 0; c < k; c++) H[a]![c] += q * fa * r.f[cols[c]!]!;
      }
    }
    for (let a = 0; a < k; a++) H[a]![a] += 1e-6;
    // solve H d = g
    const M = H.map((row, i) => [...row, g[i]!]);
    for (let i = 0; i < k; i++) {
      let piv = i; for (let j = i + 1; j < k; j++) if (Math.abs(M[j]![i]!) > Math.abs(M[piv]![i]!)) piv = j;
      [M[i], M[piv]] = [M[piv]!, M[i]!];
      for (let j = 0; j < k; j++) if (j !== i) { const f = M[j]![i]! / M[i]![i]!; for (let c = i; c <= k; c++) M[j]![c] -= f * M[i]![c]!; }
    }
    for (let i = 0; i < k; i++) w[i] -= M[i]![k]! / M[i]![i]!;
  }
  let ll = 0, acc = 0;
  for (const r of test) {
    let z = 0; cols.forEach((c, k) => { z += w[k]! * r.f[c]!; });
    const p = Math.min(1 - 1e-9, Math.max(1e-9, 1 / (1 + Math.exp(-z))));
    ll -= r.y * Math.log(p) + (1 - r.y) * Math.log(1 - p);
    if ((p > 0.5 ? 1 : 0) === r.y) acc += 1;
  }
  console.log(`${cols.map((c, k) => `${NAMES[c]}=${w[k]!.toFixed(3)}`).join(' ').padEnd(80)} logloss ${(ll / test.length).toFixed(4)} acc ${(acc / test.length).toFixed(3)} n=${test.length}`);
}
if (process.env.BUCKETS) {
  for (let w = 0; w < 60; w += 6) {
    const f = (r: Row) => r.walls >= w && r.walls < w + 6;
    process.stdout.write(`walls ${w}-${w + 5}: `);
    fit([0], f);
    process.stdout.write(`walls ${w}-${w + 5}: `);
    fit([0, 1, 5], f);
    process.stdout.write(`walls ${w}-${w + 5}: `);
    fit([0, 4], f);
  }
  process.exit(0);
}
for (const [name, filter] of [['all', () => true], ['>=16 plies to end', (r: Row) => r.ply >= 16], ['<16 plies to end', (r: Row) => r.ply < 16]] as const) {
  console.log(`-- ${name}`);
  fit([0], filter); fit([0, 1], filter); fit([0, 1, 5], filter); fit([0, 1, 2], filter); fit([3], filter); fit([4], filter); fit([3, 1], filter); fit([4, 1], filter);
  fit([0, 1, 3], filter); fit([0, 1, 4], filter); fit([0, 1, 2, 4, 5, 6], filter); fit([0, 1, 6], filter);
}
