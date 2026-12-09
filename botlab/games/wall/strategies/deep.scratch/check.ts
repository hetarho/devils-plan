// Random games: deep's move generation, make/unmake, hashing and end test against core.ts.
import { DONE, MOVE, SETUP, EDGE, NEIGHBOR, duelBoard, influence, legalTurns, play, trioBoard, clone, type Board, type Turn } from '../../core.ts';
import { internals as I } from '../deep.ts';
import { seeded } from '../../../../kit/types.ts';

const key = (t: Turn): string => `${t.from}>${t.to}b${t.brk ?? -1}w${t.wall}`;
const dec = (m: number): Turn => ({ from: m & 63, to: (m >> 6) & 63, brk: ((m >> 19) & 127) - 1, wall: (m >> 12) & 127 });
const EV = Number(process.argv[2] ?? 0);
I.setParams({ ev: EV, gap: 0.6 });
let checked = 0;
let games = 0;
for (let g = 0; g < Number(process.argv[3] ?? 400); g += 1) {
  const random = seeded(g * 7 + 3);
  const board: Board = g % 2 === 0 ? duelBoard(g % 4 === 0 ? 0 : 1) : trioBoard();
  while (board.phase !== DONE) {
    const turns = legalTurns(board);
    if (board.phase === MOVE) {
      I.load(board, board.turn);
      const h0 = I.hash();
      const n = I.gen(board.turn, 0);
      const mine = new Set<string>();
      for (let i = 0; i < n; i += 1) mine.add(key(dec(I.MV[i] as number)));
      const theirs = new Set(turns.map(key));
      if (mine.size !== n || mine.size !== theirs.size || [...theirs].some((k) => !mine.has(k))) {
        throw new Error(`gen mismatch game ${g}: mine ${n}/${mine.size} core ${theirs.size}`);
      }
      // every turn: make, analyze, compare with core, unmake
      const moves = Array.from(I.MV.slice(0, n));
      for (const m of moves) {
        const t = dec(m);
        const next = clone(board);
        play(next, t);
        I.make(m, 0);
        const over = I.scan(board.turn);
        if (over !== (next.phase === DONE)) throw new Error(`end mismatch game ${g}`);
        if (over) {
          const res = next.result!;
          for (let s = 0; s < board.seats; s += 1) {
            if (I.PTS[s] !== res.points[s] || I.BIG[s] !== res.biggest[s]) throw new Error(`points mismatch game ${g}`);
          }
        } else if (I.stm() !== next.turn) throw new Error(`turn mismatch game ${g}: ${I.stm()} vs ${next.turn}`);
        if (!over && EV === 0) {
          // first-reach cells and open borders equal core's influence
          const inf = influence(next);
          for (let s = 0; s < next.seats; s += 1) {
            let gaps = 0;
            for (let c = 0; c < 49; c += 1) {
              const y = Math.floor(c / 7);
              const bit = 1 << ((y & 3) * 8 + (c % 7));
              const mine = ((y < 4 ? I.OWL[s]! : I.OWH[s]!) & bit) !== 0;
              if (mine !== (inf.owner[c] === s)) throw new Error(`owner mismatch game ${g} cell ${c}`);
              if (inf.owner[c] !== s) continue;
              for (let d = 0; d < 4; d += 1) {
                const o = NEIGHBOR[c * 4 + d]!;
                if (o >= 0 && next.walls[EDGE[c * 4 + d]!] !== 1 && inf.owner[o] !== s) gaps += 1;
              }
            }
            const want = inf.counts[s]! - 0.6 * gaps;
            if (Math.abs(I.standing(s) - want) > 1e-9) throw new Error(`standing mismatch game ${g}`);
          }
        }
        if (!over) {
          // hash equals a fresh load of the core board
          const [a, b] = I.hash();
          I.unmake(m, 0);
          const saved = I.hash();
          I.load(next, board.turn);
          const [c, d] = I.hash();
          if (a !== c || b !== d) throw new Error(`hash mismatch game ${g}`);
          I.load(board, board.turn);
          const again = I.hash();
          if (again[0] !== saved[0] || again[1] !== saved[1] || saved[0] !== h0[0]) throw new Error(`unmake hash mismatch ${g}`);
        } else I.unmake(m, 0);
        checked += 1;
      }
    }
    const turn = turns[Math.floor(random() * turns.length)] as Turn;
    play(board, turn);
  }
  games += 1;
  void SETUP;
}
console.log(`ok: ${games} games, ${checked} turns checked`);
