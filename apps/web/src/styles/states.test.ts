/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// The states of the small shared controls (T516), checked from the sheets on disk. The cascade below is worked out
// from selectors, weights and sheet order; no browser runs.

const read = (name: string) =>
  readFileSync(fileURLToPath(new URL(`../styles/${name}`, import.meta.url)), 'utf8');

interface Rule {
  selector: string;
  media: string;
  declarations: Map<string, string>;
}

/** Splits a sheet of plain rules, at most one `@media` deep, into its rules. */
function rulesOf(source: string): Rule[] {
  const squash = (text: string) => text.replace(/\s+/g, ' ').trim();
  const rules: Rule[] = [];
  let media = '';
  let pending = '';
  for (const [, text = '', mark] of source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .matchAll(/([^{}]*)([{}])/g)) {
    if (mark === '{') {
      if (text.trim().startsWith('@media')) media = squash(text);
      else pending = squash(text);
    } else if (pending) {
      const declarations = new Map<string, string>();
      for (const line of text.split(';')) {
        const colon = line.indexOf(':');
        if (colon > 0) declarations.set(line.slice(0, colon).trim(), squash(line.slice(colon + 1)));
      }
      rules.push({
        selector: pending,
        media,
        declarations,
      });
      pending = '';
    } else media = '';
  }
  return rules;
}

const HOVER = '@media (hover: hover)';
const sheet = read('states.css');
const rules = rulesOf(sheet);
const FIELDS = "input:not([type='checkbox'], [type='radio']), select";
const SMALL = ['.sheet-close', '.level-more', '.game-warning button', '.muted-button'];

function rule(selector: string): Rule {
  const [found, ...others] = rules.filter((entry) => entry.selector === selector);
  if (!found || others.length) throw new Error(`expected exactly one rule for ${selector}`);
  return found;
}

type Weight = [ids: number, classes: number, tags: number];
interface Box {
  tag: string;
  id?: string;
  classes?: string[];
  attributes?: string[];
  states?: string[];
}

const ARGUMENTS = String.raw`\(((?:[^()]|\((?:[^()]|\([^()]*\))*\))*)\)`;
const PART = new RegExp(
  String.raw`(::?)([\w-]+)(?:${ARGUMENTS})?|([.#])([\w-]+)|\[([^\]]+)\]|\s*([>+~\s])\s*|([\w-]+|\*)`,
  'g',
);

/** Splits a selector list at its outer commas. */
function listOf(text: string): string[] {
  const list: string[] = [];
  let depth = 0;
  let current = '';
  for (const char of text) {
    if (char === '(') depth += 1;
    if (char === ')') depth -= 1;
    if (char === ',' && depth === 0) {
      list.push(current);
      current = '';
    } else current += char;
  }
  list.push(current);
  return list.map((entry) => entry.trim());
}

const heavier = (a: Weight, b: Weight) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

function weightOf(selector: string): Weight {
  const weight: Weight = [0, 0, 0];
  for (const part of selector.matchAll(PART)) {
    const [, colons, pseudo, inner, mark, , attribute, , tag] = part;
    if (pseudo === 'where') continue;
    if (inner !== undefined && ['is', 'not', 'has'].includes(pseudo ?? '')) {
      const top = listOf(inner).map(weightOf).sort(heavier).at(-1) ?? [0, 0, 0];
      weight[0] += top[0];
      weight[1] += top[1];
      weight[2] += top[2];
    } else if (mark === '#') weight[0] += 1;
    else if (mark === '.' || attribute || colons === ':') weight[1] += 1;
    else if (colons === '::' || (tag && tag !== '*')) weight[2] += 1;
  }
  return weight;
}

/** Whether a selector reaches the last box of a path. Only descendant steps are known: the rules that use the other
    combinators, `:has()` or a pseudo-element place these controls and never paint them. */
function reaches(selector: string, path: Box[]): boolean {
  const parts = [...selector.matchAll(PART)];
  const steps: RegExpMatchArray[][] = [[]];
  for (const part of parts) {
    if (part[7] === undefined) steps.at(-1)?.push(part);
    else if (part[7].trim()) return false;
    else steps.push([]);
  }
  const fits = (step: RegExpMatchArray[], at: number) =>
    step.every(([, colons, pseudo = '', inner, mark, name = '', attribute, , tag]) => {
      const box = path[at];
      if (!box || colons === '::') return false;
      const inside = () => listOf(inner ?? '').some((one) => reaches(one, path.slice(0, at + 1)));
      if (pseudo === 'is' || pseudo === 'where') return inside();
      if (pseudo === 'not') return !inside();
      if (pseudo === 'root') return box.tag === 'html';
      if (pseudo) return box.states?.includes(pseudo) ?? false;
      if (mark === '#') return box.id === name;
      if (mark === '.') return box.classes?.includes(name) ?? false;
      if (attribute) return box.attributes?.includes(attribute) ?? false;
      return tag === '*' || tag === box.tag;
    });
  let at = path.length - 1;
  if (!fits(steps.pop() ?? [], at)) return false;
  for (const step of steps.reverse()) {
    do at -= 1;
    while (at >= 0 && !fits(step, at));
    if (at < 0) return false;
  }
  return true;
}

