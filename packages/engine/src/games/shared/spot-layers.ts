// Spot the Difference layered scene format (GAMES-10): a background with 24 to 30 freely placed, overlapping things,
// each drawn in one to three states. The numbers a scene is built and checked by, the manifest type the dealer and the
// screen read, and the check that a manifest keeps to them. The art tool in `packages/engine/art` writes the manifest
// in spot-layer-data.ts; nothing here touches an image. It stands beside the grid format in spot-art.ts and imports
// nothing from it, so that file can be deleted whole.

/** The one place for the numbers a layered scene is drawn and checked by. */
export const SPOT_LAYERS = {
  /** The background and the picture are this many pixels square. */
  size: 1280,
  /** A scene holds this many changeable things. */
  things: { min: 24, max: 30 },
  /** A thing has this many drawn variants besides its base state (states 2 and 3). */
  variants: { min: 1, max: 2 },
  /**
   * A pixel belongs to a drawn thing when its alpha is above this (0–255). The synthetic fixture rings a sprite with
   * alpha 6, what a browser's resampling leaves at an edge: that fringe is not the thing, so the place and the cover
   * ignore it, while a real edge pixel of an antialiased outline sits well above.
   */
  alphaThreshold: 16,
  /** Two sprites differ at a pixel when a premultiplied channel or the alpha moves by more than this (0–255). */
  diffThreshold: 24,
  /** Differing pixels this close together belong to one part of a place. */
  mergeGap: 4,
  /**
   * A pair's place covers at most this share of the picture area, 0.04 or about 256 × 256 px. Five changes of this
   * size cover a fifth of the picture, so a deal of changed places that may not touch, margins included, still
   * finds room, and the largest shape of the synthetic test scene (100 × 100 px, a front-row figure) stays well under it.
   */
  maxPlace: 0.04,
  /** A place is open to be dealt when at most this share of it is covered by the things in front. */
  maxCover: 0.1,
  /** The webp quality of the atlas, 0–1. */
  atlasQuality: 0.8,
  /** The atlas must stay under this many bytes. */
  atlasMaxBytes: 1_000_000,
  /** Sprites in the atlas keep this many empty pixels between them. */
  atlasPad: 2,
} as const;

/** `[x, y, w, h]` in per mille of the picture side. */
export type SpotLayerBox = readonly [x: number, y: number, w: number, h: number];
/** `[x, y, w, h]` in atlas pixels. */
export type SpotLayerFrame = readonly [x: number, y: number, w: number, h: number];

/** What a variant changes about its thing; the pairs with state 0 are always `gone`. */
export const SPOT_LAYER_KINDS = ['thing', 'colour', 'detail'] as const;
export type SpotLayerKind = (typeof SPOT_LAYER_KINDS)[number];

/** A pair of states, 0 being gone, 1 the base and 2–3 the variants. Pair `2-3` is never dealt. */
export const SPOT_LAYER_PAIRS = ['0-1', '0-2', '0-3', '1-2', '1-3'] as const;
export type SpotLayerPair = (typeof SPOT_LAYER_PAIRS)[number];

export interface SpotLayerState {
  /** The sprite's box in the atlas. */
  frame: SpotLayerFrame;
  /** The sprite's top-left in picture pixels. */
  at: readonly [x: number, y: number];
}

export interface SpotLayerThing {
  /** The Korean name of the thing. */
  thing: string;
  /** Drawing order; higher is in front. Unique in a scene. */
  z: number;
  /** The base state first, then one or two variants (states 2 and 3). */
  states: readonly SpotLayerState[];
  /** The kind of each variant, in state order. */
  kinds: readonly SpotLayerKind[];
  /** The place of each dealt pair. */
  places: Readonly<Partial<Record<SpotLayerPair, SpotLayerBox>>>;
  /** Whether each dealt pair's place may be dealt: at most `maxCover` of it is covered by things in front. */
  open: Readonly<Partial<Record<SpotLayerPair, boolean>>>;
}

export interface SpotLayerScene {
  id: string;
  /** The Korean place name. */
  title: string;
  /** The atlas path under the web root. */
  image: string;
  /** The picture's side in pixels, `SPOT_LAYERS.size`. */
  size: number;
  /** The background's box in the atlas. */
  background: SpotLayerFrame;
  /** Things in any order; `z` orders drawing. */
  things: readonly SpotLayerThing[];
}

export function spotLayerImagePath(id: string): string {
  return `/assets/spot/layers/${id}.webp`;
}

/** The pairs a thing with `variants` variants deals: with state 0 for each drawn state, and the base against each variant. */
export function spotLayerPairs(variants: number): readonly SpotLayerPair[] {
  return variants >= 2 ? SPOT_LAYER_PAIRS : (['0-1', '0-2', '1-2'] as const);
}

/** The kind of change a pair of states of a thing shows. */
export function spotLayerPairKind(
  thing: SpotLayerThing,
  pair: SpotLayerPair,
): SpotLayerKind | 'gone' {
  if (pair === '1-2') return thing.kinds[0] ?? 'gone';
  if (pair === '1-3') return thing.kinds[1] ?? 'gone';
  return 'gone';
}

const isInt = (value: number) => Number.isInteger(value);

