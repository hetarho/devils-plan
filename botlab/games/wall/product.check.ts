// Is the engine's `expert` the player the lab measured? Plays games between engine experts through the engine and,
// at every move the engine's expert makes, asks the lab's search (`mcts?work=…&reuse=0&bk=…`) for its move on the
// same board. The two must agree move for move: then every number measured for the lab player holds for the product.
// Usage: node botlab/games/wall/product.check.ts [games=4] [seats=2] [seed=1] [work=60000] [bk=10]
import { after, type Board, type Turn } from './core.ts';
import { actorId, engine, roomSeat, toBoard, type WallState } from './engine.ts';
import { DEFAULTS, decideMove } from './strategies/mcts.ts';

const [games = 4, seats = 2, seed0 = 1, work = 60000, bk = 10] = process.argv.slice(2).map(Number);
const P = { ...DEFAULTS, work, reuse: 0, bk };
const sig = (board: Board): string => JSON.stringify([[...board.walls].join(''), board.cell, board.owner, board.kind]);
const text = (turn: Turn): string => `${String(turn.from)}>${String(turn.to)} wall ${String(turn.wall)}${(turn.brk ?? -1) >= 0 ? ` break ${String(turn.brk)}` : ''}`;

let compared = 0;
let same = 0;
let slowest = 0;
let total = 0;
const differences: string[] = [];
for (let game = 0; game < games; game += 1) {
  const infos = Array.from({ length: seats }, (_, index) => ({ name: `p${String(index)}`, bot: true, botDifficulty: 'expert' as never }));
  let state: WallState = engine.create({}, seed0 + game, infos, 0).state;
  for (let steps = 0; state.phase !== 'finished' && steps < 4000; steps += 1) {
    const due = state.dueAt;
    if (due === null) throw new Error('no deadline for an engine seat');
    if (state.phase !== 'move') {
      state = engine.advance(state, due).state;
      continue;
    }
    const { board } = toBoard(state);
    const seat = roomSeat(actorId(state) as string);
    const round = state.round;
    const started = performance.now();
    let next = engine.advance(state, due).state;
    const took = performance.now() - started;
    while (next.phase === 'wall') next = engine.advance(next, next.dueAt ?? 0).state;
    state = next;
    total += took;
    if (took > slowest) slowest = took;
    if (state.round !== round || state.phase === 'finished') continue; // the board ended on this turn: nothing left to compare
    const mine = decideMove(board, board.turn, P, {} as never);
    compared += 1;
    if (sig(after(board, mine)) === sig(toBoard(state).board)) same += 1;
    else if (differences.length < 5) differences.push(`game ${String(game)} seat ${String(seat)} after ${String(board.built)} walls: the lab plays ${text(mine)}`);
  }
}
console.log(`expert moves compared: ${String(compared)}, same as the lab's search: ${String(same)} (${compared ? ((100 * same) / compared).toFixed(1) : '0'}%)`);
console.log(`engine expert: mean ${(total / Math.max(1, compared)).toFixed(1)} ms a move, slowest ${slowest.toFixed(0)} ms`);
for (const line of differences) console.log(`  differs — ${line}`);
if (compared === 0 || same !== compared) process.exitCode = 1;
