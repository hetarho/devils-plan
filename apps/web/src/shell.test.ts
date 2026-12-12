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
  const linked = [...indexHtml.matchAll(/(?:href|src)="(\/[^"]+)"/g)]
    .map((match) => match[1])
    .filter((path) => path !== undefined && !path.startsWith('/src/'));

  it('serves the manifest, its icons and the head icons', () => {
    const manifest = JSON.parse(manifestText) as { display: string; icons: { src: string }[] };
    expect(manifest.display).toBe('browser');
    for (const path of [...manifest.icons.map((icon) => icon.src), ...linked]) {
      expect(publicFiles).toContain(path);
    }
  });

  it('imports the public Hahmlet face through the entry stylesheet without a separate link', () => {
    const fontSheet = '/assets/design/hahmlet-display.css';
    const font = '/assets/design/hahmlet-display.woff2';
    const entryCss = readFileSync(new URL('./styles/index.css', import.meta.url), 'utf8');
    expect(sources['./main.tsx']).toContain('./styles/index.css');
    expect(entryCss).toContain(`@import '../../public${fontSheet}'`);
    expect(linked).not.toContain(fontSheet);
    expect(linked).not.toContain(font);
    expect(publicFiles).toContain(fontSheet);
    const css = readFileSync(new URL(`../public${fontSheet}`, import.meta.url), 'utf8');
    expect(css).toContain(`url("${font}")`);
    const bytes = readFileSync(new URL(`../public${font}`, import.meta.url));
    expect(bytes.toString('ascii', 0, 4)).toBe('wOF2');
    expect(publicFiles).toContain('/assets/design/Hahmlet-OFL.txt');
  });

  it('registers no service worker', () => {
    expect(Object.keys(sources).length).toBeGreaterThan(3);
    expect(indexHtml).not.toMatch(/serviceWorker/);
    for (const source of Object.values(sources)) expect(source).not.toMatch(/serviceWorker/);
  });
});
