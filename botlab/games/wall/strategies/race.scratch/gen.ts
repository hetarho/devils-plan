// Dataset: expert self-play (with occasional deviations) from book openings; every move position with the final result.
// usage: node gen.ts <seats 2|3> <games> <seed> <out.jsonl>
import { appendFileSync, writeFileSync } from 'node:fs';
import { DONE, MOVE, SETUP, duelBoard, play, setupKinds, trioBoard, type Board, type Turn } from '../../core.ts';
import { expertTurn, placements, prospects } from '../../expert.ts';

const seats = Number(process.argv[2] ?? 2);
const games = Number(process.argv[3] ?? 10);
const seed0 = Number(process.argv[4] ?? 1);
const out = process.argv[5] ?? '/dev/stdout';
writeFileSync(out, '');

function rng(seed: number): () => number {
  let v = seed >>> 0 || 1;
  return () => {
    v ^= v << 13; v >>>= 0; v ^= v >>> 17; v ^= v << 5; v >>>= 0;
    return v / 4294967296;
  };
}

const t0 = performance.now();
for (let g = 0; g < games; g += 1) {
  const random = rng(seed0 * 100003 + g * 7919 + 1);
  const board: Board = seats === 2 ? duelBoard(0) : trioBoard();
  const snaps: { walls: string; cell: number[]; owner: number[]; kind: number[]; breaker: boolean[]; turn: number; built: number }[] = [];
  while (board.phase !== DONE) {
    let turn: Turn;
    if (board.phase === SETUP) {
      const kinds = setupKinds(board);
      const pool = placements(board, board.turn).slice(0, 8);
      turn = { kind: kinds[Math.floor(random() * kinds.length)] as number, place: (pool[Math.floor(random() * pool.length)] as { cell: number }).cell };
    } else {
      snaps.push({ walls: Array.from(board.walls).join(''), cell: board.cell.slice(), owner: board.owner.slice(), kind: board.kind.slice(), breaker: board.breaker.slice(), turn: board.turn, built: board.built });
      if (random() < 0.12) {
        const list = prospects(board, board.turn, true).slice(0, 4);
        turn = (list[Math.floor(random() * list.length)] as { turn: Turn }).turn;
      } else turn = expertTurn(board, random);
    }
    play(board, turn);
  }
  const result = board.result as NonNullable<Board['result']>;
  const lines = snaps.map((s) => JSON.stringify({ g: seed0 * 100000 + g, ...s, points: result.points, biggest: result.biggest, order: result.order }));
  appendFileSync(out, `${lines.join('\n')}\n`);
  if ((g + 1) % 20 === 0) process.stderr.write(`${String(g + 1)} games ${((performance.now() - t0) / 1000).toFixed(0)} s\n`);
}
void MOVE;
