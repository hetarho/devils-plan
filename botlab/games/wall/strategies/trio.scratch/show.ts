// Render an all-expert first board, every few turns. node show.ts seed [every]
import { DONE, SETUP, play, render, setupKinds, territory, influence, trioBoard, cellName, edgeName, type Board, type Turn } from '../../core.ts';
import { expertTurn, placements } from '../../expert.ts';
import { seeded, type Random } from '../../../../kit/types.ts';
const seed = Number(process.argv[2] ?? 1);
const every = Number(process.argv[3] ?? 6);
const r = seeded(seed * 7919 + 13);
const b = trioBoard();
let t = 0;
while (b.phase !== DONE) {
  let turn: Turn;
  if (b.phase === SETUP) {
    const kinds = setupKinds(b);
    const pool = placements(b, b.turn).slice(0, 8);
    turn = { kind: kinds[Math.floor(r() * kinds.length)] as number, place: (pool[Math.floor(r() * pool.length)] as { cell: number }).cell };
  } else turn = expertTurn(b);
  const who = b.turn;
  play(b, turn);
  t += 1;
  const desc = turn.place !== undefined ? `place ${cellName(turn.place)} ${turn.kind === 0 ? 'sq' : 'rd'}` : `${cellName(turn.from as number)}>${cellName(turn.to as number)}${(turn.brk ?? -1) >= 0 ? ' BREAK ' + edgeName(turn.brk as number) : ''} wall ${edgeName(turn.wall as number)}`;
  const ter = territory(b);
  const inf = b.phase === DONE ? null : influence(b);
  console.log(`#${String(t)} ${'ABC'[who]}: ${desc}  pts ${ter.points.join('/')} inf ${inf ? inf.counts.join('/') : '-'}`);
  if (t % every === 0 || b.phase === DONE) console.log(render(b));
}
console.log(JSON.stringify(b.result));
