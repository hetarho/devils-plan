// Bench coordinates are independent of screen size. Area limits are fractions, angles are degrees.
export const BENCH = { width: 480, height: 390 };
export const SYMMETRY_LIMITS = {
  gap: BENCH.width * .002, contact: BENCH.width * .005, overlap: .0025, mirror: .005,
  snapDistance: 9, snapAngle: 5, turnStep: 15, fineTurn: 1, moveStep: 12, fineMove: 1,
};
const epsilon = 1e-8;
const radians = Math.PI / 180;
export const normalAngle = angle => (angle % 360 + 360) % 360;
const vector = (a, b) => [b[0] - a[0], b[1] - a[1]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
const distance = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

export function placedOutline({ outline, x, y, angle }) {
  const cos = Math.cos(angle * radians), sin = Math.sin(angle * radians);
  return outline.map(([a, b]) => [x + a * cos - b * sin, y + a * sin + b * cos]);
}

export function fitPose(piece) {
  const local = placedOutline({ ...piece, x: 0, y: 0 });
  const xs = local.map(p => p[0]), ys = local.map(p => p[1]);
  return { x: clamp(piece.x, -Math.min(...xs), BENCH.width - Math.max(...xs)),
    y: clamp(piece.y, -Math.min(...ys), BENCH.height - Math.max(...ys)), angle: normalAngle(piece.angle) };
}

function signedArea(poly) {
  return poly.reduce((sum, a, i) => sum + cross(a, poly[(i + 1) % poly.length]), 0) / 2;
}

function edgesOf(poly) {
  const points = signedArea(poly) < 0 ? [...poly].reverse() : poly;
  return points.map((a, i) => {
    const b = points[(i + 1) % points.length], step = vector(a, b), length = distance(a, b);
    return { a, b, unit: step.map(v => v / length), length };
  });
}

// For each vertical strip, every polygon has a fixed ordering of linear edges. Integrating
// its merged intervals gives the exact union, including concavities, holes and tiny overlaps.
function union(polygons, moments = false) {
  const cuts = new Set(polygons.flat().map(p => p[0]));
  const rings = polygons.map(poly => poly.flatMap(([x, y], i) => {
    const [bx, by] = poly[(i + 1) % poly.length];
    if (Math.abs(x - bx) <= epsilon) return [];
    return [{ x, y, slope: (by - y) / (bx - x), lo: Math.min(x, bx), hi: Math.max(x, bx) }];
  }));
  const edges = rings.flat();
  const height = (edge, x) => edge.y + edge.slope * (x - edge.x);
  for (let i = 0; i < edges.length; i++) {
    const a = edges[i];
    for (let j = 0; j < i; j++) {
      const b = edges[j], lo = Math.max(a.lo, b.lo), hi = Math.min(a.hi, b.hi);
      if (lo >= hi || Math.abs(a.slope - b.slope) < epsilon) continue;
      const x = lo + (height(b, lo) - height(a, lo)) / (a.slope - b.slope);
      if (lo < x && x < hi) cuts.add(x);
    }
  }
  const stops = [...cuts].sort((a, b) => a - b);
  let area = 0, mx = 0, my = 0, xx = 0, yy = 0, xy = 0;
  for (let i = 1; i < stops.length; i++) {
    const l = stops[i - 1], r = stops[i], w = r - l, mid = (r + l) / 2;
    if (w <= epsilon) continue;
    const spans = [];
    for (const ring of rings) {
      const active = ring.filter(e => e.lo < mid && mid < e.hi).sort((a, b) => height(a, mid) - height(b, mid));
      for (let j = 0; j + 1 < active.length; j += 2) spans.push([active[j], active[j + 1]]);
    }
    spans.sort((a, b) => height(a[0], mid) - height(b[0], mid));
    for (let j = 0; j < spans.length; j++) {
      const lower = spans[j][0];
      let upper = spans[j][1];
      while (j + 1 < spans.length && height(spans[j + 1][0], mid) <= height(upper, mid) + epsilon) {
        const end = spans[++j][1];
        if (height(end, mid) > height(upper, mid)) upper = end;
      }
      area += w * (height(upper, mid) - height(lower, mid));
      if (!moments) continue;
      // Two-point Gaussian quadrature integrates all first and second moments here exactly.
      for (const x of [mid - w / Math.sqrt(12), mid + w / Math.sqrt(12)]) {
        const low = height(lower, x), high = height(upper, x), da = (high - low) * w / 2;
        const y = (high + low) / 2;
        mx += x * da; my += y * da; xx += x * x * da; xy += x * y * da;
        yy += (low * low + low * high + high * high) * da / 3;
      }
    }
  }
  return { area, mx, my, xx, yy, xy };
}

function closeAlongEdge(a, b) {
  const from = vector(a.a, b.a), to = vector(a.a, b.b);
  const t0 = dot(from, a.unit), t1 = dot(to, a.unit);
  const left = Math.max(0, t1), right = Math.min(a.length, t0);
  if (right - left + epsilon < SYMMETRY_LIMITS.contact) return false;
  const d0 = cross(a.unit, from), d1 = cross(a.unit, to);
  const separation = t => Math.abs(d0 + (d1 - d0) * (t - t0) / (t1 - t0));
  return Math.max(separation(left), separation(right)) <= SYMMETRY_LIMITS.gap + epsilon;
}

function contact(a, b) {
  return dot(a.unit, b.unit) < 0 && closeAlongEdge(a, b) && closeAlongEdge(b, a);
}

function groupsOf(rings) {
  const edges = rings.map(edgesOf), groups = [];
  const remaining = new Set(rings.keys());
  for (const first of remaining) {
    const group = [first];
    remaining.delete(first);
    for (const i of group) {
      for (const j of remaining) {
        if (!edges[i].some(a => edges[j].some(b => contact(a, b)))) continue;
        remaining.delete(j); group.push(j);
      }
    }
    groups.push(group);
  }
  return groups;
}

export const joinedGroups = pieces => groupsOf(pieces.map(placedOutline));

export function judge(pieces) {
  if (!pieces.length) return { ok: false, reason: 'apart' };
  const rings = pieces.map(placedOutline);
  const areas = rings.map(ring => Math.abs(signedArea(ring)));
  const total = areas.reduce((a, b) => a + b, 0);
  let overlap = 0;
  for (let i = 1; i < rings.length; i++) {
    for (let j = 0; j < i; j++) {
      overlap += areas[i] + areas[j] - union([rings[i], rings[j]]).area;
    }
  }
  if (overlap > total * SYMMETRY_LIMITS.overlap + epsilon) return { ok: false, reason: 'overlap' };
  if (groupsOf(rings).length !== 1) return { ok: false, reason: 'apart' };

  const { area, mx, my, xx, yy, xy } = union(rings, true);
  const cx = mx / area, cy = my / area;
  const axes = new Map();
  function add(angle) {
    const axis = (angle % Math.PI + Math.PI) % Math.PI;
    const key = Math.round(axis * 1e9);
    if (!axes.has(key)) axes.set(key, axis);
  }
  const principal = Math.atan2(2 * (xy - mx * cy), xx - yy - mx * cx + my * cy) / 2;
  add(principal); add(principal + Math.PI / 2);
  const directions = [];
  for (const ring of rings) for (const { a, b, unit } of edgesOf(ring)) {
    add(Math.atan2(a[1] - cy, a[0] - cx));
    add(Math.atan2((a[1] + b[1]) / 2 - cy, (a[0] + b[0]) / 2 - cx));
    const direction = Math.atan2(unit[1], unit[0]);
    // A reflection sends an outline edge to itself or to another outline edge.
    for (const other of [...directions, direction]) {
      add((direction + other) / 2); add((direction + other + Math.PI) / 2);
    }
    directions.push(direction);
  }
  for (const angle of axes.values()) {
    const c = Math.cos(2 * angle), s = Math.sin(2 * angle);
    const reflected = rings.map(ring => ring.map(([x, y]) =>
      [cx + c * (x - cx) + s * (y - cy), cy + s * (x - cx) - c * (y - cy)]));
    if (union([...rings, ...reflected]).area <= area * (1 + SYMMETRY_LIMITS.mirror) + epsilon) return { ok: true };
  }
  return { ok: false, reason: 'asymmetric' };
}

export function snap(pieces, index) {
  const piece = pieces[index], initial = fitPose(piece), moving = { ...piece, ...initial };
  const source = edgesOf(placedOutline(moving));
  let bestEdge, bestCorner;
  for (const [j, neighbour] of pieces.entries()) {
    if (j === index) continue;
    for (const b of edgesOf(placedOutline(neighbour))) for (const a of source) {
      const vertexGap = distance(a.a, b.a);
      if (vertexGap <= SYMMETRY_LIMITS.snapDistance && (!bestCorner || vertexGap < bestCorner.cost)) {
        const [dx, dy] = vector(a.a, b.a);
        bestCorner = { cost: vertexGap, x: initial.x + dx, y: initial.y + dy, angle: initial.angle,
          mark: { kind: 'corner', points: [b.a] } };
      }
      const turn = Math.atan2(-cross(a.unit, b.unit), -dot(a.unit, b.unit)) / radians;
      if (Math.abs(turn) > SYMMETRY_LIMITS.snapAngle) continue;
      // Rotate the moving edge about its midpoint, then project onto the fixed edge.
      const mid = [(a.a[0] + a.b[0]) / 2, (a.a[1] + a.b[1]) / 2];
      const t = dot(vector(b.a, mid), b.unit);
      const near = t - a.length / 2, far = t + a.length / 2;
      if (Math.min(b.length, far) - Math.max(0, near) < SYMMETRY_LIMITS.contact) continue;
      let slide = 0;
      const ends = [-near, b.length - far, -far, b.length - near];
      const closest = ends.sort((v, w) => Math.abs(v) - Math.abs(w))[0];
      if (Math.abs(closest) <= SYMMETRY_LIMITS.snapDistance) slide = closest;
      const goal = [b.a[0] + (t + slide) * b.unit[0], b.a[1] + (t + slide) * b.unit[1]];
      const cost = distance(mid, goal) + a.length * Math.abs(turn * radians) / 2;
      if (cost > SYMMETRY_LIMITS.snapDistance || bestEdge && cost >= bestEdge.cost) continue;
      const c = Math.cos(turn * radians), s = Math.sin(turn * radians);
      const [dx, dy] = vector(mid, [initial.x, initial.y]);
      bestEdge = { cost, x: goal[0] + c * dx - s * dy, y: goal[1] + s * dx + c * dy,
        angle: normalAngle(initial.angle + turn), mark: { kind: 'edge', points: [b.a, b.b] } };
    }
  }
  for (const candidate of [bestEdge, bestCorner]) {
    if (!candidate) continue;
    const fitted = fitPose({ ...piece, ...candidate });
    if (distance([fitted.x, fitted.y], [candidate.x, candidate.y]) <= epsilon) return { ...fitted, mark: candidate.mark };
  }
  return initial;
}
