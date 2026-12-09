// Self-play data: positions of fast mcts games with the final result. Usage: node gen.ts <games> <seed> <ms> <out>
import { writeFileSync } from 'node:fs';
import { DONE, SETUP, duelBoard, legalTurns, play, setupKinds, type Board } from '../../core.ts';
import { placements } from '../../expert.ts';
import { DEFAULTS, decideMove } from '../mcts.ts';

const [games = 100, seed0 = 1, ms = 15] = process.argv.slice(2, 5).map(Number);
const outFile = process.argv[5] ?? '/dev/stdout';
let seed = seed0 >>> 0 || 1;
const rnd = (): number => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
const rows: unknown[] = [];
for (let g = 0; g < games; g += 1) {
  const b: Board = duelBoard(g % 2);
  while (b.phase === SETUP) {
    const pool = placements(b, b.turn).slice(0, 8);
    play(b, { place: pool[Math.floor(rnd() * pool.length)]!.cell, kind: setupKinds(b)[0] });
  }
  const memos = [{}, {}];
  const positions: { walls: string; cell: number[]; turn: number }[] = [];
  let ply = 0;
  while (b.phase !== DONE) {
    positions.push({ walls: [...b.walls].join(''), cell: [...b.cell], turn: b.turn });
    let turn;
    if (ply < 4 && rnd() < 0.5) {
      const l = legalTurns(b);
      turn = l[Math.floor(rnd() * l.length)]!;
    } else turn = decideMove(b, b.turn, { ...DEFAULTS, ms, reuse: 0 }, memos[b.turn]!);
    play(b, turn);
    ply += 1;
  }
  const r = b.result!;
  const win = r.points[0]! > r.points[1]! || (r.points[0] === r.points[1] && r.biggest[0]! > r.biggest[1]!) ? 1
    : r.points[0] === r.points[1] && r.biggest[0] === r.biggest[1] ? 0.5 : 0;
  rows.push({ owner: b.owner, kind: b.kind, positions, win, points: r.points });
  if (g % 20 === 0) process.stderr.write(`${g} `);
}
writeFileSync(outFile, JSON.stringify(rows));
