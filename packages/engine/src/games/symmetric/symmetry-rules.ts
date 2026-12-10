// The geometry of Symmetry Puzzle, ported from public/symmetry-rules.js (ARCH-7, GAMES-19). Bench coordinates are
// independent of screen size; area limits are fractions and angles are degrees. The browser's snap aid is not part
// of the engine and is ported with the web app.

import { required } from '../shared/required.ts';

export const BENCH = { width: 480, height: 390 } as const;
export const SYMMETRY_LIMITS = {
  gap: BENCH.width * 0.002,
  contact: BENCH.width * 0.005,
  overlap: 0.0025,
  mirror: 0.005,
} as const;

export type Pt = readonly [number, number];
type Vec = readonly [number, number];

export interface Pose {
  x: number;
  y: number;
  angle: number;
}

export interface PlacedPiece extends Pose {
  outline: readonly Pt[];
}

const EPSILON = 1e-8;
const RADIANS = Math.PI / 180;

const at = <T>(values: readonly T[], index: number): T =>
  required(values[index], `entry ${String(index)}`);

const vector = (a: Pt, b: Pt): Vec => [b[0] - a[0], b[1] - a[1]];
const dot = (a: Vec, b: Vec): number => a[0] * b[0] + a[1] * b[1];
const cross = (a: Vec, b: Vec): number => a[0] * b[1] - a[1] * b[0];
const distance = (a: Pt, b: Pt): number => Math.hypot(b[0] - a[0], b[1] - a[1]);
const clamp = (value: number, low: number, high: number): number =>
  Math.max(low, Math.min(high, value));

export const normalAngle = (angle: number): number => ((angle % 360) + 360) % 360;

export function placedOutline({ outline, x, y, angle }: PlacedPiece): Pt[] {
  const cos = Math.cos(angle * RADIANS);
  const sin = Math.sin(angle * RADIANS);
  return outline.map(([a, b]): Pt => [x + a * cos - b * sin, y + a * sin + b * cos]);
}

/** The pose moved back inside the bench, with its angle normalized. */
export function fitPose(piece: PlacedPiece): Pose {
  const local = placedOutline({ ...piece, x: 0, y: 0 });
  const xs = local.map((p) => p[0]);
  const ys = local.map((p) => p[1]);
  return {
    x: clamp(piece.x, -Math.min(...xs), BENCH.width - Math.max(...xs)),
    y: clamp(piece.y, -Math.min(...ys), BENCH.height - Math.max(...ys)),
    angle: normalAngle(piece.angle),
  };
}

function signedArea(poly: readonly Pt[]): number {
  return poly.reduce((sum, a, i) => sum + cross(a, at(poly, (i + 1) % poly.length)), 0) / 2;
}

interface Edge {
  a: Pt;
  b: Pt;
  unit: Vec;
  length: number;
}

function edgesOf(poly: readonly Pt[]): Edge[] {
  const points = signedArea(poly) < 0 ? [...poly].reverse() : poly;
  return points.map((a, i) => {
    const b = at(points, (i + 1) % points.length);
    const step = vector(a, b);
    const length = distance(a, b);
    return { a, b, unit: [step[0] / length, step[1] / length], length };
  });
}

interface Slanted {
  x: number;
  y: number;
  slope: number;
  lo: number;
  hi: number;
}

interface Moments {
  area: number;
  mx: number;
  my: number;
  xx: number;
  yy: number;
  xy: number;
}

// For each vertical strip, every polygon has a fixed ordering of linear edges. Integrating
// its merged intervals gives the exact union, including concavities, holes and tiny overlaps.
function union(polygons: readonly (readonly Pt[])[], moments = false): Moments {
  const cuts = new Set(polygons.flat().map((p) => p[0]));
  const rings = polygons.map((poly) =>
    poly.flatMap(([x, y], i): Slanted[] => {
      const [bx, by] = at(poly, (i + 1) % poly.length);
      if (Math.abs(x - bx) <= EPSILON) return [];
      return [{ x, y, slope: (by - y) / (bx - x), lo: Math.min(x, bx), hi: Math.max(x, bx) }];
    }),
  );
  const edges = rings.flat();
  const height = (edge: Slanted, x: number): number => edge.y + edge.slope * (x - edge.x);
  for (const [i, a] of edges.entries()) {
    for (const b of edges.slice(0, i)) {
      const lo = Math.max(a.lo, b.lo);
      const hi = Math.min(a.hi, b.hi);
      if (lo >= hi || Math.abs(a.slope - b.slope) < EPSILON) continue;
      const x = lo + (height(b, lo) - height(a, lo)) / (a.slope - b.slope);
      if (lo < x && x < hi) cuts.add(x);
    }
  }
  const stops = [...cuts].sort((a, b) => a - b);
  let area = 0;
  let mx = 0;
  let my = 0;
  let xx = 0;
  let yy = 0;
  let xy = 0;
  for (let i = 1; i < stops.length; i += 1) {
    const l = at(stops, i - 1);
    const r = at(stops, i);
    const w = r - l;
    const mid = (r + l) / 2;
    if (w <= EPSILON) continue;
    const spans: [Slanted, Slanted][] = [];
    for (const ring of rings) {
      const active = ring
        .filter((e) => e.lo < mid && mid < e.hi)
        .sort((a, b) => height(a, mid) - height(b, mid));
      for (let j = 0; j + 1 < active.length; j += 2) {
        spans.push([at(active, j), at(active, j + 1)]);
      }
    }
    spans.sort((a, b) => height(a[0], mid) - height(b[0], mid));
    for (let j = 0; j < spans.length; j += 1) {
      const lower = at(spans, j)[0];
      let upper = at(spans, j)[1];
      while (
        j + 1 < spans.length &&
        height(at(spans, j + 1)[0], mid) <= height(upper, mid) + EPSILON
      ) {
        j += 1;
        const end = at(spans, j)[1];
        if (height(end, mid) > height(upper, mid)) upper = end;
      }
      area += w * (height(upper, mid) - height(lower, mid));
      if (!moments) continue;
      // Two-point Gaussian quadrature integrates all first and second moments here exactly.
      for (const x of [mid - w / Math.sqrt(12), mid + w / Math.sqrt(12)]) {
        const low = height(lower, x);
        const high = height(upper, x);
        const da = ((high - low) * w) / 2;
        const y = (high + low) / 2;
        mx += x * da;
        my += y * da;
        xx += x * x * da;
        xy += x * y * da;
        yy += ((low * low + low * high + high * high) * da) / 3;
      }
    }
  }
  return { area, mx, my, xx, yy, xy };
}

