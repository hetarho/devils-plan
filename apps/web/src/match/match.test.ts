import { GAMES, loadEngine } from '@archive/engine';
import { describe, expect, it } from 'vitest';
import { CUSTOM_SCREENS, SCREENS, screenFor } from '../games/index.ts';
import { HIT, PROPS, artFor, crop, frameAt } from './match-art.ts';
import { accepts, informative, loneNumberHeading, looks, relocated } from './match-model.ts';
import type { Look, Model, Surface } from './match-model.ts';

// The pure decisions of the ported match renderer (T166): which picture a move gets (DESIGN-11), which pieces
// moved between two drawings, which board is only consulted, and which screen each catalogue game uses.

describe('match art', () => {
  it('places a frame of a 4×4 sheet as the legacy background position', () => {
    expect(frameAt(0)).toBe('0% 0%');
    expect(frameAt(5)).toBe(`${String(100 / 3)}% ${String(100 / 3)}%`);
    expect(crop('/a.webp', 3, [0, 0, 1, 1])).toEqual({
      image: 'url("/a.webp")',
      size: '400.000% 400.000%',
      position: '100.000% 0.000%',
    });
  });

  it('draws the object a move stands for, by game', () => {
    expect(
      artFor('word-compass', 'control', { action: { type: 'envelope', index: 2 } }, {}),
    ).toMatchObject({
      prop: 'sealed-envelope',
      mark: '3',
    });
    expect(artFor('secret-code', 'control', { action: { type: 'buzz' } }, {})).toMatchObject({
      frame: PROPS.buzzer,
      lit: PROPS['buzzer-lit'],
    });
    const raises = { controls: [1, 3, 5].map((amount) => ({ action: { type: 'raise', amount } })) };
    expect(
      artFor('draw-limit', 'control', { action: { type: 'raise', amount: 5 } }, raises)?.prop,
    ).toBe('chip-stack');
    expect(
      artFor('draw-limit', 'control', { action: { type: 'raise', amount: 3 } }, raises),
    ).toBeUndefined();
    const gauge = { style: 'hit-gauge', cells: [{ role: 'sum', tone: 'over' }] };
    expect(artFor('draw-limit', 'cell', { role: 'limit' }, gauge)?.frame).toBe(
      HIT['limit-plaque-over'],
    );
    expect(artFor('market', 'cell', { tone: 'red', sold: 2 }, { style: 'market' })).toMatchObject({
      prop: 'stock-plaque-up',
      mark: '2',
    });
    expect(artFor('vault', 'control', { action: { type: 'buzz' } }, {})?.prop).toBe('buzzer');
    expect(artFor('vault', 'cell', { text: '1' }, { style: 'mosaic' })).toBeUndefined();
  });
});

describe('match model', () => {
  const look = (text: string, tone = ''): Look => looks({ text }, tone);

  it('finds a piece that moved and ignores a number ticking over', () => {
    const before = new Map([
      ['b1-0', look('말')],
      ['b1-1', look('')],
      ['b1-2', look('3')],
    ]);
    const after = new Map([
      ['b1-0', look('')],
      ['b1-1', look('말')],
      ['b1-2', look('4')],
    ]);
    expect([...relocated(before, after)]).toEqual([['b1-1', 'b1-0']]);
  });

  it('files records away and keeps what can be played or is marked keep', () => {
    expect(informative({ label: '순위', cells: [{ text: '1' }] })).toBe(true);
    expect(informative({ label: '순위', cells: [{ action: { type: 'pick' } }] })).toBe(false);
    expect(informative({ label: '기록', keep: true, cells: [] })).toBe(false);
    expect(informative({ label: '판', role: 'info', cells: [] })).toBe(true);
  });

  it('submits a 외로운 숫자 pair as the renderer does: the held card dropped on a second card', async () => {
    // T311: the generic screen has no multi-pick; a pair is a drag that ends on a drop, merged into one payload.
    const engine = await loadEngine('lone-number');
    const seats = [1, 2, 3].map((n) => ({ name: `자리${String(n)}`, bot: false }));
    const { state } = engine.create({}, 4, seats, 0);
    const view = engine.view(state, 0) as { groups: { controls: Model[] }[] };
    const cards = view.groups[0]?.controls ?? [];
    expect(cards).toHaveLength(8);
    const [held, target] = cards;
    expect(held?.drag && accepts(target, held.drag)).toBe(true);
    const payload = { ...held?.drag, ...target?.drop };
    const result = engine.act(state, 0, payload, 0);
    expect('reason' in result).toBe(false);
  });

  it('heads 외로운 숫자 with a step only for the seat that can still make it', async () => {
    // T340: a seat that has put its pair out and anyone watching read that the table waits, not "카드 두 장 내기".
    const engine = await loadEngine('lone-number');
    const seats = [1, 2, 3].map((n) => ({ name: `자리${String(n)}`, bot: false }));
    const { state } = engine.create({}, 4, seats, 0);
    const read = (from: unknown, viewer: number | 'spectator') =>
      engine.view(from, viewer) as { phase: string; groups: Surface[] };
    const heading = (from: unknown, viewer: number | 'spectator') => {
      const view = read(from, viewer);
      return loneNumberHeading(view.phase, view.groups);
    };
    expect(heading(state, 0)).toBe('카드 두 장 내기');
    expect(heading(state, 'spectator')).toBe('모두 낼 때까지 기다리는 중');
    const [held, target] = read(state, 0).groups[0]?.controls ?? [];
    const put = engine.act(state, 0, { ...held?.drag, ...target?.drop }, 0);
    if ('reason' in put) throw new Error(put.reason);
    expect(heading(put.state, 0)).toBe('모두 낼 때까지 기다리는 중');
    expect(heading(put.state, 1)).toBe('카드 두 장 내기');
    expect(loneNumberHeading('keep', [{ style: 'lone-number-keep', controls: [{}] }])).toBe(
      '한 장 남기기',
    );
    expect(loneNumberHeading('keep', [])).toBe('모두 남길 때까지 기다리는 중');
    expect(loneNumberHeading('finished', [])).toBeUndefined();
  });

  it('takes a drop only from the places it names', () => {
    expect(accepts({ drop: { slot: 1 }, dropFrom: ['hand'] }, { from: 'hand' })).toBe(true);
    expect(accepts({ drop: { slot: 1 }, dropFrom: ['hand'] }, { from: 'slot' })).toBe(false);
    expect(accepts({ drop: { slot: 1 } }, {})).toBe(true);
    expect(accepts({}, {})).toBe(false);
  });
});

describe('screens', () => {
  it('maps every catalogue game to the generic renderer or its own screen', () => {
    expect(SCREENS.size).toBe(GAMES.length);
    const custom = [...SCREENS].filter(([, screen]) => screen.kind === 'custom').map(([id]) => id);
    expect(custom.sort()).toEqual(CUSTOM_SCREENS.filter((id) => id !== 'garden').sort());
    expect(screenFor('card-program')).toEqual({ kind: 'match' });
    expect(screenFor('branch-choice', { garden: {} })).toEqual({ kind: 'custom', id: 'garden' });
  });
});