const PAINT = ['border-color', 'background-color', 'box-shadow', 'color', 'filter', 'opacity'];

/** The value a declaration gives a property, its shorthand included. */
function valueIn(declarations: Map<string, string>, property: string): string | undefined {
  const own = declarations.get(property);
  if (own !== undefined) return own;
  if (property === 'border-color') return declarations.get('border')?.split(' ').at(-1);
  if (property === 'background-color') return declarations.get('background');
  if (property === 'animation-duration')
    return declarations.get('animation')?.match(/[\d.]+m?s\b/)?.[0];
  return undefined;
}

// In load order: index.css, then play.css with the play shell.
const loaded = [
  'design-system.css',
  'style.css',
  'modes.css',
  'effects.css',
  'states.css',
  'sheet.css',
  '../themes/workspace.css',
  '../themes/image-free.css',
  '../themes/monochrome.css',
  '../play/styles/play.css',
].flatMap((name) => rulesOf(read(name)));

function paintOf(path: Box[], property: string, canHover = true): string | undefined {
  let best: { weight: Weight; value: string } | undefined;
  for (const { selector, media, declarations } of loaded) {
    const value = valueIn(declarations, property);
    if (value === undefined || (media && !(canHover && media === HOVER))) continue;
    for (const one of listOf(selector)) {
      if (!reaches(one, path)) continue;
      const weight = weightOf(one);
      if (!best || heavier(weight, best.weight) >= 0) best = { weight, value };
    }
  }
  return best?.value;
}

const THEMES: Record<string, string[]> = {
  default: ['data-theme'],
  terminal: [
    'data-theme',
    'data-image-free',
    'data-quiet-theme',
    'data-workspace-theme',
    'data-workspace-monochrome',
  ],
  editor: ['data-theme', 'data-image-free', 'data-quiet-theme', 'data-workspace-theme'],
};
const CONTROLS: Record<string, Box[]> = {
  'sheet close': [{ tag: 'button', classes: ['sheet-close'] }],
  'level more': [{ tag: 'button', classes: ['level-more'] }],
  'warning dismiss': [{ tag: 'div', classes: ['game-warning'] }, { tag: 'button' }],
  'muted button': [{ tag: 'button', classes: ['muted-button'] }],
  'info toggle': [
    { tag: 'section', id: 'game' },
    { tag: 'button', classes: ['muted-button', 'info-toggle'] },
  ],
};

/** A control in a theme, with the given states on the control itself. */
function shown(theme: string, control: Box[], ...states: string[]): Box[] {
  return [
    { tag: 'html', attributes: THEMES[theme] ?? [] },
    ...control.map((box, at) => (at === control.length - 1 ? { ...box, states } : box)),
  ];
}
const paint = (path: Box[], properties = PAINT, canHover = true) =>
  properties.map((property) => `${property}: ${paintOf(path, property, canHover) ?? 'unset'}`);

