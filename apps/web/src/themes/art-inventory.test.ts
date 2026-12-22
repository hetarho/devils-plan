/// <reference types="node" />
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { SPOT_LAYER_SCENES } from '@archive/engine';
import { describe, expect, it } from 'vitest';
import {
  atlasFrames,
  ART_LIMITS,
  imageSize,
  kitNames,
  validateArtInventory,
  type ArtEntry,
  type ArtUse,
} from './art-inventory';

describe('imageSize', () => {
  it('reads PNG dimensions', () => {
    const b = Buffer.alloc(24);
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(b);
    b.write('IHDR', 12);
    b.writeUInt32BE(320, 16);
    b.writeUInt32BE(200, 20);
    expect(imageSize(b)).toEqual({ width: 320, height: 200 });
  });

  it('reads all three WebP headers', () => {
    const webp = (chunk: string) => {
      const b = Buffer.alloc(30);
      b.write('RIFF', 0);
      b.write('WEBP', 8);
      b.write(chunk, 12);
      return b;
    };
    const extended = webp('VP8X');
    extended.writeUIntLE(319, 24, 3);
    extended.writeUIntLE(199, 27, 3);
    const lossless = webp('VP8L');
    lossless[20] = 0x2f;
    lossless.writeUInt32LE(319 | (199 << 14), 21);
    const lossy = webp('VP8 ');
    Buffer.from([0x9d, 0x01, 0x2a]).copy(lossy, 23);
    lossy.writeUInt16LE(320, 26);
    lossy.writeUInt16LE(200, 28);
    for (const b of [extended, lossless, lossy]) {
      expect(imageSize(b)).toEqual({ width: 320, height: 200 });
    }
    // The extended header stores 24-bit sizes, so the third byte must count.
    extended.writeUIntLE(69_999, 24, 3);
    expect(imageSize(extended)).toEqual({ width: 70_000, height: 200 });
  });

  it('reads JPEG dimensions after another segment', () => {
    const b = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 7, 8, 0, 200, 1, 64]);
    expect(imageSize(b)).toEqual({ width: 320, height: 200 });
  });

  it('reads the largest picture of an icon file and the box of an SVG', () => {
    const ico = Buffer.alloc(38);
    ico.writeUInt16LE(1, 2);
    ico.writeUInt16LE(2, 4);
    ico.set([16, 16], 6);
    ico.set([48, 48], 22);
    expect(imageSize(ico)).toEqual({ width: 48, height: 48 });
    const boxed = '<?xml version="1.0"?><svg viewBox="0 0 32 20"></svg>';
    expect(imageSize(Buffer.from(boxed))).toEqual({ width: 32, height: 20 });
    const sized = '<svg width="24px" height="12"></svg>';
    expect(imageSize(Buffer.from(sized))).toEqual({ width: 24, height: 12 });
    expect(() => imageSize(Buffer.from('<svg></svg>'))).toThrow();
  });

  it('rejects unknown and truncated headers', () => {
    expect(() => imageSize(Buffer.from('not an image'))).toThrow();
    expect(() => imageSize(Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 7]))).toThrow();
  });
});

