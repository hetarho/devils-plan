// Runs the layered art tool end to end on a synthetic scene drawn here: a plain background and a few coloured shapes,
// two of them overlapping. It decodes and encodes in Chromium, so it needs the browser @playwright/test installs.
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { deflateSync, crc32 } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  SPOT_LAYERS,
  validateSpotLayerScenes,
  type SpotLayerScene,
} from '../../src/games/shared/spot-layers.ts';

const SIZE = SPOT_LAYERS.size;
const TOOL = path.resolve(import.meta.dirname, '../../art/spot-layers-build.ts');

type Rgba = readonly [number, number, number, number];

function chunk(type: string, body: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length, 0);
  head.write(type, 4, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])), 0);
  return Buffer.concat([head, body, crc]);
}

/** An RGBA PNG of `width` × `height` from `paint(x, y)`. */
function png(width: number, height: number, paint: (x: number, y: number) => Rgba): Buffer {
  const rows = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) rows.set(paint(x, y), y * (width * 4 + 1) + 1 + x * 4);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const CLEAR: Rgba = [0, 0, 0, 0];
/** A sprite of one flat rectangle `w` × `h` filling its file. */
const block = (w: number, h: number, colour: readonly [number, number, number]) =>
  png(w, h, () => [...colour, 255]);

interface Drawn {
  file: string;
  bytes: Buffer;
  x: number;
  y: number;
}

const sprite = (file: string, bytes: Buffer, x: number, y: number): Drawn => ({
  file,
  bytes,
  x,
  y,
});

/** The flag: a 60 × 60 shape inside a 70 × 70 file, ringed by a 1 px fringe of alpha 6 that is not the thing. */
function flag(patch: boolean, colour: readonly [number, number, number]): Buffer {
  return png(70, 70, (x, y) => {
    const inShape = x >= 5 && x < 65 && y >= 5 && y < 65;
    if (inShape) {
      const orange = patch && x >= 15 && x < 35 && y >= 35 && y < 50;
      return orange ? [240, 120, 20, 255] : [...colour, 255];
    }
    const inRing = x >= 4 && x < 66 && y >= 4 && y < 66;
    return inRing ? [255, 255, 255, 6] : CLEAR;
  });
}

interface Thing {
  thing: string;
  z: number;
  kinds: string[];
  states: Drawn[];
}

async function draw(dir: string, things: readonly Thing[]) {
  await mkdir(dir, { recursive: true });
  await writeFile(
    path.join(dir, 'background.png'),
    png(SIZE, SIZE, () => [200, 200, 200, 255]),
  );
  for (const thing of things) {
    for (const state of thing.states) await writeFile(path.join(dir, state.file), state.bytes);
  }
  await writeFile(
    path.join(dir, 'scene.json'),
    JSON.stringify({
      id: 'test-yard',
      title: '시험 마당',
      things: things.map((thing) => ({
        thing: thing.thing,
        z: thing.z,
        kinds: thing.kinds,
        states: thing.states.map(({ file, x, y }) => ({ file, x, y })),
      })),
    }),
  );
}

const RED = [220, 30, 30] as const;
const GREEN = [30, 160, 60] as const;

/** Two things overlap: 공 (100–200 × 100–200) lies behind 상자 (150–230 × 110–210). */
const GOOD: readonly Thing[] = [
  {
    thing: '공',
    z: 1,
    kinds: ['colour'],
    states: [
      sprite('ball-1.png', block(100, 100, RED), 100, 100),
      sprite('ball-2.png', block(100, 100, GREEN), 100, 100),
    ],
  },
  {
    thing: '상자',
    z: 2,
    kinds: ['thing'],
    states: [
      sprite('box-1.png', block(80, 100, [30, 60, 200]), 150, 110),
      sprite('box-2.png', block(80, 100, [200, 200, 30]), 150, 110),
    ],
  },
  {
    thing: '깃발',
    z: 3,
    kinds: ['detail', 'colour'],
    states: [
      sprite('flag-1.png', flag(false, [250, 220, 40]), 595, 595),
      sprite('flag-2.png', flag(true, [250, 220, 40]), 595, 595),
      sprite('flag-3.png', flag(false, [240, 240, 240]), 595, 595),
    ],
  },
  {
    thing: '돌',
    z: 0,
    kinds: ['colour'],
    states: [
      sprite('stone-1.png', block(100, 100, [120, 100, 90]), 700, 100),
      sprite('stone-2.png', block(100, 100, [60, 160, 150]), 700, 100),
    ],
  },
  {
    thing: '나무',
    z: 4,
    kinds: ['thing'],
    states: [
      // 8 px of its left edge lie over the stone: 8% of the stone's place.
      sprite('tree-1.png', block(50, 100, [20, 110, 40]), 792, 100),
      sprite('tree-2.png', block(50, 100, [110, 70, 20]), 792, 100),
    ],
  },
];

