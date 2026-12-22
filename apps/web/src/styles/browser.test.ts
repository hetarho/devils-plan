/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The contract of the sheet that replaces the browser's own looks (T513). Read from disk, as ui/ui.test.ts does.
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const sheet = read('./browser.css').replace(/\/\*[\s\S]*?\*\//g, '');
const rules = [...sheet.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector = '', body = '']) => ({
  selector: selector.trim(),
  declarations: new Map(
    body
      .split(';')
      .filter((line) => line.includes(':'))
      .map((line) => {
        const colon = line.indexOf(':');
        return [line.slice(0, colon).trim(), line.slice(colon + 1).trim()] as const;
      }),
  ),
}));
const declared = (selector: string) =>
  rules.find((rule) => rule.selector === selector)?.declarations;

describe('browser looks', () => {
  it('is imported right after the design system', () => {
    const lines = read('./index.css').split('\n');
    const designSystem = lines.indexOf("@import './design-system.css';");
    expect(designSystem).toBeGreaterThan(-1);
    expect(lines[designSystem + 1]).toBe("@import './browser.css';");
  });

  it('takes the tap, scrollbar and selection looks from the theme tokens', () => {
    expect(declared(':root')?.get('-webkit-tap-highlight-color')).toBe('transparent');
    expect(declared(':root')?.get('scrollbar-color')).toMatch(/var\(--ink(-soft)?\)/);
    expect(declared('::selection')?.get('background-color')).toContain('var(--focus)');
    expect(declared('::selection')?.get('color')).toBe('var(--ink)');
    const values = rules.flatMap((rule) => [...rule.declarations.values()]).join(' ');
    expect(values).not.toMatch(/#[\da-f]{3,8}\b|\b(rgba?|hsla?)\(/i);
  });

  it('presses enabled controls with no specificity, so any control rule outranks it', () => {
    const pressed = rules.filter((rule) => rule.selector.includes(':active'));
    expect(pressed).toHaveLength(1);
    const [rule] = pressed;
    expect(rule?.selector).toBe(
      ":where(button:not(:disabled, [aria-disabled='true']):active, summary:active, a:active)",
    );
    expect(rule?.declarations.get('filter')).toMatch(/^brightness\(/);
  });

  it('stops overscroll only while the game screen is shown', () => {
    const shown = ':has(#game:not([hidden]))';
    const overscroll = rules.filter((rule) => rule.declarations.has('overscroll-behavior'));
    expect(overscroll.map((rule) => rule.selector)).toEqual([`:root${shown}`]);
    expect(overscroll[0]?.declarations.get('overscroll-behavior')).toBe('none');
    expect(read('../play/styles/play.css')).toContain(`body${shown}`);
  });

  it('changes no type, box or asset', () => {
    const properties = rules.flatMap((rule) => [...rule.declarations.keys()]);
    expect(properties.length).toBeGreaterThan(0);
    for (const property of properties) {
      expect(property).not.toMatch(/^(font|padding|margin|border)(-|$)|(^|-)(size|width|height)$/);
    }
    expect(sheet).not.toContain('url(');
  });
});
