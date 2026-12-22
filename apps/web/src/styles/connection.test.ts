/// <reference types="node" />
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// The lost-connection line outside a game (T519). Read from disk: Vitest hands out no stylesheet text.

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (path: string) => readFileSync(join(root, path), 'utf8');
const bare = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');

// Whitespace collapsed, so the formatter's line breaks do not matter.
const sheet = bare(read('src/styles/connection.css')).replace(/\s+/g, ' ');
const playCss = read('src/play/styles/play.css');
const app = read('src/App.tsx');

const GAME = '#game:not([hidden])';
const LINE = `body:not(:has(${GAME})) main.shell[data-connection]:not([data-connection='open'])::before`;
const MOTION = '@media (prefers-reduced-motion: no-preference) {';

/** The declarations of the first rule with exactly this selector in the given css. */
function rule(css: string, selector: string): Record<string, string> {
  const at = css.indexOf(`${selector} {`);
  expect(at).toBeGreaterThanOrEqual(0);
  const body = css.slice(css.indexOf('{', at) + 1, css.indexOf('}', at));
  return Object.fromEntries(
    body
      .split(';')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const colon = line.indexOf(':');
        return [
          line.slice(0, colon),
          line
            .slice(colon + 1)
            .replace(/\s+/g, ' ')
            .trim(),
        ];
      }),
  );
}

const [still = '', moving = ''] = sheet.split(MOTION);
const line = rule(still, LINE);

describe('connection line', () => {
  it('is a thin amber line at the top edge while the connection is not open', () => {
    expect(app).toContain("import './styles/connection.css';");
    expect(app).toContain('data-connection={status}');
    expect(read('src/net/socket.ts')).toMatch(/type ConnectionStatus = [^;]*'open'/);
    expect(still.trim().startsWith(LINE)).toBe(true);
    expect(line).toMatchObject({
      content: "''",
      position: 'fixed',
      inset: '0 0 auto',
      background: 'var(--ink-amber)',
      'pointer-events': 'none',
    });
    expect(['2px', '3px']).toContain(line.height);
  });

  it('stays invisible for about 1.5 s and then stays, whatever the durations become', () => {
    expect(line.opacity).toBe('0');
    expect(line.animation).toBe('connection-line-in 0.3s ease-out 1.5s forwards');
    expect(sheet).toContain('@keyframes connection-line-in { to { opacity: 1; } }');
  });

  it('leaves a game to its own warning, by the condition of play.css', () => {
    expect(playCss).toContain(`body:has(${GAME})`);
    const selectors = sheet.match(/[^{}\n]*::before/g) ?? [];
    expect(selectors).toHaveLength(2);
    for (const selector of selectors) expect(selector).toContain(LINE);
  });

  it('breathes only outside quiet themes and without a reduced-motion preference', () => {
    expect(still).not.toContain('infinite');
    const breathing = rule(moving, `:root:not([data-quiet-theme]) ${LINE}`);
    expect(Object.keys(breathing)).toEqual(['animation']);
    expect(breathing.animation).toMatch(
      /^connection-line-in 0.3s ease-out 1.5s forwards, connection-line-breathe [\d.]+s .* infinite alternate$/,
    );
  });

  it('takes a free pseudo-element, under the sheet, and styles nothing else', () => {
    const others = ['src', 'public'].flatMap((dir) =>
      readdirSync(join(root, dir), { recursive: true, encoding: 'utf8' })
        .filter((name) => name.endsWith('.css') && !name.endsWith('connection.css'))
        .map((name) => bare(read(join(dir, name)))),
    );
    expect(others.length).toBeGreaterThan(5);
    const taken = /((^|[\s>+~,{}(])main|\.shell)(?![\w-])[^\s>+~,{}]*::?before\b/m;
    for (const css of others) expect(css).not.toMatch(taken);

    const layers = [...read('src/styles/sheet.css').matchAll(/z-index: (\d+)/g)].map((m) =>
      Number(m[1]),
    );
    expect(layers.length).toBeGreaterThan(1);
    expect(Number(line['z-index'])).toBeLessThan(Math.min(...layers));

    expect(sheet).not.toMatch(/url\(|font|padding|margin|width/);
    expect(sheet.match(/content:[^;]*;/g)).toEqual(["content: '';"]);
  });
});
