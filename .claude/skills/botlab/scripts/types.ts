// The contract between the game-agnostic kit and one game's lab. A game supplies a `GameLab` (how to play a real
// match and how to name a player) and a `GameModel` (its rules in a fast form the kit can play out and describe).

/** A seeded random source: a float in [0, 1). */
export type Random = () => number;

export function seeded(seed: number): Random {
  // mix the seed first: xorshift started from a small number gives a first value near seed × 0.00006, so seeds
  // 1, 2, 3 (and seed·k + c schemes) would open with almost the same number
  let value = seed >>> 0;
  value = Math.imul(value ^ (value >>> 16), 0x85ebca6b);
  value = Math.imul(value ^ (value >>> 13), 0xc2b2ae35);
  value = (value ^ (value >>> 16)) >>> 0 || 1;
  return () => {
    // xorshift32: fast, and good enough for openings, noise and tie draws
    value ^= value << 13;
    value >>>= 0;
    value ^= value >>> 17;
    value ^= value << 5;
    value >>>= 0;
    return value / 4294967296;
  };
}

export interface DecideContext {
  /** The strategy's own seat in the state it is handed. */
  seat: number;
  /** The time the strategy should stay within for this decision, in ms. The arena records every overrun. */
  budgetMs: number;
  /** Seeded per match and seat, so a match replays. */
  random: Random;
  /**
   * Free storage that lives for one match and one seat (plans, opponent notes, caches). Whatever a strategy leaves
   * in `memo.report` (plain JSON) is copied into the match result, so a strategy can say what it did.
   */
  memo: Record<string, unknown>;
}

/** One contestant: a full policy from what its seat may see to one legal decision. */
export interface Strategy<State = unknown, Turn = unknown> {
  name: string;
  decide(state: State, context: DecideContext): Turn | Promise<Turn>;
}

export interface MatchSpec {
  id: string;
  game: string;
  /** Player specs by room seat. The game's lab says which specs it knows (strategy files, its built-in bots…). */
  players: string[];
  seed: number;
  /** `own`: every player opens for itself. `book`: the arena plays a seeded fair opening for all seats. */
  opening: 'own' | 'book';
  budgetMs: number;
}

export interface MatchResult {
  id: string;
  game: string;
  players: string[];
  seed: number;
  opening: string;
  /** By room seat: 1 for a win (or a surviving place), 0.5 for a shared win, 0 for a loss. */
  score: number[];
  /** Named yes/no facts by room seat that reports show as extra rate columns (e.g. "first on board 1"). */
  marks?: Record<string, number[]>;
  /** Game-specific facts (margins, places, length…), kept in the result file for later analysis. */
  detail: Record<string, unknown>;
  /** Decisions each seat made, the wall-clock time they took, and the CPU time (which load does not inflate). */
  decisions: number[];
  meanMs: number[];
  maxMs: number[];
  /** Mean CPU ms a decision, per seat (wall-clock time inflates on a crowded machine; CPU time does not). */
  cpuMs?: number[];
  /** The longest decision in CPU ms, per seat. */
  maxCpuMs?: number[];
  /** Illegal or failed decisions per seat; the lab played a random legal turn instead. */
  faults: number[];
  error?: string;
}

/**
 * A game in the fast form the kit can play out by itself: used to judge turns by playouts, to sample positions, to
 * turn a position into numbers a rule can branch on, and into text a model can read.
 */