describe('the cascade of the sheets', () => {
  it('weighs selectors as the browser does', () => {
    expect(weightOf(':root[data-x] #game :is(.a, .b[data-y] .c)')).toEqual([1, 5, 0]);
    expect(weightOf(":where(.a) input:not([type='checkbox'])")).toEqual([0, 1, 1]);
  });

  it.each(Object.entries(CONTROLS))('keeps the %s of the terminal on black', (_name, control) => {
    const html = shown('terminal', []);
    expect(paintOf(html, '--state-tint')).toBe('var(--workspace-canvas)');
    const black = ['var(--state-tint)', 'var(--workspace-canvas)'];
    const background = (...states: string[]) =>
      paintOf(shown('terminal', control, ...states), 'background-color');
    const hovered = background('enabled', 'hover');
    // A hover that sets no background leaves the resting one.
    if (hovered !== background('enabled')) expect(black).toContain(hovered);
  });

  describe.each(Object.keys(THEMES))('in the %s theme', (theme) => {
    it.each(Object.entries(CONTROLS))('%s answers only while enabled', (_name, control) => {
      // Text colour and brightness do not count as a hover: the terminal's text is nearly white already. Its
      // background does not either: it stays black (DESIGN-15).
      const surface = ['border-color', 'box-shadow'];
      if (theme !== 'terminal') surface.push('background-color');
      const hovered = shown(theme, control, 'enabled', 'hover');
      expect(paint(hovered, surface)).not.toEqual(paint(shown(theme, control, 'enabled'), surface));
      expect(paintOf([...shown(theme, control, 'enabled', 'hover', 'active')], 'filter')).toBe(
        'brightness(0.8)',
      );
      const disabled = paint(shown(theme, control, 'disabled'));
      for (const canHover of [true, false])
        expect(
          paint(shown(theme, control, 'disabled', 'hover', 'active'), PAINT, canHover),
        ).toEqual(disabled);
    });

    it('answers a hover on a mode card with the card itself, only while enabled', () => {
      const card: Box = { tag: 'button', classes: ['frame', 'mode-card'] };
      const answer =
        { terminal: 'border-color', editor: 'background-image' }[theme] ?? 'box-shadow';
      const resting = paintOf(shown(theme, [card], 'enabled'), answer);
      expect(paintOf(shown(theme, [card], 'enabled', 'hover'), answer)).not.toBe(resting);
      expect(paint(shown(theme, [card], 'disabled', 'hover'))).toEqual(
        paint(shown(theme, [card], 'disabled')),
      );
    });

    it('keeps the pace of a mode card sprite with and without a hover pointer', () => {
      const card: Box = { tag: 'button', classes: ['frame', 'mode-card'] };
      const sprite: Box = { tag: 'span', classes: ['sprite'] };
      const at = (...states: string[]) => [...shown(theme, [card], ...states), sprite];
      for (const canHover of [true, false]) {
        const resting = paintOf(at('enabled'), 'animation-duration', canHover);
        expect(resting).toBe('3.6s');
        expect(paintOf(at('enabled', 'hover'), 'animation-duration', canHover)).toBe(resting);
      }
    });

    it('shows a disabled mode card as the other disabled buttons of the theme', () => {
      const card: Box = { tag: 'button', classes: ['frame', 'mode-card'] };
      const button: Box = { tag: 'button', classes: ['frame', 'secondary'] };
      // The sheets write .3 and 0.3 for the same number.
      const look = (path: Box[]) =>
        ['opacity', 'filter'].map((property) =>
          paintOf(path, property)?.replace(/(?<!\d)\./g, '0.'),
        );
      const expected =
        theme === 'default' ? ['1', 'saturate(0.3) brightness(0.72)'] : ['0.54', undefined];
      expect(look(shown(theme, [button], 'disabled'))).toEqual(expected);
      for (const states of [['disabled'], ['disabled', 'hover']]) {
        expect(look(shown(theme, [card], ...states))).toEqual(expected);
      }
    });
  });
});

describe('states of the small shared controls', () => {
  it('loads right after the effects sheet', () => {
    expect(read('index.css')).toContain("@import './effects.css';\n@import './states.css';\n");
  });

  it.each(SMALL)('%s answers a hover and a press while enabled', (control) => {
    const hover = rule(`${control}:hover:enabled`);
    expect(hover.media).toBe(HOVER);
    expect(hover.declarations.size).toBeGreaterThan(0);
    const press = rule(`:is(${SMALL.join(', ')}):active:enabled`);
    expect(press.media).toBe('');
    expect(press.declarations.get('filter')).toBe('brightness(0.8)');
    expect(rule(`:where(${SMALL.join(', ')})`).declarations.get('transition')).toContain(
      'filter var(--state-ease)',
    );
  });

  it('eases the filter of fields and frames without replacing a transition', () => {
    expect(rule(':root').declarations.get('--state-ease')).toBe('0.15s');
    expect(rule(`:where(${FIELDS}, button.frame)`).declarations).toEqual(
      new Map([['transition', 'filter var(--state-ease)']]),
    );
    // Its class rule in effects.css outranks :where(), so the card names both eases itself.
    expect(read('effects.css')).toContain('.game-choice { transition: box-shadow .2s; }');
    expect(rule('.game-choice').declarations.get('transition')).toBe(
      'filter var(--state-ease), box-shadow 0.2s',
    );
    const direct = rules.filter(
      ({ selector, declarations }) =>
        declarations.has('transition') && !selector.startsWith(':where('),
    );
    expect(direct.map(({ selector }) => selector)).toEqual(['.game-choice']);
  });

  it('presses fields and game cards in the image-free themes as the main buttons', () => {
    expect(read('effects.css')).toContain(
      ':root[data-image-free] :is(.primary, .secondary):active:enabled { filter: brightness(1.25); }',
    );
    const press = rule(`:root[data-image-free] :is(${FIELDS}, .game-choice):active:enabled`);
    expect(press.declarations).toEqual(new Map([['filter', 'brightness(1.25)']]));
  });

  it('dims a disabled mode card with the values of the other controls', () => {
    expect(read('design-system.css')).toMatch(
      /select\):disabled \{\s*opacity: 1;\s*filter: saturate\(\.3\) brightness\(\.72\);/,
    );
    expect(rule(':root:not([data-image-free]) .mode-card:disabled').declarations).toEqual(
      new Map([
        ['opacity', '1'],
        ['filter', 'saturate(0.3) brightness(0.72)'],
      ]),
    );
  });

  it('only paints', () => {
    const allowed =
      /^(filter|opacity|color|background-color|border-color|box-shadow|transition|animation-duration|--[\w-]+)$/;
    for (const { selector, declarations } of rules)
      for (const property of declarations.keys())
        expect(property, `${selector} sets ${property}`).toMatch(allowed);
    expect(sheet).not.toContain('url(');
  });
});
