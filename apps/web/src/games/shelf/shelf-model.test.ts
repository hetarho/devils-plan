import { describe, expect, it } from 'vitest';
import {
  canPass,
  canPlace,
  logLines,
  newPlacement,
  rackOf,
  redealt,
  seatOrder,
  slots,
  trayKind,
  turnKey,
  turnParts,
} from './shelf-model.ts';
import type { HeavyView } from './shelf-model.ts';

// The decisions of Heavy 13's screen (T168): which stand a rock may go to, what each slot draws and the lines the
// table reads out.

function table(extra: Partial<HeavyView> = {}): HeavyView {
  return {
    phase: 'place',
    turn: 5,
    round: 2,
    limit: 14,
    stacks: [[3, 4], [], [6, 6, 1]],
    placed: [{ id: 'b', weight: 4, tint: 3, stack: 0, round: 2, penalty: 0 }],
    result: null,
    dueAt: null,
    firstId: 'a',
    seats: [
      {
        id: 'a',
        name: '가',
        bot: false,
        penalty: 1,
        passed: false,
        departed: false,
        locked: true,
        choice: { weight: 2, tint: 1 },
      },
      {
        id: 'b',
        name: '나',
        bot: true,
        penalty: 0,
        passed: false,
        departed: false,
        locked: true,
        choice: { weight: 4, tint: 3 },
      },
    ],
    activeId: 'a',
    forced: false,
    order: ['a'],
    ...extra,
  };
}

describe('the stands', () => {
  it('lets a rock go to its chip colour, or anywhere with the rainbow chip, only on my turn', () => {
    expect(canPlace(table(), 'a', 1)).toBe(true);
    expect(canPlace(table(), 'a', 0)).toBe(false);
    expect(canPlace(table({ activeId: 'b' }), 'a', 1)).toBe(false);
    const wild = table({
      seats: table().seats.map((seat) => ({ ...seat, choice: { weight: 2, tint: 3 } })),
    });
    expect([0, 1, 2].map((index) => canPlace(wild, 'a', index))).toEqual([true, true, true]);
    expect(canPlace(table({ phase: 'reveal' }), 'a', 1)).toBe(false);
  });

  it('draws the newest eight rocks, counts the rest and warns near the limit', () => {
    const rack = rackOf([1, 1, 1, 1, 1, 1, 1, 1, 2, 3], 0);
    expect(rack.top).toEqual([3, 2, 1, 1, 1, 1, 1, 1]);
    expect(rack.more).toBe(2);
    expect(rack.sum).toBe(13);
    expect(rack.near).toBe(true);
    expect([rack.shade, rack.count]).toEqual(['적색', 10]);
    expect(rackOf([3, 4], 1).near).toBe(false);
    expect(rackOf([6, 6, 1], 2).label).toBe('청색 받침대 · 무게 합 13');
  });
});

describe('the slots', () => {
  it('keeps seat order while choosing and reads in placing order while placing', () => {
    expect(seatOrder(table({ phase: 'select' }))).toEqual(['a', 'b']);
    expect(seatOrder(table())).toEqual(['a', 'b']);
    expect(seatOrder(table({ order: ['b', 'a'] }))).toEqual(['b', 'a']);
  });

  it('shows only my own choice before the reveal, a card for the others', () => {
    const [mine, other] = slots(table({ phase: 'select' }), 'a');
    expect(mine?.bet).toEqual({ rock: 2, card: false, chip: 1 });
    expect(other?.bet).toEqual({ card: true });
    expect(other?.hint).toBe('제출 완료');
  });

  it('marks who has placed and who is still to place', () => {
    const [mine, other] = slots(table(), 'a');
    expect(mine?.note).toBe('2번째');
    expect(mine?.chipLabel).toBe('녹색 칩 · 무게 2');
    expect(other?.done).toBe(true);
    expect(other?.hint).toBe('배치 완료');
  });

  it('ranks the seats at the end with the pieces they won', () => {
    const done = table({
      phase: 'finished',
      activeId: null,
      result: {
        winners: ['b'],
        ranking: ['b', 'a'],
        scores: { a: 1, b: 0 },
        pieces: { a: 0, b: 4 },
      },
    });
    const rows = slots(done, 'a');
    expect(rows.map((row) => row.rank)).toEqual(['1위', '2위']);
    expect(rows[0]?.pieces).toBe(4);
    expect(rows[1]?.pieces).toBeUndefined();
    expect(rows.some((row) => row.first)).toBe(false);
  });
});

