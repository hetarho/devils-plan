import { describe, expect, it } from 'vitest';
import {
  areasRecord,
  breakAction,
  breakSide,
  changes,
  corner,
  edgePlace,
  mover,
  playOrder,
  press,
  recapRows,
  seatOf,
  resultRows,
  rosterFlow,
  seatTags,
  territories,
  turnKey,
  turnLine,
} from './wall-model.ts';
import type { Shown, WallView } from './wall-model.ts';

// The decisions of Wall Go's screen (T170): the turn key an action echoes, what a press sends, the lands tinted
// when a round closes, the turn line, the seat tags and the result rows.

const seat = (id: string, color: number, extra: Record<string, unknown> = {}) => ({
  id,
  name: id.toUpperCase(),
  color,
  bot: false,
  breaker: false,
  left: false,
  ...extra,
});

function board(extra: Partial<WallView> = {}): WallView {
  return {
    size: 7,
    turn: 4,
    phase: 'move',
    round: 1,
    duel: false,
    activeId: 'a',
    seats: [seat('a', 0), seat('b', 1)],
    pieces: [
      { id: 'a', color: 0, kind: 'square', cell: 8 },
      { id: 'b', color: 1, kind: 'circle', cell: 40 },
    ],
    walls: [],
    dueAt: null,
    setupKind: null,
    setupKinds: [],
    moves: [],
    borders: [],
    moved: null,
    skipped: [],
    standings: null,
    closing: null,
    result: null,
    ...extra,
  };
}

