// Point Gomoku lab: plays one match with the real engine as the referee. Strategies see the fast core board
// (core.ts) and answer with one core turn; `engine:<level>` seats are moved by the engine's own bot.
//
// Secret bids: in a BID phase the referee asks every strategy seat on the same public board (no bid on it), and
// only then hands the answers to the engine. No strategy can see a bid of the round it is bidding in.
import { chooser, direct, seeded, type GameLab, type MatchResult, type MatchSpec, type Random, type Strategy } from '../../kit.ts';
import { BID, LINES, TARGET, emptyLine, legalBids, legalLines, type Board, type Turn } from './core.ts';
import { act, advance, engine, roomSeat, toBoard, type GomokuState } from './engine.ts';
import { LEVELS, botTurn, drawFrom, type Level } from './expert.ts';
import model, { BOOK_ROUNDS } from './model.ts';
import { resolve } from './players.ts';

export type GomokuStrategy = Strategy<Board, Turn>;

/**
 * The kit's `seeded(n)` gives a first number of about n × 0.00006 for a small n, and nearly the same first number
 * for seeds a fixed step apart (measured: book seeds of matches 1, 3, 5, 7 start 0.469, 0.473, 0.475, 0.474). So the
 * seed is hashed first: every match then gets an unrelated book and unrelated strategy randomness.
 */
function fresh(seed: number): Random {
  let hash = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b);
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0xc2b2ae35);
  return seeded((hash ^ (hash >>> 16)) >>> 0);
}

const randomStrategy: GomokuStrategy = {
  name: 'random',
  decide(board, { random }) {
    if (board.phase === TARGET) {
      const lines = legalLines(board.cells);
      return { line: lines[Math.floor(random() * lines.length)] as number[] };
    }
    const bids = legalBids(board.coins[board.turn] as number);
    return { bid: bids[Math.floor(random() * bids.length)] as number[] };
  },
};

/**
 * Resolves a player spec: `engine:<level>` (the engine's own bot), `random`, `core:<level>[?spend=1.5&swing=2…]`
 * (the ported bot; any field of expert.ts `Level` may be overridden), `choose?…` and `direct?…` (the kit's chooser
 * and direct model player), or `<file>[?key=value&…]` in strategies/.
 */
export async function player(spec: string): Promise<GomokuStrategy | { level: string }> {
  if (spec.startsWith('engine:')) {
    const level = spec.slice(7);
    if (!LEVELS[level]) throw new Error(`unknown engine level ${level}`);
    return { level };
  }
  if (spec.startsWith('direct?')) return { ...(await direct(lab, Object.fromEntries(new URLSearchParams(spec.slice(7))))), name: spec };
  if (spec.startsWith('choose?')) return { ...(await chooser(lab, Object.fromEntries(new URLSearchParams(spec.slice(7))))), name: spec };
  // everything that needs no engine and no model call lives in players.ts, which a demo page loads by itself
  return resolve(spec, { outer: (inner) => player(inner) as Promise<GomokuStrategy> });
}

/** The book marks a line inside the central 9×9 and gives every point a bid of 1 to 3 from each seat. */
function bookLine(board: Board, random: Random): Turn {
  const central = LINES.filter((line) => emptyLine(board.cells, line) && line.every((cell) => Math.abs((cell % 19) - 9) <= 4 && Math.abs(Math.floor(cell / 19) - 9) <= 4));
  return { line: central[Math.floor(random() * central.length)] as number[] };
}
const bookBid = (random: Random): Turn => ({ bid: [0, 1, 2].map(() => 1 + Math.floor(random() * 3)) });

function legal(board: Board, turn: Turn | null): Turn | null {
  if (!turn) return null;
  if (board.phase === TARGET) {
    const line = turn.line;
    if (!Array.isArray(line) || line.length !== 3) return null;
    const found = LINES.find((entry) => entry[0] === line[0] && entry[1] === line[1] && entry[2] === line[2]);
    return found && emptyLine(board.cells, found) ? { line: found } : null;
  }
  const bid = turn.bid;
  if (board.phase !== BID || !Array.isArray(bid) || bid.length !== 3 || bid.some((coin) => !Number.isInteger(coin) || coin < 1)) return null;
  return bid.reduce((sum, coin) => sum + coin, 0) <= (board.coins[board.turn] as number) ? { bid: bid.slice() } : null;
}

