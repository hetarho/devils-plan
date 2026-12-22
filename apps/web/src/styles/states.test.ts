/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// The states of the small shared controls (T516), checked from the sheets on disk.

const read = (name: string) =>
  readFileSync(fileURLToPath(new URL(`../styles/${name}`, import.meta.url)), 'utf8');

interface Rule {
  selector: string;
  hoverOnly: boolean;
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
        hoverOnly: media === '@media (hover: hover)',
        declarations,
      });
      pending = '';
    } else media = '';
  }
  return rules;
}

const sheet = read('states.css');
const rules = rulesOf(sheet);
const FIELDS = "input:not([type='checkbox'], [type='radio']), select";
const SMALL = ['.sheet-close', '.level-more', '.game-warning button', '.muted-button'];

function rule(selector: string): Rule {
  const [found, ...others] = rules.filter((entry) => entry.selector === selector);
  if (!found || others.length) throw new Error(`expected exactly one rule for ${selector}`);
  return found;
}

describe('states of the small shared controls', () => {
  it('loads right after the effects sheet', () => {
    expect(read('index.css')).toContain("@import './effects.css';\n@import './states.css';\n");
  });

  it.each(SMALL)('%s answers a hover and a press while enabled', (control) => {
    const hover = rule(`${control}:hover:enabled`);
    expect(hover.hoverOnly).toBe(true);
    expect(hover.declarations.size).toBeGreaterThan(0);
    const press = rule(`:is(${SMALL.join(', ')}):active:enabled`);
    expect(press.hoverOnly).toBe(false);
    expect(press.declarations.get('filter')).toBe('brightness(0.8)');
    expect(rule(`:where(${SMALL.join(', ')})`).declarations.get('transition')).toContain(
      'filter var(--state-ease)',
    );
  });

  it('gives no hover or press to a disabled control', () => {
    for (const { selector, hoverOnly } of rules) {
      if (!/:hover|:active/.test(selector)) continue;
      expect(hoverOnly, selector).toBe(selector.includes(':hover'));
      // The two exceptions only put a resting value back.
      if (selector === '.muted-button:hover:disabled' || selector === '.mode-card:hover .sprite')
        continue;
      expect(selector).toMatch(/:(hover|active):enabled$/);
    }
    expect(rule('.muted-button:hover:disabled').declarations).toEqual(
      new Map([['color', 'var(--ink-amber)']]),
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

  it('dims a disabled mode card as other controls and leaves its float running', () => {
    expect(read('design-system.css')).toMatch(
      /select\):disabled \{\s*opacity: 1;\s*filter: saturate\(\.3\) brightness\(\.72\);/,
    );
    expect(rule(':root:not([data-image-free]) .mode-card:disabled').declarations).toEqual(
      new Map([
        ['opacity', '1'],
        ['filter', 'saturate(0.3) brightness(0.72)'],
      ]),
    );
    const resting = /animation: mode-float (\S+) /.exec(read('modes.css'))?.[1];
    expect(rule('.mode-card:hover .sprite').declarations).toEqual(
      new Map([['animation-duration', resting]]),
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
