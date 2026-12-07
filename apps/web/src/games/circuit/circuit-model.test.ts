import { describe, expect, it } from 'vitest';
import {
  actingOrder,
  actionFor,
  arrows,
  eventText,
  hintText,
  records,
  spot,
  turnKey,
  turnedBy,
} from './circuit-model.ts';
import type { CircuitEvent } from './circuit-model.ts';

// The decisions of Russian Roulette's screen (T169): what a viewer knows of each tile, what a press sends, the
// ring's geometry and the lines of the shared history.

const event = (extra: Partial<CircuitEvent>): CircuitEvent => ({
  turn: 1,
  actor: 'a',
  name: '가',
  label: '공개 확인',
  ...extra,
});

describe('records', () => {
  it('keeps checked tiles and follows my own exchange', () => {
    const known = records({
      log: [
        event({
          tiles: [
            { tile: 1, penalty: true },
            { tile: 2, penalty: false },
          ],
        }),
        event({ tool: 'swap', pair: [1, 2], swapped: true }),
      ],
    });
    expect(known.get(1)).toBe(false);
    expect(known.get(2)).toBe(true);
  });
  it('forgets a tile whose partner was never seen', () => {
    const known = records({
      log: [event({ tiles: [{ tile: 1, penalty: true }] }), event({ pair: [1, 2] })],
    });
    expect(known.has(1)).toBe(false);
    expect(known.get(2)).toBe(true);
  });
});

describe('sending', () => {
  it('echoes the engine turn key', () => {
    expect(turnKey({ turn: 7 })).toBe('/0/7');
  });
  it('sends the legacy value of each tool', () => {
    expect(actionFor({ choosing: false }, 'public', 2, 1)).toEqual({ tool: 'public', tile: 2 });
    expect(actionFor({ choosing: false }, 'rotate1', undefined, 1)).toEqual({ tool: 'rotate1' });
    expect(actionFor({ choosing: false }, 'swap', undefined, 3)).toEqual({
      tool: 'swap',
      amount: 3,
    });
    expect(actionFor({ choosing: true }, 'swap', 4, 3)).toEqual({ tool: 'swap', tile: 4 });
  });
});

describe('the ring', () => {
  it('counts places clockwise from the top', () => {
    const top = spot(0, 6);
    expect(top.x).toBeCloseTo(50);
    expect(top.upper).toBe(true);
    expect(spot(1, 6).side).toBe('east');
    expect(spot(4, 6).side).toBe('west');
  });
  it('reads a whole-ring turn and nothing else', () => {
    expect(turnedBy([1, 2, 3, 4, 5, 6], [6, 1, 2, 3, 4, 5])).toBe(1);
    expect(turnedBy([1, 2, 3, 4, 5, 6], [5, 6, 1, 2, 3, 4])).toBe(2);
    expect(turnedBy([1, 2, 3, 4], [2, 1, 3, 4])).toBeUndefined();
  });
  it('draws one arrow per tile for a rotation and marks the one landing on me', () => {
    expect(arrows(6, undefined, 0)).toEqual([]);
    expect(arrows(6, 6, 0)).toEqual([]);
    const list = arrows(6, 2, 3);
    expect(list).toHaveLength(6);
    expect(list.filter((arrow) => arrow.mine)).toHaveLength(1);
  });
  it('moves the leading seat one place clockwise each round', () => {
    const seats = [0, 1, 2].map((position) => ({
      id: String(position),
      name: '',
      bot: false,
      position,
      tile: position + 1,
    }));
    const order = (round: number) => seats.map((seat) => actingOrder({ seats, round }, seat));
    expect(order(1)).toEqual([1, 2, 3]);
    expect(order(2)).toEqual([3, 1, 2]);
  });
});

describe('words', () => {
  it('reads a public check with its tiles', () => {
    expect(
      eventText(
        event({
          amount: 1,
          tiles: [
            { tile: 1, penalty: true },
            { tile: 2, penalty: false },
          ],
        }),
      ),
    ).toBe('공개 확인 · 1 크레딧 · 1번 벌점, 2번 안전');
  });
  it('says what a swap did', () => {
    expect(eventText(event({ label: '교환', tool: 'swap', swapped: true, pair: [1, 2] }))).toBe(
      '교환 · 1번과 2번 교환 완료',
    );
    expect(eventText(event({ label: '교환', tool: 'swap', timedOut: true }))).toContain(
      '시간 종료',
    );
  });
  it('hints at the next step', () => {
    expect(hintText({ choosing: false, tileCount: 6 }, undefined, undefined)).toBe(
      '사용할 도구를 고르세요.',
    );
    expect(hintText({ choosing: false, tileCount: 6 }, { label: '', pair: true }, 5)).toBe(
      '6번과 1번 타일',
    );
    expect(
      hintText({ choosing: false, tileCount: 6 }, { label: '', steps: 2 }, undefined),
    ).toContain('2칸');
  });
});
