// Wall Go reference player (GAMES-20): a scripted stand-in for an average player who has learned the rules.
// It sees only its own seat's view and shares no decision code with the computer seats.
// Ported from games/calibration/reference-wall.mjs.
//
// Rules
// - Setup: put the pawn on the free cell with the most open neighbours (in the board, no wall between, no pawn on it).
// - Move: score each move in `view.moves` by the cells its pawns would then reach strictly before any rival pawn
//   (one ply, breadth-first distances over open edges, pawns ignored). Take the best move.
// - Wall: build the wall on `view.borders` that leaves the rivals the fewest strictly nearer cells; among those, the one
//   that keeps the most cells nearer to its own pawns.
// - Seeded noise: on about 15% of move turns it takes a random move from the better half instead.
// - Every tie is broken by its seeded random.

import { required } from '../src/games/shared/required.ts';
import type { Reference } from './harness.ts';
import { randomSource, seatId, type Random } from './random.ts';

export const noise = 0.15;

const steps: readonly (readonly [number, number])[] = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
];
const edge = (a: number, b: number): string =>
  a < b ? `${String(a)}:${String(b)}` : `${String(b)}:${String(a)}`;

interface Piece {
  id: string;
  cell: number;
}

/** The part of the wall view the reference reads. */
export interface WallView {
  size: number;
  phase: string;
  activeId: string | null;
  walls: string[];
  pieces: Piece[];
  setupKind: string | null;
  setupKinds: string[];
  moves: { from: number; to: number; break?: string }[];
  borders: { edge: string }[];
}

function geometry(size: number): number[][] {
  const near = (cell: number): number[] =>
    steps
      .map(([dx, dy]) => {
        const x = (cell % size) + dx;
        const y = Math.floor(cell / size) + dy;
        return x < 0 || y < 0 || x >= size || y >= size ? -1 : y * size + x;
      })
      .filter((other) => other >= 0);
  return Array.from({ length: size * size }, (_, cell) => near(cell));
}

function reach(links: number[][], walls: ReadonlySet<string>, sources: number[]): number[] {
  const far = Array.from({ length: links.length }, () => Infinity);
  for (const cell of sources) far[cell] = 0;
  const queue = [...sources];
  for (const from of queue) {
    for (const to of links[from] ?? []) {
      if (far[to] === Infinity && !walls.has(edge(from, to))) {
        far[to] = (far[from] ?? 0) + 1;
        queue.push(to);
      }
    }
  }
  return far;
}

// Cells each side reaches strictly first.
function split(links: number[][], walls: ReadonlySet<string>, pieces: Piece[], id: string) {
  const mine = reach(
    links,
    walls,
    pieces.filter((piece) => piece.id === id).map((piece) => piece.cell),
  );
  const theirs = reach(
    links,
    walls,
    pieces.filter((piece) => piece.id !== id).map((piece) => piece.cell),
  );
  let own = 0;
  let rival = 0;
  for (let cell = 0; cell < links.length; cell += 1) {
    const a = mine[cell] ?? Infinity;
    const b = theirs[cell] ?? Infinity;
    if (a < b) own += 1;
    else if (b < a) rival += 1;
  }
  return { own, rival };
}

// Highest score first, ties shuffled by the seeded random.
function rank<T>(random: Random, options: readonly T[], score: (option: T) => number): T[] {
  return random
    .shuffle(options)
    .map((option) => ({ option, score: score(option) }))
    .sort((a, b) => b.score - a.score)
    .map((entry) => entry.option);
}

export function createWallDecision(seed: number) {
  const random = randomSource(seed);
  let links: number[][] | null = null;
  return function decide(view: WallView, id: string): Record<string, unknown> {
    links ??= geometry(view.size);
    const board = links;
    const walls = new Set(view.walls);
    if (view.phase === 'setup') {
      const taken = new Set(view.pieces.map((piece) => piece.cell));
      const free = board.map((_, cell) => cell).filter((cell) => !taken.has(cell));
      const open = (cell: number): number =>
        (board[cell] ?? []).filter((other) => !taken.has(other) && !walls.has(edge(cell, other)))
          .length;
      return {
        action: 'setup',
        kind: view.setupKind ?? view.setupKinds[0],
        cell: rank(random, free, open)[0],
      };
    }
    if (view.phase === 'move') {
      const ranked = rank(
        random,
        view.moves,
        (move) =>
          split(
            board,
            walls,
            view.pieces.map((piece) =>
              piece.cell === move.from ? { ...piece, cell: move.to } : piece,
            ),
            id,
          ).own,
      );
      const move =
        random.int(0, 99) < noise * 100
          ? random.pick(ranked.slice(0, Math.ceil(ranked.length / 2)))
          : required(ranked[0], 'a move');
      return {
        action: 'move',
        from: move.from,
        to: move.to,
        ...(move.break && { break: move.break }),
      };
    }
    if (view.phase === 'wall') {
      const ranked = rank(random, view.borders, (side) => {
        const { own, rival } = split(board, new Set(walls).add(side.edge), view.pieces, id);
        return -rival * 100 + own;
      });
      return { action: 'wall', edge: required(ranked[0], 'a wall').edge };
    }
    throw new Error(`reference has no move in phase ${view.phase}`);
  };
}

/** The reference of one seat: it acts as soon as its seat is the active one. */
export function createWallReference(seat: number, seed: number): Reference {
  const decide = createWallDecision(seed);
  const id = seatId(seat);
  return {
    plan(view, now) {
      const own = view as WallView;
      return own.activeId === id ? { at: now, move: decide(own, id) } : null;
    },
  };
}
