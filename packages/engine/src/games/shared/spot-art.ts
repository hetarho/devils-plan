// Spot the Difference scene format (GAMES-10): the numbers a drawn scene must meet, the manifest type the dealer and
// the screen read, and the check that a manifest keeps to them. The art tool in `packages/engine/art` writes the
// manifest in spot-scene-data.ts; nothing here touches an image.

/** The one place for the numbers a scene's three state layers are drawn and checked by. */
export const SPOT_ART = {
  /** A layer is a square picture of this many pixels. */
  layerSize: 1280,
  /** The picture is cut into grid × grid regions. */
  grid: 4,
  /** A region's pixel size, `layerSize / grid`. */
  regionSize: 320,
  /** The band along a region's edge in which its three states must agree. */
  borderBand: 16,
  /** A pixel differs when a colour channel moves by more than this (0–255). */
  diffThreshold: 24,
  /** Differing pixels this close together belong to one place. */
  mergeGap: 4,
  /** A place's box covers at least this share of its region's area. */
  minBlob: 0.005,
  /** A place's box covers at most this share of its region's area. */
  maxBlob: 0.25,
  /** The number of state layers, stacked top to bottom in the atlas. */
  states: 3,
  /** The webp quality of the atlas, 0–1. */
  atlasQuality: 0.8,
  /** The atlas must stay under this many bytes. */
  atlasMaxBytes: 1_000_000,
} as const;

/** `[x, y, w, h]` in per mille of the full picture. */
export type SpotBox = readonly [x: number, y: number, w: number, h: number];

export const SPOT_PAIRS = ['0-1', '0-2', '1-2'] as const;
export type SpotPair = (typeof SPOT_PAIRS)[number];

/** What differs between states 1 and 2 of a region; the pairs with state 0 are always `gone`. */
export const SPOT_KINDS = ['thing', 'colour', 'detail'] as const;
export type SpotKind = (typeof SPOT_KINDS)[number];

export interface SpotRegion {
  /** The Korean name of the region's thing. */
  thing: string;
  kind: SpotKind;
  places: Readonly<Record<SpotPair, SpotBox>>;
}

export interface SpotScene {
  id: string;
  /** The Korean place name. */
  title: string;
  /** The atlas path under the web root. */
  image: string;
  /** SPOT_ART.grid² regions in row order. */
  regions: readonly SpotRegion[];
}

/** The kind of difference a pair of states of a region shows. */
export function spotPairKind(region: SpotRegion, pair: SpotPair): SpotKind | 'gone' {
  return pair === '1-2' ? region.kind : 'gone';
}

export function spotImagePath(id: string): string {
  return `/assets/spot/${id}.webp`;
}

/** The pixel box of region `index` inside the full picture. */
export function spotRegionRect(index: number): { x: number; y: number; size: number } {
  const { grid, regionSize } = SPOT_ART;
  return {
    x: (index % grid) * regionSize,
    y: Math.floor(index / grid) * regionSize,
    size: regionSize,
  };
}

/** A region's interior in whole per mille of the full picture, rounded inward: `[x0, y0, x1, y1]`. */
export function spotRegionInterior(index: number): readonly [number, number, number, number] {
  const { layerSize, borderBand } = SPOT_ART;
  const { x, y, size } = spotRegionRect(index);
  const mille = (pixels: number) => (pixels / layerSize) * 1000;
  return [
    Math.ceil(mille(x + borderBand)),
    Math.ceil(mille(y + borderBand)),
    Math.floor(mille(x + size - borderBand)),
    Math.floor(mille(y + size - borderBand)),
  ];
}

function boxProblem(box: SpotBox, index: number): string | null {
  const [x, y, w, h] = box;
  if (![x, y, w, h].every(Number.isInteger)) return 'is not whole per mille';
  if (w <= 0 || h <= 0) return 'is empty';
  const [x0, y0, x1, y1] = spotRegionInterior(index);
  if (x < x0 || y < y0 || x + w > x1 || y + h > y1) return 'leaves the region interior';
  return null;
}

/** The problems of a manifest, each naming its scene and region; an empty list means it is sound. */
export function validateSpotScenes(scenes: readonly SpotScene[]): string[] {
  const problems: string[] = [];
  const ids = new Set<string>();
  const regionCount = SPOT_ART.grid * SPOT_ART.grid;
  for (const scene of scenes) {
    const at = `scene ${scene.id}`;
    if (!/^[a-z0-9-]+$/.test(scene.id))
      problems.push(`${at}: the id is not lowercase letters, digits and dashes`);
    if (ids.has(scene.id)) problems.push(`${at}: the id is used twice`);
    ids.add(scene.id);
    if (scene.title.trim() === '') problems.push(`${at}: the title is empty`);
    if (scene.image !== spotImagePath(scene.id))
      problems.push(`${at}: the image is not ${spotImagePath(scene.id)}`);
    if (scene.regions.length !== regionCount) {
      problems.push(
        `${at}: has ${String(scene.regions.length)} regions, not ${String(regionCount)}`,
      );
    }
    scene.regions.forEach((region, index) => {
      const where = `${at} region ${String(index)}`;
      if (region.thing.trim() === '') problems.push(`${where}: the thing is empty`);
      if (!SPOT_KINDS.includes(region.kind))
        problems.push(`${where}: the kind ${region.kind} is unknown`);
      for (const pair of SPOT_PAIRS) {
        const problem = boxProblem(region.places[pair], index);
        if (problem !== null) problems.push(`${where} ${pair}: the place box ${problem}`);
      }
    });
  }
  return problems;
}
