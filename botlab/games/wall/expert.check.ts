// Parity check of expert.ts against the engine's own expert: seeded games where every seat is an AI seat, comparing the
// ported choice with `builtInActions` on every move turn. Usage: node expert.check.ts [games=12]
import { builtInActions } from '../../../packages/engine/src/games/boundary.ts';
import { MOVE } from './core.ts';
import { engine, roomSeat, toActions, toBoard, actorId, type WallState } from './engine.ts';
import { expertTurn } from './expert.ts';
import { isRejection } from '../../../packages/engine/src/types.ts';

const games = Number(process.argv[2] ?? 12);
let checked = 0;
let coreMs = 0;
let engineMs = 0;
for (let game = 0; game < games; game += 1) {
  const seats = game % 2 === 0 ? 2 : 3;
  const infos = Array.from({ length: seats }, (_, index) => ({ name: `p${String(index)}`, bot: true, ai: true }));
  let state: WallState = engine.create({}, 100 + game, infos, 0).state;
  while (state.phase !== 'finished') {
    const id = actorId(state) as string;
    let t = performance.now();
    const actions = builtInActions(state);
    engineMs += performance.now() - t;
    if (state.phase === 'move') {
      const { board } = toBoard(state);
      if (board.phase !== MOVE) throw new Error('phase');
      t = performance.now();
      const mine = toActions(expertTurn(board));
      coreMs += performance.now() - t;
      const a = JSON.stringify(mine);
      const b = JSON.stringify(actions.map((action) => ({ action: action.action, ...(action.action === 'move' ? { from: action.from, to: action.to, ...(action.break ? { break: action.break } : {}) } : { edge: action.edge }) })));
      if (a !== b) throw new Error(`game ${String(game)} seats ${String(seats)}: choice differs\ncore   ${a}\nengine ${b}`);
      checked += 1;
    }
    // vary the games: flip between the two best placements by turn parity is already inside the engine RNG copy,
    // so mix the seed into the real state by playing the built-in actions as they are
    for (const action of actions) {
      const next = engine.act(state, roomSeat(id), action, 0);
      if (isRejection(next)) throw new Error(next.reason);
      state = next.state;
    }
  }
}
console.log(`ok: ${String(checked)} expert move turns identical over ${String(games)} games; engine ${(engineMs / checked).toFixed(1)} ms/turn (incl. placements), core ${(coreMs / checked).toFixed(2)} ms/turn`);
