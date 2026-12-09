// Times one evaluation call (measure) with and without the cut terms, and the expert outlook, on dataset positions.
import { readFileSync } from 'node:fs';
import { EDGES, TOTAL, type Board } from '../../core.ts';
import { outlook } from '../../expert.ts';
import { measure } from '../race.eval.ts';
const rows = readFileSync(process.argv[2] as string, 'utf8').split('\n').filter((l) => l.trim()).slice(0, 2000).map((l) => JSON.parse(l) as { walls: string; cell: number[]; owner: number[]; kind: number[]; breaker: boolean[]; turn: number; points: number[] });
const boards: Board[] = rows.map((r) => {
  const walls = new Uint8Array(EDGES);
  for (let i = 0; i < EDGES; i += 1) walls[i] = r.walls.charCodeAt(i) - 48;
  const occupied = new Uint8Array(TOTAL);
  for (const c of r.cell) occupied[c] = 1;
  return { walls, cell: r.cell, owner: r.owner, kind: r.kind, occupied, seats: r.points.length, breaker: r.breaker, phase: 1, turn: r.turn, setup: [], setupAt: 0, duel: true, lead: [0, 1, 2], first: 0, built: 0, result: null };
});
for (const [name, fn] of [['outlook', (b: Board) => outlook(b, 0, -1, false)], ['measure cuts', (b: Board) => measure(b, b.turn, true)], ['measure no cuts', (b: Board) => measure(b, b.turn, false)]] as const) {
  for (let rep = 0; rep < 3; rep += 1) {
    const t = performance.now();
    for (const b of boards) fn(b);
    if (rep === 2) console.log(`${name}: ${(((performance.now() - t) * 1000) / boards.length).toFixed(1)} us`);
  }
}
