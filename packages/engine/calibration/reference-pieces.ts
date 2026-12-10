// Piece Puzzle and Symmetry Puzzle reference players (GAMES-20): independent solvers that stand in for an average
// player who has learned the rules. Each decides only from the view of its own seat and acts only through the moves
// the engine offers: Piece Puzzle's flip, rotate (a quarter turn), place and buzz; Symmetry Puzzle's pose (move and
// turn one piece), panel (switch colour) and buzz. They never read the dealt or example solution and share no code
// with the bots. Symmetry reuses the public geometry helpers of the engine's symmetry rules, including the match's
// own `judge`, to test a finished shape.
// Ported from games/calibration/reference-pieces.mjs.
//
// Model constants, fixed before the first baseline run and not changed to reach a target:
//
// Piece Puzzle, a backtracking search over the shown target silhouette and the seat's own eight pieces.
// Processing unit = one placement tried: one piece in one orientation (quarter turns, and flips when the seat may flip
// that piece) at one position that fits inside the silhouette. The search fills the open cell with the fewest choices
// first, pieces ranked largest first, and remembers dead ends.
// - Inspection: 20 s to look over the eight pieces and the silhouette.
// - Time per distinct placement tried: 2200 ms; a placement tried again in another branch costs 80 ms (recognised).
// - Moving the found answer onto the bench: 2200 ms per piece placed and 1500 ms per quarter turn or flip.
// - The board's whole time is scaled by one seeded factor between 0.8 and 1.2.
//
// Symmetry Puzzle, a join search over the seat's own dealt polygon pieces, one colour at a time.
// Processing unit = one join tried: one piece edge laid against an edge of the shape built so far, then searched on.
// - It first tries full joins, edges of equal length within 0.01 bench units; if no symmetric assembly comes out it
//   tries partial joins (a shorter edge laid at either end of a longer one), preferring a first pair that is mirror
//   symmetric. Candidate joins are ordered by longer shared contact; overlapping joins are pruned. A complete shape
//   whose reflected outline does not match is dropped; a matching one is checked with the match's `judge` rules.
// - Inspection: 9 s per colour. Time per join tried: 2200 ms. Moving and turning each piece: 4500 ms. Switching the
//   colour or pressing the buzzer: 1000 ms.
// - The match's whole time is scaled by one seeded factor between 0.8 and 1.2.
// - The search for one set of piece outlines is cached for run time only; its join count is still charged every time.
//
// A buzz that the match does not accept (the seat is still working after it) is logged to stderr and the seat stops.
// A move that the engine rejects stops the run (the harness throws).

import {
  BENCH,
  fitPose,
  judge,
  normalAngle,
  placedOutline,
  type PlacedPiece,
  type Pose,
  type Pt,
} from '../src/games/symmetric/symmetry-rules.ts';
import type { Millis } from '../src/types.ts';
import type { Plan, Reference } from './harness.ts';
import { randomSource, type Random } from './random.ts';

const required = <T>(value: T | undefined, what: string): T => {
  if (value === undefined) throw new Error(`missing ${what}`);
  return value;
};
const max = (values: readonly number[]): number => Math.max(...values);
const min = (values: readonly number[]): number => Math.min(...values);

// ---------------------------------------------------------------- Piece Puzzle

interface PieceControl {
  shape?: readonly Pt[];
  drag?: { piece: number; set?: number };
  action?: { type?: string; piece?: number };
}
interface PieceView {
  phase?: string;
  groups: { controls: PieceControl[] }[];
  boards: { columns: number; cells: { drop?: unknown }[] }[];
}

const rightTurn = (points: readonly Pt[]): Pt[] => {
  const bottom = max(points.map(([, y]) => y));
  return points.map(([x, y]): Pt => [bottom - y, x]);
};
const turnover = (points: readonly Pt[]): Pt[] => {
  const right = max(points.map(([x]) => x));
  return points.map(([x, y]): Pt => [right - x, y]);
};

interface Candidate {
  mask: bigint;
  piece: number;
  set: number | undefined;
  flip: boolean;
  rotation: number;
  grabX: number;
  grabY: number;
  anchor: number;
  pieceMask: number;
}