async function play(spec: MatchSpec): Promise<MatchResult> {
  if (spec.players.length !== 2) throw new Error('Point Gomoku has two seats');
  const players = await Promise.all(spec.players.map(player));
  const infos = players.map((entry, index) =>
    'level' in entry ? { name: `p${String(index)}`, bot: true, botDifficulty: entry.level as never } : { name: `p${String(index)}`, bot: false },
  );
  let state: GomokuState = engine.create({}, spec.seed, infos, 0).state;
  const book = fresh(spec.seed * 7919 + 13);
  const fallback = fresh(spec.seed * 104729 + 7);
  const randoms = players.map((_, index) => fresh(spec.seed * 31 + index * 977 + 1));
  const memos = players.map(() => ({}) as Record<string, unknown>);
  const zero = (): number[] => [0, 0];
  const decisions = zero();
  const totalMs = zero();
  const totalCpu = zero();
  const maxMs = zero();
  const maxCpu = zero();
  const faults = zero();
  const room = (colour: number): number => roomSeat((state.seats[colour] as GomokuState['seats'][number]).id);

  /** Asks the strategy of a colour for its turn on a board that holds no bid; a bad answer is a fault. */
  async function ask(colour: number): Promise<Turn> {
    const seat = room(colour);
    const board = toBoard(state, colour);
    const started = performance.now();
    const cpu = process.cpuUsage();
    let chosen: Turn | null = null;
    try {
      chosen = await (players[seat] as GomokuStrategy).decide(board, { seat: colour, budgetMs: spec.budgetMs, random: randoms[seat] as Random, memo: memos[seat] as Record<string, unknown> });
    } catch (error) {
      if (process.env.BOTLAB_DEBUG) console.error(error);
    }
    const took = performance.now() - started;
    const used = process.cpuUsage(cpu);
    const cpuMs = (used.user + used.system) / 1000;
    totalCpu[seat] = (totalCpu[seat] as number) + cpuMs;
    maxCpu[seat] = Math.max(maxCpu[seat] as number, cpuMs);
    decisions[seat] = (decisions[seat] as number) + 1;
    totalMs[seat] = (totalMs[seat] as number) + took;
    maxMs[seat] = Math.max(maxMs[seat] as number, took);
    // the answer is checked on a fresh board: a strategy that changed the one it was handed gains nothing
    const fresh = toBoard(state, colour);
    const checked = legal(fresh, chosen);
    if (checked) return checked;
    faults[seat] = (faults[seat] as number) + 1;
    return randomStrategy.decide(fresh, { seat: colour, budgetMs: 0, random: fallback, memo: {} }) as Turn;
  }

  let steps = 0;
  while (state.phase !== 'finished') {
    steps += 1;
    if (steps > 1000) throw new Error('match did not end');
    const round = state.round;
    const booked = spec.opening === 'book' && round <= BOOK_ROUNDS;
    if (state.phase === 'target') {
      const colour = state.selector;
      if (booked) state = act(state, colour, bookLine(toBoard(state), book));
      else if ('level' in (players[room(colour)] as object)) state = advance(state);
      else state = act(state, colour, await ask(colour));
      continue;
    }
    // every seat that has not bid decides on the same public state; only then do the bids reach the engine
    const bids: [number, Turn][] = [];
    for (const colour of [0, 1]) {
      if (state.seats[colour]?.bid) continue;
      if (booked) bids.push([colour, bookBid(book)]);
      else if (!('level' in (players[room(colour)] as object))) bids.push([colour, await ask(colour)]);
    }
    for (const [colour, bid] of bids) state = act(state, colour, bid);
    // an engine seat that has not bid yet does so now
    if (state.phase === 'bid' && state.round === round) state = advance(state);
  }
  const result = engine.result(state);
  if (!result) throw new Error('no result');
  let hash = 0;
  for (const cell of state.board) hash = (Math.imul(hash, 31) + (cell ?? 2) + 1) >>> 0;
  const average = (totals: number[]): number[] => totals.map((total, index) => ((decisions[index] as number) ? total / (decisions[index] as number) : 0));
  return {
    id: spec.id,
    game: spec.game,
    players: spec.players,
    seed: spec.seed,
    opening: spec.opening,
    score: result.scores,
    detail: { reports: memos.map((memo) => memo.report ?? null), rounds: state.round, reason: state.result?.reason, board: hash, firstMarker: room(0), maxCpuMs: maxCpu.map((value) => Math.round(value)) },
    decisions,
    meanMs: average(totalMs),
    maxMs,
    cpuMs: average(totalCpu),
    faults,
  };
}

const lab: GameLab<Board, Turn> = {
  id: 'link-auction',
  play,
  async strategy(spec) {
    const made = await player(spec);
    if ('level' in made) throw new Error(`${spec} is the engine's own bot: it plays only in matches`);
    return made;
  },
  model,
  // candidates for the difficulty ladder (levels.ts), each family weakest first
  levels: {
    pool: [
      'level:beginner=core:beginner',
      'level:easy=core:easy',
      'level:normal=core:normal',
      'level:hard=core:hard',
      'level:expert=core:expert',
      'slip:s60=weaken?p=0.6&how=random&of=champion',
      'slip:s30=weaken?p=0.3&how=random&of=champion',
      'slip:s10=weaken?p=0.1&how=random&of=champion',
      'algorithm:random=random',
      'algorithm:greedy=greedy',
      'algorithm:exploit=exploit',
      'algorithm:mixer=mixer',
      'algorithm:champion=champion',
    ],
    names: ['beginner', 'easy', 'normal', 'hard', 'expert'],
  },
  sets: {
    // the champion's first three choices: its most likely bids in order (k=1 draws from its mix), its best lines
    top3: ['champion?k=1', 'champion?k=2', 'champion?k=3'],
    // bidding styles of the champion: what a coin kept for the next round is worth to it, in shape points
    styles: ['balanced=champion?coin=40', 'cautious=champion?coin=100', 'bold=champion?coin=15'],
    // the same three styles on the built-in expert (its planned budget scaled)
    styles0: ['balanced=core:expert', 'cautious=core:expert?spend=0.6', 'bold=core:expert?spend=1.5'],
    // different strategies: the contest's entrants and the baseline (also the yardstick check)
    strategies: ['mixer', 'sampler', 'exploit', 'expert=core:expert'],
  },
  rules: {
    // "spend when the game is at stake, save when the points are worth little"
    stakes: 'stake=win:bold;stake=high:bold;stake=low:cautious;balanced',
    // "ahead on coins: press; behind: save"
    purse: 'coinLead>1:bold;coinLead<-1:cautious;balanced',
  },
};
export default lab;
