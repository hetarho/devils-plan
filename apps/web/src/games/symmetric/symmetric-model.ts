import type { SymmetricBench, SymmetricView as ContractSymmetricView } from '@archive/contracts';

// The screen entry reads these from select.ts, so the model stays out of the first download (ARCH-10).
export { symmetricOf } from './select.ts';

// What Symmetry Puzzle's screen decides from the bench a seat is sent, as plain data (GAMES-19, DESIGN-8): the pose a
// piece is held to on the bench, the snap aid that settles a released piece edge to edge or corner to corner, and what
// a key does. Ported from the legacy public/symmetry-rules.js (the part the browser runs; the judge is the engine's)
// and public/symmetry-view.js. The room view checks the payload at the socket (packages/contracts/src/games/symmetric.ts);
// this is the shape the screen reads.

/** The bench's own coordinates: the same at every screen size. */
export const BENCH = { width: 480, height: 390 } as const;
export const LIMITS = {
  contact: BENCH.width * 0.005,
  snapDistance: 9,
  snapAngle: 5,
  turnStep: 15,
  fineTurn: 1,
  moveStep: 12,
  fineMove: 1,
} as const;
const EPSILON = 1e-8;
const RADIANS = Math.PI / 180;

export type Pt = readonly [number, number];
export interface Pose {
  x: number;
  y: number;
  angle: number;
}
/** The edge or corner a held piece is about to settle against (DESIGN-8). */
export interface SnapMark {
  kind: 'edge' | 'corner';
  points: readonly Pt[];
}
export interface Placed extends Pose {
  mark?: SnapMark;
}
type ContractBench = SymmetricBench;
/** The contract's piece, its outline kept as the screen reads it: readonly points. */
export interface BenchPiece extends Omit<ContractBench['pieces'][number], 'outline'> {
  outline: Pt[];
}
export type BenchSet = ContractBench['sets'][number];
export interface Bench extends Omit<ContractBench, 'pieces'> {
  pieces: BenchPiece[];
}
export interface SymmetricBoard {
  label: string;
  cells: { text: string; detail?: string | null }[];
}
/** The match view of the game: the contract's turn key and phase around the seat's bench. */
export interface SymmetricView extends Pick<ContractSymmetricView, 'title'> {
  phase: string;
  turn: string;
  help?: string | string[];
  rules?: string;
  boards?: SymmetricBoard[];
  bench?: Bench;
}

/** What a seat sends: pose a piece, open a colour set, or press the buzzer. A piece never flips. */
export type SymmetricAction =
  | { type: 'pose'; set: number; piece: number; x: number; y: number; angle: number }
  | { type: 'panel'; set: number }
  | { type: 'buzz' };

export const INSTRUCTIONS =
  '조각을 끌어 옮기고 둥근 손잡이로 원하는 만큼 돌리세요. 키보드는 방향키로 이동하고 Q·E로 회전해요. 키와 Shift를 함께 누르면 조금씩 조절해요. Shift를 누른 채 끌면 자동 맞춤을 잠시 끌 수 있어요.';
export const HINT_PICK = '조각을 선택하세요';
export const HINT_WORK = '조각을 끌어 옮기고 둥근 손잡이로 돌리세요.';
export const WAITING = '참가자들이 대칭 퍼즐을 조립하고 있어요.';

export const helpText = (view: SymmetricView): string =>
  Array.isArray(view.help) ? view.help.join(' ') : (view.help ?? '');

/** The line above the bench: the seat's own message, or the way to play while it only repeats the rules. */
export const feedbackOf = (view: SymmetricView): string => {
  const help = helpText(view);
  return help === view.rules || !help ? HINT_WORK : help;
};

/**
 * How the bench lies in its room: turned a quarter in a tall one (legacy fitBoard), and how many bench units one
 * screen pixel covers, so the text drawn on the bench can keep its size on screen.
 */
export function benchFit(
  room: { width: number; height: number },
  bench: { width: number; height: number },
): { portrait: boolean; units: number } {
  const portrait = room.height > room.width * 1.15;
  const [across, down] = portrait ? [bench.height, bench.width] : [bench.width, bench.height];
  const shown = room.width > 0 && room.height > 0;
  return { portrait, units: shown ? Math.max(across / room.width, down / room.height) : 1 };
}

