import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readRules } from '../../themes/text-rules.ts';

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');

const text = read('./symmetric-press.css');
const rules = readRules({ file: 'symmetric-press.css', text }).map((rule) => ({
  selector: rule.selectors.join(', '),
  at: rule.at,
  values: Object.fromEntries(rule.declarations.map((item) => [item.property, item.value])),
}));

const HOVER = '@media (hover: hover)';
const MOTION = '@media (prefers-reduced-motion: no-preference)';
const brightness = (value = '') => Number(/^brightness\(([\d.]+)\)$/.exec(value)?.[1]);
const ruleOf = (selector: string, at = '') =>
  rules.find((rule) => rule.selector === selector && rule.at === at);

describe('the press and hover looks of the Symmetry dock', () => {
  it('is imported by the game after its sheet', () => {
    expect(read('./SymmetricGame.tsx')).toContain(
      "import './symmetric.css';\nimport './symmetric-press.css';\n",
    );
  });

  it('brightens under a hovering pointer and dims when pressed, the press winning', () => {
    const hover = ruleOf('.sym-button:enabled:hover', HOVER);
    const press = ruleOf('.sym-button:enabled:active');
    expect(brightness(hover?.values.filter)).toBeGreaterThan(1);
    expect(brightness(press?.values.filter)).toBeLessThan(1);
    expect(rules.findIndex((rule) => rule === press)).toBeGreaterThan(
      rules.findIndex((rule) => rule === hover),
    );
    for (const rule of rules.filter((item) => item.selector.includes(':hover'))) {
      expect(rule.at).toBe(HOVER);
    }
  });

  it('gives a disabled button neither', () => {
    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) expect(rule.selector).toContain(':enabled:');
  });

  it('keeps the colours, pictures and chosen tab the other sheet paints', () => {
    // Only a filter and a shift: no paint, size, spacing, font, border or picture is declared.
    for (const rule of rules) {
      for (const property of Object.keys(rule.values)) {
        expect(['filter', 'translate']).toContain(property);
      }
      expect(rule.selector).not.toMatch(/::|aria-pressed/);
    }
    expect(text).not.toContain('url(');
    // Dimmed no further than a colour tab's swatch can be told apart, and less on the lit buzzer.
    const press = brightness(ruleOf('.sym-button:enabled:active')?.values.filter);
    const buzzer = brightness(ruleOf('.sym-buzzer:enabled:active')?.values.filter);
    expect(press).toBeGreaterThanOrEqual(0.75);
    expect(buzzer).toBeGreaterThan(press);
    expect(buzzer).toBeLessThan(1);
  });

  it('moves only outside quiet themes and reduced motion, and filters everywhere', () => {
    const moving = rules.filter((rule) => 'translate' in rule.values);
    expect(moving.length).toBeGreaterThan(0);
    for (const rule of moving) {
      expect(rule.at).toBe(MOTION);
      expect(rule.selector.startsWith(':root:not([data-quiet-theme]) ')).toBe(true);
    }
    for (const rule of rules.filter((item) => 'filter' in item.values)) {
      expect(rule.at).not.toContain('prefers-reduced-motion');
      expect(rule.selector).not.toContain(':root');
    }
  });
});
