/// <reference types="node" />
// Spot the Difference art tool (GAMES-10): checks a drawn scene, packs it into one webp atlas and writes its entry
// in the engine manifest. Usage: node packages/engine/art/spot-build.ts <scene-dir> [--web <dir>] [--data <file>]
// <scene-dir> holds layer-0.png, layer-1.png, layer-2.png and scene.json ({ id, title, regions: [{ thing, kind }] }).
// It adds no dependency: the PNGs are decoded and the atlas encoded in the Chromium that @playwright/test installs.
// Exit code 1 with a per-region report when any pair of states fails.

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';
import { format, resolveConfig } from 'prettier';
import {
  SPOT_ART,
  SPOT_KINDS,
  SPOT_PAIRS,
  spotImagePath,
  spotRegionInterior,
  spotRegionRect,
  validateSpotScenes,
  type SpotBox,
  type SpotKind,
  type SpotPair,
  type SpotRegion,
  type SpotScene,
} from '../src/games/shared/spot-art.ts';
import { analysePair, regionTile, SPOT_FAILURE_TEXT, type PixelBox } from './spot-analyse.ts';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const DEFAULT_WEB = path.join(ROOT, 'apps/web/public/assets/spot');
const DEFAULT_DATA = path.join(ROOT, 'packages/engine/src/games/shared/spot-scene-data.ts');

const PAIR_LAYERS: Readonly<Record<SpotPair, readonly [number, number]>> = {
  '0-1': [0, 1],
  '0-2': [0, 2],
  '1-2': [1, 2],
};

