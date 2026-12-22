import { describe, expect, it } from 'vitest';
import {
  gardenChoices,
  gardenOf,
  gardenTerrain,
  moveCursor,
  orderRow,
  parkCamera,
  parkLabelFits,
  previewOf,
  tileFootprint,
  trayText,
  turnLine,
  validGardenTrim,
} from './garden-model.ts';
import type { Park, ParkSeat } from './garden-model.ts';

// The decisions of Garden's screen (T175): what a placement or an installation would do on the park, what the cuts
// allow, and the words of the turn line, the order strip and the tray, from a small hand-made park.

const seat = (id: string, extra: Partial<ParkSeat> = {}): ParkSeat => ({
  id,
  name: id,
  bot: false,
  color: 0,
  tile: null,
  points: 0,
  status: null,
  priority: 1,
  seriesScore: 0,
  ...extra,
});
const park = (extra: Partial<Park> = {}): Park => ({
  phase: 'place',
  turn: 1,
  order: ['a', 'b'],
  pending: [],
  features: [],
  placements: [],
  dueAt: null,
  rivalLimit: 1,
  activeId: 'a',
  seats: [seat('a', { tile: 3 }), seat('b', { tile: 4 })],
  ...extra,
});

describe('placing a tile', () => {
  it('scores the tile number, doubled when attacking, with the manholes it covers', () => {
    const me = seat('a', { tile: 3, stance: 'attack' });
    const state = park({
      seats: [me, seat('b')],
      features: [
        { x: 5, y: 5, kind: 'plus', id: 'p' },
        { x: 6, y: 5, kind: 'minus', id: 'm' },
        { x: 5, y: 6, kind: 'plus', id: 'q' },
      ],
    });
    const terrain = gardenTerrain(state.features, state.placements);
    // Tile 3 holds its numbered cell at the top left: the cursor is that cell.
    const covered = previewOf(state, me, terrain, { x: 5, y: 5 }, 0, [], false);
    expect(covered.preview?.valid).toBe(true);
    expect(covered.status).toContain('놓으면 7점');
  });

  it('blocks a spot that is outside the park or already turf, and says why', () => {
    const me = seat('a', { tile: 3 });
    const state = park({
      seats: [me],
      placements: [{ id: 'b', tile: 3, rotation: 0, x: 5, y: 5, trim: [], color: 1 }],
    });
    const terrain = gardenTerrain(state.features, state.placements);
    const over = previewOf(state, me, terrain, { x: 5, y: 5 }, 0, [], false);
    expect(over.preview?.valid).toBe(false);
    expect(over.invalid).toBe(true);
    expect(over.status).toContain('겹치거나 공원을 벗어났어요');
    expect(previewOf(state, me, terrain, { x: 0, y: 0 }, 0, [], false).preview?.valid).toBe(false);
  });

  it('lets a ring cell stand over a tree and no other cell', () => {
    const me = seat('a', { tile: 9 });
    const state = park({ seats: [me], features: [{ x: 5, y: 5, kind: 'tree', id: 't' }] });
    const terrain = gardenTerrain(state.features, state.placements);
    // Tile 9: numbered cell bottom right, the ring in the middle: the tree sits under the ring.
    expect(previewOf(state, me, terrain, { x: 6, y: 6 }, 0, [], false).preview?.valid).toBe(true);
    expect(previewOf(state, me, terrain, { x: 5, y: 5 }, 0, [], false).preview?.valid).toBe(false);
  });

  it('says nothing and draws nothing when it is not my move', () => {
    const me = seat('b', { tile: 4 });
    const result = previewOf(park(), me, new Map(), { x: 5, y: 5 }, 0, [], false);
    expect(result).toEqual({ preview: null, status: '', invalid: false });
  });
});

describe('cuts', () => {
  it('allows two touching cells that leave one lawn, never the numbered one', () => {
    const cells = tileFootprint(4, 0);
    const numbered = cells.find((cell) => cell.mark === '@');
    expect(validGardenTrim(4, [])).toBe(true);
    expect(validGardenTrim(4, [numbered?.index ?? 0])).toBe(false);
    expect(validGardenTrim(4, [1, 2, 3])).toBe(false);
    expect(validGardenTrim(4, [1, 1])).toBe(false);
  });
  it('refuses a cut that splits the lawn', () => {
    // Tile 4 is "@##" over "..#": cutting the middle of the top row cuts the numbered cell off.
    expect(validGardenTrim(4, [1])).toBe(false);
    expect(validGardenTrim(4, [3])).toBe(true);
  });
});