function run(dir: string, web: string, data: string, sheet: string) {
  return spawnSync(process.execPath, [TOOL, dir, '--web', web, '--data', data, '--sheet', sheet], {
    encoding: 'utf8',
    timeout: 90_000,
  });
}

const mille = (px: number) => (px / SIZE) * 1000;
/** A pixel box → whole per mille widened outward, as the manifest keeps it. */
const box = (x: number, y: number, w: number, h: number) => {
  const x0 = Math.floor(mille(x));
  const y0 = Math.floor(mille(y));
  return [x0, y0, Math.ceil(mille(x + w)) - x0, Math.ceil(mille(y + h)) - y0];
};

describe('spot layers build tool', () => {
  it('packs a sound scene into an atlas, a manifest entry and a contact sheet', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'spot-layers-'));
    const data = path.join(root, 'data.ts');
    const web = path.join(root, 'web');
    const sheet = path.join(root, 'sheet.png');

    await draw(path.join(root, 'good'), GOOD);
    const built = run(path.join(root, 'good'), web, data, sheet);
    expect(built.stderr).toBe('');
    expect(built.status).toBe(0);
    // Five things is under the game's 24 to 30: the tool builds it and says so.
    expect(built.stdout).toContain('5 things, the game needs 24 to 30');

    const atlas = await readFile(path.join(web, 'test-yard.webp'));
    expect(atlas.subarray(8, 12).toString('latin1')).toBe('WEBP');
    expect(atlas.length).toBeLessThan(SPOT_LAYERS.atlasMaxBytes);

    const loaded = (await import(/* @vite-ignore */ pathToFileURL(data).href)) as {
      SPOT_LAYER_SCENES: readonly SpotLayerScene[];
    };
    expect(loaded.SPOT_LAYER_SCENES).toHaveLength(1);
    const scene = loaded.SPOT_LAYER_SCENES[0];
    if (scene === undefined) throw new Error('no scene written');
    expect(scene).toMatchObject({
      id: 'test-yard',
      title: '시험 마당',
      image: '/assets/spot/layers/test-yard.webp',
      size: SIZE,
      background: [0, 0, SIZE, SIZE],
    });
    expect(validateSpotLayerScenes([scene], { anyCount: true })).toEqual([]);

    // The atlas is tall enough for every frame, which lie under the background and do not overlap.
    expect(atlas.subarray(12, 16).toString('latin1')).toBe('VP8X');
    const atlasHeight = 1 + atlas.readUIntLE(27, 3);
    expect(1 + atlas.readUIntLE(24, 3)).toBe(SIZE);
    const frames = scene.things.flatMap((thing) => thing.states.map((state) => state.frame));
    for (const [x, y, w, h] of frames) {
      expect(y).toBeGreaterThanOrEqual(SIZE);
      expect(x + w).toBeLessThanOrEqual(SIZE);
      expect(y + h).toBeLessThanOrEqual(atlasHeight);
    }
    frames.forEach(([x, y, w, h], at) => {
      for (const [ox, oy, ow, oh] of frames.slice(at + 1)) {
        expect(x + w <= ox || ox + ow <= x || y + h <= oy || oy + oh <= y).toBe(true);
      }
    });

    const byName = (name: string) => scene.things.find((thing) => thing.thing === name);
    const ball = byName('공');
    const crate = byName('상자');
    const pennant = byName('깃발');
    const stone = byName('돌');
    const tree = byName('나무');

    // A pair with state 0 is the drawn sprite's opaque box; a pair of two states is where they differ.
    expect(ball?.places['0-1']).toEqual(box(100, 100, 100, 100));
    expect(ball?.places['1-2']).toEqual(box(100, 100, 100, 100));
    expect(ball?.kinds).toEqual(['colour']);
    expect(ball?.states.map((state) => state.at)).toEqual([
      [100, 100],
      [100, 100],
    ]);

    // The flag's fringe of alpha 6 is neither in the place nor the trimmed `at` of an opaque pixel's box.
    expect(pennant?.places['0-1']).toEqual(box(600, 600, 60, 60));
    expect(pennant?.places['1-2']).toEqual(box(610, 630, 20, 15));
    expect(pennant?.places['1-3']).toEqual(box(600, 600, 60, 60));
    expect(pennant?.kinds).toEqual(['detail', 'colour']);
    // Trimmed to the pixels with any alpha, the fringe included: 62 × 62 from file offset 4.
    expect(pennant?.states[0]?.at).toEqual([599, 599]);
    expect(pennant?.states[0]?.frame.slice(2)).toEqual([62, 62]);

    // 공 is under 45% cover by 상자; 돌 under 8% by 나무, so it stays open; the front things are open.
    expect(ball?.open).toEqual({ '0-1': false, '0-2': false, '1-2': false });
    expect(stone?.open).toEqual({ '0-1': true, '0-2': true, '1-2': true });
    expect(crate?.open).toEqual({ '0-1': true, '0-2': true, '1-2': true });
    expect(tree?.open).toEqual({ '0-1': true, '0-2': true, '1-2': true });
    expect(pennant?.open).toEqual({
      '0-1': true,
      '0-2': true,
      '0-3': true,
      '1-2': true,
      '1-3': true,
    });
    expect(pennant?.places['2-3' as '0-1']).toBeUndefined();

    const picture = await readFile(sheet);
    expect(picture.subarray(1, 4).toString('latin1')).toBe('PNG');
    expect(picture.readUInt32BE(16)).toBe(SIZE + 20 + 370);
    expect(picture.readUInt32BE(20)).toBe(SIZE);

    // Building the same scene again replaces its entry.
    const again = run(path.join(root, 'good'), web, data, sheet);
    expect(again.status).toBe(0);
    const text = await readFile(data, 'utf8');
    expect(text.match(/test-yard/g)?.length).toBe(2);
  }, 180_000);

  it('exits 1 with a per-thing report for a pair with no place or a place too large', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'spot-layers-bad-'));
    const data = path.join(root, 'data.ts');
    const things: Thing[] = [
      {
        thing: '같은 것',
        z: 1,
        kinds: ['colour'],
        states: [
          sprite('same-1.png', block(60, 60, RED), 100, 100),
          sprite('same-2.png', block(60, 60, RED), 100, 100),
        ],
      },
      {
        thing: '큰 것',
        z: 2,
        kinds: ['thing'],
        // 300 × 300 px is 5.5% of the picture, over SPOT_LAYERS.maxPlace.
        states: [
          sprite('big-1.png', block(300, 300, RED), 500, 500),
          sprite('big-2.png', block(300, 300, GREEN), 500, 500),
        ],
      },
    ];
    await draw(path.join(root, 'bad'), things);
    const failed = run(
      path.join(root, 'bad'),
      path.join(root, 'web'),
      data,
      path.join(root, 'sheet.png'),
    );
    expect(failed.status).toBe(1);
    expect(failed.stderr).toContain('thing 0 (같은 것) 1-2: no difference');
    expect(failed.stderr).toContain(
      'thing 1 (큰 것) 0-1: the place is 5.49% of the picture, over 4.00%',
    );
    expect(failed.stderr).toContain('thing 1 (큰 것) 1-2');
    expect(failed.stderr).not.toContain('thing 0 (같은 것) 0-1');
    await expect(readFile(data, 'utf8')).rejects.toThrow();
    await expect(readFile(path.join(root, 'web', 'test-yard.webp'))).rejects.toThrow();
  }, 180_000);
});
