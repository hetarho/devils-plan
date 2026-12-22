/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readRules } from '../../themes/text-rules.ts';

// The motion sheet of Spot the Difference (T523), read as text: what moves, for how long, and what it leaves alone.

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');
const text = read('spot-motion.css').replace(/\/\*[\s\S]*?\*\//g, '');
const rules = readRules({ file: 'spot-motion.css', text });
const LOUD = ':root:not([data-quiet-theme]) ';

/** The value one selector of the sheet gives a property. */
const valueOf = (selector: string, property: string) =>
  rules
    .filter(({ selectors }) => selectors.includes(LOUD + selector))
    .flatMap(({ declarations }) => declarations)
    .find((declaration) => declaration.property === property)?.value;
const animationOf = (selector: string) => {
  const [name, seconds] = (valueOf(selector, 'animation') ?? '').split(' ');
  return { name, seconds: Number.parseFloat(seconds ?? '') };
};
/** The source of one keyframes block, which ends at the first brace on its own indent. */
const keyframes = (name: string) =>
  new RegExp(`\\n( *)@keyframes ${name} \\{([\\s\\S]*?)\\n\\1\\}`).exec(text)?.[2] ?? '';

describe('Spot the Difference motion', () => {
  it('is loaded by the game after its own sheet', () => {
    expect(read('SpotGame.tsx')).toContain("import './spot.css';\nimport './spot-motion.css';\n");
  });

  it('stamps a new mark in, pops a hit and shakes a miss, once each', () => {
    const stamp = animationOf('.spot-x');
    expect(stamp.name).toBe('spot-stamp');
    expect(stamp.seconds).toBeGreaterThan(0);
    expect(stamp.seconds).toBeLessThanOrEqual(0.25);
    expect(keyframes('spot-stamp')).toMatch(/opacity: 0;\s+scale: /);
    expect(animationOf(".spot-x[data-state='hit']").name).toBe('spot-pop');
    expect(keyframes('spot-pop')).toContain('scale: ');
    expect(animationOf(".spot-x[data-state='miss']").name).toBe('spot-shake');
    expect(keyframes('spot-shake')).toContain('translate: ');
    expect(text).not.toMatch(/infinite|iteration-count/);
  });

  it('lands each ring of the review after the one before it, the last within 0.6 s', () => {
    expect(valueOf('.spot-place', 'animation')).toMatch(/^spot-ring .* backwards$/);
    const turns = ['2', '3', '4', '5', 'n + 6'].map((nth) =>
      Number.parseFloat(
        valueOf(`.spot-place:nth-child(${nth} of .spot-place)`, 'animation-delay') ?? '',
      ),
    );
    [0, ...turns].reduce((before, turn) => {
      expect(turn).toBeGreaterThan(before);
      return turn;
    });
    expect(Math.max(...turns)).toBeLessThanOrEqual(0.6);
    expect(text.match(/animation-delay/g)).toHaveLength(turns.length);
  });

  it('keeps every mark on its place and ends at the resting look', () => {
    expect(text).not.toMatch(/[\s;{]transform\s*:/);
    expect(text).not.toMatch(/forwards|\bboth\b|fill-mode/);
    // The marks are centred by a translate of half their box, so scaling must turn about the box's top left corner.
    expect(valueOf(':is(.spot-x, .spot-place)', 'transform-origin')).toBe('0 0');
    const names = [...text.matchAll(/@keyframes ([\w-]+)/g)].map(([, name]) => name ?? '');
    expect(names.sort()).toEqual(['spot-pop', 'spot-ring', 'spot-shake', 'spot-stamp']);
    for (const name of names) {
      expect(keyframes(name)).not.toMatch(/\bto\b|100%/);
      const moved = [...keyframes(name).matchAll(/([\w-]+):/g)].map(([, property]) => property);
      expect(moved.length).toBeGreaterThan(0);
      expect(['opacity', 'scale', 'translate']).toEqual(expect.arrayContaining(moved));
    }
  });

  it('leaves the quiet themes and reduced motion alone', () => {
    expect(text.trim()).toMatch(
      /^@media \(prefers-reduced-motion: no-preference\) \{\n[\s\S]*\n\}$/,
    );
    expect(text.match(/^\S.*$/gm)).toHaveLength(2);
    expect(rules.length).toBeGreaterThan(0);
    for (const { at, selectors } of rules) {
      expect(at).toContain('(prefers-reduced-motion: no-preference)');
      for (const selector of selectors) expect(selector.startsWith(LOUD)).toBe(true);
    }
  });

  it('answers the pointer on an enabled button only, without a change of size', () => {
    const button = rules.filter(({ selectors }) => selectors.join().includes('.spot-button'));
    for (const { selectors, declarations } of button) {
      for (const selector of selectors) expect(selector).toMatch(/:enabled$/);
      expect(declarations.map(({ property }) => property)).not.toContain('scale');
    }
    const hover = button.filter(({ selectors }) => selectors.join().includes(':hover'));
    expect(hover).toHaveLength(1);
    expect(hover[0]?.at).toContain('(hover: hover)');
    expect(valueOf('.spot-button:active:enabled', 'filter')).toBeDefined();
  });

  it('declares motion and light only', () => {
    const declared = new Set(
      rules.flatMap(({ declarations }) => declarations.map(({ property }) => property)),
    );
    expect([...declared].sort()).toEqual([
      'animation',
      'animation-delay',
      'filter',
      'transform-origin',
      'transition',
      'translate',
    ]);
    expect(text).not.toContain('url(');
  });
});