describe('inventory validation', () => {
  const sample = (): { e: ArtEntry; use: ArtUse } => {
    const use: ArtUse = {
      location: '.picture',
      kind: 'whole',
      source: { width: 120, height: 120 },
      largest: { width: 40, height: 40 },
      smallest: { width: 24, height: 24 },
      informative: true,
      growing: false,
      verdict: 'ok',
    };
    return { e: { file: 'picture.png', uses: [use] }, use };
  };
  const files = new Map([['picture.png', { width: 120, height: 120 }]]);
  const check = (entries: ArtEntry[], actual = files, kits = new Set<string>()) =>
    validateArtInventory(entries, actual, kits);

  it('detects unlisted and missing files', () => {
    expect(check([]).errors).toContain('picture.png: unlisted file');
    expect(check([sample().e], new Map()).errors).toContain('picture.png: missing file');
  });

  it('enforces source pixels and informative size', () => {
    const { e, use } = sample();
    use.source.width = 119;
    expect(check([e]).errors.join()).toContain('insufficient pixels');
    use.smallest.width = 19;
    expect(check([e]).errors.join()).toContain('informative picture too small');
  });

  it('requires a known kit for a growing surface and a large enough corner', () => {
    const { e, use } = sample();
    use.growing = true;
    use.corner = { size: 11, surface: 'panel' };
    expect(check([e]).errors.join()).toContain('no kit');
    expect(check([e]).errors.join()).toContain('corner too small');
    use.kit = 'panel';
    use.corner.size = 12;
    expect(check([e], files, new Set(['panel'])).errors).toEqual([]);
  });

  it('fails an unresolved fix unless that use is explicitly parked', () => {
    const { e, use } = sample();
    use.verdict = 'fix';
    use.source.width = 1;
    expect(check([e]).errors).toEqual(['picture.png: .picture: unresolved fix']);
    use.parked = '0123abcd';
    expect(check([e]).errors).toEqual(['picture.png: .picture: unresolved fix']);
    expect(validateArtInventory([e], files, new Set(), new Map(), new Set([use])).errors).toEqual(
      [],
    );
  });

  it('fails a source larger than the file, but not the pixels of a vector', () => {
    const { e, use } = sample();
    use.source.width = 121;
    expect(check([e]).errors.join()).toContain('source exceeds file');
    e.file = 'picture.svg';
    use.source = { width: 1, height: 1 };
    expect(check([e], new Map([['picture.svg', { width: 1, height: 1 }]])).errors).toEqual([]);
  });

  it('fails a duplicate entry, an incomplete use and an entry with no use or reason', () => {
    const { e, use } = sample();
    expect(check([e, e]).errors).toContain('picture.png: duplicate entry');
    for (const key of ['source', 'largest', 'smallest', 'informative', 'growing', 'verdict']) {
      const broken: ArtUse = { ...use, [key]: undefined };
      expect(check([{ ...e, uses: [broken] }]).errors.join()).toContain('incomplete use');
    }
    expect(check([{ ...e, uses: [] }]).errors.join()).toContain('no use and no reason');
    expect(check([{ ...e, uses: [], unused: ['drawn nowhere'] }]).errors).toEqual([]);
  });

  it('accounts for every atlas frame as drawn or unused', () => {
    const { e, use } = sample();
    const frames = atlasFrames({ cell: 120, frames: ['coin', 'spare'] });
    const atlases = new Map([['picture.png', frames]]);
    const run = () => validateArtInventory([e], files, new Set(), atlases).errors.join();
    use.frame = 'coin';
    expect(run()).toContain('unlisted frame spare:1');
    e.unused = ['spare:1'];
    expect(run()).toBe('');
    e.unused = ['spare:1', 'coin'];
    expect(run()).toContain('frame coin is drawn and unused');
    e.unused = ['spare:1', 'gone'];
    expect(run()).toContain('unknown unused frame gone');
    e.unused = ['spare:1'];
    use.frame = 'gone';
    expect(run()).toContain('atlas use names no known frame');
    delete use.frame;
    expect(run()).toContain('atlas use names no known frame');
    use.frame = 'coin';
    expect(check([e]).errors.join()).toContain('without an atlas manifest');
    frames.set('coin', { width: 119, height: 120 });
    expect(run()).toContain('source exceeds file');
    expect(() => atlasFrames({ cell: 8, frames: ['a', 'a'] })).toThrow();
    expect(() => atlasFrames({ frames: ['a'] })).toThrow();
  });

  it('takes a kit only from a manifest entry with its built file', () => {
    const built = new Map([['assets/ui/card.webp', { width: 96, height: 96 }]]);
    expect(kitNames({ card: {}, slip: {} }, built)).toEqual({
      kits: new Set(['card']),
      errors: ['kit slip: missing file assets/ui/slip.webp'],
    });
    expect(() => kitNames([], built)).toThrow();
    expect(() => kitNames({ card: 1 }, built)).toThrow();
  });
});

