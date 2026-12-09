// One first board of the three-player game, deep in seat `me` against two ported experts: the end, and break use.
import { DONE, SETUP, trioBoard, play, render, setupKinds, cellName, type Board } from '../../core.ts';
import { expertTurn, placements } from '../../expert.ts';
import { seeded } from '../../../../kit/types.ts';
import deep from '../deep.ts';

const strategy = deep(Object.fromEntries(new URLSearchParams(process.argv[2] ?? '')));
const seed = Number(process.argv[3] ?? 1);
const me = Number(process.argv[4] ?? 0);
const book = seeded(seed * 7919 + 13);
const random = seeded(seed * 31 + me);
const memo = {};
const board: Board = trioBoard();
const log: string[] = [];
while (board.phase !== DONE) {
  if (board.phase === SETUP) {
    const pool = placements(board, board.turn).slice(0, 8);
    const kinds = setupKinds(board);
    play(board, { kind: kinds[Math.floor(book() * kinds.length)]!, place: pool[Math.floor(book() * pool.length)]!.cell });
    continue;
  }
  const seat = board.turn;
  const turn = seat === me ? (strategy.decide(board, { seat: me, budgetMs: 100, random, memo }) as never) : expertTurn(board, random);
  const t = turn as { from: number; to: number; brk: number; wall: number };
  log.push(`${'ABC'[seat]}${seat === me ? '*' : ''} ${cellName(t.from)}-${cellName(t.to)}${t.brk >= 0 ? ' BREAK' : ''}`);
  play(board, turn);
}
console.log(log.join(' | '));
console.log(render(board));
console.log(`points ${board.result!.points.join(',')} order ${board.result!.order.join(',')} me=${'ABC'[me]}`);
