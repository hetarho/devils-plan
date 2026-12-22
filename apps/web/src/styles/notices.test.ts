/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Vitest does not hand out stylesheet text through `?raw`, so the sheets are read from disk.
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const sheet = read('./notices.css').replace(/\/\*[\s\S]*?\*\//g, '');
const style = read('./style.css');

/** The declarations of the first rule with exactly this selector. */
function rule(css: string, selector: string): string {
  const found = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find(
    ([, name]) => name?.trim() === selector,
  );
  if (!found?.[2]) throw new Error(`no rule for ${selector}`);
  return found[2];
}
const value = (body: string, name: string) =>
  new RegExp(`(?:^|[;\\s])${name}:\\s*([^;]+);`).exec(body)?.[1]?.replace(/\s+/g, ' ');

const WAIT = ".notice[data-tone='wait']:not([hidden])";
const WORKSPACE = ':root[data-workspace-theme] .notice';

describe('page notices', () => {
  it('loads right after the mode styles and before the theme sheets', () => {
    const imports = read('./index.css')
      .split('\n')
      .filter((line) => line.startsWith('@import'));
    const at = imports.indexOf("@import './notices.css';");
    expect(imports[at - 1]).toBe("@import './modes.css';");
    expect(at).toBeLessThan(imports.findIndex((line) => line.includes('/themes/')));
  });

  it('draws a rim and a start-edge bar in the colours of the in-game warning', () => {
    const plate = rule(sheet, '.notice');
    const warning = rule(style, '.game-warning');
    expect(value(plate, 'background')).toBe(value(warning, 'background'));
    expect(value(warning, 'border')).toBe(`1px solid ${value(plate, '--notice-rim') ?? ''}`);
    expect(value(plate, 'box-shadow')).toBe(
      'inset 4px 0 0 var(--notice-rim), inset 0 0 0 1px var(--notice-rim)',
    );
  });

  it('shows the reconnect line as an amber wait that does not shake', () => {
    expect(read('../screens/RoomScreen.tsx')).toMatch(
      /<p className="notice" data-tone="wait" role="status">\s*방에 다시 연결하는 중…/,
    );
    const wait = rule(sheet, WAIT);
    const connection = rule(style, '.game-warning[data-connection]');
    expect(value(wait, 'color')).toBe(value(connection, 'color'));
    expect(value(wait, 'background')).toBe(value(connection, 'background'));
    expect(value(wait, '--notice-rim')).toBe(value(connection, 'border-color'));
    expect(value(wait, 'animation')).toBe('none');
    // The later shake rule keeps the lighter selector that the wait tone outweighs.
    expect(rule(read('./effects.css'), '.notice:not([hidden])')).toContain('fx-shake');
    expect(sheet).not.toContain('fx-shake');
  });

  it('breathes only outside quiet themes and reduced motion', () => {
    expect(sheet.match(/animation:[^;]+/g)).toHaveLength(2);
    expect(sheet).toMatch(
      /@media \(prefers-reduced-motion: no-preference\) \{\s*:root:not\(\[data-quiet-theme\]\) \.notice\[data-tone='wait'\]:not\(\[hidden\]\) \{\s*animation: notice-wait /,
    );
  });

  it('rims a workspace notice in its text colour on the panel colour', () => {
    const workspace = rule(sheet, WORKSPACE);
    expect(value(workspace, '--notice-rim')).toBe('currentColor');
    expect(value(workspace, 'background')).toBe('var(--surface-panel)');
    // Both selectors weigh the same, so the order decides.
    expect(sheet.indexOf(WORKSPACE)).toBeGreaterThan(sheet.indexOf(WAIT));
    expect(read('../themes/preference.ts')).toContain("'data-workspace-theme'");
  });

  it('paints only: no type, spacing, size or picture', () => {
    const names = [...sheet.matchAll(/(?:^|[{;\s])([\w-]+):\s[^;{}]+;/g)].map(([, name]) => name);
    expect(new Set(names)).toEqual(
      new Set(['--notice-rim', 'background', 'box-shadow', 'color', 'animation']),
    );
    expect(sheet).not.toContain('url(');
  });
});
