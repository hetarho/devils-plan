/// <reference types="node" />
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  checkScript,
  checkSheets,
  compareDebt,
  readRules,
  TEXT_RULES,
  textSteps,
  type KitInset,
  type TextRules,
  type Violation,
} from './text-rules';

const STEP_SHEET = {
  file: 'steps.css',
  text: ':root { --type-tight: 12px; --type-note: 14px; --type-body: 16px; --type-value: 20px; }',
};
const steps = textSteps(STEP_SHEET);
const NO_RULES: TextRules = { boxes: [], wordless: [], unread: [] };

describe('reading CSS', () => {
  it('reads nested rules and at-rules, and skips comments, strings and keyframes', () => {
    const text = `
      /* .no { font-size: 1px } */
      @media (max-width: 600px) { .a, .b:is(.c, .d) { content: ';}'; color: red !important; } }
      .e { width: 1px; &::before { width: 2px } .f & { width: 3px } }
      @keyframes k { from { font-size: 1px } }`;
    expect(
      readRules({ file: 'x.css', text }).map(({ at, selectors, declarations }) => [
        at,
        selectors,
        declarations.map((item) => `${item.property}=${item.value}`),
      ]),
    ).toEqual([
      ['@media (max-width: 600px)', ['.a', '.b:is(.c, .d)'], ["content=';}'", 'color=red']],
      ['', ['.e'], ['width=1px']],
      ['', ['.e::before'], ['width=2px']],
      ['', ['.f .e'], ['width=3px']],
    ]);
  });
});