describe('the words around the park', () => {
  it('names whose move it is, and who is still choosing together', () => {
    const state = park();
    expect(turnLine(state, state.seats[0])).toBe('내 차례');
    expect(turnLine(state, state.seats[1])).toBe('a 차례');
    const together = park({ phase: 'stance', pending: ['a'], activeId: null });
    expect(turnLine(together, together.seats[1])).toBe('선택 중 · 1명 남음');
    expect(turnLine(park({ phase: 'finished' }), undefined)).toBe('모든 차례가 끝났어요');
  });

  it('writes one order row per seat with its state', () => {
    const state = park({
      seats: [seat('a', { status: 'placed', points: 7 }), seat('b', { tile: 4 })],
    });
    expect(orderRow(state, state.seats[0] ?? seat('x'), 0, 'a')).toEqual({
      now: true,
      position: 1,
      name: 'a (나)',
      state: '7점',
    });
    expect(orderRow(state, state.seats[1] ?? seat('x'), 1, 'a').state).toBe('4번');
  });

  it('puts the rival limit into the choice text and titles the tray by phase', () => {
    const choices = gardenChoices(5);
    expect(choices.alliance.options[1]?.detail).toContain('5명 이하');
    const state = park({ phase: 'stance', activeId: 'a' });
    expect(trayText(state, state.seats[0], choices).title).toBe('선택 6 · 공격 또는 방어');
    expect(trayText(park({ phase: 'choose' }), undefined, choices).title).toBe('타일 고르기');
  });
});

describe('the keyboard', () => {
  it('moves the cursor from the middle and stops at the park edge', () => {
    expect(moveCursor(null, 'ArrowRight')).toEqual({ x: 7, y: 5 });
    expect(moveCursor({ x: 0, y: 0 }, 'ArrowLeft')).toEqual({ x: 0, y: 0 });
    expect(moveCursor({ x: 11, y: 9 }, 'ArrowDown')).toEqual({ x: 11, y: 9 });
    expect(moveCursor(null, 'Enter')).toBeUndefined();
  });
});

describe('the stage in the room view', () => {
  it('finds the park, room turn and local seat without giving spectators a seat', () => {
    const view = {
      selfId: 'room-seat-id',
      players: [{ id: 'room-seat-id', name: 'a', playing: true }],
      match: { turn: 'T3', garden: park() },
    };
    expect(gardenOf(view as never)).toMatchObject({ turn: 'T3', selfId: 'a' });
    expect(
      gardenOf({ ...view, players: [{ ...view.players[0], playing: false }] } as never)?.selfId,
    ).toBe('');
    expect(gardenOf({ match: { turn: 'T3' } } as never)).toBeUndefined();
    expect(gardenOf({} as never)).toBeUndefined();
  });
});

describe('words on the park', () => {
  // The park's height by the sheet's rule, on the stages of 320, 360, 390, 599, 600, 768, 1024 and 1280 px windows.
  const parks: [number, number][] = [
    [256, 172],
    [296, 190],
    [326, 277],
    [535, 370],
    [536, 370],
    [696, 570],
    [652, 580],
    [614, 560],
  ];

  it('keeps a two-digit tile number in its square at 12px, at the farthest view of the 3D park', () => {
    for (const [width, height] of parks) {
      const far = parkCamera(width, height, true);
      expect(far.cell).toBeLessThanOrEqual(parkCamera(width, height, false).cell);
      expect(parkLabelFits('13', far.cell)).toBe(true);
    }
  });

  it('writes no label in a square too small for it', () => {
    expect(parkLabelFits('13', 14.3)).toBe(false);
    expect(parkLabelFits('9', 7.2)).toBe(true);
    expect(parkLabelFits('+', 7)).toBe(false);
  });

  it('measures the tilted view as keeping less of its depth', () => {
    expect(parkCamera(256, 172, true).tilt).toBe(1);
    expect(parkCamera(256, 172, false).tilt).toBeCloseTo(0.833, 3);
  });
});
