/// <reference types="node" />
// Spot the Difference layered art tool (GAMES-10): checks a drawn scene, packs it into one webp atlas, writes its
// entry in the engine manifest and a contact sheet for review.
// Usage: node packages/engine/art/spot-layers-build.ts <scene-dir> [--web <dir>] [--data <file>] [--sheet <png>]
// <scene-dir> holds background.png (SPOT_LAYERS.size square, every changeable thing absent), one transparent PNG per
// drawn state of each thing and scene.json:
//   { id, title, things: [{ thing, z, states: [{ file, x, y }], kinds: [kind of state 2, kind of state 3?] }] }
// where states[0] is the base state and x, y is the sprite's top-left in picture pixels.
// It adds no dependency: the PNGs are decoded and the atlas encoded in the Chromium that @playwright/test installs.
// Exit code 1 with a per-thing report when any pair's place is empty or too large.

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';
import { format, resolveConfig } from 'prettier';
import {
  SPOT_LAYERS,
  SPOT_LAYER_KINDS,
  spotLayerImagePath,
  spotLayerPairs,
  validateSpotLayerScenes,
  type SpotLayerBox,
  type SpotLayerFrame,
  type SpotLayerKind,
  type SpotLayerPair,
  type SpotLayerScene,
  type SpotLayerThing,
} from '../src/games/shared/spot-layers.ts';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const DEFAULT_WEB = path.join(ROOT, 'apps/web/public/assets/spot/layers');
const DEFAULT_DATA = path.join(ROOT, 'packages/engine/src/games/shared/spot-layer-data.ts');
const SHEET_SMALL = 370;

interface SceneFile {
  id: string;
  title: string;
  things: readonly {
    thing: string;
    z: number;
    states: readonly { file: string; x: number; y: number }[];
    kinds: readonly SpotLayerKind[];
  }[];
}

/** A decoded PNG: RGBA bytes row by row. */
interface Decoded {
  width: number;
  height: number;
  data: Uint8Array;
}

/** A sprite cut down to its non-transparent pixels, placed in picture pixels. */
interface Sprite {
  /** Index of the decoded PNG in the page, for drawing. */
  image: number;
  /** Where the trimmed pixels sit in the file, for cutting from it. */
  cut: { x: number; y: number };
  /** The top-left in picture pixels. */
  x: number;
  y: number;
  width: number;
  height: number;
  data: Uint8Array;
}

/** A box in picture pixels. */
interface PixelBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

// Runs inside the page. The page has no typings here, so it is a script.
const PAGE_SCRIPT = `
  const toBase64 = (bytes) => {
    let text = '';
    for (let at = 0; at < bytes.length; at += 0x8000) {
      text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
    }
    return btoa(text);
  };
  window.spotBitmaps = [];
  window.spotLoad = async (text) => {
    const bytes = Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    window.spotBitmaps.push(bitmap);
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext('2d');
    context.drawImage(bitmap, 0, 0);
    const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
    return { width: bitmap.width, height: bitmap.height, data: toBase64(new Uint8Array(data.buffer)) };
  };
  window.spotBlob = async (canvas, type, quality) => {
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, type, quality));
    return toBase64(new Uint8Array(await blob.arrayBuffer()));
  };
  window.spotEncode = async (plan, quality) => {
    const canvas = document.createElement('canvas');
    canvas.width = plan.width;
    canvas.height = plan.height;
    const context = canvas.getContext('2d');
    for (const d of plan.draws) {
      context.drawImage(window.spotBitmaps[d.image], d.sx, d.sy, d.w, d.h, d.dx, d.dy, d.w, d.h);
    }
    return window.spotBlob(canvas, 'image/webp', quality);
  };
  // The contact sheet: the picture at full size and at a small width side by side, places outlined and labelled.
  window.spotSheet = async (plan) => {
    const canvas = document.createElement('canvas');
    const gap = 20;
    canvas.width = plan.size + gap + plan.small;
    canvas.height = plan.size;
    const context = canvas.getContext('2d');
    context.fillStyle = '#222';
    context.fillRect(0, 0, canvas.width, canvas.height);
    const paint = (scale, left) => {
      context.setTransform(scale, 0, 0, scale, left, 0);
      for (const d of plan.draws) context.drawImage(window.spotBitmaps[d.image], d.x, d.y);
      context.lineWidth = 2 / scale;
      context.font = (10 / scale) + 'px sans-serif';
      context.textBaseline = 'top';
      for (const b of plan.boxes) {
        context.strokeStyle = b.open ? '#1fb36b' : '#e53935';
        context.fillStyle = context.strokeStyle;
        context.strokeRect(b.x, b.y, b.w, b.h);
        context.fillText((b.open ? '' : '\\u2715 ') + b.label, b.x + 2 / scale, b.y + 2 / scale);
      }
      context.setTransform(1, 0, 0, 1, 0, 0);
    };
    paint(1, 0);
    paint(plan.small / plan.size, plan.size + gap);
    return window.spotBlob(canvas, 'image/png');
  };
`;

