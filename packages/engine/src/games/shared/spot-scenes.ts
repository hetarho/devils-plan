// Spot the Difference dealer (GAMES-10): deals a scene from the manifest's region states, scores X marks against the
// changed places and reads the step's window and kinds. The deck is plain data and every draw uses the RNG state.

import { levelValues, SPOT_KIND_NAMES } from '../../levels.ts';
import { int, pick, shuffle, type RngState } from '../../rng.ts';
import { range } from '../../toolkit.ts';
import { required } from './required.ts';
import {
  SPOT_ART,
  spotPairKind,
  type SpotBox,
  type SpotKind,
  type SpotPair,
  type SpotScene,
} from './spot-art.ts';
import { SPOT_SCENES } from './spot-scene-data.ts';

export { SPOT_SCENES };

/** A hit is a mark's centre inside a place's box grown by `margin`; a smaller box first grows to `min`. */
export const SPOT_HIT = Object.freeze({
  /** Per mille of the picture side. */
  margin: 15,
  /** Per mille of the picture side. */
  min: 60,
});

/** The picture is addressed in whole per mille, 0 to 999, on both sides. */
export const SPOT_SIDE = 1000;
export const SPOT_REGION_COUNT = SPOT_ART.grid * SPOT_ART.grid;
/** A region is drawn in this many states. */
export const SPOT_STATE_COUNT = SPOT_ART.states;

/** Which scenes were dealt and the last one, so a deck of one or two still changes the picture. */
export interface SpotDeck {
  seen: string[];
  last?: string | undefined;
}

export interface SpotPoint {
  x: number;
  y: number;
}

/** The shown part of the picture, in whole regions. */
export interface SpotWindow {
  col: number;
  row: number;
  cols: number;
  rows: number;
}

export interface SpotChange {
  region: number;
  from: number;
  to: number;
  kind: SpotKind | 'gone';
  /** The place of the change: the manifest box for the pair of states. */
  box: SpotBox;
}

export interface SpotDeal {
  scene: SpotScene;
  window: SpotWindow;
  /** One state, 0 to 2, per region of the picture. */
  before: number[];
  after: number[];
  changes: SpotChange[];
}

const stateOf = (states: readonly number[], region: number): number =>
  required(states[region], `state of region ${String(region)}`);

/** The step's shown part: its text is columns × rows. */
export function spotWindowSize(level: string): { cols: number; rows: number } {
  const text = String(levelValues('spot-diff', level).window);
  const [cols, rows] = text.split('×').map(Number);
  if (!Number.isInteger(cols) || !Number.isInteger(rows))
    throw new Error(`bad spot window ${text}`);
  return { cols: required(cols, 'columns'), rows: required(rows, 'rows') };
}

/** The kinds of change the step allows. `gone` is always among them. */
export function spotKindsOf(level: string): (SpotKind | 'gone')[] {
  const names = String(levelValues('spot-diff', level).kinds).split('·');
  const kinds = (Object.entries(SPOT_KIND_NAMES) as [SpotKind | 'gone', string][]).flatMap(
    ([kind, name]) => (names.includes(name) ? [kind] : []),
  );
  if (kinds.length !== names.length) throw new Error(`bad spot kinds ${names.join('·')}`);
  return kinds;
}

export const spotPairOf = (a: number, b: number): SpotPair =>
  `${String(Math.min(a, b))}-${String(Math.max(a, b))}` as SpotPair;

/** The regions inside a window, in row order. */
export const spotWindowRegions = (window: SpotWindow): number[] =>
  range(window.rows).flatMap((row) =>
    range(window.cols).map((col) => (window.row + row) * SPOT_ART.grid + window.col + col),
  );

/** The window's extent in whole per mille: `[x0, y0, x1, y1]`, both ends included. */
export function spotWindowBounds(window: SpotWindow): readonly [number, number, number, number] {
  const side = SPOT_SIDE / SPOT_ART.grid;
  return [
    window.col * side,
    window.row * side,
    (window.col + window.cols) * side - 1,
    (window.row + window.rows) * side - 1,
  ];
}

