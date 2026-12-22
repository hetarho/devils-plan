/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import tournament from './Tournament.tsx?raw';
import { tokenClockUrgent } from './tournament-model.ts';

// The alliance token countdown of the tournament (PLAY-7) warns in its last five seconds.

const sheet = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');

describe('alliance token countdown', () => {
  it('is urgent from five seconds left down to one', () => {
    for (const seconds of [1, 2, 3, 4, 5]) expect(tokenClockUrgent(seconds)).toBe(true);
    for (const seconds of [0, 6, 60, undefined]) expect(tokenClockUrgent(seconds)).toBe(false);
  });

  it('marks its element and leaves the rest of it as it was', () => {
    const element = [
      '<p',
      'className="observation-clock tour-clock"',
      'data-clock=""',
      "data-urgent={tokenClockUrgent(left) ? '' : undefined}",
      '>',
      "{left === undefined ? '' : tokenClockText(left, token.required)}",
      '</p>',
      '{mine && (',
    ].join(' ');
    expect(tournament.replace(/\s+/g, ' ')).toContain(element);
  });

  it('takes its look from the shared urgent rule, which the quiet themes keep still', () => {
    expect(sheet('../styles/effects.css')).toMatch(
      /^\.observation-clock\[data-urgent\] \{[^}]*animation: fx-urgent/m,
    );
    expect(sheet('../themes/workspace.css')).toMatch(
      /:root\[data-quiet-theme\]\s+:is\([^{]*\.observation-clock\[data-urgent\],[^{]*\{\s*animation: none;/,
    );
  });
});