function solvePiece(view: PieceView): {
  acts: Record<string, unknown>[];
  attempts: number;
  uniqueTrials: number;
} {
  const surface = required(view.boards[0], 'board');
  const width = surface.columns;
  const height = surface.cells.length / width;
  const tiles = surface.cells.flatMap((cell, index) => (cell.drop ? [index] : []));
  const bitAt = new Map(tiles.map((tile, index) => [tile, 1n << BigInt(index)]));
  let attempts = 0;
  const uniqueTrials = new Set<Candidate>();
  const controls = view.groups.flatMap((group) => group.controls);
  const pieces = controls.filter((control) => control.drag && control.shape);
  const ranked = pieces.slice().sort((a, b) => (b.shape?.length ?? 0) - (a.shape?.length ?? 0));
  const rankedCandidates = ranked.map((control): Omit<Candidate, 'pieceMask'>[] => {
    const shape = required(control.shape, 'shape');
    const { piece, set } = required(control.drag, 'drag');
    const canFlip = controls.some(
      (other) => other.action?.type === 'flip' && other.action.piece === piece,
    );
    const unique = new Set<string>();
    const candidates: Omit<Candidate, 'pieceMask'>[] = [];
    for (const flip of canFlip ? [false, true] : [false]) {
      let variant: Pt[] = flip ? turnover(shape) : [...shape];
      for (let rotation = 0; rotation < 4; rotation += 1, variant = rightTurn(variant)) {
        const key = variant
          .map(([x, y]) => y * width + x)
          .sort((a, b) => a - b)
          .join(',');
        if (unique.has(key)) continue;
        unique.add(key);
        const dx = max(variant.map(([x]) => x));
        const dy = max(variant.map(([, y]) => y));
        const [grabX, grabY] = required(
          variant.slice().sort(([ax, ay], [bx, by]) => ay - by || ax - bx)[0],
          'cell',
        );
        for (let row = 0; row + dy < height; row += 1) {
          for (let column = 0; column + dx < width; column += 1) {
            let mask = 0n;
            for (const [x, y] of variant) {
              const cell = bitAt.get((row + y) * width + column + x);
              if (cell === undefined) {
                mask = 0n;
                break;
              }
              mask |= cell;
            }
            if (!mask) continue;
            candidates.push({
              mask,
              piece,
              set,
              flip,
              rotation,
              grabX,
              grabY,
              anchor: (row + grabY) * width + column + grabX,
            });
          }
        }
      }
    }
    return candidates;
  });
  const bits = [...bitAt.values()];
  const candidatesForCell = bits.map((bit) =>
    rankedCandidates.flatMap((candidates, pieceIndex) =>
      candidates
        .filter((candidate) => candidate.mask & bit)
        .map((candidate): Candidate => ({ ...candidate, pieceMask: 1 << pieceIndex })),
    ),
  );
  const failures = new Set<string>();
  function arrange(occupied: bigint, used: number): Candidate[] | null {
    if (used === (1 << ranked.length) - 1) return [];
    const cacheKey = `${String(used)}:${String(occupied)}`;
    if (failures.has(cacheKey)) return null;
    let choices: Candidate[] | null = null;
    for (const [index, bit] of bits.entries()) {
      if (occupied & bit) continue;
      const possibilities = required(candidatesForCell[index], 'cell').filter(
        (candidate) => !(candidate.pieceMask & used) && !(candidate.mask & occupied),
      );
      if (choices === null || possibilities.length < choices.length) choices = possibilities;
      if (!possibilities.length) break;
    }
    for (const trial of choices ?? []) {
      attempts += 1;
      uniqueTrials.add(trial);
      const tail = arrange(occupied | trial.mask, used | trial.pieceMask);
      if (tail) return [trial, ...tail];
    }
    failures.add(cacheKey);
    return null;
  }
  const positions = arrange(0n, 0);
  if (!positions) throw new Error('No solution from the public surface');
  const acts: Record<string, unknown>[] = [];
  for (const { piece, set, flip, rotation, anchor, grabX, grabY } of positions) {
    if (flip) acts.push({ type: 'flip', piece, set });
    for (let step = 0; step < rotation; step += 1) acts.push({ type: 'rotate', piece, set });
    acts.push({ type: 'place', piece, set, anchor, grabX, grabY });
  }
  acts.push({ type: 'buzz' });
  return { acts, attempts, uniqueTrials: uniqueTrials.size };
}

// ---------------------------------------------------------------- Symmetry Puzzle

interface Edge {
  start: Pt;
  end: Pt;
  length: number;
  angle: number;
}
interface SymmetryPiece {
  piece: number;
  outline: readonly Pt[];
}
interface SymmetryView {
  phase?: string;
  bench: { locked: boolean; set: number; pieces: SymmetryPiece[]; sets: unknown[] };
}
type Placed = PlacedPiece & { piece: number };

