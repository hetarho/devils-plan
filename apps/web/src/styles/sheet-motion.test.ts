/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { animate, animationControls, motionValue } from 'motion/react';
import { cloneElement, createElement, Fragment } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { Sheet, SHEET_RISE, sheetContent, startRise, stopRise } from '../ui/Sheet.tsx';

// Portals do not render to a string, so the dialog is reduced to the elements it wraps.
vi.mock('@base-ui/react/dialog', () => {
  const Pass = ({ children }: { children?: ReactNode }) => createElement(Fragment, null, children);
  const Popup = ({ render, children }: { render: ReactElement; children: ReactNode }) =>
    cloneElement(render, {}, children);
  return {
    Dialog: { Root: Pass, Portal: Pass, Backdrop: Pass, Popup, Title: Pass, Close: Pass },
  };
});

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

describe('the leaving sheet', () => {
  it('keeps the title and the content it had when the caller cleared them', () => {
    const rules = { title: '규칙', children: '본문' };
    const cleared = { title: '', children: null };
    expect(sheetContent(true, rules, cleared)).toBe(rules);
    expect(sheetContent(false, cleared, rules)).toBe(rules);
    // Unchanged content keeps its identity, or the sheet would render forever.
    expect(sheetContent(true, { ...rules }, rules)).toBe(rules);
    const next = { title: '기록', children: '본문' };
    expect(sheetContent(true, next, rules)).toBe(next);
  });

  it('takes no press on its content', () => {
    const markup = (open: boolean) =>
      renderToStaticMarkup(
        createElement(Sheet, {
          open,
          onOpenChange: () => undefined,
          title: '규칙',
          children: '본문',
        }),
      );
    expect(markup(false)).toMatch(/<div class="sheet-frame" inert="">.*규칙.*본문/);
    expect(markup(true)).toContain('<div class="sheet-frame">');
  });

  it('stops the rise where it is', () => {
    const values = new Map([
      ['y', motionValue(17)],
      ['opacity', motionValue(0.4)],
    ]);
    const controls = animationControls();
    controls.subscribe({ values });
    for (const [name, value] of values) animate(value, name === 'y' ? 0 : 1, { duration: 0.2 });
    expect([...values.values()].every((value) => value.isAnimating())).toBe(true);

    stopRise(controls);
    expect([...values.values()].some((value) => value.isAnimating())).toBe(false);
    expect(values.get('y')?.get()).toBeCloseTo(17, 0);
    expect(values.get('opacity')?.get()).toBeCloseTo(0.4, 1);
  });

  it('rises to its place, at once for viewers who asked for less motion', () => {
    const controls = { start: vi.fn(() => Promise.resolve()), stop: vi.fn() };
    startRise(controls, false);
    startRise(controls, true);
    const rest = { y: 0, opacity: 1 };
    expect(controls.start.mock.calls).toEqual([
      [rest, { duration: SHEET_RISE.seconds, ease: 'easeOut' }],
      [rest, { duration: 0 }],
    ]);
  });
});