describe('wall go screen', () => {
  it('finds my seat by my name, since seats are named by their place at the table', () => {
    const wall = board({ seats: [seat('p0', 0, { name: '가' }), seat('p1', 1, { name: '나' })] });
    const room = (selfId: string) =>
      ({
        selfId,
        players: [
          { id: 'x', name: '가' },
          { id: 'y', name: '나' },
        ],
      }) as never;
    expect(seatOf(room('y'), wall)).toBe('p1');
    expect(seatOf(room('z'), wall)).toBe('');
  });

  it('echoes the engine turn key', () => {
    expect(turnKey(board())).toBe('move/1/4');
  });

  it('places a wall rail on the shared edge, upright for neighbours side by side', () => {
    expect(edgePlace('0:1', 7)).toMatchObject({ vertical: true });
    expect(edgePlace('0:7', 7).vertical).toBe(false);
    expect(edgePlace('0:1', 7).left).toBeCloseTo((2 / 2 / 7) * 100);
  });

  it('sends the legacy action for each press', () => {
    const moves = [
      { from: 8, to: 9 },
      { from: 8, to: 10, break: '9:10' },
    ];
    const view = board({ moves });
    expect(press(view, 'a', undefined, 8, undefined)).toEqual({ kind: 'select', cell: 8 });
    expect(press(view, 'a', 8, 9, undefined)).toEqual({
      kind: 'send',
      action: { action: 'move', from: 8, to: 9 },
    });
    expect(press(view, 'a', 8, 10, undefined)).toEqual({ kind: 'choose', options: [moves[1]] });
    expect(press(view, 'a', 8, 11, undefined)).toEqual({ kind: 'none' });
    expect(press(view, 'b', 8, 9, undefined)).toEqual({ kind: 'none' });
    expect(breakAction(moves[1] as never)).toEqual({
      action: 'move',
      from: 8,
      to: 10,
      break: '9:10',
    });
    const setup = board({ phase: 'setup', setupKinds: ['square', 'circle'] });
    expect(press(setup, 'a', undefined, 3, 'circle')).toEqual({
      kind: 'send',
      action: { action: 'setup', cell: 3, kind: 'circle' },
    });
    expect(press(setup, 'a', undefined, 8, 'circle')).toEqual({ kind: 'none' });
  });

  it('puts the break mark on the side away from the moving pawn', () => {
    expect(breakSide({ from: 8, to: 10, break: '9:10' }, 7)).toBe('wall-away-after');
    expect(breakSide({ from: 11, to: 9, break: '9:10' }, 7)).toBe('wall-away-before');
  });

  it("tints only the land that holds one player's pieces", () => {
    // A wall column between columns 2 and 3 parts the board; each side holds one player's pawns.
    const walls = Array.from(
      { length: 7 },
      (_, row) => `${String(row * 7 + 2)}:${String(row * 7 + 3)}`,
    );
    const lands = territories({ size: 7, walls, pieces: board().pieces });
    expect(lands).toHaveLength(2);
    expect(lands.map((land) => land.far.size).sort()).toEqual([21, 28]);
    // Without the wall both pawns share one area, so nobody owns it.
    expect(territories({ size: 7, walls: [], pieces: board().pieces })).toHaveLength(0);
  });

  it('draws the turn line with the stage first and the step and the turn kept', () => {
    expect(turnLine(board(), 'a')).toEqual({ stage: '1대1', step: '말 이동', mine: true });
    expect(turnLine(board({ phase: 'wall' }), 'b')).toEqual({
      stage: '1대1',
      step: '벽 세우기',
      who: 'A',
    });
    expect(turnLine(board({ seats: [seat('a', 0)] }), 'a').stage).toBe('연습');
    expect(turnLine(board({ phase: 'finished' }), 'a')).toEqual({ stage: '영역 정산' });
    const recap: Shown = { ...board(), phase: 'recap' };
    expect(turnLine(recap, 'a').stage).toBe('1라운드 영역 정산 · 곧 1대1을 시작해요');
  });

  it('orders the seats by play and notes the break, the survivor and a seat that left', () => {
    const trio = board({
      seats: [seat('a', 0, { breaker: true }), seat('b', 1), seat('c', 2, { left: true })],
      survivor: 'b',
      duel: true,
      standings: [
        { id: 'b', points: 20, biggest: 12 },
        { id: 'c', points: 10, biggest: 6 },
        { id: 'a', points: 8, biggest: 8 },
      ],
      round: 2,
    });
    expect(playOrder(trio)).toEqual(['a']);
    const tags = seatTags(trio, 'a');
    expect(tags.map((tag) => tag.id)).toEqual(['a', 'b', 'c']);
    expect(tags.map((tag) => tag.note)).toEqual(['벽 부수기 1회', '생존 확정', '나감']);
    expect(tags[0]).toMatchObject({ breaking: true, tag: '나', place: 0 });
    expect(rosterFlow(board({ phase: 'setup', pieces: [] }))).toBe('wall-pass-on');
    expect(rosterFlow(board({ phase: 'setup' }))).toBe('wall-pass-back');
    expect(rosterFlow(board())).toBe('');
  });

  it('tags an AI seat with its own AI label, a level computer 봇 and the viewer 나', () => {
    const view = board({
      seats: [seat('a', 0), seat('b', 1, { bot: true }), seat('c', 2, { bot: true })],
    });
    const labels = new Map([
      ['b', 'AI · Jev 1.14'],
      ['c', 'AI · Liquid d1.3-ultra'],
    ]);
    expect(seatTags(view, 'a', labels).map((tag) => tag.tag)).toEqual([
      '나',
      'AI · Jev 1.14',
      'AI · Liquid d1.3-ultra',
    ]);
    expect(seatTags(view, 'a', new Map([['b', 'AI · Jev 1.14']])).map((tag) => tag.tag)).toEqual([
      '나',
      'AI · Jev 1.14',
      '봇',
    ]);
  });

  it('settles one row per seat, with the largest area only between equal areas', () => {
    const result = {
      winners: ['a'],
      ranking: ['a', 'b'],
      pieces: {},
      scores: [
        { id: 'a', points: 20, biggest: 12 },
        { id: 'b', points: 20, biggest: 8 },
      ],
    };
    const rows = resultRows(board({ phase: 'finished', result }));
    expect(rows.map((row) => [row.rank, row.name, row.area, row.top, row.outcome])).toEqual([
      [1, 'A', '20칸', '· 최대 12칸', '승리'],
      [2, 'B', '20칸', '· 최대 8칸', '패배'],
    ]);
    const clear = resultRows(
      board({
        phase: 'finished',
        result: {
          ...result,
          scores: [
            { id: 'a', points: 21, biggest: 12 },
            { id: 'b', points: 19, biggest: 8 },
          ],
        },
      }),
    );
    expect(clear.every((row) => row.top === undefined)).toBe(true);
    expect(areasRecord(board({ phase: 'finished', result }))).toBe(
      '영역 정산: A 20칸(가장 넓은 영역 12칸) · B 20칸(가장 넓은 영역 8칸)',
    );
  });

  it('shows the first round areas while the one-on-one waits', () => {
    const view: Shown = {
      ...board({ seats: [seat('a', 0), seat('b', 1), seat('c', 2)] }),
      phase: 'recap',
      standings: [
        { id: 'a', points: 18, biggest: 10 },
        { id: 'b', points: 12, biggest: 7 },
        { id: 'c', points: 12, biggest: 5 },
      ],
    };
    expect(recapRows(view).map((row) => row.outcome)).toEqual([
      '생존 확정',
      '1대1 진출',
      '1대1 진출',
    ]);
  });

  it('finds what changed between two drawings, and the pawn that moved', () => {
    const before = board({ walls: ['0:1'] });
    const after = board({
      walls: ['0:1', '8:9'],
      pieces: [
        { id: 'a', color: 0, kind: 'square', cell: 9 },
        { id: 'b', color: 1, kind: 'circle', cell: 40 },
      ],
    });
    const delta = changes(before, after);
    expect(delta.built).toEqual(['8:9']);
    expect(delta.broken).toEqual([]);
    expect(mover(delta)).toEqual({ from: 8, to: 9 });
    expect(changes(after, before).broken).toEqual(['8:9']);
  });

  it('finds the corner a round pawn turned at', () => {
    const view = board();
    expect(corner(view, 8, 10)).toEqual([]);
    expect(corner(view, 8, 15)).toEqual([]);
    expect(corner(view, 8, 16)).toEqual([9]);
    // A wall on the first turn sends it round the other way.
    expect(corner({ ...view, walls: ['8:9'] }, 8, 16)).toEqual([15]);
  });
});