function edges(points: readonly Pt[]): Edge[] {
  return points.map((start, index) => {
    const end = required(points[(index + 1) % points.length], 'point');
    const dx = end[0] - start[0];
    const dy = end[1] - start[1];
    return { start, end, length: Math.hypot(dx, dy), angle: Math.atan2(dy, dx) };
  });
}

function align(piece: Placed, from: Edge, to: Edge, otherEnd = false): Placed {
  const angle = to.angle + Math.PI - from.angle;
  const [x, y] = otherEnd ? from.end : from.start;
  const endpoint = otherEnd ? to.start : to.end;
  return {
    ...piece,
    x: endpoint[0] - Math.cos(angle) * x + Math.sin(angle) * y,
    y: endpoint[1] - Math.sin(angle) * x - Math.cos(angle) * y,
    angle: normalAngle((angle * 180) / Math.PI),
  };
}

function center(pieces: readonly Placed[]): Placed[] {
  const points = pieces.flatMap(placedOutline);
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  const dx = (BENCH.width - max(xs) - min(xs)) / 2;
  const dy = (BENCH.height - max(ys) - min(ys)) / 2;
  return pieces.map((piece) => ({
    ...piece,
    ...fitPose({ ...piece, x: piece.x + dx, y: piece.y + dy }),
  }));
}

