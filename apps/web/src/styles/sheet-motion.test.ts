/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { cubicBezier, easeOut } from 'motion/react';
import { describe, expect, it } from 'vitest';
import { SHEET_RISE } from '../ui/Sheet.tsx';

// The contract of the sheet's leave and the backdrop's fade (T505).

const read = (name: string) =>
  readFileSync(fileURLToPath(new URL(name, import.meta.url)), 'utf8').replace(
    /\/\*[\s\S]*?\*\//g,
    '',
  );
const css = read('./sheet-motion.css');

interface Rule {
  /** The at-rule around the rule, or an empty string. */
  within: string;
  selectors: string[];
  declarations: Record<string, string>;
}

/** Reads flat rules and rules one at-rule deep, which is all this stylesheet has. */
function parse(text: string, within = ''): Rule[] {
  return [...text.matchAll(/([^{}]+)\{((?:[^{}]|\{[^{}]*\})*)\}/g)].flatMap((match) => {
    const head = (match[1] ?? '').trim();
    const body = match[2] ?? '';
    if (head.startsWith('@')) return parse(body, head);
    const declarations = body
      .split(';')
      .filter((line) => line.trim())
      .map((line) => {
        const colon = line.indexOf(':');
        return [line.slice(0, colon).trim(), line.slice(colon + 1).trim()];
      });
    return [
      {
        within,
        selectors: head.split(',').map((selector) => selector.trim()),
        declarations: Object.fromEntries(declarations) as Record<string, string>,
      },
    ];
  });
}

const rules = parse(css);
const MOTION_ALLOWED = '@media (prefers-reduced-motion: no-preference)';

/** What the stylesheet declares for a selector, with or without the rules for viewers who take motion. */
const declared = (selector: string, motion = true) =>
  Object.assign(
    {},
    ...rules
      .filter((rule) => rule.selectors.includes(selector))
      .filter((rule) => rule.within === '' || (motion && rule.within === MOTION_ALLOWED))
      .map((rule) => rule.declarations),
  ) as Record<string, string>;

const seconds = (value = '') => Number(/(?:^|\s)([\d.]+)s(?:\s|$)/.exec(value)?.[1]);

describe('sheet motion', () => {
  it('loads right after the sheet and before the themes', () => {
    const imports = [...read('./index.css').matchAll(/@import '([^']+)'/g)].map((m) => m[1]);
    const at = imports.indexOf('./sheet-motion.css');
    expect(imports[at - 1]).toBe('./sheet.css');
    expect(at).toBeLessThan(imports.findIndex((name) => name?.startsWith('../themes/')));
  });

  it('fades the backdrop both ways and lets presses through while it leaves', () => {
    const fade = declared('.sheet-backdrop').transition;
    expect(fade).toMatch(/^opacity /);
    expect(declared('.sheet-backdrop[data-starting-style]').opacity).toBe('0');
    expect(declared('.sheet-backdrop[data-ending-style]').opacity).toBe('0');
    expect(declared('.sheet-backdrop[data-ending-style]')['pointer-events']).toBe('none');
    // The backdrop is unmounted with the sheet, so a longer fade would be cut off.
    expect(seconds(fade)).toBeGreaterThan(0);
    expect(seconds(fade)).toBeLessThanOrEqual(
      seconds(declared('.sheet[data-ending-style]').animation),
    );
  });

  it('fades and sinks the leaving sheet once, no longer than its rise, and holds the end', () => {
    const leave = declared('.sheet[data-ending-style]').animation ?? '';
    expect(leave).toMatch(/\b(forwards|both)\b/);
    expect(leave).not.toContain('infinite');
    expect(seconds(leave)).toBeGreaterThan(0);
    expect(seconds(leave)).toBeLessThanOrEqual(SHEET_RISE.seconds);

    const frames = rules.filter(
      (rule) => rule.within === `@keyframes ${leave.split(' ')[0] ?? ''}`,
    );
    const end = frames.find((rule) => rule.selectors.includes('to'))?.declarations;
    expect(end?.opacity).toBe('0');
    expect(end?.translate).toMatch(/^0 [1-9]\d*px$/);
    expect(css).not.toContain('transform');
  });

  it('never moves up when it is closed while it still rises', async () => {
    const source = (await import('../ui/Sheet.tsx?raw')).default;
    expect(source).toContain("ease: 'easeOut'");
    const leave = declared('.sheet[data-ending-style]').animation ?? '';
    const curves: Record<string, (progress: number) => number> = {
      'ease-in': cubicBezier(0.42, 0, 1, 1),
      'ease-out': cubicBezier(0, 0, 0.58, 1),
      linear: (progress) => progress,
    };
    const curve = curves[leave.split(' ').find((word) => word in curves) ?? ''];
    if (!curve) throw new Error(`no known ease in "${leave}"`);
    const end = rules.find((rule) => rule.within.startsWith('@keyframes'))?.declarations.translate;
    const sink = parseFloat(end?.split(' ')[1] ?? '');

    const rest = (progress: number) => Math.min(1, progress);
    const step = 0.005;
    for (let closedAt = 0; closedAt <= SHEET_RISE.seconds; closedAt += step) {
      let last = -Infinity;
      for (let time = 0; time <= SHEET_RISE.seconds; time += step) {
        const rise =
          SHEET_RISE.distance * (1 - easeOut(rest((closedAt + time) / SHEET_RISE.seconds)));
        const place = rise + sink * curve(rest(time / seconds(leave)));
        expect(place).toBeGreaterThanOrEqual(last - 0.001);
        last = place;
      }
    }
  });

  it('neither animates nor fades for viewers who asked for less motion', () => {
    const selectors = rules
      .filter((rule) => !rule.within.startsWith('@keyframes'))
      .flatMap((rule) => rule.selectors);
    expect(selectors).toContain('.sheet[data-ending-style]');
    for (const selector of selectors) {
      const calm = Object.keys(declared(selector, false));
      expect(calm.filter((property) => property !== 'pointer-events')).toEqual([]);
    }
  });

  it('touches nothing that lays the sheet out or scrolls it', () => {
    const properties = rules.flatMap((rule) => Object.keys(rule.declarations));
    expect(properties.length).toBeGreaterThan(0);
    for (const property of properties) {
      expect(property).toMatch(/^(opacity|translate|transition|animation|pointer-events)(-|$)/);
    }
    expect(css).not.toContain('url(');
  });
});
