// Checks tuned.search.ts against expert.ts: identical ranked lists (turns and values) on positions from mixed play.
import { DONE, SETUP, duelBoard, trioBoard, legalTurns, play, setupKinds, type Board, type Turn } from '../../core.ts';
import { EXPERT_PLIES, expertTurn, placements, search } from '../../expert.ts';
import { seeded } from '../../../../kit/types.ts';
import { EXPERT_KNOBS, bestOf, rank } from '../tuned.search.ts';

const games = Number(process.argv[2] ?? 40);
let checked = 0;
let tOld = 0;
let tNew = 0;
const key = (t: Turn): string => `${t.from}>${t.to}b${t.brk}w${t.wall}`;
for (let g = 0; g < games; g += 1) {
  const random = seeded(g * 7919 + 13);
  const board: Board = g % 3 === 2 ? trioBoard() : duelBoard(g % 2);
  while (board.phase !== DONE) {
    let turn: Turn;
    if (board.phase === SETUP) {
      const kinds = setupKinds(board);
      const pool = placements(board, board.turn).slice(0, 8);
      turn = { kind: kinds[Math.floor(random() * kinds.length)] as number, place: (pool[Math.floor(random() * pool.length)] as { cell: number }).cell };
    } else {
      let t = performance.now();
      const a = search(board, board.turn, EXPERT_PLIES, false);
      tOld += performance.now() - t;
      t = performance.now();
      const b = rank(board, board.turn, EXPERT_PLIES, EXPERT_KNOBS);
      tNew += performance.now() - t;
      const sa = a.map((r) => `${key(r.turn)}=${r.value}`).join(' ');
      const sb = b.map((r) => `${key(r.turn)}=${r.value}`).join(' ');
      if (sa !== sb) throw new Error(`game ${g} seats ${board.seats} built ${board.built}:\nold ${sa}\nnew ${sb}`);
      if (key(expertTurn(board)) !== key(bestOf(b))) throw new Error('best differs');
      checked += 1;
      // mix in random turns so positions vary
      if (random() < 0.3) {
        const all = legalTurns(board);
        turn = all[Math.floor(random() * all.length)] as Turn;
      } else turn = bestOf(b);
    }
    play(board, turn);
  }
}
console.log(`ok: ${checked} positions identical; expert.ts ${(tOld / checked).toFixed(2)} ms, tuned.search ${(tNew / checked).toFixed(2)} ms`);
