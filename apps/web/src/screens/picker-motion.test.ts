/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PICKER_HEADINGS } from './screen-logic.ts';

// The settling motion of the picker steps and the rise of their cards (T515), read from the sources:
// no browser runs here and Vitest does not hand out stylesheet text.

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const picker = read('./Picker.tsx');
const sheet = read('./picker-motion.css').replace(/\/\*[\s\S]*?\*\//g, '');

const CARD = '.game-catalogue > .game-choice';
const REDUCED = /@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?\})\s*\}/;

const rulesOf = (css: string) =>
  [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector = '', body = '']) => ({
    selector: selector.trim(),
    declarations: body
      .split(';')
      .map((line) => line.trim())
      .filter(Boolean),
  }));
const reduced = rulesOf(REDUCED.exec(sheet)?.[1] ?? '');
const normal = rulesOf(sheet.replace(REDUCED, ''));

describe('picker steps', () => {
  const sections = [...picker.matchAll(/<section\b([^>]*)>([\s\S]*?)<\/section>/g)].map(
    ([, attributes = '', body = '']) => ({ attributes, body }),
  );

  it('mounts a new screen for each step through its own constant key', () => {
    const keys = sections.map(({ attributes }) => /\bkey="([^"]+)"/.exec(attributes)?.[1]);
    expect(keys).toEqual(['bundles', 'games', 'setup']);
    for (const { attributes } of sections) expect(attributes).toContain('className="screen ');
  });

  it('keeps the heading each step focuses inside the section that step mounts', () => {
    for (const { attributes, body } of sections) {
      const step = /\bkey="([^"]+)"/.exec(attributes)?.[1] as keyof typeof PICKER_HEADINGS;
      const heading = PICKER_HEADINGS[step];
      expect(attributes).toContain(`aria-labelledby="${heading}"`);
      expect(body).toMatch(new RegExp(`<h1\\s+id="${heading}"[^>]* tabIndex=\\{-1\\}`));
    }
  });
});

describe('picker cards', () => {
  it('loads its sheet and selects the class names the cards and their lists carry', () => {
    expect(picker).toContain("import './picker-motion.css';");
    expect(picker).toContain('className="frame game-choice bundle-choice"');
    expect(picker).toContain('`frame game-choice${');
    for (const id of ['bundle-catalogue', 'game-catalogue']) {
      expect(picker).toMatch(new RegExp(`id="${id}"\\s+className=[^>]*'?"?game-catalogue`));
    }
    for (const { selector } of [...normal, ...reduced]) expect(selector).toContain(CARD);
  });

  it('raises every card with the shared keyframes, the last at most 0.3 s late', () => {
    expect(normal[0]?.selector).toBe(CARD);
    expect(normal[0]?.declarations.join()).toMatch(/^animation: fx-rise /);
    expect(read('../styles/effects.css')).toContain('@keyframes fx-rise');

    const cascade = normal.filter(({ selector }) => selector.startsWith(`${CARD}:nth-child(`));
    const delays = cascade.map(({ declarations }) =>
      Number(/^animation-delay: ([\d.]+)s$/.exec(declarations.join())?.[1]),
    );
    expect(delays.length).toBeGreaterThan(1);
    expect(delays).toEqual([...delays].sort((a, b) => a - b));
    expect(delays[0]).toBeGreaterThan(0);
    expect(delays.at(-1)).toBeLessThanOrEqual(0.3);
    // Children 2, 3, … have a step each and the last rule takes every card after them.
    const last = cascade.length + 1;
    expect(cascade.map(({ selector }) => selector.slice(CARD.length))).toEqual([
      ...cascade.slice(0, -1).map((_, index) => `:nth-child(${String(index + 2)})`),
      `:nth-child(n + ${String(last)})`,
    ]);
  });

  it('stands still in the quiet themes and waits for nothing with reduced motion', () => {
    expect(normal).toContainEqual({
      selector: `:root[data-quiet-theme] ${CARD}`,
      declarations: ['animation: none'],
    });
    expect(reduced).toEqual([{ selector: CARD, declarations: ['animation-delay: 0s !important'] }]);
  });

  it('declares only animation, so the hover, checked and unavailable looks still apply', () => {
    expect(sheet).not.toContain('url(');
    for (const { declarations } of [...normal, ...reduced]) {
      expect(declarations.length).toBeGreaterThan(0);
      for (const line of declarations) expect(line).toMatch(/^animation(-[a-z]+)?:/);
    }
    // A forwards fill would hold the end frame over the card after it has landed.
    expect(normal[0]?.declarations.join()).not.toMatch(/\b(both|forwards|infinite)\b/);
  });
});
