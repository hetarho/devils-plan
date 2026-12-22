/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { GameWarning } from './GameWarning.tsx';
import { createWarningStore, repeatCue, shownWarning } from './warnings.ts';
import type { WarningStore } from './warnings.ts';

// The motion of the private warning (PLAY-8, T512): it arrives once, answers a repeat, and holds still for
// viewers who asked for less motion and in the quiet themes.

const read = (path: string) =>
  readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const sheet = read('./styles/warning.css');

/** The body of the block that `head` opens, braces matched. */
function block(head: string): string {
  const start = sheet.indexOf(`${head} {`);
  if (start < 0) throw new Error(`no block: ${head}`);
  const open = sheet.indexOf('{', start);
  let depth = 0;
  for (let at = open; at < sheet.length; at += 1) {
    if (sheet[at] === '{') depth += 1;
    if (sheet[at] === '}') depth -= 1;
    if (depth === 0) return sheet.slice(open + 1, at).trim();
  }
  throw new Error(`unclosed block: ${head}`);
}

const MOVING = '@media (prefers-reduced-motion: no-preference)';
const LOUD = ':root:not([data-quiet-theme]) .game-warning';

/** The markup of the warning as the store stands; a static render reads a store's initial state. */
function markup(store: WarningStore): string {
  return renderToStaticMarkup(
    createElement(GameWarning, {
      store: { ...store, getInitialState: store.getState },
      connectionLost: false,
      returnFocus: () => null,
    }),
  );
}

describe('refusal count', () => {
  it('counts every refusal while the warning is up, the same text included', () => {
    const store = createWarningStore();
    const cues = [repeatCue(store.getState())];
    for (let shown = 1; shown <= 4; shown += 1) {
      store.getState().show('낼 수 없는 카드예요.');
      expect(store.getState().refusals).toBe(shown);
      cues.push(repeatCue(store.getState()));
    }
    expect(cues).toEqual([undefined, undefined, 'even', 'odd', 'even']);
    store.getState().reconnected();
    expect(store.getState().refusals).toBe(4);
    expect(shownWarning(store.getState(), true)).toEqual({
      text: '낼 수 없는 카드예요.',
      connection: false,
    });
  });

  it('tells the same refusal after a retry that cleared the warning, and starts over for another', () => {
    const store = createWarningStore();
    store.getState().show('다시');
    store.getState().clear();
    expect(shownWarning(store.getState(), false)).toBeNull();
    expect(markup(store)).not.toMatch(/data-re/);
    store.getState().show('다시');
    // Back from hidden it is a return, which arrives anew; a repeat on the shown warning is not.
    expect(markup(store)).toContain('data-refusals="2" data-repeat="even" data-returned=""');
    store.getState().show('다시');
    expect(markup(store)).toContain('data-refusals="3" data-repeat="odd"');
    expect(markup(store)).not.toContain('data-returned');
    store.getState().clear();
    expect(repeatCue(store.getState())).toBeUndefined();
    store.getState().show('다른 까닭');
    expect(store.getState().refusals).toBe(1);
    expect(repeatCue(store.getState())).toBeUndefined();
  });

  it('starts over once the player dismisses the warning', () => {
    const store = createWarningStore();
    store.getState().show('다시');
    store.getState().show('다시');
    store.getState().dismiss(false);
    expect(store.getState().refusals).toBe(0);
    store.getState().show('다시');
    expect(store.getState().refusals).toBe(1);
    expect(repeatCue(store.getState())).toBeUndefined();
  });

  it('puts the count and the cue on the element, and changes nothing else on a repeat', () => {
    const store = createWarningStore();
    expect(markup(store)).not.toMatch(/data-re/);
    store.getState().show('다시');
    const first = markup(store);
    expect(first).toContain('data-refusals="1"');
    expect(first).not.toContain('data-repeat');
    expect(first).toContain('<p id="game-warning-text" role="alert">다시</p>');
    expect(first).toContain('id="dismiss-game-warning"');
    store.getState().show('다시');
    const second = markup(store);
    expect(second).toContain('data-refusals="2" data-repeat="even"');
    expect(second.replace('data-refusals="2" data-repeat="even"', 'data-refusals="1"')).toBe(first);
  });
});

describe('warning sheet', () => {
  it('is imported by the warning', () => {
    expect(read('./GameWarning.tsx')).toContain("import './styles/warning.css';");
  });

  it('arrives once within a quarter second, fading in and moving', () => {
    const arrive = /^animation: warning-arrive (\d*\.\d+)s ease-out;$/.exec(
      block(`${LOUD}:not([hidden])`),
    );
    expect(Number(arrive?.[1])).toBeGreaterThan(0);
    expect(Number(arrive?.[1])).toBeLessThanOrEqual(0.25);
    expect(block('@keyframes warning-arrive')).toMatch(
      /^from \{ opacity: 0; translate: [^;]+; \}$/,
    );
    expect(sheet).not.toContain('infinite');
  });

  it('restarts the same short cue on each repeat by alternating two names', () => {
    for (const cue of ['even', 'odd']) {
      expect(block(`${LOUD}[data-repeat="${cue}"]:not([hidden])`)).toBe(
        `animation: warning-again-${cue} .36s ease-out;`,
      );
    }
    expect(block('@keyframes warning-again-even')).toContain('translate: -6px 0');
    expect(block('@keyframes warning-again-odd')).toBe(block('@keyframes warning-again-even'));
  });

  it('arrives before the cue when a repeat brings the hidden warning back', () => {
    const arrival = /^animation: (.+);$/.exec(block(`${LOUD}:not([hidden])`))?.[1] ?? '';
    const lasts = arrival.split(' ')[1] ?? '';
    expect(lasts).toMatch(/s$/);
    for (const cue of ['even', 'odd']) {
      expect(block(`${LOUD}[data-returned][data-repeat="${cue}"]:not([hidden])`)).toBe(
        `animation: ${arrival}, warning-again-${cue} .36s ease-out ${lasts};`,
      );
    }
  });

  it('moves only where motion is welcome, and marks a repeat steadily elsewhere', () => {
    const moving = block(MOVING);
    // Every animation sits in the no-preference block, on a root without the quiet theme.
    expect(sheet.replace(moving, '')).not.toContain('animation:');
    for (const rule of moving.split('\n')) expect(rule.trim().startsWith(LOUD)).toBe(true);

    const reduced = block('@media (prefers-reduced-motion: reduce)');
    const outlines = { even: 'solid', odd: 'dashed' };
    for (const [cue, style] of Object.entries(outlines)) {
      const steady = `.game-warning[data-repeat="${cue}"] { outline: 2px ${style} currentColor; }`;
      expect(reduced).toContain(steady);
      expect(sheet).toContain(`:root[data-quiet-theme] ${steady}`);
    }
  });

  it('declares nothing that could change the place, size or text', () => {
    const properties = [...sheet.matchAll(/[{;]\s*([a-z-]+):\s[^;{}]+(?=;)/g)].map(
      ([, property]) => property,
    );
    // Each declaration ends in a semicolon, so none escapes the match.
    expect(properties).toHaveLength(sheet.split(';').length - 1);
    for (const property of properties) {
      expect(property).toMatch(/^(opacity|translate|animation|outline|box-shadow)$/);
    }
    expect(sheet).not.toContain('url(');
  });
});
