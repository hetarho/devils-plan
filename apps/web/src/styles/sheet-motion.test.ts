/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { animate, animationControls, motionValue } from 'motion/react';
import { act, cloneElement, createElement, Fragment } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Sheet, SHEET_RISE, sheetContent, startRise, stopRise } from '../ui/Sheet.tsx';

// The least of a document that React and Motion need to mount a sheet, and a clock that moves by hand. It is
// hoisted because both look for a window as they load.
const page = vi.hoisted(() => {
  class FakeNode {
    childNodes: FakeNode[] = [];
    parentNode: FakeNode | null = null;
    attributes = new Map<string, string>();
    style: Record<string, string> = {};
    namespaceURI = 'http://www.w3.org/1999/xhtml';
    text = '';
    constructor(
      readonly nodeType: number,
      readonly nodeName: string,
    ) {}
    get tagName() {
      return this.nodeName;
    }
    get ownerDocument() {
      return doc;
    }
    get textContent(): string {
      return this.text + this.childNodes.map((node) => node.textContent).join('');
    }
    set textContent(text: string) {
      this.childNodes = [];
      this.text = text;
    }
    set nodeValue(text: string) {
      this.text = text;
    }
    insertBefore(node: FakeNode, before: FakeNode | null) {
      node.parentNode?.removeChild(node);
      node.parentNode = this;
      const at = before ? this.childNodes.indexOf(before) : this.childNodes.length;
      this.childNodes.splice(at, 0, node);
      return node;
    }
    appendChild(node: FakeNode) {
      return this.insertBefore(node, null);
    }
    removeChild(node: FakeNode) {
      this.childNodes = this.childNodes.filter((child) => child !== node);
      node.parentNode = null;
      return node;
    }
    setAttribute(name: string, value: string) {
      this.attributes.set(name, value);
    }
    removeAttribute(name: string) {
      this.attributes.delete(name);
    }
    addEventListener = () => undefined;
    removeEventListener = () => undefined;
    find(className: string): FakeNode | undefined {
      if (this.attributes.get('class') === className) return this;
      for (const node of this.childNodes) {
        const found = node.find(className);
        if (found) return found;
      }
      return undefined;
    }
  }
  const doc: FakeNode = Object.assign(new FakeNode(9, '#document'), {
    createElement: (name: string) => new FakeNode(1, name.toUpperCase()),
    createTextNode: (text: string) => Object.assign(new FakeNode(3, '#text'), { text }),
    activeElement: null,
  });
  const clock = { now: 1000, frames: [] as ((time: number) => void)[] };
  const globals = {
    window: globalThis,
    document: doc,
    Element: FakeNode,
    HTMLElement: FakeNode,
    HTMLIFrameElement: class extends FakeNode {},
    IS_REACT_ACT_ENVIRONMENT: true,
    matchMedia: () => ({ matches: false, addEventListener: () => undefined }),
    getComputedStyle: (node: FakeNode) => node.style,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    requestAnimationFrame: (frame: (time: number) => void) => clock.frames.push(frame),
  };
  for (const [name, value] of Object.entries(globals)) vi.stubGlobal(name, value);
  return { clock, body: () => new FakeNode(1, 'DIV') };
});

// Portals do not render to a string, so the dialog is reduced to the elements it wraps.
vi.mock('@base-ui/react/dialog', () => {
  const Pass = ({ children }: { children?: ReactNode }) => createElement(Fragment, null, children);
  const Popup = ({ render, ...props }: { render: ReactElement; children: ReactNode }) =>
    cloneElement(render, props);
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

describe('a mounted sheet that closes', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** Mounts one sheet; `show` renders that same sheet again and `pass` lets time go by in frames. */
  function mount() {
    const { clock, body } = page;
    vi.spyOn(performance, 'now').mockImplementation(() => clock.now);
    const container = body();
    const root = createRoot(container as unknown as Element);
    const part = (className: string) => {
      const found = container.find(className);
      if (!found) throw new Error(`no .${className}`);
      return found;
    };
    return {
      part,
      show: (open: boolean, title: string, children: ReactNode) =>
        act(async () => {
          root.render(
            createElement(Sheet, { open, onOpenChange: () => undefined, title, children }),
          );
          await Promise.resolve();
        }),
      pass: (milliseconds: number) =>
        act(async () => {
          for (const end = clock.now + milliseconds; clock.now < end;) {
            clock.now += 10;
            for (const frame of clock.frames.splice(0)) frame(clock.now);
            await Promise.resolve();
          }
        }),
      unmount: () =>
        act(async () => {
          root.unmount();
          await Promise.resolve();
        }),
      look: () => ({ ...part('sheet').style }),
    };
  }

  it('keeps what it showed, inert, when its caller closes it and clears it', async () => {
    const sheet = mount();
    // Callers mount the sheet closed and empty, so what it keeps must be stored as it opens.
    await sheet.show(false, '', null);
    await sheet.show(true, '규칙', '본문');
    expect(sheet.part('sheet-frame').attributes.has('inert')).toBe(false);

    await sheet.show(false, '', null);
    expect(sheet.part('sheet-head').textContent).toContain('규칙');
    expect(sheet.part('sheet-body').textContent).toBe('본문');
    expect(sheet.part('sheet-frame').attributes.has('inert')).toBe(true);

    await sheet.show(true, '기록', '다음');
    expect(sheet.part('sheet-head').textContent).toContain('기록');
    expect(sheet.part('sheet-body').textContent).toBe('다음');
    expect(sheet.part('sheet-frame').attributes.has('inert')).toBe(false);
    await sheet.unmount();
  });

  it('stops its own rise where it was', async () => {
    const sheet = mount();
    await sheet.show(true, '규칙', '본문');
    await sheet.pass(80);
    const midway = Number(sheet.look().opacity);
    expect(midway).toBeGreaterThan(0);
    expect(midway).toBeLessThan(1);

    await sheet.show(false, '', null);
    const closed = sheet.look();
    expect(Number(closed.opacity)).toBeCloseTo(midway, 1);
    expect(closed.transform).toMatch(/^translateY\(/);
    await sheet.pass(400);
    expect(sheet.look()).toEqual(closed);
    await sheet.unmount();
  });

  it('finishes the rise when nothing closes it', async () => {
    const sheet = mount();
    await sheet.show(true, '규칙', '본문');
    await sheet.pass(400);
    expect(sheet.look()).toMatchObject({ opacity: 1, transform: 'none' });
    await sheet.unmount();
  });
});
