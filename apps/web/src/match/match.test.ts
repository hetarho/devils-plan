import { GAMES, loadEngine } from '@archive/engine';
import { describe, expect, it } from 'vitest';
import { CUSTOM_SCREENS, SCREENS, screenFor } from '../games/index.ts';
import { HIT, PROPS, artFor, crop, frameAt } from './match-art.ts';
import {
  accepts,
  hiLoCap,
  hiLoHandColumns,
  hiLoLeftover,
  informative,
  loneNumberHeading,
  looks,
  relocated,
} from './match-model.ts';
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

  const seats = ['나', '아주긴이름', '도윤', '서아'].map((name) => ({ name, bot: false }));

  it('reveals only the room objects exposed by the current vault view', async () => {
    const engine = await loadEngine('vault');
    let { state } = engine.create({}, 4, seats, 0);
    const pictures = (viewer: number | 'spectator' = 0) => {
      const { boards, phase } = engine.view(state, viewer) as { boards: Surface[]; phase: string };
      return boards.flatMap(
        (board) =>
          board.cells?.map((cell) => artFor('vault', 'cell', cell ?? undefined, board, phase)) ??
          [],
      );
    };
    const act = (action: unknown) => {
      const next = engine.act(state, 0, action, 0);
      if ('reason' in next) throw new Error(next.reason);
      state = next.state;
    };
    expect(pictures('spectator')).toEqual([]);
    expect(pictures().map((pic) => pic?.prop)).toEqual([
      'bed',
      'vanity',
      'sofa',
      'gym',
      'dress',
      'wall',
      'snack',
      'glass',
      'board',
    ]);
    expect(pictures().map((pic) => pic?.frame)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    act({ type: 'inspect', part: 'vanity' });
    expect(pictures()[1]).toMatchObject({ prop: 'outlet', frame: 9 });
    act({ type: 'tear', part: 'outlet' });
    expect(pictures()[1]).toMatchObject({ prop: 'socket', frame: 10 });
    expect(pictures()[5]?.prop).toBe('wall');
    act({ type: 'insert' });
    expect(pictures()[1]).toMatchObject({ prop: 'keyed', frame: 11 });
    expect(pictures()[5]).toMatchObject({ prop: 'marked-wall', frame: 5 });
    act({ type: 'tear', part: 'wall' });
    expect(pictures().some(Boolean)).toBe(false);

    // Skip solving the mosaic. The engine still builds the seal, challenge and final views.
    state = Object.assign({}, state, { phase: 'vault' });
    expect(pictures()[0]).toMatchObject({ prop: 'seal', frame: 13 });
    act({ type: 'challenge' });
    expect(pictures(1)).toEqual([]);
    expect(pictures().map((pic) => pic?.prop)).toEqual(['tower', 'prize-token', 'tower']);
    const reach = state;
    act({ type: 'reach', way: 'topple' });
    expect(pictures().map((pic) => pic?.prop)).toEqual(['fallen', undefined, 'fallen']);
    act({ type: 'curse', target: 'p1' });
    const finished = pictures();
    expect(finished.map((pic) => pic?.prop)).toEqual(['stone', undefined, 'stone']);
    state = Object.assign({}, reach, { clear: true });
    act({ type: 'reach', way: 'careful' });
    expect(pictures()).toEqual(finished);
  });

  it('keeps Either Or ballots, captain votes and tokens separate from nested and ordinary moves', async () => {
    const engine = await loadEngine('branch-choice');
    const { state } = engine.create({}, 4, seats, 0);
    const pictures = (stage = {}, viewer: number | 'spectator' = 0) => {
      const { groups, phase } = engine.view(Object.assign({}, state, stage), viewer) as {
        groups: Surface[];
        phase: string;
      };
      return groups.flatMap(
        (group) =>
          group.controls?.map((model) => artFor('branch-choice', 'control', model, group, phase)) ??
          [],
      );
    };
    expect(pictures({}, 'spectator')).toEqual([]);
    expect(pictures().map((pic) => pic?.frame)).toEqual([3, 4]);
    const pledge = pictures({ ballot: 8, purses: { p0: 2 }, stakes: { out: 1, life: 2 } });
    expect(pledge.map((pic) => pic?.prop)).toEqual(['ballot', 'pledge', 'pledge', 'ballot']);
    const members = ['p0', 'p1', 'p2'];
    const squad = { members, label: '한 팀', won: true, hits: {}, votes: {} };
    const captains = pictures({ phase: 'captain', squads: [squad] });
    expect(captains.map((pic) => pic?.prop)).toEqual(['captain', 'captain', 'captain']);
    expect(captains[1]?.inset).toBe('detail');
    const tokens = pictures({
      phase: 'token',
      ladder: [...members, 'p3'],
      zone: { p0: 'life', p1: 'jail', p2: 'life', p3: 'out' },
    });
    expect(tokens.map((pic) => pic?.prop)).toEqual(['alliance', undefined]);
    const vote = { action: { type: 'vote', choice: 0 } };
    expect(artFor('coin-trace', 'control', vote, {})?.prop).toBe('reset-button');
    expect(artFor('branch-choice', 'control', vote, {}, 'poker')).toBeUndefined();
    expect(artFor('branch-choice', 'cell', vote, {}, 'vote')).toBeUndefined();
    expect(
      artFor('branch-choice', 'control', { action: { type: 'count' } }, {}, 'cubes'),
    ).toBeUndefined();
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

  it('writes 하나와 스물 facts as the table shows them (T341)', () => {
    // the cap only while a betting round is open; its place is kept at discard, equation and reveal
    expect(hiLoCap('bet', 17)).toEqual({ shown: true, text: '베팅 한도 17칩' });
    for (const phase of ['discard', 'equation', 'reveal', 'finished'])
      expect(hiLoCap(phase, 0)).toEqual({ shown: false, text: '베팅 한도 —' });
    // a hand of seven to ten cards: one row, or two even rows
    expect(hiLoHandColumns(7)).toEqual({ one: 7, two: 4 });
    expect(hiLoHandColumns(10)).toEqual({ one: 10, two: 5 });
    // a pot no seat won is carried only while a round follows (GAMES-26)
    const name = (id: string) => (id === 'p2' ? '둘째' : undefined);
    expect(hiLoLeftover({ carried: 0 }, name)).toBeNull();
    expect(hiLoLeftover({ carried: 6, final: false }, name)).toEqual({ text: '이월 판돈 6칩' });
    expect(hiLoLeftover({ carried: 41, final: true, heir: 'p2' }, name)).toEqual({
      name: '둘째',
      text: '남은 판돈 41칩',
    });
    expect(hiLoLeftover({ carried: 38, final: true, heir: null }, name)).toEqual({
      text: '남은 판돈 38칩 주인 없음',
    });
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
