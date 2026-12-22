/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { imageSize } from '../themes/art-inventory.ts';

describe('entry mark', () => {
  it('ships a 512px square WebP with alpha within the byte budget', () => {
    const asset = new URL('../../public/assets/design/entry-mark.webp', import.meta.url);
    const bytes = readFileSync(asset);

    expect(bytes.length).toBeLessThanOrEqual(70_000);
    expect(bytes.toString('ascii', 8, 16)).toBe('WEBPVP8X');
    // In the extended WebP header, bit 4 of the feature flags signals alpha.
    expect(bytes.readUInt8(20) & 0x10).toBe(0x10);
    expect(imageSize(bytes)).toEqual({ width: 512, height: 512 });
  });

  it('puts the decorative image before the heading with no image-free fallback', () => {
    const entry = readFileSync(new URL('./Entry.tsx', import.meta.url), 'utf8');
    const sharedImage = readFileSync(new URL('../themes/ThemeImage.tsx', import.meta.url), 'utf8');
    const pictureBeforeHeading =
      /<div className="frame panel form-panel">\s*<ThemeImage\s+([^>]+)\/>\s*<h1 id="identity-heading"/;
    const props = pictureBeforeHeading.exec(entry)?.[1];

    expect(entry).toContain("import { ThemeImage } from '../themes/ThemeImage.tsx'");
    expect(entry).toContain("import './entry.css'");
    expect(props).toContain('className="entry-mark"');
    expect(props).toContain('src="/assets/design/entry-mark.webp"');
    expect(props).toContain('alt=""');
    expect(props).toContain('width={512}');
    expect(props).toContain('height={512}');
    expect(props).not.toMatch(/fallback\s*=/);
    expect(sharedImage).toContain('fallback = null');
    expect(sharedImage).toContain('return illustrated ? <img {...props} /> : fallback');
  });

  it('scales only the mark with viewport height and hides it below 560px', () => {
    const css = readFileSync(new URL('./entry.css', import.meta.url), 'utf8').trim();
    const rules =
      /^\.entry-mark\s*\{([^{}]+)\}\s*@media\s*\(height < 560px\)\s*\{\s*\.entry-mark\s*\{([^{}]+)\}\s*\}$/;
    const match = rules.exec(css);

    expect(match?.[1]).toMatch(/width:\s*clamp\(72px,\s*\d+vh,\s*128px\);/);
    expect(match?.[1]).toContain('display: block;');
    expect(match?.[1]).toContain('height: auto;');
    expect(match?.[2]?.trim()).toBe('display: none;');
  });
});