describe('text rules', () => {
  const kits = new Map<string, KitInset>([
    ['plate', { inset: { top: 8, right: 9, bottom: 8, left: 9 } }],
  ]);
  const kitSheet = {
    file: 'ui-kits.css',
    text: `:root { --kit-plate: url("/plate.webp") 48 fill / 16px round;
      --inset-plate-top: 8px; --inset-plate-right: 9px; --inset-plate-bottom: 8px; --inset-plate-left: 9px;
      --orn-seal: url("/seal.webp"); --orn-seal-width: 24px; --orn-seal-height: 20px; }`,
  };
  const run = (text: string, rules: Partial<TextRules> = {}) =>
    checkSheets(
      { sheets: [STEP_SHEET, { file: 'x.css', text }], kitSheet, kits, steps },
      { ...NO_RULES, ...rules },
    );
  const kinds = (text: string, rules?: Partial<TextRules>) =>
    run(text, rules).violations.map((item) => item.kind);

  it.each([
    'font-size: 13px',
    'font-size: 15.9px',
    'font-size: 0.85rem',
    'font-size: .74em',
    'font-size: 2em',
    'font-size: 90%',
    'font-size: 5cqw',
    'font-size: smaller',
    'font-size: max(12px, .8em)',
    'font-size: clamp(12px, 2vw, 40px)',
    'font-size: min(var(--type-body), 72cqw)',
    'font-size: calc(var(--type-note) * .9)',
    'font-size: var(--set-by-a-script, 20px)',
    'font-size: var(--type-missing)',
    '--small: 10px; font-size: var(--small)',
    'font: 700 12px/1.4 var(--font-text)',
    'font: 650 clamp(9px, 1.2vmin, 12px) / 1.2 system-ui',
    '--type-note: 10px',
  ])('fails a size below its step: %s', (text) => {
    expect(kinds(`.a { ${text} }`)).toEqual(['size']);
  });

  it.each([
    'font-size: var(--type-tight)',
    'font-size: max(var(--type-note), .74em)',
    'font-size: clamp(var(--type-tight), 2vw, 40px)',
    'font-size: clamp(24px, 5vw, 49px)',
    '--large: 20px; font-size: var(--large)',
    'font-size: inherit',
    'font: inherit',
    'font: 650 var(--type-body)/1.2 var(--font-display)',
    'font: 400 18px system-ui',
  ])('passes a size on or above its step: %s', (text) => {
    expect(kinds(`.a { ${text} }`)).toEqual([]);
  });

  it('divides the size by the zoom in a table that is zoomed', () => {
    expect(kinds('.gem-price { font-size: var(--type-body) }')).toEqual(['zoom']);
    expect(kinds('#game .auc b { font: 700 20px/1 serif }')).toEqual(['zoom']);
    expect(kinds('.grad { font-size: calc(var(--type-note) / var(--stage-zoom, 1)) }')).toEqual([]);
    expect(kinds('.gem { font-size: 32px }')).toEqual([]);
    expect(kinds('.gemstone { font-size: 16px }')).toEqual([]);
    expect(kinds(':root:has(#game .grad) .banner { font-size: 16px }')).toEqual([]);
  });

  it('keeps the steps of a table whose box divides every one of them by the zoom', () => {
    const box = (
      selector: string,
      names: Iterable<string>,
      px = (name: string) => steps.get(name),
    ) =>
      `${selector} { ${[...names].map((name) => `${name}: calc(${String(px(name))}px / var(--stage-zoom, 1));`).join(' ')} }`;
    const words = '.auc-name { font-size: var(--type-body) }';
    const all = [...steps.keys()];
    expect(kinds(`${box('#board:has(.auc, .gem)', all)} ${words}`)).toEqual([]);
    // The step holds a size that follows a picture, also where the picture is the larger one.
    const cup = (size: string) => `.auc-lot { --lot: 44px; font-size: ${size} }`;
    expect(
      kinds(
        `${box('#board:has(.auc)', all)} ${cup('max(var(--type-body), calc(var(--lot) * .42))')}`,
      ),
    ).toEqual([]);
    expect(kinds(`${box('#board:has(.auc)', all)} ${cup('calc(var(--lot) * .42)')}`)).toEqual([
      'zoom',
    ]);
    // Another table, a step left out, a size of its own and a box that is not zoomed.
    expect(kinds(`${box('#board:has(.gem)', all)} ${words}`)).toEqual(['zoom']);
    expect(kinds(`${box('#board:has(.auc)', all.slice(1))} ${words}`)).toEqual(['zoom']);
    expect(kinds(box('#board:has(.auc)', all, () => 10))).toEqual(all.map(() => 'size'));
    expect(kinds(box('.word', all))).toEqual(all.map(() => 'size'));
    expect(kinds(`${box('#board:has(.auc)', all)} .auc-pip { font-size: 16px }`)).toEqual(['zoom']);
  });

  it('holds the padding of a kit box to its insets', () => {
    const box = (padding: string) => `.a { border-image: var(--kit-plate); ${padding} }`;
    expect(kinds(box('padding: 8px 10px 7px'))).toEqual(['padding']);
    expect(kinds(box('padding: 8px 9px'))).toEqual([]);
    expect(kinds(box('padding-inline: 12px'))).toEqual(['padding']);
    expect(
      kinds(box('padding: 8px var(--inset-plate-right) 8px calc(var(--inset-plate-left) + 2px)')),
    ).toEqual([]);
    expect(kinds(`${box('padding: 9px')} @media (width < 9px) { .a { padding: 4px } }`)).toEqual([
      'padding',
    ]);
    expect(kinds(box('padding: 4px 5px; border: 4px solid transparent'))).toEqual([]);
    // Nothing says where its words start.
    expect(kinds(box(''))).toEqual(['padding']);
    const wordless = [{ file: 'x.css', selector: '.a', reason: 'a tray' }];
    expect(run(box(''), { wordless })).toEqual({ violations: [], stale: [] });
  });

  it('keeps an ornament clear of the words', () => {
    const css = (right: string) =>
      `.a { --k: var(--kit-plate) } .a::after { background: var(--orn-seal) } .b { padding: 8px ${right} 8px 9px }`;
    const boxes: TextRules['boxes'] = [
      {
        draws: ['.a', '.a::after'],
        kits: ['plate'],
        padding: ['.b'],
        ornaments: [{ name: 'seal', side: 'right' }],
      },
    ];
    expect(kinds(css('28px'), { boxes })).toEqual(['ornament']);
    const room = 'calc(var(--inset-plate-right) + var(--orn-seal-width))';
    expect(run(css(room), { boxes })).toEqual({ violations: [], stale: [] });
    expect(kinds('.a::after { background: var(--orn-seal) }')).toEqual(['ornament']);
    // An ornament drawn smaller than its file needs the room of the size it is drawn at.
    const small = boxes.map((box) => ({
      ...box,
      ornaments: [{ name: 'seal', side: 'right' as const, size: '--seal' }],
    }));
    expect(kinds(`:root { --seal: 8px } ${css('17px')}`, { boxes: small })).toEqual([]);
    expect(kinds(`:root { --seal: 8px } ${css('16px')}`, { boxes: small })).toEqual(['ornament']);
    expect(kinds(css('17px'), { boxes: small })).toEqual(['ornament']);
  });

  it('fails a fixed height smaller than its lines', () => {
    expect(kinds('.a { height: 20px; padding: 4px; font: 400 16px/1.2 serif }')).toEqual([
      'height',
    ]);
    expect(kinds('.a { font-size: 20px } .a { max-height: 22px }')).toEqual(['height']);
    expect(kinds('.a { height: 28px; padding: 4px; font: 400 16px/1.2 serif }')).toEqual([]);
    expect(kinds('.a { min-height: 8px; font-size: 16px }')).toEqual([]);
    expect(kinds('.a { max-height: 9px; overflow: auto; font-size: 16px }')).toEqual([]);
    const rows = (value: string) => `.a { border-image: var(--kit-plate) }
      .b { padding: 9px; grid-template-rows: ${value} }`;
    const boxes = [{ draws: ['.a'], kits: ['plate'], padding: ['.b'], textRows: true }];
    expect(kinds(rows('13px auto'), { boxes })).toEqual(['height']);
    expect(kinds(rows('17px auto'), { boxes })).toEqual([]);
  });

  it('names the table entries that match nothing', () => {
    const boxes = [{ draws: ['.gone'], kits: ['lost'], padding: ['.away'] }];
    const unread = [{ file: 'x.css', selector: '.a', reason: 'for a screen reader' }];
    expect(run('', { boxes, unread }).stale).toHaveLength(4);
    expect(run('.a { font-size: 1px }', { unread })).toEqual({ violations: [], stale: [] });
  });

  it('checks the sizes a script sets', () => {
    const check = (text: string) => checkScript({ file: 'x.tsx', text }, steps).length;
    expect(check("ctx.font = '700 11px serif';")).toBe(1);
    expect(check('ctx.font = `700 ${String(Math.max(11, cell * 0.5))}px serif`;')).toBe(1);
    expect(check('ctx.font = `700 ${String(Math.max(12, cell * 0.5))}px serif`;')).toBe(0);
    expect(check('<b style={{ fontSize: 13 }} />')).toBe(1);
    expect(check('<text fontSize="10" />')).toBe(1);
    expect(check("<b style={{ fontSize: 'var(--type-note)' }} />")).toBe(0);
    expect(check('<b className="flex text-xs" />')).toBe(1);
    expect(check('<b className="text-ink" />')).toBe(0);
  });

  it('fails a new violation and a listed one that is repaired', () => {
    const at = (value: string): Violation => ({
      file: 'x.css',
      selector: '.a',
      kind: 'size',
      value,
    });
    expect(compareDebt([at('1px')], [at('1px')])).toEqual({ added: [], gone: [] });
    expect(compareDebt([at('1px'), at('2px')], [at('1px')]).added).toEqual([at('2px')]);
    expect(compareDebt([], [at('1px')]).gone).toEqual([at('1px')]);
    expect(compareDebt([at('1px')], [at('1px'), at('1px')]).gone).toEqual([at('1px')]);
  });
});

