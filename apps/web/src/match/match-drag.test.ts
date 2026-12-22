/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { themes } from '../themes/catalog.ts';

// What a drag shows outside Card Janggi (T520), read from the sheets: which rules there are and which of them win.

const read = (name: string) =>
  readFileSync(new URL(name, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const sheet = read('./styles/match-drag.css');
const matchSheet = read('./styles/match.css');
const monochrome = read('../themes/monochrome.css');
const view = read('./match-view.ts');

const rules = [...sheet.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector = '', body = '']) => ({
  selector: selector.trim(),
  declarations: new Map(
    body
      .split(';')
      .filter((line) => line.trim())
      .map((line) => {
        const colon = line.indexOf(':');
        return [line.slice(0, colon).trim(), line.slice(colon + 1).trim()] as const;
      }),
  ),
}));
const ruleFor = (target: string) => {
  const [rule, ...more] = rules.filter(({ selector }) => selector.endsWith(` ${target}`));
  if (!rule || more.length) throw new Error(`Expected one rule for ${target}`);
  return rule;
};
const source = () => ruleFor('.match-drag-source');
const ghost = () => ruleFor('.match-drag-ghost');
const over = () => ruleFor('.match-drop.match-drop-ready.match-drop-over');

/** Specificity of a selector with no list in it; `:not(x)` counts as x. Compared as one number, ids first. */
function specificity(selector: string) {
  const flat = selector.replace(/:not\(([^()]*)\)/g, '$1');
  expect(flat).not.toMatch(/[(),]/);
  const ids = flat.match(/#[\w-]+/g)?.length ?? 0;
  const classes = flat.match(/\.[\w-]+|\[[^\]]*\]|(?<!:):[\w-]+/g)?.length ?? 0;
  const elements = flat.match(/(?:^|[\s>+~])[a-z][\w-]*|::[\w-]+/g)?.length ?? 0;
  return ids * 10_000 + classes * 100 + elements;
}