function must<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`missing ${what}`);
  return value;
}

function fail(why: string): never {
  throw new Error(`scene.json: ${why}`);
}

function readSceneFile(text: string): SceneFile {
  const raw: unknown = JSON.parse(text);
  if (typeof raw !== 'object' || raw === null) return fail('is not an object');
  const { id, title, things } = raw as Record<string, unknown>;
  if (typeof id !== 'string' || typeof title !== 'string')
    return fail('needs a string id and title');
  if (!Array.isArray(things) || things.length === 0) return fail('needs a list of things');
  const checked = (things as unknown[]).map((entry, index) => {
    const { thing, z, states, kinds } = (entry ?? {}) as Record<string, unknown>;
    const at = `thing ${String(index)}`;
    if (typeof thing !== 'string' || thing.trim() === '') return fail(`${at} needs a name`);
    if (typeof z !== 'number' || !Number.isInteger(z)) return fail(`${at} needs a whole z`);
    if (!Array.isArray(states) || states.length < 2 || states.length > 3)
      return fail(`${at} needs 2 or 3 states`);
    if (!Array.isArray(kinds) || kinds.length !== states.length - 1)
      return fail(`${at} needs one kind per variant`);
    const checkedStates = (states as unknown[]).map((state, number) => {
      const { file, x, y } = (state ?? {}) as Record<string, unknown>;
      if (typeof file !== 'string' || typeof x !== 'number' || typeof y !== 'number')
        return fail(`${at} state ${String(number + 1)} needs a file, x and y`);
      return { file, x, y };
    });
    const checkedKinds = (kinds as unknown[]).map((kind) => {
      if (typeof kind !== 'string' || !(SPOT_LAYER_KINDS as readonly string[]).includes(kind))
        return fail(`${at} needs kinds of ${SPOT_LAYER_KINDS.join(', ')}`);
      return kind as SpotLayerKind;
    });
    return { thing, z, states: checkedStates, kinds: checkedKinds };
  });
  return { id, title, things: checked };
}

/** Cuts a decoded file down to the pixels with any alpha; null when nothing is drawn. */
function trim(decoded: Decoded, image: number, x: number, y: number): Sprite | null {
  const { width, height, data } = decoded;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      if ((data[(row * width + col) * 4 + 3] ?? 0) === 0) continue;
      minX = Math.min(minX, col);
      minY = Math.min(minY, row);
      maxX = Math.max(maxX, col);
      maxY = Math.max(maxY, row);
    }
  }
  if (maxX < 0) return null;
  const w = maxX - minX + 1;
  const h = maxY - minY + 1;
  const cut = new Uint8Array(w * h * 4);
  for (let row = 0; row < h; row++) {
    const from = ((minY + row) * width + minX) * 4;
    cut.set(data.subarray(from, from + w * 4), row * w * 4);
  }
  return {
    image,
    cut: { x: minX, y: minY },
    x: x + minX,
    y: y + minY,
    width: w,
    height: h,
    data: cut,
  };
}

const alphaAt = (sprite: Sprite, px: number, py: number): number => {
  const col = px - sprite.x;
  const row = py - sprite.y;
  if (col < 0 || row < 0 || col >= sprite.width || row >= sprite.height) return 0;
  return sprite.data[(row * sprite.width + col) * 4 + 3] ?? 0;
};

