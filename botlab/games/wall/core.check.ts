// Differential check of core.ts against the engine: random legal play through the engine, comparing at every decision
// the legal turns, and after every turn the whole board. Usage: node core.check.ts [games=300] [seed=1]
import { DONE, MOVE, SETUP, after, legalTurns, type Board, type Turn } from './core.ts';
import { act, actorId, engine, roomSeat, toBoard, type WallState } from './engine.ts';

const [games = 300, seed0 = 1] = process.argv.slice(2).map(Number);
let seedState = seed0 >>> 0;
const random = (): number => {
  seedState = (Math.imul(seedState, 1664525) + 1013904223) >>> 0;
  return seedState / 4294967296;
};
const key = (turn: Turn): string =>
  turn.place !== undefined
    ? `P${String(turn.place)}k${String(turn.kind)}`
    : `M${String(turn.from)}>${String(turn.to)}b${String(turn.brk)}w${String(turn.wall)}`;
const sig = (board: Board): string =>
  JSON.stringify([
    [...board.walls].join(''),
    board.cell,
    board.owner,
    board.kind,
    board.phase,
    board.phase === DONE ? -1 : board.turn,
    board.phase === SETUP ? board.setupAt : -1,
    board.breaker,
    board.built,
  ]);

/** The engine's own legal turns for the seat in turn, read from its view. */
function engineTurns(state: WallState, board: Board): string[] {
  const id = actorId(state) as string;
  const view = engine.view(state, roomSeat(id));
  if (state.phase === 'setup') {
    const taken = new Set(state.pieces.map((piece) => piece.cell));
    const keys: string[] = [];
    for (let cell = 0; cell < 49; cell += 1) {
      if (taken.has(cell)) continue;
      for (const kind of view.setupKinds) keys.push(`P${String(cell)}k${kind === 'circle' ? 1 : 0}`);
    }
    return keys;
  }
  const keys: string[] = [];
  for (const turn of legalTurns(board)) {
    // every core move must be an engine move, and its walls must be the engine's borders after it
    const move = view.moves.find(
      (m) =>
        m.from === turn.from &&
        m.to === turn.to &&
        (m.break === undefined ? -1 : toEdge(m.break)) === turn.brk,
    );
    if (!move) throw new Error(`core move the engine does not offer: ${key(turn)}`);
  }
  for (const move of view.moves) {
    const moved = engine.act(state, roomSeat(id), { action: 'move', ...move }, 0);
    if ('reason' in moved) throw new Error('engine refused its own move');
    for (const border of engine.view(moved.state, roomSeat(id)).borders) {
      keys.push(
        `M${String(move.from)}>${String(move.to)}b${String(move.break === undefined ? -1 : toEdge(move.break))}w${String(toEdge(border.edge))}`,
      );
    }
  }
  return keys;
}
const toEdge = (wall: string): number => {
  const [a, b] = wall.split(':').map(Number) as [number, number];
  return Math.abs(a - b) === 1 ? Math.min(a, b) : 49 + Math.min(a, b);
};

let turnsChecked = 0;
let boards = 0;
for (let game = 0; game < games; game += 1) {
  const seats = game % 2 === 0 ? 2 : 3;
  const infos = Array.from({ length: seats }, (_, index) => ({ name: `p${String(index)}`, bot: false }));
  let state = engine.create({}, seed0 * 1000 + game, infos, 0).state;
  let { board, ids } = toBoard(state);
  boards += 1;
  let round = state.round;
  while (state.phase !== 'finished') {
    const id = actorId(state) as string;
    if (ids[board.turn] !== id) throw new Error(`game ${String(game)}: turn differs`);
    const mine = legalTurns(board);
    const theirs = engineTurns(state, board);
    const a = mine.map(key).sort().join(' ');
    const b = theirs.sort().join(' ');
    if (a !== b) {
      throw new Error(`game ${String(game)}: legal turns differ\ncore   ${a}\nengine ${b}`);
    }
    // order matters too for a move turn: the core lists turns in the engine's own order
    const turn = mine[Math.floor(random() * mine.length)] as Turn;
    state = act(state, id, turn);
    board = after(board, turn);
    turnsChecked += 1;
    if (state.round !== round) {
      // the three-seat game moved to its one-on-one board: check the first board's result, then start over
      const ranked = (state.standings ?? []).map((entry) => entry.id);
      const order = (board.result?.order ?? []).map((seat) => ids[seat]);
      if (board.phase !== DONE || ranked.join() !== order.join()) {
        throw new Error(`game ${String(game)}: first board result differs ${ranked.join()} vs ${order.join()}`);
      }
      round = state.round;
      ({ board, ids } = toBoard(state));
      boards += 1;
      continue;
    }
    const fresh = toBoard(state);
    if (state.phase === 'finished') {
      if (board.phase !== DONE) throw new Error(`game ${String(game)}: engine finished, core did not`);
      const scores = state.result?.scores ?? [];
      const order = (board.result?.order ?? []).map((seat) => ids[seat]);
      const ranked = state.result?.ranking.filter((entry) => ids.includes(entry)) ?? [];
      if (order.join() !== ranked.join()) {
        throw new Error(`game ${String(game)}: final order differs ${ranked.join()} vs ${order.join()}`);
      }
      for (const [seat, seatId] of ids.entries()) {
        const points = scores.find((entry) => entry.id === seatId)?.points;
        if (points !== board.result?.points[seat]) throw new Error(`game ${String(game)}: points differ`);
      }
    } else if (sig(fresh.board) !== sig(board)) {
      throw new Error(`game ${String(game)}: board differs after ${key(turn)}\ncore   ${sig(board)}\nengine ${sig(fresh.board)}`);
    }
    if (state.phase !== 'finished' && board.phase !== MOVE && board.phase !== SETUP) {
      throw new Error(`game ${String(game)}: core finished early`);
    }
  }
}
console.log(`ok: ${String(games)} games, ${String(boards)} boards, ${String(turnsChecked)} turns identical`);
