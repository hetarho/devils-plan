// Fits final margin on evaluation features over a dataset from gen.ts; reports held-out R2 and sign accuracy per set.
// usage: node fit.ts <data.jsonl>...
import { readFileSync } from 'node:fs';
import { EDGES, TOTAL, type Board } from '../../core.ts';
import { outlook } from '../../expert.ts';
import { FEATURES, MODE, NF, RAW, features } from '../race.eval.ts';
MODE.sep = true;
MODE.exposed = true;
if (process.env.CAP) MODE.cap = Number(process.env.CAP);
if (process.env.STEP) MODE.step = true;
if (process.env.LEX) MODE.lex = true;

interface Row { g: number; walls: string; cell: number[]; owner: number[]; kind: number[]; breaker: boolean[]; turn: number; built: number; points: number[]; biggest: number[]; order: number[] }
const rows: Row[] = [];
for (const file of process.argv.slice(2)) {
  for (const line of readFileSync(file, 'utf8').split('\n')) if (line.trim()) rows.push(JSON.parse(line) as Row);
}
const toBoard = (r: Row): Board => {
  const walls = new Uint8Array(EDGES);
  for (let i = 0; i < EDGES; i += 1) walls[i] = r.walls.charCodeAt(i) - 48;
  const occupied = new Uint8Array(TOTAL);
  for (const c of r.cell) occupied[c] = 1;
  const seats = r.points.length;
  return { walls, cell: r.cell, owner: r.owner, kind: r.kind, occupied, seats, breaker: r.breaker, phase: 1, turn: r.turn, setup: [], setupAt: 0, duel: seats === 2, lead: seats === 2 ? [0, 1] : [0, 1, 2], first: 0, built: r.built, result: null };
};

// samples: both perspectives
const names = ['expert', ...FEATURES, 'tempo', 'strict*c', 'tie*c', 'gaps*c', 'sealed*c', 'brkMine', 'brkRivals', 'sep', 'strict/sep', 'safe/sep', 'cut/sep', 'strict*sep', 'exposedMine', 'exposedRivals'];
const X: number[][] = [];
const y: number[] = [];
const win: number[] = [];
const gid: number[] = [];
const stage: number[] = [];
const f = new Float64Array(NF);
for (const r of rows) {
  const b = toBoard(r);
  for (let seat = 0; seat < b.seats; seat += 1) {
    let best = -Infinity;
    for (let s = 0; s < b.seats; s += 1) if (s !== seat) best = Math.max(best, (r.points[s] as number) + (r.biggest[s] as number) / 100);
    const margin = (r.points[seat] as number) + (r.biggest[seat] as number) / 100 - best;
    const ex = outlook(b, seat, -1, seat !== r.turn).value;
    features(b, seat, r.turn, f, true);
    const c = (f[9] as number) / 49;
    X.push([ex, ...f, seat === r.turn ? 1 : 0, (f[1] as number) * c, (f[2] as number) * c, (f[4] as number) * c, (f[0] as number) * c, r.breaker[seat] ? 1 : 0, r.breaker.filter((v, i) => v && i !== seat).length, RAW.sep[seat] as number, (f[1] as number) / (1 + (RAW.sep[seat] as number)), (f[3] as number) / (1 + (RAW.sep[seat] as number)), (f[7] as number) / (1 + (RAW.sep[seat] as number)), (f[1] as number) * (RAW.sep[seat] as number), RAW.exposed[seat] as number, RAW.exposed.reduce((a, v, i) => a + (i !== seat && i < b.seats ? v : 0), 0)]);
    y.push(margin);
    win.push(margin > 0 ? 1 : margin < 0 ? -1 : 0);
    gid.push(r.g);
    stage.push(r.built);
  }
}
console.log(`${String(rows.length)} positions, ${String(X.length)} samples`);

function solve(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i] as number]);
  for (let i = 0; i < n; i += 1) {
    let p = i;
    for (let k = i + 1; k < n; k += 1) if (Math.abs((M[k] as number[])[i] as number) > Math.abs((M[p] as number[])[i] as number)) p = k;
    [M[i], M[p]] = [M[p] as number[], M[i] as number[]];
    const piv = (M[i] as number[])[i] as number;
    for (let k = 0; k < n; k += 1) {
      if (k === i) continue;
      const factor = ((M[k] as number[])[i] as number) / piv;
      for (let j = i; j <= n; j += 1) (M[k] as number[])[j] = ((M[k] as number[])[j] as number) - factor * ((M[i] as number[])[j] as number);
    }
  }
  return M.map((row, i) => (row[n] as number) / (row[i] as number));
}