interface SceneFile {
  id: string;
  title: string;
  regions: readonly { thing: string; kind: SpotKind }[];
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
  window.spotLoad = async (list) => {
    window.spotBitmaps = [];
    const layers = [];
    for (const text of list) {
      const bytes = Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      window.spotBitmaps.push(bitmap);
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext('2d');
      context.drawImage(bitmap, 0, 0);
      const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
      layers.push({ width: canvas.width, height: canvas.height, data: toBase64(new Uint8Array(data.buffer)) });
    }
    return layers;
  };
  window.spotEncode = async (quality) => {
    const size = window.spotBitmaps[0].width;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size * window.spotBitmaps.length;
    const context = canvas.getContext('2d');
    window.spotBitmaps.forEach((bitmap, at) => context.drawImage(bitmap, 0, at * size));
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', quality));
    return toBase64(new Uint8Array(await blob.arrayBuffer()));
  };
`;

interface Layer {
  width: number;
  height: number;
  data: string;
}

function readSceneFile(text: string): SceneFile {
  const raw: unknown = JSON.parse(text);
  const fail = (why: string): never => {
    throw new Error(`scene.json: ${why}`);
  };
  if (typeof raw !== 'object' || raw === null) return fail('is not an object');
  const { id, title, regions } = raw as Record<string, unknown>;
  if (typeof id !== 'string' || typeof title !== 'string')
    return fail('needs a string id and title');
  if (!Array.isArray(regions) || regions.length !== SPOT_ART.grid ** 2) {
    return fail(`needs ${String(SPOT_ART.grid ** 2)} regions`);
  }
  const checked = (regions as unknown[]).map((entry, index) => {
    const { thing, kind } = (entry ?? {}) as Record<string, unknown>;
    if (typeof thing !== 'string' || thing.trim() === '')
      return fail(`region ${String(index)} needs a thing`);
    if (typeof kind !== 'string' || !(SPOT_KINDS as readonly string[]).includes(kind)) {
      return fail(`region ${String(index)} needs a kind of ${SPOT_KINDS.join(', ')}`);
    }
    return { thing, kind: kind as SpotKind };
  });
  return { id, title, regions: checked };
}

/** A tile box in pixels of region `index` → per mille of the full picture, kept inside the region's interior. */
function toMille(box: PixelBox, index: number): SpotBox {
  const { x, y } = spotRegionRect(index);
  const [ix0, iy0, ix1, iy1] = spotRegionInterior(index);
  const mille = (pixels: number) => (pixels / SPOT_ART.layerSize) * 1000;
  const x0 = Math.max(ix0, Math.floor(mille(x + box.x)));
  const y0 = Math.max(iy0, Math.floor(mille(y + box.y)));
  const x1 = Math.min(ix1, Math.ceil(mille(x + box.x + box.w)));
  const y1 = Math.min(iy1, Math.ceil(mille(y + box.y + box.h)));
  return [x0, y0, x1 - x0, y1 - y0];
}

async function loadScenes(file: string): Promise<readonly SpotScene[]> {
  if (!existsSync(file)) return [];
  const module = (await import(`${pathToFileURL(file).href}?t=${String(Date.now())}`)) as {
    SPOT_SCENES: readonly SpotScene[];
  };
  return module.SPOT_SCENES;
}

async function writeManifest(file: string, scenes: readonly SpotScene[]): Promise<void> {
  const source = [
    '// Generated by packages/engine/art/spot-build.ts: one entry per drawn scene. Do not edit by hand.',
    "import type { SpotScene } from './spot-art.ts';",
    '',
    `export const SPOT_SCENES: readonly SpotScene[] = ${JSON.stringify(scenes)};`,
    '',
  ].join('\n');
  const options = (await resolveConfig(DEFAULT_DATA)) ?? {};
  await writeFile(file, await format(source, { ...options, parser: 'typescript' }));
}

async function build(dir: string, webDir: string, dataFile: string): Promise<boolean> {
  const scene = readSceneFile(await readFile(path.join(dir, 'scene.json'), 'utf8'));
  const files = await Promise.all(
    [0, 1, 2].map(async (state) =>
      (await readFile(path.join(dir, `layer-${String(state)}.png`))).toString('base64'),
    ),
  );

  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto('about:blank');
    await page.addScriptTag({ content: PAGE_SCRIPT });
    const layers = await page.evaluate<Layer[]>(`spotLoad(${JSON.stringify(files)})`);
    const pixels = layers.map((layer, state) => {
      if (layer.width !== SPOT_ART.layerSize || layer.height !== SPOT_ART.layerSize) {
        throw new Error(
          `layer-${String(state)}.png is ${String(layer.width)}×${String(layer.height)}, not ${String(SPOT_ART.layerSize)} square`,
        );
      }
      return new Uint8Array(Buffer.from(layer.data, 'base64'));
    });

    const report: string[] = [];
    const regions: SpotRegion[] = scene.regions.map((entry, index) => {
      const places: Partial<Record<SpotPair, SpotBox>> = {};
      for (const pair of SPOT_PAIRS) {
        const [from, to] = PAIR_LAYERS[pair];
        const result = analysePair(
          regionTile(pixels[from] ?? new Uint8Array(), index),
          regionTile(pixels[to] ?? new Uint8Array(), index),
        );
        if (result.ok) places[pair] = toMille(result.box, index);
        else
          report.push(
            `region ${String(index)} (${entry.thing}) ${pair}: ${SPOT_FAILURE_TEXT[result.reason]}`,
          );
      }
      return { ...entry, places: places as Record<SpotPair, SpotBox> };
    });
    if (report.length > 0) {
      console.error(`scene ${scene.id}: ${String(report.length)} pair(s) failed`);
      for (const line of report) console.error(`  ${line}`);
      return false;
    }

    const built: SpotScene = {
      id: scene.id,
      title: scene.title,
      image: spotImagePath(scene.id),
      regions,
    };
    const problems = validateSpotScenes([built]);
    if (problems.length > 0) {
      for (const line of problems) console.error(`  ${line}`);
      return false;
    }

    const atlas = Buffer.from(
      await page.evaluate<string>(`spotEncode(${String(SPOT_ART.atlasQuality)})`),
      'base64',
    );
    if (atlas.length >= SPOT_ART.atlasMaxBytes) {
      console.error(
        `scene ${scene.id}: the atlas is ${String(atlas.length)} bytes, over ${String(SPOT_ART.atlasMaxBytes)}`,
      );
      return false;
    }
    await mkdir(webDir, { recursive: true });
    await writeFile(path.join(webDir, `${scene.id}.webp`), atlas);
    const kept = (await loadScenes(dataFile)).filter((other) => other.id !== scene.id);
    await writeManifest(dataFile, [...kept, built]);
    console.log(
      `scene ${scene.id}: ${String(atlas.length)} bytes, ${String(regions.length)} regions`,
    );
    return true;
  } finally {
    await browser.close();
  }
}

function main(): Promise<void> {
  const args = process.argv.slice(2);
  const option = (name: string, fallback: string): string => {
    const at = args.indexOf(name);
    return at >= 0 ? path.resolve(args[at + 1] ?? fallback) : fallback;
  };
  const dir = args.find(
    (arg, at) => !arg.startsWith('--') && !(args[at - 1] ?? '').startsWith('--'),
  );
  if (dir === undefined) {
    console.error(
      'usage: node packages/engine/art/spot-build.ts <scene-dir> [--web <dir>] [--data <file>]',
    );
    process.exitCode = 2;
    return Promise.resolve();
  }
  return build(
    path.resolve(dir),
    option('--web', DEFAULT_WEB),
    option('--data', DEFAULT_DATA),
  ).then((ok) => {
    if (!ok) process.exitCode = 1;
  });
}

await main();
