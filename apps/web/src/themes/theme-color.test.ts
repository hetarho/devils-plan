/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { barColor, defaultTheme, themes } from './catalog.ts';
import { applyTheme, writeBarColor } from './preference.ts';

const html = readFileSync(fileURLToPath(new URL('../../index.html', import.meta.url)), 'utf8');

/** A document that holds only what applying a theme touches. */
function standIn(hasMeta = true) {
  const meta = { setAttribute: vi.fn() };
  const querySelector = vi.fn((selector: string) =>
    hasMeta && selector === 'meta[name="theme-color"]' ? meta : null,
  );
  const documentElement = {
    style: { setProperty: vi.fn(), removeProperty: vi.fn() },
    dataset: {},
    toggleAttribute: vi.fn(),
  };
  const doc = { title: '', documentElement, querySelector };
  return { meta, doc: doc as unknown as Document };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('browser bar colour', () => {
  it.each(themes)('is the colour of the page under the $id theme', (theme) => {
    expect(barColor(theme)).toBe(
      theme.workspace ? theme.workspace.tokens['--workspace-canvas'] : '#12100e',
    );
  });

  it('is written on every theme that is applied', () => {
    const { meta, doc } = standIn();
    vi.stubGlobal('document', doc);
    const applied = [...themes, defaultTheme, defaultTheme];
    for (const theme of applied) applyTheme(theme);
    expect(meta.setAttribute.mock.calls).toEqual(
      applied.map((theme) => ['content', barColor(theme)]),
    );
  });

  it('does nothing when the page has no meta for it', () => {
    const { meta, doc } = standIn(false);
    expect(() => {
      writeBarColor(doc, defaultTheme);
    }).not.toThrow();
    expect(meta.setAttribute).not.toHaveBeenCalled();
  });

  it('is in index.html for the default theme, on a page declared dark', () => {
    expect(html).toContain(`<meta name="theme-color" content="${barColor(defaultTheme)}" />`);
    expect(html).toContain('<meta name="color-scheme" content="dark" />');
  });
});
