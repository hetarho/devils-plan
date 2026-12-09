// Spot the Difference dealer for layered scenes (GAMES-10): from a scene, the step's window share, change count and
// allowed kinds it deals a window, an original, an altered scene and the changed places. It also holds the hit rule
// both dealers share. Pure over the RNG state; nothing here touches an image. The grid dealer in spot-scenes.ts stays
// until the layered scene replaces it.

import { int, pick, shuffle, type RngState } from '../../rng.ts';
import { required } from './required.ts';
import { SPOT_LAYER_SCENES } from './spot-layer-data.ts';
import {
  spotLayerPairKind,
  spotLayerPairs,
  type SpotLayerBox,
  type SpotLayerKind,
  type SpotLayerPair,
  type SpotLayerScene,
  type SpotLayerThing,
} from './spot-layers.ts';

export { SPOT_LAYER_SCENES };

/** A hit is a mark's centre inside a place's box grown by `margin`; a smaller box first grows to `min`. */
export const SPOT_HIT = Object.freeze({
  /** Per mille of the picture side. */
  margin: 15,
  /** Per mille of the picture side. */
  min: 60,
});

/** The layered dealer's own numbers. */
export const SPOT_DEAL = Object.freeze({
  /** Window positions tried before a deal gives up; the 200-seed test keeps real scenes far from it. */
  windowTries: 50,
});

/** A mark on the picture, in per mille. */
export interface SpotMark {
  x: number;
  y: number;
}

/** The scene with this id, or undefined. */
export function spotLayerScene(id: string): SpotLayerScene | undefined {
  return SPOT_LAYER_SCENES.find((scene) => scene.id === id);
}

/** A place's box grown to the minimum size, then by the margin: `[x0, y0, x1, y1]` in per mille. */
export function spotHitBox(box: SpotLayerBox): readonly [number, number, number, number] {
  const [x, y, w, h] = box;
  const width = Math.max(w, SPOT_HIT.min);
  const height = Math.max(h, SPOT_HIT.min);
  const cx = x + w / 2;
  const cy = y + h / 2;
  return [
    cx - width / 2 - SPOT_HIT.margin,
    cy - height / 2 - SPOT_HIT.margin,
    cx + width / 2 + SPOT_HIT.margin,
    cy + height / 2 + SPOT_HIT.margin,
  ];
}

/**
 * Which marks score: a mark scores when its centre lies in a place's grown box, one mark scores at most one place and
 * a place scores once, so the marks are matched to places as far as they can be.
 */
export function spotScoredMarks(
  boxes: readonly SpotLayerBox[],
  marks: readonly SpotMark[],
): boolean[] {
  const grown = boxes.map(spotHitBox);
  const reach = marks.map((mark) =>
    grown.flatMap(([x0, y0, x1, y1], place) =>
      mark.x >= x0 && mark.x <= x1 && mark.y >= y0 && mark.y <= y1 ? [place] : [],
    ),
  );
  const owner: (number | undefined)[] = grown.map(() => undefined);
  const assign = (mark: number, tried: Set<number>): boolean => {
    for (const place of reach[mark] ?? []) {
      if (tried.has(place)) continue;
      tried.add(place);
      const holder = owner[place];
      if (holder === undefined || assign(holder, tried)) {
        owner[place] = mark;
        return true;
      }
    }
    return false;
  };
  for (const mark of marks.keys()) assign(mark, new Set());
  return marks.map((_mark, index) => owner.includes(index));
}

/** What a step asks of a deal: the window's share of the picture side and the changes it makes. */
export interface SpotLayerRequest {
  /** The window's width and height as a share of the picture side, 0 to 1. */
  share: { w: number; h: number };
  changes: number;
  kinds: readonly (SpotLayerKind | 'gone')[];
}

/** The free window, `[x, y, w, h]` in per mille of the picture side. */
export interface SpotLayerWindow {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface SpotLayerChange {
  /** Index into the scene's `things`. */
  thing: number;
  /** State before and after: 0 gone, 1 the base, 2–3 the variants. */
  from: number;
  to: number;
  kind: SpotLayerKind | 'gone';
  /** The place of the change: the manifest box for the pair of states. */
  box: SpotLayerBox;
}

export interface SpotLayerDeal {
  window: SpotLayerWindow;
  /** One state per thing, in the order of the scene's `things`. */
  before: number[];
  after: number[];
  /** In the order of the scene's `things`. */
  changes: SpotLayerChange[];
}

type Rect = readonly [x0: number, y0: number, x1: number, y1: number];

const insideRect = (box: Rect, window: SpotLayerWindow): boolean =>
  box[0] >= window.x &&
  box[1] >= window.y &&
  box[2] <= window.x + window.w &&
  box[3] <= window.y + window.h;

const boxRect = ([x, y, w, h]: SpotLayerBox): Rect => [x, y, x + w, y + h];

const touches = (a: Rect, b: Rect): boolean =>
  a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];