/** The pixel premultiplied by its alpha, so a fringe of low alpha weighs what it shows. */
function premultiplied(sprite: Sprite, px: number, py: number): [number, number, number, number] {
  const col = px - sprite.x;
  const row = py - sprite.y;
  if (col < 0 || row < 0 || col >= sprite.width || row >= sprite.height) return [0, 0, 0, 0];
  const at = (row * sprite.width + col) * 4;
  const alpha = sprite.data[at + 3] ?? 0;
  const part = (offset: number) => ((sprite.data[at + offset] ?? 0) * alpha) / 255;
  return [part(0), part(1), part(2), alpha];
}

/** A set of picture pixels inside a box. */
interface Mask {
  box: PixelBox;
  bits: Uint8Array;
}

function maskOf(box: PixelBox, test: (px: number, py: number) => boolean): Mask {
  const bits = new Uint8Array(box.w * box.h);
  for (let row = 0; row < box.h; row++) {
    for (let col = 0; col < box.w; col++) {
      if (test(box.x + col, box.y + row)) bits[row * box.w + col] = 1;
    }
  }
  return { box, bits };
}

/** The tight box of the set pixels, or null when none; and the number of parts merged by `mergeGap`. */
function tight(mask: Mask): { box: PixelBox; parts: number } | null {
  const { box, bits } = mask;
  let minX = box.w;
  let minY = box.h;
  let maxX = -1;
  let maxY = -1;
  for (let at = 0; at < bits.length; at++) {
    if (bits[at] !== 1) continue;
    const x = at % box.w;
    const y = Math.floor(at / box.w);
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  if (maxX < 0) return null;
  const gap = SPOT_LAYERS.mergeGap;
  const seen = new Uint8Array(bits.length);
  let parts = 0;
  for (let start = 0; start < bits.length; start++) {
    if (bits[start] !== 1 || seen[start] === 1) continue;
    parts++;
    seen[start] = 1;
    const stack = [start];
    for (let at = stack.pop(); at !== undefined; at = stack.pop()) {
      const x = at % box.w;
      const y = Math.floor(at / box.w);
      for (let ny = Math.max(0, y - gap); ny <= Math.min(box.h - 1, y + gap); ny++) {
        for (let nx = Math.max(0, x - gap); nx <= Math.min(box.w - 1, x + gap); nx++) {
          const next = ny * box.w + nx;
          if (bits[next] === 1 && seen[next] === 0) {
            seen[next] = 1;
            stack.push(next);
          }
        }
      }
    }
  }
  return {
    box: { x: box.x + minX, y: box.y + minY, w: maxX - minX + 1, h: maxY - minY + 1 },
    parts,
  };
}

const unionBox = (a: Sprite, b: Sprite): PixelBox => {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    w: Math.max(a.x + a.width, b.x + b.width) - x,
    h: Math.max(a.y + a.height, b.y + b.height) - y,
  };
};

/** The pixels where two sprites, composited at their places over transparent, differ. */
function differing(a: Sprite, b: Sprite): Mask {
  return maskOf(unionBox(a, b), (px, py) => {
    const pa = premultiplied(a, px, py);
    const pb = premultiplied(b, px, py);
    return pa.some(
      (value, channel) => Math.abs(value - (pb[channel] ?? 0)) > SPOT_LAYERS.diffThreshold,
    );
  });
}

/** The pixels a sprite draws that count as the thing. */
function opaque(sprite: Sprite): Mask {
  return maskOf(
    { x: sprite.x, y: sprite.y, w: sprite.width, h: sprite.height },
    (px, py) => alphaAt(sprite, px, py) > SPOT_LAYERS.alphaThreshold,
  );
}

/** The share of `mask`'s pixels that an opaque pixel of any of `front` covers. */
function covered(mask: Mask, front: readonly Sprite[]): number {
  const { box, bits } = mask;
  let total = 0;
  let hidden = 0;
  for (let at = 0; at < bits.length; at++) {
    if (bits[at] !== 1) continue;
    total++;
    const px = box.x + (at % box.w);
    const py = box.y + Math.floor(at / box.w);
    if (front.some((sprite) => alphaAt(sprite, px, py) > SPOT_LAYERS.alphaThreshold)) hidden++;
  }
  return total === 0 ? 0 : hidden / total;
}