const cross = (a: Pt, b: Pt, c: Pt): number =>
  (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const distanceSquared = ([ax, ay]: Pt, [bx, by]: Pt): number => (ax - bx) ** 2 + (ay - by) ** 2;

function distanceToEdge(point: Pt, { start, end, length }: Edge): number {
  const offset =
    ((point[0] - start[0]) * (end[0] - start[0]) + (point[1] - start[1]) * (end[1] - start[1])) /
    length ** 2;
  return offset >= 0 && offset <= 1
    ? Math.abs(cross(start, end, point)) / length
    : Math.sqrt(distanceSquared(point, offset < 0 ? start : end));
}

function strictlyInside(point: Pt, border: readonly Edge[]): boolean {
  if (border.some((edge) => distanceToEdge(point, edge) < 0.03)) return false;
  const [x, y] = point;
  let inside = false;
  for (const {
    start: [ax, ay],
    end: [bx, by],
  } of border) {
    if (ay > y !== by > y && x < ax + ((y - ay) * (bx - ax)) / (by - ay)) inside = !inside;
  }
  return inside;
}

function intersects(first: readonly Edge[], second: readonly Edge[]): boolean {
  const midpoint = ({ start, end }: Edge): Pt => [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2];
  return (
    first.some((a) => strictlyInside(a.start, second) || strictlyInside(midpoint(a), second)) ||
    second.some((a) => strictlyInside(a.start, first) || strictlyInside(midpoint(a), first)) ||
    first.some(({ start: a, end: b, length: ab }) =>
      second.some(
        ({ start: c, end: d, length: cd }) =>
          cross(a, b, c) * cross(a, b, d) < -((0.03 * ab) ** 2) &&
          cross(c, d, a) * cross(c, d, b) < -((0.03 * cd) ** 2),
      ),
    )
  );
}

function sharedPart(edge: Edge, other: Edge): [number, number] | null {
  const [ax, ay] = edge.start;
  const [bx, by] = edge.end;
  const [dx, dy] = [(bx - ax) / edge.length, (by - ay) / edge.length];
  if (
    Math.abs(cross(edge.start, edge.end, other.start)) > 0.03 * edge.length ||
    Math.abs(cross(edge.start, edge.end, other.end)) > 0.03 * edge.length
  )
    return null;
  const project = ([x, y]: Pt): number => (x - ax) * dx + (y - ay) * dy;
  const from = project(other.start);
  const to = project(other.end);
  const lo = Math.max(0, to);
  const hi = Math.min(edge.length, from);
  return hi - lo > 0.03 ? [lo, hi] : null;
}

function exterior(seams: readonly Edge[]): Edge[] {
  return seams.flatMap((edge) => {
    const covered = seams
      .map((other) => sharedPart(edge, other))
      .filter((part): part is [number, number] => part !== null)
      .sort((a, b) => a[0] - b[0]);
    const [ax, ay] = edge.start;
    const [bx, by] = edge.end;
    const point = (t: number): Pt => [
      ax + ((bx - ax) * t) / edge.length,
      ay + ((by - ay) * t) / edge.length,
    ];
    const segment = (a: number, b: number): Edge => ({
      ...edge,
      start: point(a),
      end: point(b),
      length: b - a,
    });
    const visible: Edge[] = [];
    let last = 0;
    for (const [lo, hi] of covered) {
      if (lo - last > 0.03) visible.push(segment(last, lo));
      last = Math.max(last, hi);
    }
    if (edge.length - last > 0.03) visible.push(segment(last, edge.length));
    return visible;
  });
}

function likelyMirror(rings: readonly (readonly Pt[])[]): boolean {
  const seams = rings.flatMap(edges);
  const border = exterior(seams);
  const longest = border.slice().sort((a, b) => b.length - a.length)[0];
  if (!longest) return false;
  const [mx, my, weight] = seams.reduce<[number, number, number]>(
    ([x, y, w], { start: [ax, ay], end: [bx, by] }) => {
      const delta = ax * by - bx * ay;
      return [x + (ax + bx) * delta, y + (ay + by) * delta, w + 3 * delta];
    },
    [0, 0, 0],
  );
  const cx = mx / weight;
  const cy = my / weight;
  return border.some(({ angle }) =>
    [0, Math.PI].some((flip) => {
      const c = Math.cos(angle + longest.angle + flip);
      const s = Math.sin(angle + longest.angle + flip);
      return border.every(({ start: [x, y] }) => {
        const reflected: Pt = [cx + c * (x - cx) + s * (y - cy), cy + s * (x - cx) - c * (y - cy)];
        return border.some((edge) => distanceToEdge(reflected, edge) < 0.05);
      });
    }),
  );
}

interface Solved {
  poses: Placed[] | null;
  comparisons: number;
  joins: number;
}

function solveSymmetry(pieces: readonly SymmetryPiece[], partial = false): Solved {
  let comparisons = 0;
  let joins = 0;
  const visited = new Set<string>();
  const ownEdges = new Map(pieces.map((piece) => [piece.piece, edges(piece.outline)]));
  function assemble(placed: readonly Placed[], remaining: readonly Placed[]): Placed[] | null {
    const key = placed
      .slice()
      .sort((a, b) => a.piece - b.piece)
      .map((pose) =>
        [pose.piece, pose.x, pose.y, pose.angle % 360]
          .map((number) => String(Math.round(number * 100)))
          .join(':'),
      )
      .join('|');
    if (visited.has(key)) return null;
    visited.add(key);
    if (!remaining.length) {
      if (!likelyMirror(placed.map(placedOutline))) return null;
      const poses = center(placed);
      return judge(poses).ok ? poses : null;
    }
    const placedEdges = placed.map((piece) => edges(placedOutline(piece)));
    const border = placedEdges.flat();
    const candidates: { piece: Placed; pose: Placed; weight: number }[] = [];
    const seen = new Set<string>();
    for (const piece of remaining) {
      for (const from of required(ownEdges.get(piece.piece), 'piece edges')) {
        for (const to of border) {
          comparisons += 1;
          const full = Math.abs(from.length - to.length) <= 0.01;
          if (!full && !partial) continue;
          for (const otherEnd of full ? [false] : [false, true]) {
            const pose = align(piece, from, to, otherEnd);
            const poseKey = [pose.piece, pose.x, pose.y, pose.angle]
              .map((value) => String(Math.round(value * 1000)))
              .join(':');
            if (seen.has(poseKey)) continue;
            seen.add(poseKey);
            const joinedEdges = edges(placedOutline(pose));
            if (placedEdges.some((other) => intersects(joinedEdges, other))) continue;
            const contactLength = joinedEdges.reduce(
              (sum, a) =>
                sum +
                border.reduce((total, b) => {
                  const part = sharedPart(a, b);
                  return total + (part ? part[1] - part[0] : 0);
                }, 0),
              0,
            );
            const first = placed[0];
            const pair =
              partial &&
              placed.length === 1 &&
              first !== undefined &&
              likelyMirror([placedOutline(first), placedOutline(pose)]);
            candidates.push({ piece, pose, weight: contactLength + (pair ? 1000 : 0) });
          }
        }
      }
    }
    candidates.sort((a, b) => b.weight - a.weight);
    for (const { piece, pose } of candidates) {
      joins += 1;
      const result = assemble(
        [...placed, pose],
        remaining.filter((other) => other.piece !== piece.piece),
      );
      if (result) return result;
    }
    return null;
  }
  const [first, ...rest] = pieces.map((piece): Placed => ({ ...piece, x: 0, y: 0, angle: 0 }));
  const poses = assemble([required(first, 'piece')], rest);
  return { poses, comparisons, joins };
}

export const pieceModel = Object.freeze({
  inspectMs: 20000,
  trialMs: 2200,
  repeatMs: 80,
  placeMs: 2200,
  turnMs: 1500,
  pace: [0.8, 1.2] as const,
});
export const symmetryModel = Object.freeze({
  inspectMs: 9000,
  joinMs: 2200,
  poseMs: 4500,
  switchMs: 1000,
  pace: [0.8, 1.2] as const,
});

// The seeded RNG's first draws of adjacent seeds are near each other (the harness gives seed * 7 + 1, + 2, …). The
// seed is scrambled first (the MurmurHash3 finaliser) so seats pace apart.
function scrambled(seed: number): number {
  let value = seed >>> 0;
  value = Math.imul(value ^ (value >>> 16), 0x85ebca6b);
  value = Math.imul(value ^ (value >>> 13), 0xc2b2ae35);
  return (value ^ (value >>> 16)) >>> 0;
}

const pace = (random: Random, [low, high]: readonly [number, number]): number =>
  random.int(Math.round(low * 100), Math.round(high * 100)) / 100;

// After its last scheduled move a reference only watches; a seat that is still working then had its buzz rejected.
function rejectedBuzz(id: number, game: string): void {
  console.error(`${game} reference ${String(id)}: buzz rejected, seat still working; it stops`);
}

interface Scheduled {
  move: Record<string, unknown>;
  at: Millis;
}

export function createPieceReference(id: number, seed: number): Reference {
  const random = randomSource(scrambled(seed));
  const multiplier = pace(random, pieceModel.pace);
  let schedule: Scheduled[] | undefined;
  let logged = false;
  return {
    plan(raw: unknown, now: Millis): Plan | null {
      const view = raw as PieceView;
      if (view.phase !== 'work' || !view.groups.length) return null;
      if (!schedule) {
        const { acts, attempts, uniqueTrials } = solvePiece(view);
        const { inspectMs, trialMs, repeatMs, placeMs, turnMs } = pieceModel;
        let clock =
          now +
          (inspectMs + trialMs * uniqueTrials + repeatMs * (attempts - uniqueTrials)) * multiplier;
        schedule = acts.map((move) => ({
          move,
          at: (clock += (move.type === 'place' ? placeMs : turnMs) * multiplier),
        }));
      }
      const step = schedule[0];
      if (!step) {
        if (
          !logged &&
          view.groups.some((group) =>
            group.controls.some((control) => control.action?.type === 'buzz'),
          )
        ) {
          logged = true;
          rejectedBuzz(id, 'piece-fit');
        }
        return null;
      }
      if (step.at <= now) schedule.shift();
      return step;
    },
  };
}

const symmetryCache = new Map<string, Solved & { poses: Placed[] }>();

function solveColour(pieces: readonly SymmetryPiece[]): Solved & { poses: Placed[] } {
  const key = JSON.stringify(pieces.map((piece) => piece.outline));
  let solved = symmetryCache.get(key);
  if (!solved) {
    const full = solveSymmetry(pieces);
    let found = full;
    if (!full.poses) {
      found = solveSymmetry(pieces, true);
      found.joins += full.joins;
    }
    if (!found.poses) throw new Error('Independent symmetry solver found no assembly');
    solved = { ...found, poses: found.poses };
    symmetryCache.set(key, solved);
  }
  return solved;
}

export function createSymmetryReference(id: number, seed: number): Reference {
  const random = randomSource(scrambled(seed));
  const multiplier = pace(random, symmetryModel.pace);
  let current = -1;
  let schedule: Scheduled[] = [];
  let buzzed = false;
  let logged = false;
  return {
    plan(raw: unknown, now: Millis): Plan | null {
      const view = raw as SymmetryView;
      if (view.phase !== 'work' || view.bench.locked) return null;
      const { set, pieces } = view.bench;
      if (buzzed && !schedule.length) {
        if (!logged) {
          logged = true;
          rejectedBuzz(id, 'symmetric');
        }
        return null;
      }
      if (set !== current) {
        current = set;
        const { poses, joins } = solveColour(pieces);
        const { inspectMs, joinMs, poseMs, switchMs } = symmetryModel;
        let clock = now + (inspectMs + joinMs * joins) * multiplier;
        schedule = poses.map(({ piece, x, y, angle }: Pose & { piece: number }): Scheduled => ({
          move: { type: 'pose', set, piece, x, y, angle },
          at: (clock += poseMs * multiplier),
        }));
        schedule.push({
          move:
            set < view.bench.sets.length - 1 ? { type: 'panel', set: set + 1 } : { type: 'buzz' },
          at: clock + switchMs * multiplier,
        });
      }
      const step = schedule[0];
      if (step && step.at <= now) {
        schedule.shift();
        if (step.move.type === 'buzz') buzzed = true;
      }
      return step ?? null;
    },
  };
}