/** The box a drawn state of a thing covers, in per mille of the picture side. */
function stateRect(scene: SpotLayerScene, thing: SpotLayerThing, state: number): Rect {
  const sprite = required(thing.states[state - 1], `state ${String(state)} of ${thing.thing}`);
  const scale = 1000 / scene.size;
  return [
    sprite.at[0] * scale,
    sprite.at[1] * scale,
    (sprite.at[0] + sprite.frame[2]) * scale,
    (sprite.at[1] + sprite.frame[3]) * scale,
  ];
}

interface Option {
  from: number;
  to: number;
  pair: SpotLayerPair;
  kind: SpotLayerKind | 'gone';
}

/** Every change a thing can make inside the window, both ways round, or none when a state of it is cut by the edge. */
function optionsOf(
  scene: SpotLayerScene,
  thing: SpotLayerThing,
  window: SpotLayerWindow,
  kinds: readonly (SpotLayerKind | 'gone')[],
): Option[] {
  const drawn = thing.states.length;
  for (let state = 1; state <= drawn; state += 1) {
    if (!insideRect(stateRect(scene, thing, state), window)) return [];
  }
  return spotLayerPairs(drawn - 1).flatMap((pair) => {
    const kind = spotLayerPairKind(thing, pair);
    const box = thing.places[pair];
    if (!kinds.includes(kind) || thing.open[pair] !== true || box === undefined) return [];
    if (!insideRect(boxRect(box), window)) return [];
    const [a, b] = pair.split('-').map(Number) as [number, number];
    return [
      { from: a, to: b, pair, kind },
      { from: b, to: a, pair, kind },
    ];
  });
}

/** The kinds a deal must hold when the step allows them: the newest kind of the step. */
function mustKinds(kinds: readonly (SpotLayerKind | 'gone')[]): SpotLayerKind[] {
  const newest = (['colour', 'detail'] as const).filter((kind) => kinds.includes(kind));
  if (newest.length > 0) return newest;
  return kinds.includes('thing') ? ['thing'] : [];
}

/** One try at a window: the chosen changes, or null when the window cannot supply them. */
function dealIn(
  scene: SpotLayerScene,
  request: SpotLayerRequest,
  window: SpotLayerWindow,
  rng: RngState,
): Map<number, Option> | null {
  const candidates = shuffle(
    rng,
    scene.things.flatMap((thing, index) => {
      const options = optionsOf(scene, thing, window, request.kinds);
      return options.length > 0 ? [{ index, options }] : [];
    }),
  );
  const chosen = new Map<number, Option>();
  const grown: Rect[] = [];
  const take = (index: number, option: Option): boolean => {
    const rect = spotHitBox(required(scene.things[index]?.places[option.pair], 'place'));
    if (grown.some((other) => touches(rect, other))) return false;
    grown.push(rect);
    chosen.set(index, option);
    return true;
  };
  for (const kind of mustKinds(request.kinds)) {
    const done = candidates.some(({ index, options }) => {
      if (chosen.has(index)) return false;
      const fits = options.filter((option) => option.kind === kind);
      return fits.length > 0 && take(index, pick(rng, fits));
    });
    if (!done) return null;
  }
  for (const { index, options } of candidates) {
    if (chosen.size >= request.changes) break;
    if (!chosen.has(index)) take(index, pick(rng, options));
  }
  return chosen.size === request.changes ? chosen : null;
}

/**
 * Deals a layered scene: a window of the step's share anywhere in the picture, an original showing a state of every
 * thing, and an altered scene that moves `changes` things between a pair of states whose kind the step allows. A
 * changed thing is open, has no state cut by the window's edge, and no two changed places touch once grown by the hit
 * margin. Throws when no window of `SPOT_DEAL.windowTries` positions can supply the changes.
 */
export function dealSpotLayers(
  scene: SpotLayerScene,
  request: SpotLayerRequest,
  rng: RngState,
): SpotLayerDeal {
  const w = Math.round(request.share.w * 1000);
  const h = Math.round(request.share.h * 1000);
  for (let attempt = 0; attempt < SPOT_DEAL.windowTries; attempt += 1) {
    const window: SpotLayerWindow = { x: int(rng, 0, 1000 - w), y: int(rng, 0, 1000 - h), w, h };
    const chosen = dealIn(scene, request, window, rng);
    if (chosen === null) continue;
    const before = scene.things.map(
      (thing, index) => chosen.get(index)?.from ?? int(rng, 1, thing.states.length),
    );
    const after = before.map((state, index) => chosen.get(index)?.to ?? state);
    const changes = [...chosen.keys()]
      .sort((a, b) => a - b)
      .map((index): SpotLayerChange => {
        const { from, to, pair, kind } = required(chosen.get(index), 'change');
        const box = required(scene.things[index]?.places[pair], 'place');
        return { thing: index, from, to, kind, box };
      });
    return { window, before, after, changes };
  }
  throw new Error(
    `no window of ${String(w)}×${String(h)} holds ${String(request.changes)} changes in scene ${scene.id}`,
  );
}
