import type { RoomView } from '@archive/contracts';
import type { SpotLayerScene } from '@archive/engine';

// What Spot the Difference's screen decides from the view a seat is sent, as plain data (T237, T316, GAMES-10, DESIGN-7):
// the draw list that composites the shown part of a layered scene from its atlas, where a tap or a key lands on the
// picture, which X a tap takes off and where the changed places lie on the board. The picture is addressed in whole per
// mille of its side (packages/engine/src/games/spot-diff.ts); the scene's layout comes from the engine by its id
// (packages/engine/src/games/shared/spot-layer-data.ts) and the room view checks the payload at the socket
// (packages/contracts/src/games/spot-diff.ts).

/** The picture's side in per mille. */
export const SIDE = 1000;
/** The cursor's step on the board, as a share of its side (DESIGN-7 keyboard play). */
export const CURSOR_STEP = 0.05;
/** An X is taken off by a tap within this many pixels of its centre. */
export const MARK_REACH = 22;

/** The shown part of the picture, in whole per mille of its side. */
export interface Window {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Mark {
  x: number;
  y: number;
}
/** A point on the board as a share of its width and height, 0 to 1. */
export interface Fraction {
  fx: number;
  fy: number;
}
/** One `drawImage` call: a box of the atlas in its pixels onto a box of the canvas in its pixels. */
export interface Crop {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  dx: number;
  dy: number;
  dw: number;
  dh: number;
}
export interface Size {
  width: number;
  height: number;
}

/** What a seat sends: done looking, put an X, take one off by its place in the list, lock the marks. */
export type SpotAction =
  | { type: 'ready' }
  | { type: 'mark'; x: number; y: number }
  | { type: 'unmark'; index: number }
  | { type: 'lock' };

export interface SpotControl {
  label?: string;
  action?: { type: string };
}
export interface SpotPicture {
  scene: string;
  title: string;
  /** The layered atlas of the scene: its background and every drawn state of its things. */
  image: string;
  window: Window;
  /** One state per thing of the scene on screen, 0 gone; none during the blank. */
  states: number[] | null;
  marks: Mark[];
  limit: number;
  changes: number;
  /** The changed places `[x, y, w, h]` and which of my marks scored; only at the review. */
  places?: [number, number, number, number][];
  hits?: boolean[];
}
/** The game's view as the room view carries it (packages/contracts/src/games/spot-diff.ts). */
export interface SpotView {
  title: string;
  phase: 'observe' | 'curtain' | 'mark' | 'review' | 'finished';
  turn: string;
  help?: string | string[];
  rules?: string;
  spot: SpotPicture;
  groups?: { label?: string; controls: SpotControl[] }[];
  results: string[];
}

/** The game's view, or undefined when the view holds another game's. */
export function spotOf(view: RoomView): SpotView | undefined {
  const match = view.match as Partial<SpotView> | undefined;
  const spot = match?.spot;
  if (!match || !spot || !Array.isArray(spot.marks) || !spot.image) {
    return undefined;
  }
  return match as SpotView;
}

/** The board's width over its height: the shown part's. Fixed for a match, so the board never resizes. */
export const aspectOf = (window: Window): number => window.w / window.h;

/**
 * The calls that composite the shown part into a canvas: the background cropped to the window, then every thing not
 * gone in its state, lowest `z` first, from its atlas frame at its place, offset by the window and scaled to the canvas.
 * A thing that reaches past the window is drawn whole; the canvas clips it.
 */
export function drawList(
  scene: SpotLayerScene,
  window: Window,
  states: readonly number[],
  canvas: Size,
): Crop[] {
  // Picture pixels per per mille, and canvas pixels per picture pixel.
  const unit = scene.size / SIDE;
  const scaleX = canvas.width / (window.w * unit);
  const scaleY = canvas.height / (window.h * unit);
  const left = window.x * unit;
  const top = window.y * unit;
  const [bx, by] = scene.background;
  const crops: Crop[] = [
    {
      sx: bx + left,
      sy: by + top,
      sw: window.w * unit,
      sh: window.h * unit,
      dx: 0,
      dy: 0,
      dw: canvas.width,
      dh: canvas.height,
    },
  ];
  const drawn = scene.things
    .map((thing, index) => ({ thing, state: states[index] ?? 0 }))
    .filter(({ state }) => state > 0)
    .sort((a, b) => a.thing.z - b.thing.z);
  for (const { thing, state } of drawn) {
    const sprite = thing.states[state - 1];
    if (!sprite) continue;
    const [sx, sy, sw, sh] = sprite.frame;
    const [ax, ay] = sprite.at;
    crops.push({
      sx,
      sy,
      sw,
      sh,
      dx: (ax - left) * scaleX,
      dy: (ay - top) * scaleY,
      dw: sw * scaleX,
      dh: sh * scaleY,
    });
  }
  return crops;
}

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

/** A place on the board, as shares of its sides, in whole per mille of the full picture, inside the shown part. */
export function toPermille(window: Window, { fx, fy }: Fraction): Mark {
  const x = window.x + clamp(fx, 0, 1) * window.w;
  const y = window.y + clamp(fy, 0, 1) * window.h;
  return {
    x: clamp(Math.floor(x), window.x, window.x + window.w - 1),
    y: clamp(Math.floor(y), window.y, window.y + window.h - 1),
  };
}

/** A tap at pixel offsets inside a board of the given size. */
export const tapToPermille = (window: Window, tapX: number, tapY: number, board: Size): Mark =>
  toPermille(window, { fx: tapX / board.width, fy: tapY / board.height });

/** A point of the full picture as shares of the board's sides; outside the shown part it falls outside 0 to 1. */
export const toFraction = (window: Window, point: Mark): Fraction => ({
  fx: (point.x - window.x) / window.w,
  fy: (point.y - window.y) / window.h,
});

/** The index of the X nearest to a tap within the reach, or -1 for a tap on bare picture. */
export function markNear(
  window: Window,
  marks: readonly Mark[],
  tap: Fraction,
  board: Size,
  reach = MARK_REACH,
): number {
  let best = -1;
  let bestGap = reach;
  marks.forEach((mark, index) => {
    const at = toFraction(window, mark);
    const gap = Math.hypot((at.fx - tap.fx) * board.width, (at.fy - tap.fy) * board.height);
    if (gap <= bestGap) {
      best = index;
      bestGap = gap;
    }
  });
  return best;
}

/** What a tap or Enter does on the marking board: take off the X it lands on, or put a new one. */
export type Press =
  | { kind: 'remove'; index: number }
  | { kind: 'place'; mark: Mark }
  | { kind: 'full'; limit: number };

export function pressAt(
  window: Window,
  marks: readonly Mark[],
  limit: number,
  tap: Fraction,
  board: Size,
): Press {
  const index = markNear(window, marks, tap, board);
  if (index >= 0) return { kind: 'remove', index };
  if (marks.length >= limit) return { kind: 'full', limit };
  return { kind: 'place', mark: toPermille(window, tap) };
}

/** The cursor after an arrow key, moved 5% of the board and kept on it; other keys leave it. */
export function moveCursor(cursor: Fraction, key: string): Fraction {
  const step: Record<string, readonly [number, number]> = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
  };
  const move = step[key];
  if (!move) return cursor;
  const round = (value: number) => Math.round(value * 1000) / 1000;
  return {
    fx: round(clamp(cursor.fx + move[0] * CURSOR_STEP, 0, 1)),
    fy: round(clamp(cursor.fy + move[1] * CURSOR_STEP, 0, 1)),
  };
}

/** A changed place `[x, y, w, h]` in per mille of the picture, as shares of the board. */
export function placeOnBoard(
  window: Window,
  box: readonly [number, number, number, number],
): { left: number; top: number; width: number; height: number } {
  const [x, y, w, h] = box;
  return {
    left: (x - window.x) / window.w,
    top: (y - window.y) / window.h,
    width: w / window.w,
    height: h / window.h,
  };
}

/** The X counter above the board: "X 3/5". */
export const counterText = (marks: number, limit: number): string =>
  `X ${String(marks)}/${String(limit)}`;

/** The control the engine offers now, if any: "다 외웠어요" while looking, "표식 고정" while marking. */
export const controlOf = (view: SpotView): { label: string; type: string } | undefined => {
  const control = view.groups?.flatMap((group) => group.controls).find((c) => c.action?.type);
  return control?.action && control.label
    ? { label: control.label, type: control.action.type }
    : undefined;
};

export const NOTICE_FULL = (limit: number) =>
  `표식은 ${String(limit)}개까지예요. 표식을 눌러 빼고 다시 놓으세요.`;