/** A pixel box → per mille of the picture, widened to whole per mille. */
function toMille(box: PixelBox): SpotLayerBox {
  const mille = (pixels: number) => (pixels / SPOT_LAYERS.size) * 1000;
  const x0 = Math.max(0, Math.floor(mille(box.x)));
  const y0 = Math.max(0, Math.floor(mille(box.y)));
  const x1 = Math.min(1000, Math.ceil(mille(box.x + box.w)));
  const y1 = Math.min(1000, Math.ceil(mille(box.y + box.h)));
  return [x0, y0, x1 - x0, y1 - y0];
}

const pairStates = (pair: SpotLayerPair): [number, number] => [Number(pair[0]), Number(pair[2])];

interface BuiltThing {
  entry: Omit<SpotLayerThing, 'states'>;
  sprites: readonly Sprite[];
  /** The place of each pair in picture pixels, for the contact sheet. */
  pixelPlaces: Partial<Record<SpotLayerPair, PixelBox>>;
}

/** Packs sprites in rows under the background; each frame is where the sprite sits in the atlas. */
function pack(sprites: readonly Sprite[]): { frames: Map<Sprite, SpotLayerFrame>; height: number } {
  const pad = SPOT_LAYERS.atlasPad;
  const order = [...sprites].sort((a, b) => b.height - a.height || b.width - a.width);
  const frames = new Map<Sprite, SpotLayerFrame>();
  let x = 0;
  let y = SPOT_LAYERS.size + pad;
  let row = 0;
  for (const sprite of order) {
    if (sprite.width > SPOT_LAYERS.size)
      throw new Error(`a sprite is ${String(sprite.width)} px wide`);
    if (x + sprite.width > SPOT_LAYERS.size) {
      x = 0;
      y += row + pad;
      row = 0;
    }
    frames.set(sprite, [x, y, sprite.width, sprite.height]);
    x += sprite.width + pad;
    row = Math.max(row, sprite.height);
  }
  return { frames, height: y + row };
}

async function loadScenes(file: string): Promise<readonly SpotLayerScene[]> {
  if (!existsSync(file)) return [];
  const module = (await import(`${pathToFileURL(file).href}?t=${String(Date.now())}`)) as {
    SPOT_LAYER_SCENES: readonly SpotLayerScene[];
  };
  return module.SPOT_LAYER_SCENES;
}

async function writeManifest(file: string, scenes: readonly SpotLayerScene[]): Promise<void> {
  const source = [
    '// Generated by packages/engine/art/spot-layers-build.ts: one entry per drawn layered scene. Do not edit by hand.',
    "import type { SpotLayerScene } from './spot-layers.ts';",
    '',
    `export const SPOT_LAYER_SCENES: readonly SpotLayerScene[] = ${JSON.stringify(scenes)};`,
    '',
  ].join('\n');
  const options = (await resolveConfig(DEFAULT_DATA)) ?? {};
  await writeFile(file, await format(source, { ...options, parser: 'typescript' }));
}

interface Paths {
  dir: string;
  web: string;
  data: string;
  sheet: string;
}