function closeAlongEdge(a: Edge, b: Edge): boolean {
  const from = vector(a.a, b.a);
  const to = vector(a.a, b.b);
  const t0 = dot(from, a.unit);
  const t1 = dot(to, a.unit);
  const left = Math.max(0, t1);
  const right = Math.min(a.length, t0);
  if (right - left + EPSILON < SYMMETRY_LIMITS.contact) return false;
  const d0 = cross(a.unit, from);
  const d1 = cross(a.unit, to);
  const separation = (t: number): number => Math.abs(d0 + ((d1 - d0) * (t - t0)) / (t1 - t0));
  return Math.max(separation(left), separation(right)) <= SYMMETRY_LIMITS.gap + EPSILON;
}

function contact(a: Edge, b: Edge): boolean {
  return dot(a.unit, b.unit) < 0 && closeAlongEdge(a, b) && closeAlongEdge(b, a);
}

function groupsOf(rings: readonly (readonly Pt[])[]): number[][] {
  const edges = rings.map(edgesOf);
  const groups: number[][] = [];
  const remaining = new Set(rings.keys());
  for (const first of remaining) {
    const group = [first];
    remaining.delete(first);
    for (const i of group) {
      for (const j of remaining) {
        if (!at(edges, i).some((a) => at(edges, j).some((b) => contact(a, b)))) {
          continue;
        }
        remaining.delete(j);
        group.push(j);
      }
    }
    groups.push(group);
  }
  return groups;
}

/** The pieces that touch along an edge, grouped. */
export const joinedGroups = (pieces: readonly PlacedPiece[]): number[][] =>
  groupsOf(pieces.map(placedOutline));

export type Verdict = { ok: true } | { ok: false; reason: 'apart' | 'overlap' | 'asymmetric' };

/** GAMES-19: no overlap, one piece group joined along edges, and a mirror line of any direction. */
export function judge(pieces: readonly PlacedPiece[]): Verdict {
  if (!pieces.length) return { ok: false, reason: 'apart' };
  const rings = pieces.map(placedOutline);
  const areas = rings.map((ring) => Math.abs(signedArea(ring)));
  const total = areas.reduce((a, b) => a + b, 0);
  let overlap = 0;
  for (let i = 1; i < rings.length; i += 1) {
    for (let j = 0; j < i; j += 1) {
      overlap += at(areas, i) + at(areas, j) - union([at(rings, i), at(rings, j)]).area;
    }
  }
  if (overlap > total * SYMMETRY_LIMITS.overlap + EPSILON) return { ok: false, reason: 'overlap' };
  if (groupsOf(rings).length !== 1) return { ok: false, reason: 'apart' };

  const { area, mx, my, xx, yy, xy } = union(rings, true);
  const cx = mx / area;
  const cy = my / area;
  const axes = new Map<number, number>();
  const add = (angle: number): void => {
    const axis = ((angle % Math.PI) + Math.PI) % Math.PI;
    const key = Math.round(axis * 1e9);
    if (!axes.has(key)) axes.set(key, axis);
  };
  const principal = Math.atan2(2 * (xy - mx * cy), xx - yy - mx * cx + my * cy) / 2;
  add(principal);
  add(principal + Math.PI / 2);
  const directions: number[] = [];
  for (const ring of rings) {
    for (const { a, b, unit } of edgesOf(ring)) {
      add(Math.atan2(a[1] - cy, a[0] - cx));
      add(Math.atan2((a[1] + b[1]) / 2 - cy, (a[0] + b[0]) / 2 - cx));
      const direction = Math.atan2(unit[1], unit[0]);
      // A reflection sends an outline edge to itself or to another outline edge.
      for (const other of [...directions, direction]) {
        add((direction + other) / 2);
        add((direction + other + Math.PI) / 2);
      }
      directions.push(direction);
    }
  }
  for (const angle of axes.values()) {
    const c = Math.cos(2 * angle);
    const s = Math.sin(2 * angle);
    const reflected = rings.map((ring) =>
      ring.map(([x, y]): Pt => [
        cx + c * (x - cx) + s * (y - cy),
        cy + s * (x - cx) - c * (y - cy),
      ]),
    );
    if (union([...rings, ...reflected]).area <= area * (1 + SYMMETRY_LIMITS.mirror) + EPSILON) {
      return { ok: true };
    }
  }
  return { ok: false, reason: 'asymmetric' };
}
