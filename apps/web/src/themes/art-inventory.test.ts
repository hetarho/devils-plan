import { describe, expect, it } from 'vitest';
import { imageSize, validateArtInventory, type ArtEntry, type ArtUse } from './art-inventory';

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

  it('counts fixes without failing their art limits, but requires a follow-up task', () => {
    const { e, use } = sample();
    use.verdict = 'fix';
    use.source.width = 1;
    use.task = 'T447';
    expect(check([e])).toEqual({ errors: [], fixes: 1 });
    use.task = 'T446';
    expect(check([e]).errors.join()).toContain('fix needs a task');
  });
});
