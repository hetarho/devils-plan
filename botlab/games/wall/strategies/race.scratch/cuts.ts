// Distribution of the cut term over dataset positions.
import { readFileSync } from 'node:fs';
import { EDGES, TOTAL, type Board } from '../../core.ts';
import { measure } from '../race.eval.ts';
const rows = readFileSync(process.argv[2] as string, 'utf8').split('\n').filter((l) => l.trim()).slice(0, 5000).map((l) => JSON.parse(l) as { walls: string; cell: number[]; owner: number[]; kind: number[]; breaker: boolean[]; turn: number; points: number[] });
const hist = new Map<number, number>();
for (const r of rows) {
  const walls = new Uint8Array(EDGES);
  for (let i = 0; i < EDGES; i += 1) walls[i] = r.walls.charCodeAt(i) - 48;
  const occupied = new Uint8Array(TOTAL);
  for (const c of r.cell) occupied[c] = 1;
  const b: Board = { walls, cell: r.cell, owner: r.owner, kind: r.kind, occupied, seats: r.points.length, breaker: r.breaker, phase: 1, turn: r.turn, setup: [], setupAt: 0, duel: true, lead: [0, 1, 2], first: 0, built: 0, result: null };
  const raw = measure(b, b.turn, true);
  if (raw.over) continue;
  for (let s = 0; s < b.seats; s += 1) hist.set(raw.cutLeft[s] as number, (hist.get(raw.cutLeft[s] as number) ?? 0) + 1);
}
console.log([...hist].sort((a, b) => a[0] - b[0]).map(([k, v]) => `${String(k)}:${String(v)}`).join(' '));
