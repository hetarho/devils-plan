/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readRules } from '../themes/text-rules.ts';

// The last screen of a tournament, read from its files: my row is marked and the rows land in order (T527).

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');
const screen = read('Tournament.tsx');
const rules = readRules({ file: 'tour-final.css', text: read('tour-final.css') });
const declarations = rules.flatMap((rule) => rule.declarations);

describe('final standings', () => {
  it('marks my row and delays each row as the round ranking does', () => {
    const list = /<ol className="tour-standings">[\s\S]*?<\/ol>/.exec(screen)?.[0] ?? '';
    expect(list).toContain("{...(id === view.selfId ? { 'data-self': '' } : {})}");
    expect(list).toContain('style={{ animationDelay: `${String(Math.min(index, 10) * 70)}ms` }}');
    expect(screen).toContain("import './tour-final.css';");
  });

  it('draws my row with a layer of its own and leaves the champion ring alone', () => {
    expect(rules.flatMap((rule) => rule.selectors)).toEqual([
      '.tour-standings li[data-self]',
      '.tour-standings li[data-self]::before',
    ]);
    expect(declarations.map((item) => item.property)).toContain('background');
    expect(declarations.map((item) => item.property)).not.toContain('box-shadow');
  });

  it('is static and does not change the row height', () => {
    for (const { property } of declarations) {
      expect(property).not.toMatch(
        /^(animation|transition|padding|margin|font|border|grid|gap|width|height|min-|max-|line-height)/,
      );
    }
  });

  it('keeps the rows still in the quiet themes and under reduced motion', () => {
    const quiet = readRules({ file: 'workspace.css', text: read('../themes/workspace.css') });
    expect(
      quiet.some(
        (rule) =>
          rule.selectors.some(
            (selector) =>
              selector.startsWith(':root[data-quiet-theme]') &&
              selector.includes('.tour-standings li'),
          ) &&
          rule.declarations.some((item) => `${item.property}:${item.value}` === 'animation:none'),
      ),
    ).toBe(true);
    expect(read('../styles/effects.css')).toMatch(
      /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\*::after \{ animation-duration: \.01ms !important;/,
    );
  });
});
