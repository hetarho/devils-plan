/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import indexHtml from '../index.html?raw';
import manifestText from '../public/site.webmanifest?raw';

// The shell serves the site's install metadata, icons and display font from apps/web/public and
// registers no service worker (ARCH-10, DESIGN-1, DESIGN-10).

const publicFiles = Object.keys(import.meta.glob('../public/**/*', { query: '?url' })).map((path) =>
  path.replace('../public', ''),
);
const sources = import.meta.glob<string>(['./**/*.{ts,tsx}', '!./**/*.test.ts'], {
  query: '?raw',
  import: 'default',
  eager: true,
});

describe('web shell assets', () => {
  it('serves the manifest, its icons, the head icons and the Hahmlet font', () => {
    const manifest = JSON.parse(manifestText) as { display: string; icons: { src: string }[] };
    expect(manifest.display).toBe('browser');
    const linked = [...indexHtml.matchAll(/(?:href|src)="(\/[^"]+)"/g)]
      .map((match) => match[1])
      .filter((path) => path !== undefined && !path.startsWith('/src/'));
    for (const path of [...manifest.icons.map((icon) => icon.src), ...linked]) {
      expect(publicFiles).toContain(path);
    }

    const fontSheet = '/assets/design/hahmlet-display.css';
    expect(linked).toContain(fontSheet);
    const sheet = new URL(`../public${fontSheet}`, import.meta.url);
    const css = readFileSync(sheet, 'utf8');
    const font = /url\(["']?([^"')]+\.woff2)["']?\)/.exec(css)?.[1];
    if (!font) throw new Error('Expected a local Hahmlet WOFF2 URL');
    expect(readFileSync(new URL(font, sheet)).toString('ascii', 0, 4)).toBe('wOF2');
    expect(publicFiles).toContain('/assets/design/Hahmlet-OFL.txt');
  });

  it('registers no service worker', () => {
    expect(Object.keys(sources).length).toBeGreaterThan(3);
    expect(indexHtml).not.toMatch(/serviceWorker/);
    for (const source of Object.values(sources)) expect(source).not.toMatch(/serviceWorker/);
  });
});
