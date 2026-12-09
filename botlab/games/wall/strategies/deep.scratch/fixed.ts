// Work (scans) and time to finish a fixed depth on the same positions, per setting.
import { DONE, SETUP, duelBoard, play, type Board } from '../../core.ts';
import { expertTurn, placements } from '../../expert.ts';
import { seeded } from '../../../../kit/types.ts';
import { internals, last, think } from '../deep.ts';

const depth = Number(process.argv[2] ?? 4);
const configs = process.argv.slice(3);
const positions: Board[] = [];
for (let g = 0; g < 3; g += 1) {
  const random = seeded(g * 11 + 5);
  const board: Board = duelBoard(0);
  while (board.phase !== DONE) {
    if (board.phase === SETUP) {
      const pool = placements(board, board.turn).slice(0, 8);
      play(board, { place: pool[Math.floor(random() * pool.length)]!.cell, kind: 0 });
      continue;
    }
    if (board.built % 3 === 0 && board.built < 30) positions.push(structuredClone(board));
    play(board, expertTurn(board, random));
  }
}
for (const q of configs) {
  const params = Object.fromEntries([...new URLSearchParams(q)].map(([k, v]) => [k, Number(v)]));
  let work = 0;
  let ms = 0;
  let reached = 0;
  internals.clear();
  for (const b of positions) {
    internals.setParams({ ...params, maxd: depth });
    const s0 = internals.scans();
    const c0 = process.cpuUsage();
    think(b, b.turn, 20000);
    const c = process.cpuUsage(c0);
    ms += (c.user + c.system) / 1000;
    work += internals.scans() - s0;
    reached += last.depth;
  }
  console.log(`${q.padEnd(24)} positions=${positions.length} depth=${(reached / positions.length).toFixed(2)} scans/pos=${(work / positions.length).toFixed(0)} cpu-ms/pos=${(ms / positions.length).toFixed(1)}`);
}
