// The piece-fitting board of Piece Puzzle and the vault key (games/matches/workbench-pieces.mjs): pieces on a
// square grid that are turned, flipped, placed inside a fixed silhouette and lifted again (ARCH-7).

import { range } from '../../toolkit.ts';

export type Cell = [number, number];
export const TINTS = ['amber', 'blue', 'red', 'mint', 'purple', 'wood', 'stone', 'ivory'];
export const ROTATION_STEPS = 4;

export interface Pose {
  anchor: number;
  rotation: number;
  flip: boolean;
}

export interface FitPiece {
  piece: number;
  shape: Cell[];
  /** A one-sided piece can be turned over. */
  handed: boolean;
  tint: string;
  /** The placement that fills the silhouette; bots play it and no view carries it. */
  solution: Pose;
}

export interface FitPanel {
  width: number;
  height: number;
  pieces: FitPiece[];
  /** The cells of the target silhouette. */
  target: number[];
}

export interface FitWork {
  placed: (Pose | null)[];
  rotations: number[];
  flips: boolean[];
}

export function rotateShape(shape: readonly Cell[], count: number): Cell[] {
  let cells = shape.map(([x, y]): Cell => [x, y]);
  for (let index = 0; index < count; index += 1) {
    const bottom = Math.max(...cells.map(([, row]) => row));
    cells = cells.map(([x, y]): Cell => [bottom - y, x]);
  }
  return cells;
}

export function mirrored(shape: readonly Cell[]): Cell[] {
  const right = Math.max(...shape.map(([x]) => x));
  return shape.map(([x, y]): Cell => [right - x, y]);
}

// Physical pieces can be turned over as well as turned round.
export const orient = (shape: readonly Cell[], rotation: number, flip: boolean): Cell[] =>
  rotateShape(flip ? mirrored(shape) : shape, rotation);
export const shapeKey = (shape: readonly Cell[]): string =>
  shape
    .map(([x, y]) => y * 16 + x)
    .sort((a, b) => a - b)
    .join(',');
export const chiral = (shape: readonly Cell[]): boolean =>
  !range(ROTATION_STEPS).some(
    (turn) => shapeKey(rotateShape(shape, turn)) === shapeKey(mirrored(shape)),
  );

export const emptyWork = (panels: readonly FitPanel[]): FitWork[] =>
  panels.map(({ pieces }) => ({
    placed: pieces.map(() => null),
    rotations: pieces.map(() => 0),
    flips: pieces.map(() => false),
  }));

export const pieceOf = (panel: FitPanel, index: number): FitPiece => {
  const piece = panel.pieces[index];
  if (!piece) throw new RangeError(`no piece ${String(index)}`);
  return piece;
};

export function placementCells(
  panel: FitPanel,
  piece: number,
  { anchor, rotation, flip }: Pose,
): number[] {
  const column = anchor % panel.width;
  const row = Math.floor(anchor / panel.width);
  return orient(pieceOf(panel, piece).shape, rotation, flip).map(([x, y]) => {
    const nextX = column + x;
    const nextY = row + y;
    return nextX >= panel.width || nextY >= panel.height ? -1 : nextY * panel.width + nextX;
  });
}

export function paint(panel: FitPanel, work: FitWork, moving = -1): (number | null)[] {
  const board = Array<number | null>(panel.width * panel.height).fill(null);
  work.placed.forEach((place, index) => {
    if (!place || index === moving) return;
    for (const cell of placementCells(panel, index, place)) board[cell] = index;
  });
  return board;
}

export function tryPlace(panel: FitPanel, work: FitWork, piece: number, spot: Pose): boolean {
  const { anchor, rotation, flip } = spot;
  if (!Number.isInteger(anchor) || anchor < 0 || anchor >= panel.width * panel.height) return false;
  const board = paint(panel, work, piece);
  const next = placementCells(panel, piece, spot);
  if (next.some((cell) => cell < 0 || board[cell] !== null || !panel.target.includes(cell))) {
    return false;
  }
  work.placed[piece] = { anchor, rotation, flip };
  work.rotations[piece] = rotation;
  work.flips[piece] = flip;
  return true;
}