function frameProblem(frame: readonly number[], where: string): string | null {
  const [x, y, w, h] = frame;
  if (frame.length !== 4 || ![x, y, w, h].every((n) => typeof n === 'number' && isInt(n)))
    return `${where} is not four whole numbers`;
  if ((x ?? 0) < 0 || (y ?? 0) < 0 || (w ?? 0) <= 0 || (h ?? 0) <= 0)
    return `${where} is empty or negative`;
  return null;
}

function boxProblem(box: readonly number[]): string | null {
  const [x, y, w, h] = box;
  if (box.length !== 4 || ![x, y, w, h].every((n) => typeof n === 'number' && isInt(n)))
    return 'is not whole per mille';
  if ((w ?? 0) <= 0 || (h ?? 0) <= 0) return 'is empty';
  if ((x ?? 0) < 0 || (y ?? 0) < 0 || (x ?? 0) + (w ?? 0) > 1000 || (y ?? 0) + (h ?? 0) > 1000)
    return 'leaves the picture';
  if (((w ?? 0) * (h ?? 0)) / 1_000_000 > SPOT_LAYERS.maxPlace)
    return 'is larger than a place may be';
  return null;
}

/**
 * The problems of a manifest, each naming its scene and thing; an empty list means it is sound. `anyCount` skips the
 * 24 to 30 things check, for the art tool, which builds a scene while it is still being drawn.
 */
export function validateSpotLayerScenes(
  scenes: readonly SpotLayerScene[],
  options: { anyCount?: boolean } = {},
): string[] {
  const problems: string[] = [];
  const ids = new Set<string>();
  for (const scene of scenes) {
    const at = `scene ${scene.id}`;
    if (!/^[a-z0-9-]+$/.test(scene.id))
      problems.push(`${at}: the id is not lowercase letters, digits and dashes`);
    if (ids.has(scene.id)) problems.push(`${at}: the id is used twice`);
    ids.add(scene.id);
    if (scene.title.trim() === '') problems.push(`${at}: the title is empty`);
    if (scene.image !== spotLayerImagePath(scene.id))
      problems.push(`${at}: the image is not ${spotLayerImagePath(scene.id)}`);
    if (scene.size !== SPOT_LAYERS.size)
      problems.push(`${at}: the size is ${String(scene.size)}, not ${String(SPOT_LAYERS.size)}`);
    const back = frameProblem(scene.background, 'the background frame');
    if (back !== null) problems.push(`${at}: ${back}`);
    else if (scene.background[2] !== SPOT_LAYERS.size || scene.background[3] !== SPOT_LAYERS.size)
      problems.push(`${at}: the background frame is not ${String(SPOT_LAYERS.size)} px square`);

    const { min, max } = SPOT_LAYERS.things;
    if (!options.anyCount && (scene.things.length < min || scene.things.length > max)) {
      problems.push(
        `${at}: has ${String(scene.things.length)} things, not ${String(min)} to ${String(max)}`,
      );
    }
    const zs = new Set<number>();
    scene.things.forEach((thing, index) => {
      const where = `${at} thing ${String(index)} (${thing.thing})`;
      if (thing.thing.trim() === '') problems.push(`${where}: the name is empty`);
      if (!isInt(thing.z)) problems.push(`${where}: z is not a whole number`);
      else if (zs.has(thing.z))
        problems.push(`${where}: z ${String(thing.z)} is used by another thing`);
      zs.add(thing.z);

      const variants = thing.states.length - 1;
      if (variants < SPOT_LAYERS.variants.min || variants > SPOT_LAYERS.variants.max) {
        problems.push(
          `${where}: has ${String(variants)} variants, not ${String(SPOT_LAYERS.variants.min)} to ${String(SPOT_LAYERS.variants.max)}`,
        );
        return;
      }
      if (thing.kinds.length !== variants) {
        problems.push(
          `${where}: has ${String(thing.kinds.length)} kinds for ${String(variants)} variants`,
        );
      }
      for (const kind of thing.kinds) {
        if (!SPOT_LAYER_KINDS.includes(kind))
          problems.push(`${where}: the kind ${kind} is unknown`);
      }
      thing.states.forEach((state, number) => {
        const frame = frameProblem(state.frame, `state ${String(number + 1)} frame`);
        if (frame !== null) problems.push(`${where}: ${frame}`);
        const [ax, ay] = state.at;
        if (!isInt(ax) || !isInt(ay))
          problems.push(`${where}: state ${String(number + 1)} is placed off whole pixels`);
        else if (
          frame === null &&
          (ax < 0 ||
            ay < 0 ||
            ax + state.frame[2] > SPOT_LAYERS.size ||
            ay + state.frame[3] > SPOT_LAYERS.size)
        ) {
          problems.push(`${where}: state ${String(number + 1)} leaves the picture`);
        }
      });

      const wanted = spotLayerPairs(variants);
      for (const pair of wanted) {
        const box = thing.places[pair];
        if (box === undefined) problems.push(`${where} ${pair}: the place is missing`);
        else {
          const problem = boxProblem(box);
          if (problem !== null) problems.push(`${where} ${pair}: the place ${problem}`);
        }
        if (typeof thing.open[pair] !== 'boolean')
          problems.push(`${where} ${pair}: open is missing`);
      }
      for (const key of [...Object.keys(thing.places), ...Object.keys(thing.open)]) {
        if (!(wanted as readonly string[]).includes(key))
          problems.push(`${where} ${key}: is not a pair this thing deals`);
      }
    });
  }
  return problems;
}
