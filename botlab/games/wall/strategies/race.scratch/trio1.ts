// Three-seat first board only, in the core: one race variant against two expert seats, book openings (top-8 cells,
// random kind), every seed played with the variant in each of the three seat positions. Reports first-place rate.
// usage: node trio1.ts "<race params>" <rounds> [seed]
import { DONE, SETUP, play, setupKinds, trioBoard, type Board, type Turn } from '../../core.ts';
import { expertTurn, placements } from '../../expert.ts';
import make from '../race.ts';

const spec = Object.fromEntries(new URLSearchParams(process.argv[2] ?? ''));
const rounds = Number(process.argv[3] ?? 10);
const seed0 = Number(process.argv[4] ?? 1);
const rng = (seed: number): (() => number) => {
  let v = seed >>> 0 || 1;
  return () => { v ^= v << 13; v >>>= 0; v ^= v >>> 17; v ^= v << 5; v >>>= 0; return v / 4294967296; };
};
let first = 0; let games = 0; let margin = 0; let ms = 0; let decisions = 0; let maxMs = 0;
for (let round = 0; round < rounds; round += 1) {
  for (let shift = 0; shift < 3; shift += 1) {
    const strat = make(spec);
    const book = rng((seed0 + round) * 7919 + 13);
    const random = rng((seed0 + round) * 31 + shift);
    const board: Board = trioBoard();
    const memo = {};
    while (board.phase !== DONE) {
      let turn: Turn;
      if (board.phase === SETUP) {
        const kinds = setupKinds(board);
        const pool = placements(board, board.turn).slice(0, 8);
        turn = { kind: kinds[Math.floor(book() * kinds.length)] as number, place: (pool[Math.floor(book() * pool.length)] as { cell: number }).cell };
      } else if (board.turn === shift) {
        const t = performance.now();
        turn = strat.decide(board, { seat: shift, budgetMs: 100, random, memo }) as Turn;
        const took = performance.now() - t;
        ms += took; decisions += 1; maxMs = Math.max(maxMs, took);
      } else turn = expertTurn(board, random);
      play(board, turn);
    }
    const result = board.result as NonNullable<Board['result']>;
    games += 1;
    if (result.order[0] === shift) first += 1;
    const pts = result.points.map((p, s) => p + (result.biggest[s] as number) / 100);
    margin += (pts[shift] as number) - Math.max(...pts.filter((_, s) => s !== shift));
  }
}
console.log(`${process.argv[2] ?? ''} :: first ${(100 * first / games).toFixed(1)}% (${String(first)}/${String(games)}), mean lead ${(margin / games).toFixed(2)}, ${(ms / decisions).toFixed(1)} ms/decision max ${maxMs.toFixed(0)}`);