export function spotInWindow(window: SpotWindow, point: SpotPoint): boolean {
  const [x0, y0, x1, y1] = spotWindowBounds(window);
  return point.x >= x0 && point.x <= x1 && point.y >= y0 && point.y <= y1;
}

function chooseScene(deck: SpotDeck, rng: RngState, scenes: readonly SpotScene[]): SpotScene {
  let open = scenes.filter((scene) => !deck.seen.includes(scene.id));
  if (open.length === 0) {
    // Fewer scenes than rounds: show one again with a fresh deal, but not the one just shown while another exists.
    deck.seen.length = 0;
    open = scenes.filter((scene) => scene.id !== deck.last);
    if (open.length === 0) open = [...scenes];
  }
  const scene = pick(rng, open);
  deck.seen.push(scene.id);
  deck.last = scene.id;
  return scene;
}

/** Deals one scene: the window, a state for every region and the step's number of changed regions inside the window. */
export function drawSpotScene(
  deck: SpotDeck,
  rng: RngState,
  level: string,
  scenes: readonly SpotScene[] = SPOT_SCENES,
): SpotDeal {
  const scene = chooseScene(deck, rng, scenes);
  const { cols, rows } = spotWindowSize(level);
  const window: SpotWindow = {
    cols,
    rows,
    col: int(rng, 0, SPOT_ART.grid - cols),
    row: int(rng, 0, SPOT_ART.grid - rows),
  };
  const before = range(SPOT_REGION_COUNT).map(() => int(rng, 0, SPOT_STATE_COUNT - 1));
  const after = [...before];
  const allowed = spotKindsOf(level);
  const count = levelValues('spot-diff', level).changes as number;
  const regionOf = (index: number) => {
    const region = scene.regions[index];
    if (!region) throw new Error(`missing region ${String(index)}`);
    return region;
  };
  const kindOf = (index: number, from: number, to: number) =>
    spotPairKind(regionOf(index), spotPairOf(from, to));
  const targetsOf = (index: number) =>
    range(SPOT_STATE_COUNT).filter((to) => {
      const from = stateOf(before, index);
      return to !== from && allowed.includes(kindOf(index, from, to));
    });

  const open = shuffle(rng, spotWindowRegions(window));
  const chosen: number[] = [];
  const move = (index: number, to: number) => {
    after[index] = to;
    chosen.push(index);
    open.splice(open.indexOf(index), 1);
  };
  // The newest kinds of a step are dealt at least once when the window offers them: a region whose own kind is
  // colour or detail changes that way only between its states 1 and 2.
  for (const kind of ['colour', 'detail'] as const) {
    if (!allowed.includes(kind)) continue;
    const index = open.find(
      (candidate) => regionOf(candidate).kind === kind && stateOf(before, candidate) > 0,
    );
    if (index !== undefined) move(index, 3 - stateOf(before, index));
  }
  while (chosen.length < count) {
    const index = open[0];
    if (index === undefined) break;
    move(index, pick(rng, targetsOf(index)));
  }

  const changes = chosen
    .sort((a, b) => a - b)
    .map((region): SpotChange => {
      const from = stateOf(before, region);
      const to = stateOf(after, region);
      const pair = spotPairOf(from, to);
      return {
        region,
        from,
        to,
        kind: kindOf(region, from, to),
        box: regionOf(region).places[pair],
      };
    });
  return { scene, window, before, after, changes };
}

/** A place's box grown to the minimum size, then by the margin: `[x0, y0, x1, y1]` in per mille. */
export function spotHitBox(box: SpotBox): readonly [number, number, number, number] {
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
export function spotScoredMarks(boxes: readonly SpotBox[], marks: readonly SpotPoint[]): boolean[] {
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