describe('the committed text', () => {
  const src = new URL('../', import.meta.url);
  const publicUi = new URL('../../public/assets/ui/', import.meta.url);
  const read = (url: URL) => readFileSync(url, 'utf8');
  const sheet = (file: string) => ({ file, text: read(new URL(file, src)) });
  const paths = readdirSync(src, { recursive: true, encoding: 'utf8' }).sort();
  const siteSteps = textSteps(sheet('styles/design-system.css'));
  const kits = new Map(
    Object.entries(JSON.parse(read(new URL('ui-kits.json', publicUi))) as Record<string, KitInset>),
  );
  const kitSheet = { file: 'ui-kits.css', text: read(new URL('ui-kits.css', publicUi)) };

  it('writes the inset of every kit to the manifest and its variables', () => {
    for (const [name, { inset }] of kits) {
      expect(Object.keys(inset)).toEqual(['top', 'right', 'bottom', 'left']);
      for (const [side, depth] of Object.entries(inset)) {
        expect(depth).toBeGreaterThan(0);
        expect(kitSheet.text).toContain(`--inset-${name}-${side}: ${String(depth)}px;`);
      }
    }
  });

  it('breaks no text rule beyond the violations listed in text-debt.json', () => {
    const { violations, stale } = checkSheets(
      {
        sheets: paths.filter((path) => path.endsWith('.css')).map(sheet),
        kitSheet,
        kits,
        steps: siteSteps,
      },
      TEXT_RULES,
    );
    const scripts = paths
      .filter((path) => /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path))
      .flatMap((path) => checkScript(sheet(path), siteSteps));
    const list = new URL('../../art/text-debt.json', import.meta.url);
    const debt = existsSync(list) ? (JSON.parse(read(list)) as Violation[]) : [];
    expect(stale).toEqual([]);
    expect(compareDebt([...violations, ...scripts], debt)).toEqual({ added: [], gone: [] });
  });
});
