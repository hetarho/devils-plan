// First board of the three-player game only: deep in each seat against two ported experts, book openings.
// Prints how often deep ranks first (even = 33.3%). Usage: node first.ts "<params>" <seeds> <seed0>
import { DONE, SETUP, trioBoard, play, setupKinds, type Board } from '../../core.ts';
import { expertTurn, placements } from '../../expert.ts';
import { seeded } from '../../../../kit/types.ts';
import deep from '../deep.ts';

const strategy = deep(Object.fromEntries(new URLSearchParams(process.argv[2] ?? '')));
const seeds = Number(process.argv[3] ?? 10);
const seed0 = Number(process.argv[4] ?? 1);
let first = 0;
let games = 0;
let margin = 0;
let maxMs = 0;
for (let seed = seed0; seed < seed0 + seeds; seed += 1) {
  for (let me = 0; me < 3; me += 1) {
    const book = seeded(seed * 7919 + 13);
    const random = seeded(seed * 31 + me);
    const memo = {};
    const board: Board = trioBoard();
    while (board.phase !== DONE) {
      if (board.phase === SETUP) {
        const pool = placements(board, board.turn).slice(0, 8);
        const kinds = setupKinds(board);
        play(board, { kind: kinds[Math.floor(book() * kinds.length)]!, place: pool[Math.floor(book() * pool.length)]!.cell });
        continue;
      }
      if (board.turn === me) {
        const t0 = performance.now();
        play(board, strategy.decide(board, { seat: me, budgetMs: 100, random, memo }) as never);
        maxMs = Math.max(maxMs, performance.now() - t0);
      } else play(board, expertTurn(board, random));
    }
    const r = board.result!;
    games += 1;
    if (r.order[0] === me) first += 1;
    const best = Math.max(...r.points.filter((_, s) => s !== me));
    margin += r.points[me]! - best;
  }
}
console.log(`${process.argv[2] ?? ''}: first ${first}/${games} = ${((100 * first) / games).toFixed(1)}%  mean margin ${(margin / games).toFixed(2)}  max ${maxMs.toFixed(0)} ms`);
