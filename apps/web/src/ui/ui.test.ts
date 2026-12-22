/// <reference types="node" />
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { atlasPosition, FX } from './effects.ts';
import { center, gap, travelFrames } from './motion.ts';

// The pure parts of the ported motion and effects, and the contract of the ported styles (T163).

// Vitest does not hand out stylesheet text through `?raw`, so the sheets are read from disk.
const stylesDir = fileURLToPath(new URL('../styles/', import.meta.url));
const styles = Object.fromEntries(
  readdirSync(stylesDir)
    .filter((name) => name.endsWith('.css'))
    .map((name) => [name, readFileSync(join(stylesDir, name), 'utf8')]),
);
const publicFiles = Object.keys(import.meta.glob('../../public/**/*', { query: '?url' })).map(
  (path) => path.replace('../../public', ''),
);

describe('motion geometry', () => {
  it('measures the gap between box centres', () => {
    const from = { left: 100, top: 40, width: 20, height: 20 };
    const to = { left: 10, top: 10, width: 40, height: 40 };
    expect(center(from)).toEqual({ x: 110, y: 50 });
    expect(gap(from, to)).toEqual({ x: 80, y: 20 });
  });

  it('lifts a travelling piece, carries it along the path and sets it down', () => {
    const path = [
      { x: 90, y: 0 },
      { x: 40, y: 30 },
    ];
    const frames = travelFrames(path);
    expect(frames.duration).toBe(130 + 170 * 2);
    expect(frames.x).toEqual([90, 90, 40, 0, 0]);
    expect(frames.y).toEqual([0, 0, 30, 0, 0]);
    expect(frames.scale).toEqual([1, 1.16, 1.16, 1.16, 1]);
    expect(frames.times).toHaveLength(frames.x.length);
    expect(frames.times[0]).toBe(0);
    expect(frames.times.at(-1)).toBe(1);
    expect([...frames.times].sort((a, b) => a - b)).toEqual(frames.times);
    expect(frames.ease).toHaveLength(frames.x.length - 1);
  });

  it('refuses a travel without a path', () => {
    expect(() => travelFrames([])).toThrow();
  });
});

describe('effects atlas', () => {
  it('cuts frames from the 4×4 atlas as the legacy sprites do', () => {
    expect(atlasPosition(FX.sparkle)).toBe('0% 0%');
    const [column, row] = atlasPosition(FX.coin).split(' ').map(parseFloat);
    expect(column).toBeCloseTo(100 / 3);
    expect(row).toBeCloseTo(100 / 3);
    expect(atlasPosition(FX.burst)).toBe('100% 100%');
  });
});

describe('ported styles', () => {
  const sources = styles;

  it('loads the design system, the legacy sheets and the sheet rules after Tailwind without its preflight', () => {
    const index = sources['index.css'] ?? '';
    for (const name of ['design-system', 'style', 'modes', 'effects', 'sheet']) {
      expect(index).toContain(`@import './${name}.css'`);
    }
    expect(index).toContain('tailwindcss/utilities.css');
    expect(index).not.toMatch(/tailwindcss\/preflight|@import 'tailwindcss'/);
  });

  it('keeps the design-system class names and variables the legacy pages use', () => {
    const system = sources['design-system.css'] ?? '';
    for (const token of [
      '.frame',
      '.panel',
      '.primary',
      '.secondary',
      '.muted-button',
      '--frame-slice',
      '--charcoal-texture',
    ]) {
      expect(system).toContain(token);
    }
    expect(sources['effects.css']).toContain('.fx-banner');
    expect(sources['sheet.css']).toContain('.sheet-body');
  });

  it('points every image at a file the app serves', () => {
    const urls = Object.values(sources).flatMap((text) =>
      [...text.matchAll(/url\("(\/[^"]+)"\)/g)].map((match) => match[1] ?? ''),
    );
    expect(urls.length).toBeGreaterThan(2);
    for (const url of urls) expect(publicFiles).toContain(url);
    expect(publicFiles).toContain('/assets/fx/fx-atlas.webp');
  });

  it('rings every winner and marks my own row of the final standings without changing a box', async () => {
    const effects = (sources['effects.css'] ?? '').replace(/\/\*[\s\S]*?\*\//g, '');
    const rules = new Map(
      [...effects.matchAll(/^(#standings[^{\n]*) \{([^}]*)\}/gm)].map((match) => [
        match[1] ?? '',
        (match[2] ?? '').trim(),
      ]),
    );
    const winner = rules.get('#standings li[data-rank="1"]') ?? '';
    // No #game, table or image setting in the selector: the sheet is drawn outside #game.
    const mine = rules.get('#standings#standings > [data-me]') ?? '';
    const both = rules.get('#standings#standings > [data-me][data-rank="1"]') ?? '';
    const ring = 'inset 0 0 0 1px #f0ce9d, 0 0 20px #e9b56c55';
    const bar = 'inset 4px 0 var(--ink-amber)';
    expect(winner).toBe(`box-shadow: ${ring};`);
    expect(mine).toContain(`box-shadow: ${bar};`);
    // The tint lies over the row's own surface, so an illustrated theme keeps its cloth (DESIGN-14).
    expect(mine).toMatch(/background-image: linear-gradient\(.*\), var\(--surface-quiet\);/);
    expect(both).toBe(`box-shadow: ${bar}, ${ring};`);
    for (const body of [winner, mine, both]) {
      const properties = [...body.matchAll(/(?:^|;)\s*([\w-]+):/g)].map((match) => match[1]);
      expect(['background-image', 'box-shadow']).toEqual(expect.arrayContaining(properties));
      expect(body).not.toContain('url(');
    }
    for (const text of Object.values(sources))
      expect(text).not.toContain('#standings li:first-child');
    const results = (await import('../results/Results.tsx?raw')).default;
    expect(results).toContain('data-rank={row.rank}');
  });

  it('starts every standings row at once for viewers who asked for less motion', () => {
    const effects = sources['effects.css'] ?? '';
    const reduced = effects.slice(effects.indexOf('@media (prefers-reduced-motion: reduce)'));
    expect(reduced).toContain(
      '#standings li, .tour-standings li, .tour-ranking li { animation-delay: 0s !important; }',
    );
  });

  it('removes the sheet rise for viewers who asked for less motion', async () => {
    const source = (await import('./Sheet.tsx?raw')).default;
    expect(source).toContain('useReducedMotion');
    expect(source).toContain('initial={calm ? false');
  });
});
