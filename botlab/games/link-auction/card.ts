// The situation card: what a decision model or an LLM is shown about a Point Gomoku decision, the numbers a rule
// may branch on, and how one turn is described. Everything is computed by code from what the seat may see.
import { BID, DONE, FIELDS, SIZE, EMPTY, type Board, type Turn } from './core.ts';
import { finishers, nextCoins, potential, splitOf } from './eval.ts';
import { FIVE, LEVELS, bidPlan, shape, stakes, type Level } from './expert.ts';

const COLUMNS = 'ABCDEFGHJKLMNOPQRST';
export const cellName = (cell: number): string => `${COLUMNS[cell % SIZE] ?? '?'}${String(Math.floor(cell / SIZE) + 1)}`;

export interface Features {
  phase: 'mark' | 'bid';
  /** Whether the seat marked this round (the marker loses equal bids). */
  marker: boolean;
  round: number;
  stones: number;
  coins: number;
  rivalCoins: number;
  coinLead: number;
  /** Potential lead in shape points (sum of the bot's shape over all empty points, mine minus the rival's). */
  lead: number;
  /** Empty points where one stone finishes five: mine, and the rival's. */
  finishers: number;
  rivalFinishers: number;
  /** BID only: the bot's top rating among the three points, and its class. 0 / 'none' in the mark phase. */
  top: number;
  stake: 'none' | 'low' | 'mid' | 'high' | 'win';
  /** BID only: whether taking marked points can end the game now, for me / for the rival. */
  canWin: boolean;
  canLose: boolean;
}

const none = (): number => 0;
export function features(board: Board, seat: number): Features {
  const rival = 1 - seat;
  let stones = 0;
  for (let cell = 0; cell < FIELDS; cell += 1) if (board.cells[cell] !== EMPTY) stones += 1;
  const bidding = board.phase === BID;
  const rated = bidding ? stakes(board, seat, 1) : [0];
  const top = Math.max(...rated);
  const mine = bidding ? stakes(board, seat, 0) : [0];
  const theirs = bidding ? stakes(board, rival, 0) : [0];
  return {
    phase: bidding ? 'bid' : 'mark',
    marker: board.selector === seat,
    round: board.round,
    stones,
    coins: board.coins[seat] as number,
    rivalCoins: board.coins[rival] as number,
    coinLead: (board.coins[seat] as number) - (board.coins[rival] as number),
    lead: Math.round(potential(board.cells, seat) - potential(board.cells, rival)),
    finishers: finishers(board.cells, seat).length,
    rivalFinishers: finishers(board.cells, rival).length,
    top: bidding ? Math.round(top) : none(),
    stake: !bidding ? 'none' : top >= FIVE / 9 ? 'win' : top >= 300 ? 'high' : top >= 60 ? 'mid' : 'low',
    canWin: Math.max(...mine) >= FIVE / 9,
    canLose: Math.max(...theirs) >= FIVE / 9,
  };
}

export const RULES = [
  'Point Gomoku, two players on a 19×19 board. Each round one player (the marker, alternating) marks three empty points in a line.',
  'Then both players secretly and simultaneously bid coins on each of the three points (at least 1 each, at most their coins in total).',
  'The higher bid takes the point; an equal bid gives it to the player who did NOT mark. All bid coins are spent.',
  'After the round each player holds 10 + half of the coins they did not spend (rounded down).',
  'A run of exactly five of your stones in a row (any direction) wins; six in a row does not count.',
].join(' ');

/** The board from the seat's side: Y own stones, R the rival's, 1 2 3 the marked points, · empty. */
export function boardText(board: Board, seat: number): string {
  const rows = [`    ${COLUMNS.split('').join(' ')}`];
  for (let y = 0; y < SIZE; y += 1) {
    let row = `${String(y + 1).padStart(2)}  `;
    for (let x = 0; x < SIZE; x += 1) {
      const cell = y * SIZE + x;
      const mark = board.marks.indexOf(cell);
      row += `${mark >= 0 ? String(mark + 1) : board.cells[cell] === EMPTY ? '.' : board.cells[cell] === seat ? 'Y' : 'R'} `;
    }
    rows.push(row.trimEnd());
  }
  return rows.join('\n');
}

const word = (value: number): string =>
  value >= FIVE ? 'finishes five' : value >= 2000 ? 'open four' : value >= 400 ? 'four' : value >= 300 ? 'open three' : value >= 60 ? 'three' : value >= 30 ? 'open two' : value >= 8 ? 'two' : 'little';

export function standingText(board: Board, seat: number): string {
  const f = features(board, seat);
  const rival = 1 - seat;
  const names = (cells: number[]): string => (cells.length ? cells.slice(0, 6).map(cellName).join(' ') : 'none');
  const lines = [
    `Round ${String(f.round)}, ${String(f.stones)} stones on the board. You are Y. ${f.marker ? 'You marked this round: equal bids go to the rival.' : 'The rival marked this round: equal bids go to you.'}`,
    `Coins: you ${String(f.coins)}, rival ${String(f.rivalCoins)}.`,
    `Points where one more stone finishes five: yours ${names(finishers(board.cells, seat))}; the rival's ${names(finishers(board.cells, rival))}.`,
    `Shape over the whole board (higher is better for you): ${f.lead >= 0 ? '+' : ''}${String(f.lead)}.`,
  ];
  if (board.phase === BID) {
    const win = stakes(board, seat, 0);
    const lose = stakes(board, rival, 0);
    for (const [index, cell] of board.marks.entries()) {
      const mine = shape(board.cells, cell, seat);
      const theirs = shape(board.cells, cell, rival);
      lines.push(
        `Point ${String(index + 1)} (${cellName(cell)}): for you ${word(mine)} (${String(mine)}), for the rival ${word(theirs)} (${String(theirs)})` +
          `${(win[index] as number) >= FIVE / 9 ? '; taking it (with the others you need) WINS now' : ''}${(lose[index] as number) >= FIVE / 9 ? '; if the rival takes it (with the others it needs) you LOSE now' : ''}.`,
      );
    }
  }
  return lines.join('\n');
}

export function turnText(board: Board, turn: Turn): string {
  if (turn.line) return `mark ${turn.line.map(cellName).join('-')}`;
  const bid = turn.bid ?? [];
  const coins = board.coins[board.turn] as number;
  return `bid ${bid.join('/')} on points 1/2/3 (${String(bid.reduce((sum, coin) => sum + coin, 0))} of your ${String(coins)} coins)`;
}

const EXPERT = LEVELS.expert as Level;
/** What follows a turn, in numbers the code can state without knowing the rival's bid. */
export function outcomeText(board: Board, seat: number, turn: Turn): string {
  const rival = 1 - seat;
  if (turn.line) {
    const parts = turn.line.map((cell) => `${cellName(cell)} you ${String(shape(board.cells, cell, seat))} / rival ${String(shape(board.cells, cell, rival))}`);
    return `worth of the three points by shape: ${parts.join('; ')}. You would be the marker: equal bids go to the rival.`;
  }
  if (board.phase === DONE || !turn.bid) return '';
  const bid = turn.bid;
  const usual = bidPlan(board, rival, EXPERT, () => 0);
  const split = splitOf(bid, usual, board.selector === seat);
  const taken = [0, 1, 2].filter((index) => split & (1 << index)).map((index) => String(index + 1));
  return `you would hold ${String(nextCoins(board.coins[seat] as number, bid))} coins next round. If the rival bids as the built-in computer does (${usual.join('/')}), you take ${taken.length ? `point${taken.length > 1 ? 's' : ''} ${taken.join(', ')}` : 'no point'}.`;
}
