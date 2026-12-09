// Checks that race?eval=expert picks the expert's own move on dataset positions, and times both evaluations.
// usage: node parity.ts <data.jsonl> [limit]
import { readFileSync } from 'node:fs';
import { EDGES, TOTAL, type Board } from '../../core.ts';
import { expertTurn } from '../../expert.ts';
import make from '../race.ts';

const rows = readFileSync(process.argv[2] as string, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l) as { walls: string; cell: number[]; owner: number[]; kind: number[]; breaker: boolean[]; turn: number; built: number; points: number[] });
const limit = Number(process.argv[3] ?? 200);
const toBoard = (r: (typeof rows)[number]): Board => {
  const walls = new Uint8Array(EDGES);
  for (let i = 0; i < EDGES; i += 1) walls[i] = r.walls.charCodeAt(i) - 48;
  const occupied = new Uint8Array(TOTAL);
  for (const c of r.cell) occupied[c] = 1;
  const seats = r.points.length;
  return { walls, cell: r.cell, owner: r.owner, kind: r.kind, occupied, seats, breaker: r.breaker, phase: 1, turn: r.turn, setup: seats === 2 ? [0, 1, 1, 0] : [0, 1, 2, 2, 1, 0], setupAt: seats === 2 ? 4 : 6, duel: seats === 2, lead: seats === 2 ? [0, 1] : [0, 1, 2], first: 0, built: r.built, result: null };
};
const asExpert = make({ eval: 'expert', time: '1000' });
const asRace = make({ time: '1000' });
let same = 0; let n = 0; let te = 0; let tr = 0; let tx = 0; let maxr = 0;
const key = (t: { from?: number; to?: number; brk?: number; wall?: number }): string => `${String(t.from)}>${String(t.to)}b${String(t.brk)}w${String(t.wall)}`;
for (let i = 0; i < rows.length && n < limit; i += Math.max(1, Math.floor(rows.length / limit))) {
  const b = toBoard(rows[i] as (typeof rows)[number]);
  const ctx = { seat: b.turn, budgetMs: 100, random: Math.random, memo: {} };
  let t = performance.now();
  const a = expertTurn(b);
  tx += performance.now() - t;
  t = performance.now();
  const c = asExpert.decide(b, ctx) as { from?: number };
  te += performance.now() - t;
  t = performance.now();
  asRace.decide(b, ctx);
  const took = performance.now() - t;
  tr += took; maxr = Math.max(maxr, took);
  n += 1;
  if (key(a) === key(c)) same += 1;
  else console.log(`differs at row ${String(i)}: expert ${key(a)} mine ${key(c)}`);
}
console.log(`${String(same)}/${String(n)} identical; ms per decision: core expert ${(tx / n).toFixed(1)}, race?eval=expert ${(te / n).toFixed(1)}, race ${(tr / n).toFixed(1)} (max ${maxr.toFixed(0)})`);
