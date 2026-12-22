/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { readRules } from '../../themes/text-rules.ts';
import { HoldBidGame } from './HoldBidGame.tsx';
import type { HoldBidView } from './hold-bid-model.ts';

type Table = HoldBidView['table'];

/** What a spectator is sent: no `me`. */
const watched: Table = {
  stage: 'result',
  countEndsAt: 9_000,
  seats: [
    { id: 'a', name: '방장', markers: 1 },
    { id: 'b', name: '손님', markers: 0 },
    { id: 'c', name: '셋째', markers: 0 },
  ],
  last: { winner: 'a', tenths: 23 },
};
const table: Table = { ...watched, me: { index: 1 } };

/** The marks of each seat of the strip, in seat order. */
function marks(change: Partial<Table> = {}, base: Table = table) {
  const game: HoldBidView = {
    layout: 'hold-bid',
    turn: 'auction/0/0',
    help: '',
    groups: [],
    table: { ...base, ...change },
  };
  const markup = renderToStaticMarkup(
    createElement(HoldBidGame, {
      game,
      serverTime: 9_500,
      onPlay: () => false,
      send: () => false,
      children: (parts) => parts.table,
    }),
  );
  return [...markup.matchAll(/<li class="hold-bid-seat"([^>]*)>/g)].map(([, attributes = '']) =>
    [...attributes.matchAll(/([\w-]+)=/g)].map(([, name]) => name).join(' '),
  );
}

describe('hold-bid seat marks', () => {
  it('marks my own seat and the winner of the result on show', () => {
    expect(marks()).toEqual(['data-winner', 'data-me', '']);
    expect(marks({ me: { index: 0 } })).toEqual(['data-me data-winner', '', '']);
    expect(marks({ last: { winner: null, tenths: 0 } })).toEqual(['', 'data-me', '']);
  });

  it('marks no own seat for a spectator', () => {
    expect(marks({}, watched)).toEqual(['data-winner', '', '']);
    expect(marks({ stage: 'bid' }, watched)).toEqual(['', '', '']);
  });

  it('shows only my own seat while an auction runs, whoever holds and whoever won before', () => {
    for (const stage of ['gather', 'count', 'bid'] as const) {
      for (const holding of [true, false]) {
        const me = { index: 1, holding };
        expect(marks({ stage, me })).toEqual(['', 'data-me', '']);
      }
    }
  });
});

describe('hold-bid seat sheet', () => {
  const file = 'hold-bid-seats.css';
  const text = readFileSync(new URL(file, import.meta.url), 'utf8');
  const rules = readRules({ file, text });
  const declared = (selector: string) =>
    Object.fromEntries(
      rules
        .filter((rule) => rule.selectors.includes(selector))
        .flatMap((rule) => rule.declarations.map((item) => [item.property, item.value])),
    );

  it('paints the marks without a size, a picture or a mark of its own', () => {
    expect(text).not.toContain('url(');
    for (const { selectors, declarations } of rules) {
      for (const selector of selectors) {
        expect(selector).toMatch(
          /^(:root\[data-image-free\] )?\.hold-bid-seat\[data-(me|winner)\]$/,
        );
      }
      for (const { property } of declarations) {
        expect(property).toMatch(/^(background|box-shadow|border-color|color|outline)(-|$)/);
      }
    }
  });

  it('gives my seat a filled bar on a lit ground and the winner a ring and a glow, side by side', () => {
    const me = declared('.hold-bid-seat[data-me]');
    const winner = declared('.hold-bid-seat[data-winner]');
    expect(me.background).toMatch(/var\(--ink-amber\) 6px,\s*color-mix\(/);
    expect(winner['box-shadow']).toMatch(/0 0 0 2px var\(--ink-amber\),\s*0 0 12px/);
    // Neither rule overrides the other's mark on a seat that is both.
    expect(me).not.toHaveProperty('box-shadow');
    expect(winner).not.toHaveProperty('background');
  });

  it('lights my seat with theme tokens alone in the image-free themes', () => {
    const { background } = declared(':root[data-image-free] .hold-bid-seat[data-me]');
    expect(background).toMatch(/var\(--ink-amber\) 6px/);
    expect(background).toContain('var(--workspace-raised)');
    expect(background).not.toContain('#');
    expect(declared('.hold-bid-seat[data-winner]')['box-shadow']).not.toContain('#');
  });
});
