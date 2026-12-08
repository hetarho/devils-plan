// Runs the art tool end to end on a synthetic scene drawn here: flat grey layers with one rectangle per region.
// It decodes and encodes in Chromium, so it needs the browser @playwright/test installs.
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { deflateSync, crc32 } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  SPOT_ART,
  spotRegionRect,
  validateSpotScenes,
  type SpotScene,
} from '../../src/games/shared/spot-art.ts';

const SIZE = SPOT_ART.layerSize;
const COUNT = SPOT_ART.grid ** 2;
const TOOL = path.resolve(import.meta.dirname, '../../art/spot-build.ts');

function chunk(type: string, body: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length, 0);
  head.write(type, 4, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])), 0);
  return Buffer.concat([head, body, crc]);
}

/** An RGB PNG of `SIZE` pixels square from `paint(x, y)`, each pixel `[r, g, b]`. */
function png(paint: (x: number, y: number) => readonly [number, number, number]): Buffer {
  const rows = Buffer.alloc(SIZE * (SIZE * 3 + 1));
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const [r, g, b] = paint(x, y);
      rows.set([r, g, b], y * (SIZE * 3 + 1) + 1 + x * 3);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(SIZE, 0);
  header.writeUInt32BE(SIZE, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** State 0 is bare; state 1 draws a red block in each region, state 2 the same block green (or red when `same`). */
function layer(state: number, same: readonly number[] = []) {
  return png((x, y) => {
    const index =
      Math.floor(y / SPOT_ART.regionSize) * SPOT_ART.grid + Math.floor(x / SPOT_ART.regionSize);
    const { x: rx, y: ry } = spotRegionRect(index);
    const inside = x >= rx + 100 && x < rx + 140 && y >= ry + 90 && y < ry + 140;
    if (state === 0 || !inside) return [200, 200, 200];
    return state === 2 && !same.includes(index) ? [30, 160, 60] : [220, 30, 30];
  });
}

async function draw(dir: string, same: readonly number[] = []) {
  await mkdir(dir, { recursive: true });
  for (const state of [0, 1, 2]) {
    await writeFile(path.join(dir, `layer-${String(state)}.png`), layer(state, same));
  }
  const regions = Array.from({ length: COUNT }, (_, index) => ({
    thing: `물건 ${String(index)}`,
    kind: 'colour',
  }));
  await writeFile(
    path.join(dir, 'scene.json'),
    JSON.stringify({ id: 'test-yard', title: '시험 마당', regions }),
  );
}

function run(dir: string, web: string, data: string) {
  return spawnSync(process.execPath, [TOOL, dir, '--web', web, '--data', data], {
    encoding: 'utf8',
    timeout: 90_000,
  });
}

describe('spot build tool', () => {
  it('packs a sound scene into an atlas and a manifest entry, and reports failing pairs', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'spot-build-'));
    const data = path.join(root, 'data.ts');
    const web = path.join(root, 'web');

    await draw(path.join(root, 'bad'), [4]);
    const failed = run(path.join(root, 'bad'), web, data);
    expect(failed.status).toBe(1);
    expect(failed.stderr).toContain('region 4 (물건 4) 1-2: no difference');
    await expect(readFile(data, 'utf8')).rejects.toThrow();

    await draw(path.join(root, 'good'));
    const built = run(path.join(root, 'good'), web, data);
    expect(built.stderr).toBe('');
    expect(built.status).toBe(0);

    const atlas = await readFile(path.join(web, 'test-yard.webp'));
    expect(atlas.subarray(8, 12).toString('latin1')).toBe('WEBP');
    expect(atlas.length).toBeLessThan(SPOT_ART.atlasMaxBytes);

    const text = await readFile(data, 'utf8');
    const loaded = (await import(/* @vite-ignore */ pathToFileURL(data).href)) as {
      SPOT_SCENES: readonly SpotScene[];
    };
    const scene = loaded.SPOT_SCENES[0];
    expect(loaded.SPOT_SCENES).toHaveLength(1);
    expect(scene).toMatchObject({
      id: 'test-yard',
      title: '시험 마당',
      image: '/assets/spot/test-yard.webp',
    });
    expect(validateSpotScenes(scene ? [scene] : [])).toEqual([]);
    // Region 0: the block spans pixels 100–140 × 90–140 → 78–109 × 70–109 per mille.
    expect(scene?.regions[0]?.places['0-1']).toEqual([78, 70, 32, 40]);
    expect(scene?.regions[0]?.places['1-2']).toEqual([78, 70, 32, 40]);

    const again = run(path.join(root, 'good'), web, data);
    expect(again.status).toBe(0);
    expect(((await readFile(data, 'utf8')).match(/test-yard/g) ?? []).length).toBe(
      (text.match(/test-yard/g) ?? []).length,
    );
  }, 180_000);
});
