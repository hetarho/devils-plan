// Differential check: random legal play through the real engine and the fast core at once.
//   node botlab/games/link-auction/core.check.ts [games=1000] [seed=1]
// Every decision: the core's legal lines equal the engine's (as a set and in order); a sample of bids, legal and
// not, is accepted by the engine exactly when the core lists it. After every round: board, coins, marker, round and
// phase are equal. At the end: winners and reason. One crafted game reaches the `blocked` ending, which random play
// does not.
import { seeded } from '../../kit.ts';
import { BID, DONE, FIELDS, TARGET, key, legalBids, legalTurns, play, start, type Board, type Turn } from './core.ts';
import { accepts, act, engine, gomokuOptions, toBoard, type GomokuState } from './engine.ts';

const games = Number(process.argv[2] ?? '1000');
const random = seeded(Number(process.argv[3] ?? '1') * 7717 + 3);
const pickOf = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)] as T;
const sig = (board: Board): string =>
  [Array.from(board.cells).join(''), board.coins.join(','), board.selector, board.phase, board.round, board.marks.join('.'), (board.winners ?? []).join('+'), board.reason].join('|');
const people = [
  { name: 'a', bot: false },
  { name: 'b', bot: false },
];
let rounds = 0;
let decisions = 0;
let probes = 0;
const reasons: Record<string, number> = {};

function finishCheck(game: number | string, state: GomokuState, board: Board): void {
  if (board.phase !== DONE) throw new Error(`game ${String(game)}: engine finished, core did not`);
  const fresh = toBoard(state);
  if ((fresh.winners ?? []).slice().sort().join() !== (board.winners ?? []).slice().sort().join() || fresh.reason !== board.reason) {
    throw new Error(`game ${String(game)}: result differs: engine ${String(fresh.winners)} ${fresh.reason}, core ${String(board.winners)} ${board.reason}`);
  }
  if (Array.from(fresh.cells).join('') !== Array.from(board.cells).join('')) throw new Error(`game ${String(game)}: final board differs`);
  reasons[board.reason] = (reasons[board.reason] ?? 0) + 1;
}

for (let game = 0; game < games; game += 1) {
  let state = engine.create({}, 1000 + game, people, 0).state;
  const board = start(0);
  // some games mark only near the centre, so that fives happen early and often; the rest use the whole board
  const narrow = game % 2 === 1;
  while (state.phase !== 'finished') {
    if (sig(toBoard(state, board.turn)) !== sig(board)) throw new Error(`game ${String(game)} round ${String(board.round)}: state differs\ncore   ${sig(board)}\nengine ${sig(toBoard(state, board.turn))}`);
    // marking
    const mine = legalTurns(board);
    const theirs = gomokuOptions(state.board).map((line) => `T${line.join('.')}`);
    if (mine.map(key).join(' ') !== theirs.join(' ')) throw new Error(`game ${String(game)}: legal lines differ (or their order)`);
    const near = narrow ? mine.filter((turn) => (turn.line as number[]).every((cell) => Math.abs((cell % 19) - 9) < 4 && Math.abs(Math.floor(cell / 19) - 9) < 4)) : [];
    const line = pickOf(near.length ? near : mine);
    state = act(state, board.turn, line);
    play(board, line);
    decisions += 1;
    if (sig(toBoard(state, board.turn)) !== sig(board)) throw new Error(`game ${String(game)}: state differs after ${key(line)}`);
    // bidding: probe what is legal, then both bid
    for (const colour of [0, 1]) {
      const coins = board.coins[colour] as number;
      const legal = new Set(legalBids(coins).map((bid) => bid.join('.')));
      for (let probe = 0; probe < 4; probe += 1) {
        const bid = [0, 1, 2].map(() => Math.floor(random() * (coins + 1)));
        if (accepts(state, colour, { bid }) !== legal.has(bid.join('.'))) throw new Error(`game ${String(game)}: bid ${bid.join('.')} with ${String(coins)} coins: engine and core disagree`);
        probes += 1;
      }
    }
    for (let step = 0; step < 2; step += 1) {
      const colour = board.turn;
      const bid = pickOf(legalTurns(board)) as Turn;
      state = act(state, colour, bid);
      play(board, bid);
      decisions += 1;
    }
    rounds += 1;
  }
  finishCheck(game, state, board);
}

// the `blocked` ending: a full board without a five, except one empty line that the last round fills
{
  let state = engine.create({}, 7, people, 0).state;
  const pattern = (cell: number): number => (((cell % 19) + 2 * Math.floor(cell / 19)) % 4 < 2 ? 0 : 1);
  const hole = [0, 1, 2];
  state = { ...state, board: Array.from({ length: FIELDS }, (_, cell) => (hole.includes(cell) ? null : pattern(cell))) };
  const board = toBoard(state);
  if (board.phase !== TARGET) throw new Error('crafted: not in target');
  const line = { line: hole };
  state = act(state, board.turn, line);
  play(board, line);
  if (board.phase !== BID) throw new Error('crafted: not in bid');
  // colour 0 takes a point with 2 against 1, loses it with 1 against 2
  const want = hole.map(pattern);
  const bids = [want.map((colour) => (colour === 0 ? 2 : 1)), want.map((colour) => (colour === 1 ? 2 : 1))];
  for (let step = 0; step < 2; step += 1) {
    const colour = board.turn;
    const bid = { bid: bids[colour] as number[] };
    state = act(state, colour, bid);
    play(board, bid);
  }
  if (state.phase !== 'finished') throw new Error('crafted: the engine did not finish');
  finishCheck('crafted', state, board);
}
console.log(`ok: ${String(games)} games + 1 crafted, ${String(rounds)} rounds, ${String(decisions)} decisions and ${String(probes)} bid probes identical; endings ${JSON.stringify(reasons)}`);
