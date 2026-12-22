import { describe, expect, it } from 'vitest';
import { imageSize } from './art-inventory';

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
