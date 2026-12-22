import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The compact sound button (T517): one note in both states, and a slash of our own when it is off.

const read = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8');
const tsx = read('./TopBar.tsx');
const css = read('./topbar-sound.css').replace(/\/\*[\s\S]*?\*\//g, '');

const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector = '', body = '']) => ({
  selector: selector.trim(),
  declarations: Object.fromEntries(
    body
      .split(';')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const colon = line.indexOf(':');
        return [line.slice(0, colon).trim(), line.slice(colon + 1).trim()] as const;
      }),
  ),
}));

const OFF_ICON = ".sound-toggle[aria-pressed='false'] .sound-toggle-icon";

describe('sound button markup', () => {
  it('shows the same note in both states, with no combining slash', () => {
    expect(tsx).toMatch(/<span className="sound-toggle-icon" aria-hidden="true">\s*♪\s*<\/span>/);
    expect(tsx).not.toContain('\u0338');
    expect(tsx).toContain("import './topbar-sound.css';");
  });

  it('keeps its labels, pressed and disabled states and class names', () => {
    expect(tsx).toContain('className="frame secondary sound-toggle"');
    expect(tsx).toContain('aria-pressed={on}');
    expect(tsx).toContain('disabled={theme.quiet}');
    expect(tsx).toContain(
      `<span className="sound-toggle-label">{on ? '소리 켜짐' : '소리 꺼짐'}</span>`,
    );
  });
});

describe('sound-off slash', () => {
  it('styles only the icon of a button that is not pressed', () => {
    expect(rules.map((rule) => rule.selector)).toEqual([OFF_ICON, `${OFF_ICON}::after`]);
    expect(css).not.toContain('@');
  });

  it('draws a thin rotated line, centred on the icon and short enough for the button', () => {
    const [icon, line] = rules;
    expect(icon?.declarations).toEqual({ position: 'relative' });
    expect(line?.declarations).toMatchObject({
      content: "''",
      position: 'absolute',
      top: '50%',
      left: '50%',
    });
    expect(line?.declarations.transform).toMatch(
      /^translate\(-50%, -50%\) rotate\(-?[1-9]\d*deg\)$/,
    );
    const thickness = /^([\d.]+)px solid currentColor$/.exec(
      line?.declarations['border-top'] ?? '',
    );
    expect(Number(thickness?.[1])).toBeGreaterThanOrEqual(1.5);
    expect(Number(thickness?.[1])).toBeLessThanOrEqual(2);
    const length = /^([\d.]+)px$/.exec(line?.declarations.width ?? '');
    expect(Number(length?.[1])).toBeGreaterThan(0);
    // The button is 32×30 px in the narrow top bar of a game.
    expect(Number(length?.[1])).toBeLessThanOrEqual(30);
  });

  it('leaves display, box, font, pictures and colours to the existing sheets', () => {
    for (const property of rules.flatMap((rule) => Object.keys(rule.declarations))) {
      expect(property).not.toMatch(/^(display|height|padding|margin|font|color|background)/);
      expect(property).not.toMatch(/^(min|max)-|-size$/);
    }
    expect(css).not.toContain('url(');
    expect(css).not.toMatch(/#[\da-f]{3,8}\b|\b(rgb|hsl|hwb|lab|lch|oklab|oklch|color)a?\(/i);
  });
});