describe('the committed inventory', () => {
  const root = new URL('../../public/', import.meta.url);
  const read = (url: URL) => JSON.parse(readFileSync(url, 'utf8')) as unknown;
  const paths = readdirSync(root, { recursive: true, encoding: 'utf8' });
  const images = paths.filter((path) => /\.(png|jpe?g|webp|gif|avif|svg|ico|bmp)$/i.test(path));
  // Each parked picture has an inbox record and a bound on the number of known affected uses.
  const parkedPictures = new Map([
    ['assets/spot/layers/camping.webp', { inbox: '6d39357c', uses: 49 }], // T238 redraws the scene.
    ['assets/fx/fx-atlas.webp', { inbox: 'f0de7b76', uses: 4 }], // Canvas draws from 512px cells.
    ['assets/flags/qa.png', { inbox: 'da8e6dfd', uses: 1 }], // Short flag in the five-column puzzle.
    ['favicon.ico', { inbox: '6b1ac0f0', uses: 1 }],
    ['apple-touch-icon.png', { inbox: '6b1ac0f0', uses: 1 }],
    ['assets/icons/icon-192.png', { inbox: '6b1ac0f0', uses: 1 }],
    ['assets/icons/icon-512.png', { inbox: '6b1ac0f0', uses: 1 }],
    ['assets/icons/maskable-512.png', { inbox: '6b1ac0f0', uses: 1 }],
    ['assets/share/og.jpg', { inbox: '6b1ac0f0', uses: 1 }],
  ]);
  const obsoleteSpotArt = new Set([
    'assets/spot/camping.webp',
    ...['coast', 'garden', 'kitchen', 'studio', 'travel'].map(
      (scene) => `assets/matches/spot-${scene}.webp`,
    ),
  ]);

  it('lists every public image and atlas frame and holds the art limits', () => {
    const files = new Map(
      images.map((path) => [path, imageSize(readFileSync(new URL(path, root)))] as const),
    );
    const atlases = new Map<string, Map<string, { width: number; height: number }>>();
    // Atlases cut in equal cells name their frames in a manifest beside the picture.
    for (const path of paths.filter((p) => p.endsWith('.json'))) {
      const manifest = read(new URL(path, root));
      if (!(typeof manifest === 'object' && manifest && 'frames' in manifest)) continue;
      const base = path.slice(0, -'.json'.length);
      const [image, ...others] = images.filter((p) => p.replace(/\.[^.]+$/, '') === base);
      if (!image || others.length) throw new Error(`${path}: needs exactly one picture`);
      atlases.set(image, atlasFrames(manifest));
    }
    // A layered Spot the Difference scene names its boxes in the engine's scene data.
    for (const scene of SPOT_LAYER_SCENES) {
      const box = ([, , width, height]: readonly number[]) => ({
        width: width ?? 0,
        height: height ?? 0,
      });
      atlases.set(
        scene.image.slice(1),
        new Map([
          ['background', box(scene.background)],
          ...scene.things.flatMap((thing) =>
            thing.states.map(
              (state, i) => [`${thing.thing}:${String(i + 1)}`, box(state.frame)] as const,
            ),
          ),
        ]),
      );
    }
    const manifest = new URL('assets/ui/ui-kits.json', root);
    const { kits, errors: kitErrors } = kitNames(existsSync(manifest) ? read(manifest) : {}, files);
    const inventory = read(new URL('../../art/inventory.json', import.meta.url)) as ArtEntry[];
    const parkedFixes = new Set<ArtUse>();
    for (const entry of inventory) {
      const parked = parkedPictures.get(entry.file);
      if (!parked) continue;
      const uses = entry.uses.filter((use) => use.verdict === 'fix' && use.parked === parked.inbox);
      if (uses.length <= parked.uses) uses.forEach((use) => parkedFixes.add(use));
    }
    const { errors } = validateArtInventory(inventory, files, kits, atlases, parkedFixes);
    expect([...kitErrors, ...errors]).toEqual([]);
  });

  it('accounts for whole unused files only from the old Spot the Difference art', () => {
    const inventory = read(new URL('../../art/inventory.json', import.meta.url)) as ArtEntry[];
    const unused = inventory
      .filter((entry) => entry.file.startsWith('assets/') && entry.uses.length === 0)
      .map((entry) => entry.file);
    expect(unused.filter((file) => !obsoleteSpotArt.has(file))).toEqual([]);
  });
});

