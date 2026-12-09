// The situation card: what a decision model or an LLM is shown about a Wall Go position, and how one turn is
// described to it. Everything here is computed by code from what the seat may see; the model only chooses.
import { prospects } from './expert.ts';
import {
  CIRCLE,
  DONE,
  EDGE,
  NEIGHBOR,
  SETUP,
  SIZE,
  TOTAL,
  after,
  cellName,
  influence,
  legalMoves,
  territory,
  type Board,
  type Turn,
} from './core.ts';

export interface Features {
  seats: number;
  /** Walls built so far, and a coarse stage from it. */
  walls: number;
  stage: 'opening' | 'middle' | 'late';
  /** Sealed cells: own, and the best rival's. */
  sealed: number;
  rivalSealed: number;
  /** Cells reached first: own, and the best rival's. */
  reach: number;
  rivalReach: number;
  /** reach + sealed lead over the best rival (the plain "who is ahead" number). */
  lead: number;
  /** Open edges between the seat's reach and cells it does not reach first: how leaky its land is. */
  gaps: number;
  /** Legal moves: own, and the most mobile rival's. */
  moves: number;
  rivalMoves: number;
  breakInHand: boolean;
}

const SIDES = ['east', 'south', 'west', 'north'];

export function features(board: Board, seat: number): Features {
  const map = territory(board);
  const { owner, counts } = influence(board);
  const best = (values: readonly number[]): number =>
    Math.max(0, ...values.filter((_, other) => other !== seat));
  let gaps = 0;
  for (let cell = 0; cell < TOTAL; cell += 1) {
    if (owner[cell] !== seat) continue;
    for (let d = 0; d < 4; d += 1) {
      const other = NEIGHBOR[cell * 4 + d] as number;
      if (other >= 0 && board.walls[EDGE[cell * 4 + d] as number] !== 1 && owner[other] !== seat) gaps += 1;
    }
  }
  const moves = Array.from({ length: board.seats }, (_, other) => legalMoves(board, other).length);
  const reach = counts[seat] as number;
  const rivalReach = best(counts);
  return {
    seats: board.seats,
    walls: board.built,
    stage: board.built < 8 ? 'opening' : board.built < 22 ? 'middle' : 'late',
    sealed: map.points[seat] as number,
    rivalSealed: best(map.points),
    reach,
    rivalReach,
    lead: reach - rivalReach,
    gaps,
    moves: moves[seat] as number,
    rivalMoves: best(moves),
    breakInHand: board.breaker[seat] === true,
  };
}

/** The board as text from the seat's side: Y its own pawns, R (R1, R2) the rivals', o round, # square. */
export function boardText(board: Board, seat: number): string {
  const who = (owner: number): string => {
    if (owner === seat) return 'Y';
    if (board.seats === 2) return 'R';
    return `R${String(((owner - seat + board.seats) % board.seats))}`;
  };
  const lines = ['     a   b   c   d   e   f   g', `   +${'---+'.repeat(SIZE)}`];
  for (let y = 0; y < SIZE; y += 1) {
    let row = `${String(y + 1).padStart(2)} |`;
    let under = '   +';
    for (let x = 0; x < SIZE; x += 1) {
      const cell = y * SIZE + x;
      const pawn = board.cell.indexOf(cell);
      row += pawn >= 0 ? `${who(board.owner[pawn] as number)}${board.kind[pawn] === CIRCLE ? 'o' : '#'}`.padEnd(3) : ' . ';
      row += x === SIZE - 1 || board.walls[cell] === 1 ? '|' : ' ';
      under += `${y === SIZE - 1 || board.walls[TOTAL + cell] === 1 ? '---' : '   '}+`;
    }
    lines.push(row, under);
  }
  return lines.join('\n');
}

/** A turn in words, in the cell names of `boardText`. */
export function turnText(board: Board, turn: Turn): string {
  if (turn.place !== undefined) return `place ${turn.kind === CIRCLE ? 'round' : 'square'} pawn at ${cellName(turn.place)}`;
  const to = turn.to as number;
  let side = 'side';
  for (let d = 0; d < 4; d += 1) if (EDGE[to * 4 + d] === turn.wall) side = SIDES[d] as string;
  const broke = (turn.brk ?? -1) >= 0 ? ', breaking a wall on the way' : '';
  return `move ${cellName(turn.from as number)}→${cellName(to)}${broke}, wall on the ${side} side of ${cellName(to)}`;
}

/** What the board looks like right after a turn, for the seat that plays it. */
export function outcomeText(board: Board, seat: number, turn: Turn): string {
  const next = after(board, turn);
  if (next.phase === DONE && next.result) {
    const place = next.result.order.indexOf(seat);
    const mine = next.result.points[seat] as number;
    const rival = Math.max(0, ...next.result.points.filter((_, other) => other !== seat));
    return `ends the board now: you ${String(mine)} cells, best rival ${String(rival)} — you finish ${['first', 'second', 'third'][place] ?? '?'}`;
  }
  const f = features(next, seat);
  return `after it: you reach first ${String(f.reach)} cells vs rival ${String(f.rivalReach)}; sealed you ${String(f.sealed)} vs rival ${String(f.rivalSealed)}; open edges of your land ${String(f.gaps)}`;
}

/** The standing in one paragraph. */
export function standingText(board: Board, seat: number): string {
  const f = features(board, seat);
  const ahead = f.lead > 2 ? 'You are ahead.' : f.lead < -2 ? 'You are behind.' : 'The board is even.';
  const goal =
    board.seats === 3
      ? 'Three players: only FIRST place on this board is safe; second and third must then play a one-on-one board, and its loser is out.'
      : board.trio
        ? 'One-on-one board that decides who survives: win it.'
        : 'One-on-one game: win the board.';
  return [
    goal,
    `Stage: ${f.stage} (${String(f.walls)} walls built).`,
    `Cells you reach first: ${String(f.reach)}; best rival: ${String(f.rivalReach)}. Sealed cells: you ${String(f.sealed)}, best rival ${String(f.rivalSealed)}. ${ahead}`,
    `Open edges of your land: ${String(f.gaps)} (each is a way in for a rival).`,
    board.seats === 3 ? `You ${f.breakInHand ? 'still hold' : 'have used'} your one wall break.` : '',
    board.phase === SETUP ? 'Phase: placing pawns.' : 'Phase: move one pawn, then build one wall beside it.',
  ]
    .filter(Boolean)
    .join('\n');
}

export const RULES = [
  'Wall Go on a 7x7 board. Columns a-g left to right, rows 1-7 top to bottom.',
  'A turn moves one pawn and builds one wall on a side of the cell it moved to. Square pawns (#) go 1 or 2 cells straight; round pawns (o) go 1 cell, or 1 cell and then 1 more after a turn. Pawns cannot cross walls or other pawns.',
  'The board ends when walls separate every player from every rival. You score the cells of each closed area that holds only your pawns.',
  'In the board: Y = your pawn, R = a rival pawn, | and --- are walls.',
].join('\n');

/** What the board looks like after a turn and the next seat's best answer by the one-turn reading. */
export function replyText(board: Board, seat: number, turn: Turn): string {
  const next = after(board, turn);
  if (next.phase === DONE || next.phase === SETUP) return outcomeText(board, seat, turn);
  const answer = prospects(next, next.turn, true)[0]?.turn;
  if (!answer) return outcomeText(board, seat, turn);
  const later = after(next, answer);
  const tail = outcomeText(next, seat, answer).replace(/^after it: /, '');
  return `rival answers ${turnText(next, answer)}; ${later.phase === DONE ? tail : `then: ${tail}`}`;
}