/** The accessible name of a piece: its colour and number (DESIGN-8). */
export const pieceName = (label: string, piece: number): string =>
  `${label} 조각 ${String(piece + 1)}`;

export const normalAngle = (angle: number): number => ((angle % 360) + 360) % 360;

export function placedOutline(outline: readonly Pt[], { x, y, angle }: Pose): Pt[] {
  const cos = Math.cos(angle * RADIANS);
  const sin = Math.sin(angle * RADIANS);
  return outline.map(([a, b]): Pt => [x + a * cos - b * sin, y + a * sin + b * cos]);
}

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
const distance = (a: Pt, b: Pt) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const vector = (a: Pt, b: Pt): Pt => [b[0] - a[0], b[1] - a[1]];
const dot = (a: Pt, b: Pt) => a[0] * b[0] + a[1] * b[1];
const cross = (a: Pt, b: Pt) => a[0] * b[1] - a[1] * b[0];

/** The pose moved back inside the bench, with its angle normalized. */
export function fitPose(piece: Pose & { outline: readonly Pt[] }): Pose {
  const local = placedOutline(piece.outline, { x: 0, y: 0, angle: piece.angle });
  const xs = local.map((p) => p[0]);
  const ys = local.map((p) => p[1]);
  return {
    x: clamp(piece.x, -Math.min(...xs), BENCH.width - Math.max(...xs)),
    y: clamp(piece.y, -Math.min(...ys), BENCH.height - Math.max(...ys)),
    angle: normalAngle(piece.angle),
  };
}

interface Edge {
  a: Pt;
  b: Pt;
  unit: Pt;
  length: number;
}

/** The point after `i` around a ring. */
const next = (ring: readonly Pt[], i: number): Pt =>
  ring[(i + 1) % ring.length] ?? ring[0] ?? [0, 0];

const signedArea = (poly: readonly Pt[]) =>
  poly.reduce((sum, a, i) => sum + cross(a, next(poly, i)), 0) / 2;

function edgesOf(poly: readonly Pt[]): Edge[] {
  const points = signedArea(poly) < 0 ? [...poly].reverse() : poly;
  return points.map((a, i) => {
    const b = next(points, i);
    const step = vector(a, b);
    const length = distance(a, b);
    return { a, b, unit: [step[0] / length, step[1] / length], length };
  });
}

/**
 * The aid for a piece released or turned close to another: the pose that settles it edge to edge or corner to corner,
 * with the edge or corner it settles against. It only aligns pieces; it never tells whether a shape is symmetric. Without
 * a neighbour in reach it is the piece's own pose kept on the bench.
 */
