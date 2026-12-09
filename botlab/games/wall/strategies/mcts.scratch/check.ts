// Differential check of mcts.fast.ts against core.ts on random games.
import { DONE, MOVE, SETUP, duelBoard, legalTurns, play, setupKinds, trioBoard, type Board } from '../../core.ts';
import { influence } from '../../core.ts';
import { outlook } from '../../expert.ts';
import { advance, fromBoard, genTurns, make, resultValues, toTurn, POINTS, BIGGEST, unmake, CNT, GAPS } from '../mcts.fast.ts';

let seed = 12345;
const rnd = (): number => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
};
const key = (t: { from?: number; to?: number; brk?: number; wall?: number }): string =>
  `${t.from}>${t.to}b${t.brk}w${t.wall}`;
const out = new Int32Array(1024);
let turns = 0;
for (let g = 0; g < 3000; g += 1) {
  const board: Board = g % 2 ? duelBoard(g % 4 === 1 ? 0 : 1) : trioBoard();
  while (board.phase === SETUP) {
    const kinds = setupKinds(board);
    let cell = Math.floor(rnd() * 49);
    while (board.occupied[cell]) cell = Math.floor(rnd() * 49);
    play(board, { place: cell, kind: kinds[Math.floor(rnd() * kinds.length)] });
  }
  while (board.phase === MOVE) {
    const p = fromBoard(board);
    const legal = legalTurns(board);
    const n = genTurns(p, board.turn, out);
    const mine = new Set<string>();
    for (let i = 0; i < n; i += 1) mine.add(key(toTurn(out[i] as number)));
    const theirs = new Set(legal.map(key));
    if (mine.size !== n || mine.size !== theirs.size || [...theirs].some((k) => !mine.has(k)))
      throw new Error(`turn mismatch game ${g}: ${n} ${mine.size} vs ${theirs.size}`);
    // make/unmake round trip
    const t = out[Math.floor(rnd() * n)] as number;
    const before = JSON.stringify([[...p.walls], [...p.cell], [...p.at], [...p.brk], [...p.open]]);
    make(p, t);
    unmake(p, t);
    if (JSON.stringify([[...p.walls], [...p.cell], [...p.at], [...p.brk], [...p.open]]) !== before) throw new Error('unmake');
    const mover = board.turn;
    make(p, t);
    play(board, toTurn(t));
    turns += 1;
    if (JSON.stringify([...p.open]) !== JSON.stringify([...fromBoard(board).open])) throw new Error('open masks');
    if (p.nw !== fromBoard(board).nw) throw new Error('wall count');
    const next = advance(p, mover);
    {
      const { counts } = influence(board);
      for (let s = 0; s < board.seats; s += 1) if (CNT[s] !== counts[s]) throw new Error(`cnt mismatch ${g}`);
      if (board.phase !== DONE) {
        const v = outlook(board, 0, -1, false).value;
        let rival = -1e9; for (let s = 1; s < board.seats; s += 1) rival = Math.max(rival, counts[s]!);
        const mine = counts[0]! - rival - GAPS[0]! * 0.6;
        if (Math.abs(mine - v) > 1e-6) throw new Error(`gap mismatch ${g} ${mine} ${v}`);
      }
    }
    if (board.phase === DONE) {
      if (next !== -1) throw new Error(`end mismatch game ${g}`);
      const r = board.result!;
      for (let s = 0; s < board.seats; s += 1) {
        if (POINTS[s] !== r.points[s] || BIGGEST[s] !== r.biggest[s]) throw new Error(`score mismatch ${g}`);
      }
      const v = new Float64Array(3);
      resultValues(p, v);
      const winner = r.order[0]!;
      const tie = board.seats === 2 && r.points[0] === r.points[1] && r.biggest[0] === r.biggest[1];
      if (!tie && v[winner] !== 1) throw new Error(`winner mismatch ${g}`);
    } else if (next !== board.turn) throw new Error(`next mismatch game ${g}: ${next} vs ${board.turn}`);
  }
}
console.log(`ok: ${turns} turns`);