export type Move = Record<string, unknown>;
export const isMove = (value: unknown): value is Move =>
  typeof value === 'object' && value !== null;
export const integer = (value: unknown): value is number => Number.isInteger(value);

/** Changes the seat's work for a place, lift, rotate or flip move; false when the move is refused. */
export function workAction(
  panels: readonly FitPanel[],
  works: FitWork[],
  data: Move,
  held?: { rotation: number; flip: boolean },
): boolean {
  const { set, piece } = data;
  if (!integer(set) || !integer(piece)) return false;
  const panel = panels[set];
  const work = works[set];
  if (!panel?.pieces[piece] || !work) return false;
  const spot = work.placed[piece] ?? null;
  if (data.type === 'place') {
    const { anchor, grabX = 0, grabY = 0 } = data;
    if (!integer(anchor) || !integer(grabX) || !integer(grabY)) return false;
    if (
      anchor < 0 ||
      anchor >= panel.width * panel.height ||
      grabX < 0 ||
      grabY < 0 ||
      anchor % panel.width < grabX ||
      Math.floor(anchor / panel.width) < grabY
    ) {
      return false;
    }
    const location = anchor - grabY * panel.width - grabX;
    return tryPlace(panel, work, piece, {
      anchor: location,
      rotation: held?.rotation ?? work.rotations[piece] ?? 0,
      flip: held?.flip ?? work.flips[piece] ?? false,
    });
  }
  if (data.type === 'lift') {
    if (!spot) return false;
    work.placed[piece] = null;
    return true;
  }
  if (data.type !== 'rotate' && (data.type !== 'flip' || !pieceOf(panel, piece).handed)) {
    return false;
  }
  const rotation =
    data.type === 'rotate'
      ? ((work.rotations[piece] ?? 0) + 1) % ROTATION_STEPS
      : (work.rotations[piece] ?? 0);
  const flip = data.type === 'flip' ? !work.flips[piece] : (work.flips[piece] ?? false);
  if (spot) return tryPlace(panel, work, piece, { anchor: spot.anchor, rotation, flip });
  work.rotations[piece] = rotation;
  work.flips[piece] = flip;
  return true;
}

export function surfaceBoard(
  panel: FitPanel,
  work: FitWork,
  set: number,
  disabled: boolean,
  label: string,
): Record<string, unknown> {
  const board = paint(panel, work);
  const labels = new Map(
    work.placed.flatMap((placement, piece) =>
      placement ? [[piece, Math.min(...placementCells(panel, piece, placement))] as const] : [],
    ),
  );
  return {
    label,
    columns: panel.width,
    style: 'mosaic',
    cells: board.map((piece, anchor) => {
      if (!panel.target.includes(anchor)) return { tone: 'mosaic-void' };
      if (piece === null) {
        return {
          tone: 'mosaic-recess',
          ...(disabled ? {} : { drop: { type: 'place', set, anchor } }),
        };
      }
      const placed = work.placed[piece];
      return {
        tone: pieceOf(panel, piece).tint,
        text: labels.get(piece) === anchor ? piece + 1 : '',
        ...(disabled || !placed
          ? {}
          : {
              drag: {
                set,
                piece,
                grabX: (anchor % panel.width) - (placed.anchor % panel.width),
                grabY: Math.floor(anchor / panel.width) - Math.floor(placed.anchor / panel.width),
              },
              drop: { type: 'place', set, anchor },
            }),
      };
    }),
  };
}

// The grab point is an occupied square, so a piece lands where it is dropped even if its corner is empty.
export function trayPiece(shape: readonly Cell[], rotation: number, flip: boolean) {
  const turned = orient(shape, rotation, flip);
  const [grabX, grabY] = turned.reduce((first, candidate) =>
    candidate[1] < first[1] || (candidate[1] === first[1] && candidate[0] < first[0])
      ? candidate
      : first,
  );
  return { shape: turned, grabX, grabY };
}

export const liftBin = {
  label: '조각 회수함',
  detail: '놓은 조각을 여기로 옮기면 판에서 빠져요',
  tone: 'muted',
  drop: { type: 'lift' },
};
