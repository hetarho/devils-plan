/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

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

  it('outlines the place under the piece in a token colour, inside its own box', () => {
    const { declarations } = over();
    const [, width] =
      /^(\d+)px solid var\(--focus\)$/.exec(declarations.get('outline') ?? '') ?? [];
    expect(Number(width)).toBeGreaterThan(0);
    expect(declarations.get('outline-offset')).toBe(`-${String(width)}px`);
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
    expect(rules).toHaveLength(2);
    for (const { selector } of rules)
      expect(selector).toMatch(
        /^(?:#game )?\.match-panel\.match-holding:not\(\[data-match-layout="janggi"\]\) [^\s,]+$/,
      );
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