const bodyOf = (selector: string) => {
  const at = matchSheet.indexOf(`\n${selector} {`);
  if (at < 0) throw new Error(`No rule for ${selector}`);
  return matchSheet.slice(at, matchSheet.indexOf('}', at));
};
const hexes = (css: string) => css.match(/#[0-9a-f]{6}\b/g) ?? [];
/** Equation Tower's number tile: its ink, and both ends of its gradient. */
const ivory = () => {
  const [ink = '', ...backgrounds] = hexes(bodyOf('.match-tone-ivory, .match-tone-paper'));
  return { ink, backgrounds };
};
/** Equation Tower's empty place. */
const emptyPlace = () => hexes(bodyOf('.match-tone-mosaic-void'))[0] ?? '';

type Rgb = readonly number[];
const rgb = (hex: string): Rgb => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
/** A colour of the dragged piece over what lies under it, at the opacity match.css gives the piece. */
const asDragged = (hex: string, under: string): Rgb => {
  const opacity = Number(/[ ;]opacity: ([\d.]+)/.exec(bodyOf('.match-drag-ghost'))?.[1]);
  const below = rgb(under);
  return rgb(hex).map((value, index) => value * opacity + (below[index] ?? 0) * (1 - opacity));
};
const luminance = (colour: Rgb) => {
  const [r = 0, g = 0, b = 0] = colour.map((value) => {
    const part = value / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** WCAG contrast ratio. */
const contrast = (one: Rgb, other: Rgb) => {
  const [dark = 0, light = 0] = [luminance(one), luminance(other)].sort((a, b) => a - b);
  return (light + 0.05) / (dark + 0.05);
};

describe('drag cues', () => {
  it('loads with the match table and names the classes the view writes', () => {
    expect(read('./MatchTable.tsx')).toContain("import './styles/match-drag.css';");
    for (const name of [
      'match-holding',
      'match-drag-source',
      'match-drop-ready',
      'match-drop-over',
    ])
      expect(view).toContain(`'${name}'`);
  });

  it('dims the origin and keeps its number legible', () => {
    const opacity = Number(source().declarations.get('opacity'));
    expect(opacity).toBeGreaterThanOrEqual(0.38);
    expect(opacity).toBeLessThan(1);
  });

  it('outlines the place under the piece in a token colour, partly outside its edge', () => {
    const { declarations } = over();
    const [, width] =
      /^(\d+)px solid var\(--focus\)$/.exec(declarations.get('outline') ?? '') ?? [];
    // A piece of the same size centred on the place covers its inside, so some of the outline must lie beyond the
    // edge; no more than 2px of it, the narrowest gap between places.
    const outside = Number(width) + parseFloat(declarations.get('outline-offset') ?? '');
    expect(outside).toBe(2);
    expect(Number(width)).toBeGreaterThan(outside);
  });

  it('lights the dragged piece outside its edge, in every theme', () => {
    const { declarations } = ghost();
    expect([...declarations.keys()].sort()).toEqual(['box-shadow', 'outline', 'outline-offset']);
    const width = Number(
      /^(\d+)px solid var\(--focus\)$/.exec(declarations.get('outline') ?? '')?.[1],
    );
    // At 0 or more nothing of the outline lies on the number, and the dark ring reaches beyond the outline.
    expect(parseFloat(declarations.get('outline-offset') ?? '')).toBe(0);
    const [, spread, ring = ''] =
      /^0 0 0 (\d+)px var\(--workspace-canvas, (#[0-9a-f]{6})\)$/.exec(
        declarations.get('box-shadow') ?? '',
      ) ?? [];
    expect(Number(spread)).toBeGreaterThan(width);

    const focus = /--focus: (#[0-9a-f]{6});/.exec(read('../styles/design-system.css'))?.[1] ?? '';
    for (const theme of themes) {
      const tokens: Partial<Record<string, string>> = theme.workspace?.tokens ?? {};
      const light = tokens['--workspace-accent'] ?? focus;
      const dark = tokens['--workspace-canvas'] ?? ring;
      // Both are seen at the piece's own opacity, here over a pale tile and over an empty place.
      for (const under of [...ivory().backgrounds, emptyPlace()])
        expect(contrast(asDragged(light, under), asDragged(dark, under)), theme.id).toBeGreaterThan(
          3,
        );
    }
  });

  it('keeps the number on the dragged piece readable over an empty place', () => {
    const { ink, backgrounds } = ivory();
    expect(backgrounds).toHaveLength(2);
    for (const background of backgrounds)
      expect(
        contrast(asDragged(ink, emptyPlace()), asDragged(background, emptyPlace())),
      ).toBeGreaterThan(4.5);
  });

  it('wins over the ready and hover looks in either load order', () => {
    const mine = specificity(over().selector);
    for (const ready of [
      '.match-holding .match-drop-ready',
      '.match-holding .match-cell.match-prop.match-drop-ready',
      '.match-drop-ready:hover',
      'button.match-cell:not(:disabled):hover',
      'button.match-control.match-prop:not(:disabled):hover',
    ]) {
      expect(matchSheet).toContain(ready);
      expect(mine, ready).toBeGreaterThan(specificity(ready));
    }
    expect(sheet).not.toContain('!important');
  });

  it('wins over a place that is already selected, and over the shadow resets that carry an id', () => {
    const mine = specificity(over().selector);
    // Tap Lone Number's card A, then drag card B onto it: A keeps `aria-pressed` and both of its dock rules.
    const dock =
      '#game .match-panel[data-match-layout="lone-number"] .lone-number-dock .match-control';
    const pressed = '#game .lone-number-dock .match-control[aria-pressed="true"]';
    expect(matchSheet).toContain(`${dock} {`);
    const selected = [...matchSheet.matchAll(/([^{};]+)\{[^{}]*\boutline\b[^{}]*\}/g)]
      .map(([, selector = '']) => selector.trim())
      .filter((selector) => selector.endsWith('[aria-pressed="true"]') && !/[(,]/.test(selector));
    expect(selected).toContain(pressed);
    for (const rule of [dock, ...selected]) expect(mine, rule).toBeGreaterThan(specificity(rule));

    // `:is()` counts as its heaviest entry, which in this reset is the overflowing dock.
    const heaviest = '.match-panel[data-overflow] .match-dock';
    expect(monochrome).toContain(`    ${heaviest},`);
    expect(mine).toBeGreaterThan(specificity(`:root[data-workspace-monochrome] #game ${heaviest}`));
  });

  it('leaves Card Janggi and the slot frames to match.css', () => {
    expect(rules).toHaveLength(3);
    for (const { selector } of [source(), over()])
      expect(selector).toMatch(
        /^(?:#game )?\.match-panel\.match-holding:not\(\[data-match-layout="janggi"\]\) [^\s,]+$/,
      );
    // The dragged piece hangs on `body`; the same guard decides whether it lights up.
    expect(ghost().selector).toBe(
      'body:has(#game .match-panel.match-holding:not([data-match-layout="janggi"]) .match-drop-over) > .match-drag-ghost',
    );
    expect(view).toContain('document.body.append(ghost)');
    // The view puts both the layout and `match-holding` on the panel, so the guard reads the right element.
    expect(view).toContain('panel.dataset.matchLayout = token(view.layout)');
    expect(view).toContain("panel.classList.toggle('match-holding'");
    for (const kept of [
      '[data-match-style="janggi-queue"] .match-drop-over {',
      '[data-match-layout="janggi"] .match-drag-source > :not(.match-badge) { opacity: .38; }',
      ':is(.match-janggi-empty, .match-janggi-used, .match-code-empty):not(.match-drop-over) {',
    ])
      expect(matchSheet).toContain(kept);
  });

  it('declares nothing that moves the layout or loads a picture', () => {
    const allowed = ['opacity', 'outline', 'outline-offset', 'filter', 'box-shadow'];
    for (const { declarations } of rules)
      for (const property of declarations.keys()) expect(allowed).toContain(property);
    expect(sheet).not.toContain('url(');
    expect(sheet).not.toContain('@');
  });
});