export interface GameModel<State = unknown, Turn = unknown> {
  /** A fresh game for `seats` players; `random` settles whatever the rules leave open (who leads…). */
  start(seats: number, random: Random): State;
  clone(state: State): State;
  over(state: State): boolean;
  /** The seat to move. */
  turn(state: State): number;
  /** Applies a legal turn in place. */
  play(state: State, turn: Turn): void;
  /** What a finished game is worth to a seat: 1 a win … 0 a loss (a chance of winning where more follows). */
  utility(state: State, seat: number): number;
  /**
   * A cheap sensible turn: the playout policy. `noise` in 0…1 is how often and how far it strays from its best
   * turn, so that playouts and sampled positions differ.
   */
  policy(state: State, random: Random, noise: number): Turn;
  /**
   * For games with hidden information: a full state consistent with what `seat` sees in `state`, with the hidden
   * parts drawn at random. Playouts start from it (a fresh draw each time), so a turn is judged over what the seat
   * does not know rather than over one lucky guess. Leave it out when every seat sees everything.
   */
  imagine?(state: State, seat: number, random: Random): State;
  /**
   * For games where the state the kit plays on holds something a seat must not see (a rival's sealed bid, a hidden
   * hand): a copy of the state as `seat` may see it. The kit hands strategies and the model card this view, never
   * the full state. Leave it out when the whole state is public.
   */
  view?(state: State, seat: number): State;
  /** Whether this position is one to study (skip forced turns, openings the arena plays itself…). Default: yes. */
  askable?(state: State): boolean;
  /** Every legal turn of the seat to move (for a player that is shown all of them). */
  legal(state: State): Turn[];
  /** A stable name of a turn within its position, and back. */
  key(turn: Turn): string;
  turnOf(state: State, key: string): Turn;
  /** A state as plain JSON and back, for position files. */
  pack(state: State): unknown;
  unpack(data: unknown): State;
  /** Numbers and labels a rule may branch on, from the seat's side (lead, stage, mobility…). */
  features(state: State, seat: number): Record<string, number | string | boolean>;
  /** Texts for model prompts, all from the seat's side and all computed by code. */
  card: {
    rules: string;
    board(state: State, seat: number): string;
    standing(state: State, seat: number): string;
    turn(state: State, turn: Turn): string;
    /** What the position looks like right after the turn. */
    outcome(state: State, seat: number, turn: Turn): string;
    /** Optional: what it looks like after the turn and the next seat's best answer, read by code. */
    reply?(state: State, seat: number, turn: Turn): string;
  };
  /** Named prompt variants for model choosers. */
  prompts: Record<string, Prompt>;
}

/** A copy of the state as a seat may see it: `model.view` when the game has one, else a plain copy. */
export const seen = <State, Turn>(model: GameModel<State, Turn>, state: State, seat: number): State =>
  model.view ? model.view(state, seat) : model.clone(state);

export interface Prompt {
  /** Added to the rules: how to read the options. */
  guide: string;
  /** The question itself. */
  instructions: string;
  /** `given`: options in the order the caller lists them (first = default). `shuffled`: order hidden. */
  order: 'given' | 'shuffled';
  /** What each option says after the turn itself: `now` (default) the card's outcome, `reply` the card's reply text. */
  shows?: 'now' | 'reply';
}

/** What a game's lab exports as its default. */
export interface GameLab<State = unknown, Turn = unknown> {
  id: string;
  /** Plays one real match to the end, with the real engine as the referee. */
  play(spec: MatchSpec): Promise<MatchResult>;
  /** Resolves a player spec to a strategy over the model's state (not for seats the engine's own bot plays). */
  strategy(spec: string): Promise<Strategy<State, Turn>>;
  model: GameModel<State, Turn>;
  /** Named option sets for choosers (`choose?set=<name>`): lists of player specs. */
  sets?: Record<string, string[]>;
  /** Named hand-written rules for choosers (`choose?by=rule:<name>`), in the ladder's rule syntax. */
  rules?: Record<string, string>;
  /**
   * Candidates for difficulty levels (levels.ts): `family:name=spec` entries, each family listed from its weakest
   * to its strongest member. A family is one way of making a player weaker or stronger (the engine's own levels, a
   * search budget, mixed-in slips…). `names` are the level names to fill, weakest first. `ladder` names the
   * candidates of a ladder that is already decided (the levels a product ships), to be checked as it is.
   */
  levels?: { pool: string[]; names?: string[]; floor?: string; top?: string; ladder?: string[] };
}