describe('the committed UI kits', () => {
  const root = new URL('../../public/', import.meta.url);
  interface Ornament {
    name: string;
    file: string;
    width: number;
    height: number;
  }
  interface Kit {
    file: string;
    scale: number;
    slice: number;
    corner: number;
    inset: Record<string, number>;
    edge: 'round' | 'stretch';
    surface: 'panel' | 'control';
    family: string;
    ornaments: Ornament[];
  }
  const manifest = JSON.parse(
    readFileSync(new URL('assets/ui/ui-kits.json', root), 'utf8'),
  ) as Record<string, Kit>;

  it('retains a middle and provides three image pixels per CSS pixel of every corner', () => {
    expect(Object.keys(manifest)).toEqual(
      expect.arrayContaining([
        'paper-card',
        'paper-slip',
        'walnut-plate',
        'walnut-plate-lit',
        'brass-counter',
        'ribbon',
      ]),
    );
    for (const [name, kit] of Object.entries(manifest)) {
      expect(kit.file).toBe(`assets/ui/${name}.webp`);
      expect(['round', 'stretch']).toContain(kit.edge);
      expect(kit.scale).toBe(ART_LIMITS.smallPixelsPerCss);
      expect(Number.isInteger(kit.corner)).toBe(true);
      expect(['panel', 'control']).toContain(kit.surface);
      expect(kit.corner).toBeGreaterThanOrEqual(
        kit.surface === 'panel' ? ART_LIMITS.panelCornerMinCss : ART_LIMITS.controlCornerMinCss,
      );
      expect(kit.slice).toBe(kit.corner * kit.scale);
      const { width, height } = imageSize(readFileSync(new URL(kit.file, root)));
      expect(Math.min(width, height)).toBeGreaterThan(2 * kit.slice);
    }
    expect(manifest['paper-slip']?.edge).toBe('round');
  });

  it('keeps the slices and corners aligned across states of every family', () => {
    expect(manifest['walnut-plate-lit']?.family).toBe('walnut-plate');
    for (const kit of Object.values(manifest)) {
      const base = manifest[kit.family];
      expect(base).toBeDefined();
      expect(kit.slice).toBe(base?.slice);
      expect(kit.corner).toBe(base?.corner);
      expect(kit.inset).toEqual(base?.inset);
    }
  });

  it('ships ornaments as separate pictures at a fixed CSS size and triple resolution', () => {
    const names = new Set<string>();
    for (const kit of Object.values(manifest)) {
      for (const ornament of kit.ornaments) {
        expect(names.has(ornament.name)).toBe(false);
        names.add(ornament.name);
        expect(ornament.file).toBe(`assets/ui/orn-${ornament.name}.webp`);
        expect(Number.isInteger(ornament.width) && Number.isInteger(ornament.height)).toBe(true);
        expect(Math.min(ornament.width, ornament.height)).toBeGreaterThan(0);
        expect(imageSize(readFileSync(new URL(ornament.file, root)))).toEqual({
          width: ornament.width * kit.scale,
          height: ornament.height * kit.scale,
        });
      }
    }
    expect([...names]).toEqual(
      expect.arrayContaining(['green-bow', 'wax-seal', 'brass-rivet', 'crest']),
    );
  });
});
