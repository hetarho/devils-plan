// Wall Go for the kit: one board in the fast core form, with the playout policy, the features a rule may branch on,
// and the texts a model is shown.
import type { GameModel } from '../../kit.ts';
import { RULES, boardText, features, outcomeText, replyText, standingText, turnText } from './card.ts';
import { DONE, MOVE, clone, duelBoard, legalTurns, play, trioBoard, utility, type Board, type Turn } from './core.ts';
import { pack, policyTurn, unpack } from './policy.ts';

const key = (turn: Turn): string =>
  turn.place !== undefined
    ? `P${String(turn.place)}k${String(turn.kind ?? -1)}`
    : `M${String(turn.from)}>${String(turn.to)}b${String(turn.brk ?? -1)}w${String(turn.wall)}`;

const model: GameModel<Board, Turn> = {
  // three seats: the first board of the three-player game; two: the two-player game, either side leading
  start: (seats, random) => (seats === 3 ? trioBoard() : duelBoard(random() < 0.5 ? 0 : 1)),
  clone,
  over: (board) => board.phase === DONE,
  turn: (board) => board.turn,
  play: (board, turn) => {
    play(board, turn);
  },
  utility: (board, seat) => utility(board, seat),
  policy: (board, random, noise) => policyTurn(board, random, { epsilon: noise, width: noise > 0.3 ? 6 : 4 }),
  // placements are the arena's book in measured games, and a forced turn teaches nothing
  askable: (board) => board.phase === MOVE && legalTurns(board).length > 1,
  legal: legalTurns,
  key,
  turnOf(board, name) {
    const found = legalTurns(board).find((turn) => key(turn) === name);
    if (!found) throw new Error(`no legal turn ${name}`);
    return found;
  },
  pack,
  unpack,
  features: (board, seat) => ({ ...features(board, seat) }),
  card: { rules: RULES, board: boardText, standing: standingText, turn: turnText, outcome: outcomeText, reply: replyText },
  prompts: {
    // The options are a search's best, best first; the model may overrule the first only on clear evidence.
    keep: {
      guide:
        "The options are the strongest found by a search that reads three turns ahead, listed best first: o1 is the search's choice. Counts right after a move can mislead, because the rival answers next; the search has already read that answer. Keep o1 unless another option clearly wins more: it ends the board with you winning, or seals clearly more cells for you.",
      instructions: 'You play Y on the board. Choose the option that gives you the best chance to win.',
      order: 'given',
    },
    // As keep, worded for a champion that searches deep: the first option is a strong player's choice.
    trust: {
      guide:
        "The options are the moves a strong tree search looked at most, listed best first: o1 is its choice after reading many turns ahead for both sides. Counts right after a move can mislead, because the rival answers next; the search has already read those answers. Keep o1 unless another option clearly wins more: it ends the board with you winning.",
      instructions: 'You play Y on the board. Choose the option that gives you the best chance to win.',
      order: 'given',
    },
    // No hint which option the code prefers: the model's own judgment of the turns.
    blind: {
      guide: 'Each option is one possible turn, with what the board looks like right after it.',
      instructions: 'You play Y on the board. Choose the option that gives you the best chance to win.',
      order: 'shuffled',
    },
    // As blind, but every option shows the board after the rival's best answer too (read by code).
    reply: {
      guide:
        "Each option is one possible turn. After it you see the rival's best answer as a one-turn reading finds it, and what the board looks like then.",
      instructions: 'You play Y on the board. Choose the option that gives you the best chance to win.',
      order: 'shuffled',
      shows: 'reply',
    },
    // Each option is a named style's proposal; the model is asked which style fits the situation.
    stance: {
      guide:
        'Each option is the turn one style of play proposes here, with what the board looks like right after it. When you are clearly ahead, prefer the style that secures what you have; when you are behind, prefer the one that takes a risk to change the board; when it is even, prefer the balanced one.',
      instructions: 'You play Y on the board. Choose the option that gives you the best chance to win the game from this situation.',
      order: 'shuffled',
    },
  },
};
export default model;
