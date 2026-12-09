// Plays one three-seat first board (race at a given seat, experts elsewhere) and prints the board every few turns.
// usage: node show.ts "<params>" <seed> <seat> [every]
import { DONE, SETUP, play, render, setupKinds, territory, trioBoard, type Board, type Turn } from '../../core.ts';
import { expertTurn, placements } from '../../expert.ts';
import make from '../race.ts';
const spec = Object.fromEntries(new URLSearchParams(process.argv[2] ?? ''));
const seed = Number(process.argv[3] ?? 1);
const me = Number(process.argv[4] ?? 0);
const every = Number(process.argv[5] ?? 6);
const rng = (s: number): (() => number) => { let v = s >>> 0 || 1; return () => { v ^= v << 13; v >>>= 0; v ^= v >>> 17; v ^= v << 5; v >>>= 0; return v / 4294967296; }; };
const strat = make(spec);
const book = rng(seed * 7919 + 13);
const random = rng(seed * 31 + me);
const board: Board = trioBoard();
let k = 0;
while (board.phase !== DONE) {
  let turn: Turn;
  if (board.phase === SETUP) {
    const kinds = setupKinds(board);
    const pool = placements(board, board.turn).slice(0, 8);
    turn = { kind: kinds[Math.floor(book() * kinds.length)] as number, place: (pool[Math.floor(book() * pool.length)] as { cell: number }).cell };
  } else if (board.turn === me) turn = strat.decide(board, { seat: me, budgetMs: 100, random, memo: {} }) as Turn;
  else turn = expertTurn(board, random);
  const who = board.turn;
  play(board, turn);
  k += 1;
  if (board.phase !== SETUP && (k % every === 0 || board.phase === DONE)) {
    const t = territory(board);
    console.log(`after ${String(k)} (seat ${String(who)} ${JSON.stringify(turn)}) sealed ${JSON.stringify(t.points)} breakers ${JSON.stringify(board.breaker)}`);
    console.log(render(board));
  }
}
console.log(JSON.stringify(board.result));
