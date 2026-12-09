// Profiles full decisions of race on dataset positions (node --cpu-prof friendly).
import { readFileSync } from 'node:fs';
import { EDGES, TOTAL, type Board } from '../../core.ts';
import make from '../race.ts';
const rows = readFileSync(process.argv[2] as string, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l) as { walls: string; cell: number[]; owner: number[]; kind: number[]; breaker: boolean[]; turn: number; built: number; points: number[] });
const spec = Object.fromEntries(new URLSearchParams(process.argv[3] ?? ''));
const strat = make({ time: '1000', ...spec });
let total = 0; let n = 0; let max = 0;
for (let i = 0; i < rows.length && n < 150; i += 97) {
  const r = rows[i] as (typeof rows)[number];
  const walls = new Uint8Array(EDGES);
  for (let k = 0; k < EDGES; k += 1) walls[k] = r.walls.charCodeAt(k) - 48;
  const occupied = new Uint8Array(TOTAL);
  for (const c of r.cell) occupied[c] = 1;
  const seats = r.points.length;
  const b: Board = { walls, cell: r.cell, owner: r.owner, kind: r.kind, occupied, seats, breaker: r.breaker, phase: 1, turn: r.turn, setup: [], setupAt: 0, duel: seats === 2, lead: [0, 1, 2], first: 0, built: r.built, result: null };
  const t = performance.now();
  strat.decide(b, { seat: b.turn, budgetMs: 100, random: Math.random, memo: {} });
  const took = performance.now() - t;
  total += took; n += 1; max = Math.max(max, took);
}
console.log(`${String(n)} decisions: mean ${(total / n).toFixed(1)} ms, max ${max.toFixed(0)} ms`);