function fit(cols: number[], label: string, keep: (i: number) => boolean = () => true): number[] {
  const k = cols.length + 1;
  const train = (i: number): boolean => keep(i) && (gid[i] as number) % 5 !== 0;
  const test = (i: number): boolean => keep(i) && (gid[i] as number) % 5 === 0;
  const A = Array.from({ length: k }, () => Array<number>(k).fill(0));
  const b = Array<number>(k).fill(0);
  for (let i = 0; i < X.length; i += 1) {
    if (!train(i)) continue;
    const row = [1, ...cols.map((c) => (X[i] as number[])[c] as number)];
    for (let p = 0; p < k; p += 1) {
      b[p] = (b[p] as number) + (row[p] as number) * (y[i] as number);
      for (let q = 0; q < k; q += 1) (A[p] as number[])[q] = ((A[p] as number[])[q] as number) + (row[p] as number) * (row[q] as number);
    }
  }
  for (let p = 1; p < k; p += 1) (A[p] as number[])[p] = ((A[p] as number[])[p] as number) + 1e-3;
  const w = solve(A, b);
  let sse = 0; let sst = 0; let mean = 0; let n = 0; let right = 0; let decided = 0;
  for (let i = 0; i < X.length; i += 1) if (test(i)) { mean += y[i] as number; n += 1; }
  mean /= n;
  for (let i = 0; i < X.length; i += 1) {
    if (!test(i)) continue;
    const row = [1, ...cols.map((c) => (X[i] as number[])[c] as number)];
    const p = row.reduce((s, v, j) => s + v * (w[j] as number), 0);
    sse += (p - (y[i] as number)) ** 2; sst += ((y[i] as number) - mean) ** 2;
    if (win[i] !== 0) { decided += 1; if (Math.sign(p) === win[i]) right += 1; }
  }
  console.log(`${label.padEnd(34)} R2 ${(1 - sse / sst).toFixed(4)}  rmse ${Math.sqrt(sse / n).toFixed(2)}  sign ${(100 * right / decided).toFixed(1)}%  w ${cols.map((c, j) => `${names[c] as string}=${(w[j + 1] as number).toFixed(2)}`).join(' ')}`);
  return w;
}
const idx = (...list: string[]): number[] => list.map((name) => { const i = names.indexOf(name); if (i < 0) throw new Error(name); return i; });
fit(idx('expert'), 'expert outlook');
fit(idx('sealed', 'strict'), 'sealed+strict');
fit(idx('sealed', 'strict', 'tie'), '+tie');
fit(idx('sealed', 'strict', 'tie', 'tempo'), '+tempo');
fit(idx('sealed', 'strict', 'tie', 'safe'), '+safe');
fit(idx('sealed', 'strict', 'tie', 'gaps'), '+gaps');
fit(idx('sealed', 'strict', 'tie', 'mobility'), '+mobility');
fit(idx('sealed', 'strict', 'tie', 'stuck'), '+stuck');
fit(idx('sealed', 'strict', 'tie', 'cutLeft'), '+cutLeft');
fit(idx('sealed', 'strict', 'tie', 'raceWon'), '+raceWon');
fit(idx('sealed', 'strict', 'tie', 'strict*c', 'tie*c', 'sealed*c'), '+stage interactions');
fit(idx('sealed', 'strict', 'tie', 'safe', 'gaps', 'mobility', 'stuck', 'cutLeft', 'raceWon', 'tempo'), 'all race');
fit(idx('expert', 'sealed', 'strict', 'tie', 'safe', 'gaps', 'mobility', 'stuck', 'cutLeft', 'raceWon', 'tempo'), 'all + expert');

if (process.env.TRIO) {
  fit(idx('sealed', 'strict', 'tie', 'safe', 'gaps', 'mobility', 'stuck', 'cutLeft', 'tempo', 'brkMine', 'brkRivals'), 'trio all + breaks');
  fit(idx('sealed', 'strict', 'tie', 'safe', 'gaps', 'mobility', 'stuck', 'cutLeft', 'tempo', 'brkMine', 'brkRivals', 'exposedMine', 'exposedRivals'), 'trio all + breaks + exposed');
  for (const [lo, hi] of [[0, 10], [10, 20], [20, 30], [30, 99]] as const) {
    fit(idx('expert'), `walls ${String(lo)}-${String(hi)} expert`, (i) => (stage[i] as number) >= lo && (stage[i] as number) < hi);
    fit(idx('sealed', 'strict', 'tie', 'safe', 'gaps', 'mobility', 'stuck', 'cutLeft', 'tempo', 'brkMine', 'brkRivals'), `walls ${String(lo)}-${String(hi)} race`, (i) => (stage[i] as number) >= lo && (stage[i] as number) < hi);
  }
  process.exit(0);
}
fit(idx('sealed', 'strict', 'tie', 'safe', 'gaps', 'mobility', 'stuck', 'cutLeft', 'tempo', 'sep'), 'all + sep');
fit(idx('sealed', 'strict', 'tie', 'safe', 'gaps', 'mobility', 'stuck', 'cutLeft', 'tempo', 'strict/sep', 'safe/sep', 'cut/sep'), 'all + x/sep');
fit(idx('sealed', 'strict', 'tie', 'safe', 'gaps', 'mobility', 'stuck', 'cutLeft', 'tempo', 'strict*sep'), 'all + strict*sep');
if (process.env.ABL) {
  const base = ['sealed', 'strict', 'tie', 'safe', 'gaps', 'mobility', 'stuck', 'cutLeft', 'tempo'];
  fit(idx(...base), 'ABL all');
  for (const drop of ['cutLeft', 'safe', 'stuck', 'gaps', 'mobility']) fit(idx(...base.filter((x) => x !== drop)), `ABL no ${drop}`);
  fit(idx('sealed', 'strict', 'tie'), 'ABL minimal');
  fit(idx(...base), 'ABL early <20', (i) => (stage[i] as number) < 20);
  fit(idx(...base), 'ABL late >=20', (i) => (stage[i] as number) >= 20);
  process.exit(0);
}
const all = idx('sealed', 'strict', 'tie', 'safe', 'gaps', 'mobility', 'stuck', 'cutLeft', 'tempo');
for (const [lo, hi] of [[0, 10], [10, 20], [20, 30], [30, 99]] as const) {
  fit(idx('expert'), `walls ${String(lo)}-${String(hi)} expert`, (i) => (stage[i] as number) >= lo && (stage[i] as number) < hi);
  fit(all, `walls ${String(lo)}-${String(hi)} race`, (i) => (stage[i] as number) >= lo && (stage[i] as number) < hi);
}