describe('the lines of the table', () => {
  it('echoes the phase, round and turn so a late move is refused', () => {
    expect(turnKey(table())).toBe('place/2/5');
  });

  it('names the round and whose turn it is, with the name apart', () => {
    const round = '2 / 14라운드';
    expect(turnParts(table(), 'a')).toEqual({ round, state: '내 차례' });
    expect(turnParts(table(), 'b')).toEqual({ round, name: '가', state: ' 차례' });
    expect(turnParts(table({ phase: 'select', activeId: null }), 'a')).toEqual({
      round,
      state: '비공개 선택',
    });
    expect(turnParts(table({ phase: 'reveal', activeId: null }), 'a')).toEqual({
      round,
      state: '색 칩 공개',
    });
    expect(turnParts(table({ phase: 'finished' }), 'a')).toEqual({ state: '벌점 정산' });
  });

  it('records the latest round, with the collapse that cost the penalty', () => {
    const view = table({
      placed: [
        { id: 'b', weight: 4, tint: 3, stack: 0, round: 2, penalty: 0 },
        { id: 'a', weight: 6, tint: 0, stack: 0, round: 2, penalty: 2 },
      ],
    });
    expect(logLines(view)).toEqual([
      '2라운드 배치 기록',
      '1. 나 · 무지개 칩으로 적색에 무게 4',
      '2. 가 · 적색에 무게 6 · 바위 2개 수거, 벌점 +2',
    ]);
    expect(logLines(table({ placed: [] }))).toEqual([]);
  });
});

describe('my move', () => {
  it('follows the phase and my seat', () => {
    expect(trayKind(table({ phase: 'select' }), 'a')).toBe('waiting');
    expect(
      trayKind(
        table({
          phase: 'select',
          seats: table().seats.map((seat) => ({ ...seat, locked: false })),
        }),
        'a',
      ),
    ).toBe('choose');
    expect(trayKind(table({ phase: 'reveal' }), 'a')).toBe('reveal');
    expect(trayKind(table(), 'a')).toBe('place');
    expect(trayKind(table({ forced: true }), 'a')).toBe('forced');
    expect(trayKind(table(), 'b')).toBe('idle');
    expect(trayKind(table(), '')).toBe('spectator');
    expect(trayKind(table({ phase: 'finished' }), 'a')).toBe('finished');
  });

  it('passes once, and only while another seat is still to place', () => {
    expect(canPass(table(), 'a')).toBe(false);
    expect(canPass(table({ order: ['a', 'b'] }), 'a')).toBe(true);
    const passed = table({
      order: ['a', 'b'],
      seats: table().seats.map((seat) => ({ ...seat, passed: true })),
    });
    expect(canPass(passed, 'a')).toBe(false);
  });

  it('notices the new set and the newly placed rock', () => {
    expect(redealt(table({ round: 7 }), table({ round: 8, phase: 'select' }))).toBe(true);
    expect(redealt(table({ round: 8 }), table({ round: 8, phase: 'select' }))).toBe(false);
    const next = table({
      placed: [...table().placed, { id: 'a', weight: 2, tint: 1, stack: 1, round: 2, penalty: 0 }],
    });
    expect(newPlacement(table(), next)?.id).toBe('a');
    expect(newPlacement(table(), table())).toBeUndefined();
    expect(newPlacement(undefined, next)).toBeUndefined();
  });
});