async function build(paths: Paths): Promise<boolean> {
  const { dir, web, data, sheet } = paths;
  const scene = readSceneFile(await readFile(path.join(dir, 'scene.json'), 'utf8'));
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto('about:blank');
    await page.addScriptTag({ content: PAGE_SCRIPT });
    let loaded = 0;
    const decode = async (file: string): Promise<{ decoded: Decoded; image: number }> => {
      const text = (await readFile(path.join(dir, file))).toString('base64');
      const raw = await page.evaluate<{ width: number; height: number; data: string }>(
        `spotLoad(${JSON.stringify(text)})`,
      );
      return {
        decoded: {
          width: raw.width,
          height: raw.height,
          data: new Uint8Array(Buffer.from(raw.data, 'base64')),
        },
        image: loaded++,
      };
    };

    const report: string[] = [];
    const notes: string[] = [];
    const back = await decode('background.png');
    if (back.decoded.width !== SPOT_LAYERS.size || back.decoded.height !== SPOT_LAYERS.size) {
      throw new Error(
        `background.png is ${String(back.decoded.width)}×${String(back.decoded.height)}, not ${String(SPOT_LAYERS.size)} square`,
      );
    }

    const sprites: Sprite[][] = [];
    for (const [index, thing] of scene.things.entries()) {
      const drawn: Sprite[] = [];
      for (const [number, state] of thing.states.entries()) {
        const { decoded, image } = await decode(state.file);
        const sprite = trim(decoded, image, state.x, state.y);
        const where = `thing ${String(index)} (${thing.thing}) state ${String(number + 1)}`;
        if (sprite === null) report.push(`${where}: ${state.file} draws nothing`);
        else if (
          sprite.x < 0 ||
          sprite.y < 0 ||
          sprite.x + sprite.width > SPOT_LAYERS.size ||
          sprite.y + sprite.height > SPOT_LAYERS.size
        ) {
          report.push(`${where}: ${state.file} leaves the picture`);
        } else drawn.push(sprite);
      }
      sprites.push(drawn);
    }
    if (report.length > 0) return finish(scene.id, report);

    const built: BuiltThing[] = scene.things.map((thing, index) => {
      const own = sprites[index] ?? [];
      const variants = own.length - 1;
      const places: Partial<Record<SpotLayerPair, SpotLayerBox>> = {};
      const open: Partial<Record<SpotLayerPair, boolean>> = {};
      const pixelPlaces: Partial<Record<SpotLayerPair, PixelBox>> = {};
      // Everything in front of this thing, in any drawn state: the cover holds in both scenes of any deal.
      const front = scene.things.flatMap((other, at) =>
        other.z > thing.z ? (sprites[at] ?? []) : [],
      );
      for (const pair of spotLayerPairs(variants)) {
        const [from, to] = pairStates(pair);
        const where = `thing ${String(index)} (${thing.thing}) ${pair}`;
        const stateOf = (state: number) => must(own[state - 1], `${where} state ${String(state)}`);
        const mask = from === 0 ? opaque(stateOf(to)) : differing(stateOf(from), stateOf(to));
        const found = tight(mask);
        if (found === null) {
          report.push(
            `${where}: ${from === 0 ? 'the sprite has no opaque pixel' : 'no difference'}`,
          );
          continue;
        }
        const share = (found.box.w * found.box.h) / SPOT_LAYERS.size ** 2;
        if (share > SPOT_LAYERS.maxPlace) {
          report.push(
            `${where}: the place is ${(share * 100).toFixed(2)}% of the picture, over ${(SPOT_LAYERS.maxPlace * 100).toFixed(2)}%`,
          );
          continue;
        }
        if (found.parts > 1) {
          notes.push(`${where}: ${String(found.parts)} separate parts, one place covers them all`);
        }
        places[pair] = toMille(found.box);
        pixelPlaces[pair] = found.box;
        open[pair] = covered(mask, front) <= SPOT_LAYERS.maxCover;
      }
      return {
        entry: { thing: thing.thing, z: thing.z, kinds: thing.kinds, places, open },
        sprites: own,
        pixelPlaces,
      };
    });
    if (report.length > 0) return finish(scene.id, report);

    const all = sprites.flat();
    const { frames, height } = pack(all);
    const things: SpotLayerThing[] = built.map((entry) => ({
      ...entry.entry,
      states: entry.sprites.map((sprite) => ({
        frame: must(frames.get(sprite), 'a packed frame'),
        at: [sprite.x, sprite.y] as const,
      })),
    }));
    const manifest: SpotLayerScene = {
      id: scene.id,
      title: scene.title,
      image: spotLayerImagePath(scene.id),
      size: SPOT_LAYERS.size,
      background: [0, 0, SPOT_LAYERS.size, SPOT_LAYERS.size],
      things,
    };
    const problems = validateSpotLayerScenes([manifest], { anyCount: true });
    if (problems.length > 0) return finish(scene.id, problems);
    if (things.length < SPOT_LAYERS.things.min || things.length > SPOT_LAYERS.things.max) {
      console.log(
        `scene ${scene.id}: ${String(things.length)} things, the game needs ${String(SPOT_LAYERS.things.min)} to ${String(SPOT_LAYERS.things.max)}`,
      );
    }

    for (const note of notes) console.log(`  ${note}`);
    const plan = {
      width: SPOT_LAYERS.size,
      height,
      draws: [
        { image: back.image, sx: 0, sy: 0, w: SPOT_LAYERS.size, h: SPOT_LAYERS.size, dx: 0, dy: 0 },
        ...all.map((sprite) => {
          const [dx, dy] = must(frames.get(sprite), 'a packed frame');
          return {
            image: sprite.image,
            sx: sprite.cut.x,
            sy: sprite.cut.y,
            w: sprite.width,
            h: sprite.height,
            dx,
            dy,
          };
        }),
      ],
    };
    const atlas = Buffer.from(
      await page.evaluate<string>(
        `spotEncode(${JSON.stringify(plan)}, ${String(SPOT_LAYERS.atlasQuality)})`,
      ),
      'base64',
    );
    if (atlas.length >= SPOT_LAYERS.atlasMaxBytes) {
      return finish(scene.id, [
        `the atlas is ${String(atlas.length)} bytes, over ${String(SPOT_LAYERS.atlasMaxBytes)}`,
      ]);
    }

    // Contact sheet: every thing in its base state, in drawing order; each place outlined with its pair.
    const ordered = [...built.keys()].sort(
      (a, b) => (scene.things[a]?.z ?? 0) - (scene.things[b]?.z ?? 0),
    );
    const sheetPlan = {
      size: SPOT_LAYERS.size,
      small: SHEET_SMALL,
      draws: [
        { image: back.image, x: 0, y: 0 },
        ...ordered.map((index) => {
          const state = scene.things[index]?.states[0];
          return {
            image: built[index]?.sprites[0]?.image ?? 0,
            x: state?.x ?? 0,
            y: state?.y ?? 0,
          };
        }),
      ],
      boxes: built.flatMap((entry) =>
        Object.entries(entry.pixelPlaces).map(([pair, box]) => ({
          ...box,
          label: pair,
          open: entry.entry.open[pair as SpotLayerPair] === true,
        })),
      ),
    };
    const sheetPng = Buffer.from(
      await page.evaluate<string>(`spotSheet(${JSON.stringify(sheetPlan)})`),
      'base64',
    );

    await mkdir(web, { recursive: true });
    await writeFile(path.join(web, `${scene.id}.webp`), atlas);
    await mkdir(path.dirname(sheet), { recursive: true });
    await writeFile(sheet, sheetPng);
    const kept = (await loadScenes(data)).filter((other) => other.id !== scene.id);
    await writeManifest(data, [...kept, manifest]);
    const closed = things
      .flatMap((thing) => Object.values(thing.open))
      .filter((open) => !open).length;
    console.log(
      `scene ${scene.id}: ${String(atlas.length)} bytes, ${String(things.length)} things, ${String(closed)} pair(s) not open`,
    );
    return true;
  } finally {
    await browser.close();
  }
}

function finish(id: string, report: readonly string[]): false {
  console.error(`scene ${id}: ${String(report.length)} problem(s)`);
  for (const line of report) console.error(`  ${line}`);
  return false;
}

function main(): Promise<void> {
  const args = process.argv.slice(2);
  const dir = args.find(
    (arg, at) => !arg.startsWith('--') && !(args[at - 1] ?? '').startsWith('--'),
  );
  if (dir === undefined) {
    console.error(
      'usage: node packages/engine/art/spot-layers-build.ts <scene-dir> [--web <dir>] [--data <file>] [--sheet <png>]',
    );
    process.exitCode = 2;
    return Promise.resolve();
  }
  const option = (name: string, fallback: string): string => {
    const at = args.indexOf(name);
    return at >= 0 ? path.resolve(args[at + 1] ?? fallback) : fallback;
  };
  return build({
    dir: path.resolve(dir),
    web: option('--web', DEFAULT_WEB),
    data: option('--data', DEFAULT_DATA),
    sheet: option('--sheet', path.join(path.resolve(dir), 'contact-sheet.png')),
  }).then((ok) => {
    if (!ok) process.exitCode = 1;
  });
}

await main();
