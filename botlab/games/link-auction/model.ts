// Point Gomoku for the kit: the fast core with a playout policy, the features a rule may branch on, and the texts
// a model is shown.
//
// Hidden simultaneous bids and the kit's one-mover model: `turn` names one bidder at a time; the first bid is sealed
// inside the core until the second arrives (core.ts), and `askable` keeps only bid positions where nothing is
// sealed yet. So every studied bid position is one where the seat to move sees all there is to see, a playout's
// second bidder cannot read the first bid, and `imagine` is not needed. What this cannot express is in the lab's
// results/README.md.
import type { GameModel, Random } from '../../kit.ts';
import { RULES, boardText, features, outcomeText, standingText, turnText } from './card.ts';
import { BID, DONE, TARGET, clone, key, legalTurns, play, start, utility, waiting, type Board, type Turn } from './core.ts';
import { LEVELS, botTurn, drawFrom, type Level } from './expert.ts';

const EXPERT = LEVELS.expert as Level;
/** The rounds the referee plays itself under `--opening book` (lab.ts): not positions to study. */
export const BOOK_ROUNDS = 2;

/**
 * The playout policy: the built-in expert; with chance noise² a decision strays the way the engine's `easy` level
 * does (random weight on a line's value up to 9 points instead of 1, bid budget swung by up to ±3 coins).
 * Why noise² and not noise: the kit judges with noise 0.25 and samples positions with 0.4, and a bot that strays
 * that often is not this game any more. Measured: the expert with every budget swung ±2 loses 93% to the expert,
 * and its games last 8 rounds instead of 46. At noise² the judge's playouts stray on 6% of decisions.
 */
export function policyTurn(board: Board, random: Random, noise: number): Turn {
  const stray = random() < noise * noise;
  return botTurn(board, stray ? { ...EXPERT, noise: 90, swing: 3 } : EXPERT, drawFrom(random));
}

export const pack = (board: Board): unknown => ({ ...board, cells: Array.from(board.cells) });
export function unpack(data: unknown): Board {
  const raw = data as Board & { cells: number[] };
  return { ...raw, cells: Int8Array.from(raw.cells), coins: raw.coins.slice(), marks: raw.marks.slice() };
}

const model: GameModel<Board, Turn> = {
  // the game has two seats only; colour 0 marks first (colours are symmetric, so nothing is drawn)
  start: () => start(0),
  clone,
  over: (board) => board.phase === DONE,
  turn: (board) => board.turn,
  play: (board, turn) => {
    play(board, turn);
  },
  utility,
  policy: policyTurn,
  // a mark with a choice, or the first of a round's two bids (the second bidder's position holds a sealed bid:
  // it cannot be written to a file without the secret, and it is the same decision seen from the other seat)
  askable: (board) => board.round > BOOK_ROUNDS && (board.phase === TARGET || (board.phase === BID && !waiting(board))),
  legal: legalTurns,
  key,
  turnOf(board, name) {
    const numbers = name.slice(1).split('.').map(Number);
    return name.startsWith('T') ? { line: numbers } : { bid: numbers };
  },
  pack,
  unpack,
  features: (board, seat) => ({ ...features(board, seat) }),
  card: { rules: RULES, board: boardText, standing: standingText, turn: turnText, outcome: outcomeText },
  prompts: {
    // The options are a code player's best, best first; the model may overrule the first only on clear evidence.
    keep: {
      guide:
        "The options are the strongest found by a program that rates every bid against a model of the rival's likely bids, listed best first: o1 is its choice. Keep o1 unless another option clearly wins the game now or clearly stops the rival from winning now.",
      instructions: 'You are Y. Choose the option that gives you the best chance to win the game.',
      order: 'given',
    },
    // No hint which option the code prefers.
    blind: {
      guide: 'Each option is one possible decision, followed by what the code can say about its result.',
      instructions: 'You are Y. Choose the option that gives you the best chance to win the game.',
      order: 'shuffled',
    },
    // Each option is a named bidding style's proposal; the model is asked which style fits the situation.
    stance: {
      guide:
        'Each option is what one bidding style proposes here: cautious keeps coins for later rounds, bold spends them now, balanced is between. Coins you keep are halved, so saving is expensive; but a rival who can finish five next round must be outbid then. Spend when a point decides the game or builds a second threat, save when the three points are worth little to both.',
      instructions: 'You are Y. Choose the bidding style that gives you the best chance to win the game from this situation.',
      order: 'shuffled',
    },
    // As stance, but the question is about the rival: the bids are secret, so the best bid depends on what the rival expects.
    read: {
      guide:
        "Each option is what one bidding style proposes here. Bids are secret and simultaneous: a bid is only good against what the rival actually bids. The rival sees the same board and coins as you. Think about which points the rival must fight for, how many coins it can afford to put there, and whether it expects you to bid high or low; then pick the option that beats that bid by the smallest margin, or that gives up a point the rival will overpay for.",
      instructions: "You are Y. Choose the option that does best against the rival's most likely bid.",
      order: 'shuffled',
    },
  },
};
export default model;