export function snap(pieces: readonly BenchPiece[], index: number): Placed {
  const piece = pieces[index];
  if (!piece) return { x: 0, y: 0, angle: 0 };
  const initial = fitPose(piece);
  const source = edgesOf(placedOutline(piece.outline, initial));
  let bestEdge: (Placed & { cost: number; mark: SnapMark }) | undefined;
  let bestCorner: (Placed & { cost: number; mark: SnapMark }) | undefined;
  for (const [j, neighbour] of pieces.entries()) {
    if (j === index) continue;
    for (const b of edgesOf(placedOutline(neighbour.outline, neighbour))) {
      for (const a of source) {
        const vertexGap = distance(a.a, b.a);
        if (vertexGap <= LIMITS.snapDistance && (!bestCorner || vertexGap < bestCorner.cost)) {
          const [dx, dy] = vector(a.a, b.a);
          bestCorner = {
            cost: vertexGap,
            x: initial.x + dx,
            y: initial.y + dy,
            angle: initial.angle,
            mark: { kind: 'corner', points: [b.a] },
          };
        }
        const turn = Math.atan2(-cross(a.unit, b.unit), -dot(a.unit, b.unit)) / RADIANS;
        if (Math.abs(turn) > LIMITS.snapAngle) continue;
        // Rotate the moving edge about its midpoint, then project onto the fixed edge.
        const mid: Pt = [(a.a[0] + a.b[0]) / 2, (a.a[1] + a.b[1]) / 2];
        const t = dot(vector(b.a, mid), b.unit);
        const near = t - a.length / 2;
        const far = t + a.length / 2;
        if (Math.min(b.length, far) - Math.max(0, near) < LIMITS.contact) continue;
        let slide = 0;
        const ends = [-near, b.length - far, -far, b.length - near];
        const closest = ends.sort((v, w) => Math.abs(v) - Math.abs(w))[0] ?? 0;
        if (Math.abs(closest) <= LIMITS.snapDistance) slide = closest;
        const goal: Pt = [b.a[0] + (t + slide) * b.unit[0], b.a[1] + (t + slide) * b.unit[1]];
        const cost = distance(mid, goal) + (a.length * Math.abs(turn * RADIANS)) / 2;
        if (cost > LIMITS.snapDistance || (bestEdge && cost >= bestEdge.cost)) continue;
        const c = Math.cos(turn * RADIANS);
        const s = Math.sin(turn * RADIANS);
        const [dx, dy] = vector(mid, [initial.x, initial.y]);
        bestEdge = {
          cost,
          x: goal[0] + c * dx - s * dy,
          y: goal[1] + s * dx + c * dy,
          angle: normalAngle(initial.angle + turn),
          mark: { kind: 'edge', points: [b.a, b.b] },
        };
      }
    }
  }
  for (const candidate of [bestEdge, bestCorner]) {
    if (!candidate) continue;
    const fitted = fitPose({ outline: piece.outline, ...candidate });
    if (distance([fitted.x, fitted.y], [candidate.x, candidate.y]) <= EPSILON) {
      return { ...fitted, mark: candidate.mark };
    }
  }
  return initial;
}

/** A held pose after a change, fitted on the bench and, with the aid on, settled against a neighbour. */
export function previewPose(
  pieces: readonly BenchPiece[],
  index: number,
  change: Partial<Pose>,
  assist: boolean,
): Placed {
  const current = pieces[index];
  if (!current) return { x: 0, y: 0, angle: 0 };
  const moved = pieces.slice();
  moved[index] = { ...current, ...change };
  return assist ? snap(moved, index) : fitPose(moved[index]);
}

/**
 * What a key does to a piece: a step of the arrows (a finer one with Shift) or a turn with Q and E. The bench draws
 * turned a quarter on a tall stage, so the arrows move along the screen, not along the bench. `undefined` is a key that
 * does nothing; `{}` (Enter, Space) only selects.
 */
export function keyChange(
  key: string,
  piece: Pose,
  { fine, portrait }: { fine: boolean; portrait: boolean },
): Partial<Pose> | undefined {
  const step = fine ? LIMITS.fineMove : LIMITS.moveStep;
  const by = fine ? LIMITS.fineTurn : LIMITS.turnStep;
  const shift = (dx: number, dy: number): Partial<Pose> => ({
    x: piece.x + (portrait ? dy : dx),
    y: piece.y + (portrait ? -dx : dy),
  });
  switch (key.length === 1 ? key.toLowerCase() : key) {
    case 'ArrowLeft':
      return shift(-step, 0);
    case 'ArrowRight':
      return shift(step, 0);
    case 'ArrowUp':
      return shift(0, -step);
    case 'ArrowDown':
      return shift(0, step);
    case 'q':
      return { angle: piece.angle - by };
    case 'e':
      return { angle: piece.angle + by };
    case 'Enter':
    case ' ':
      return {};
    default:
      return undefined;
  }
}

/** Where the turn handle of a piece sits: out from its outer edge along its top, kept on the bench. */
export function handlePoint(piece: BenchPiece, { x, y, angle }: Pose): Pt {
  const radius = Math.max(...piece.outline.map(([a, b]) => Math.hypot(a, b))) + 16;
  const direction = ((angle - 90) * Math.PI) / 180;
  return [
    Math.max(14, Math.min(BENCH.width - 14, x + radius * Math.cos(direction))),
    Math.max(14, Math.min(BENCH.height - 14, y + radius * Math.sin(direction))),
  ];
}
