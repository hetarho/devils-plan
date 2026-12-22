import { describe, expect, it } from 'vitest';
import {
  GOMOKU_FIELDS,
  arrowTo,
  bidNote,
  gomokuLine,
  gomokuSpan,
  hints,
  lastParts,
  messageParts,
  placeStakes,
  placedSince,
  press,
  seatTags,
  stakes,
  trayText,
  turnKey,
} from './gomoku-model.ts';
import type { Cell, GomokuView } from './gomoku-model.ts';

// The decisions of Point Gomoku's screen (T171): which points a press marks, where the chips stand while I bid,
// and the lines the table reads out.

const empty = (): Cell[] => Array.from({ length: GOMOKU_FIELDS }, () => null);
const at = (x: number, y: number) => y * 19 + x;

function game(extra: Partial<GomokuView> = {}): GomokuView {
  return {
    size: 19,
    board: empty(),
    phase: 'target',
    round: 2,
    turn: 3,
    dueAt: null,
    activeId: 'a',
    selectorId: 'a',
    seats: [
      { id: 'a', name: '가', bot: false, color: 0, locked: false },
      { id: 'b', name: '나', bot: true, color: 1, locked: false },
    ],
    coins: 10,
    bid: null,
    marks: [],
    last: null,
    result: null,
    ...extra,
  };
}

const messageLine = (view: GomokuView, self: string) => {
  const { lead = '', name = '', rest } = messageParts(view, self);
  return `${lead}${name}${rest}`;
};

describe('the board rules', () => {
  it('takes two points two steps apart on empty ground, in index order', () => {
    expect(gomokuLine(empty(), at(5, 5), at(7, 5))).toEqual([at(5, 5), at(6, 5), at(7, 5)]);
    expect(gomokuLine(empty(), at(7, 7), at(5, 5))).toEqual([at(5, 5), at(6, 6), at(7, 7)]);
    expect(gomokuLine(empty(), at(5, 5), at(8, 5))).toBeNull();
    expect(gomokuLine(empty(), at(5, 5), at(5, 5))).toBeNull();
  });

  it('refuses a line that crosses a stone', () => {
    const board = empty();
    board[at(6, 5)] = 0;
    expect(gomokuLine(board, at(5, 5), at(7, 5))).toBeNull();
  });

  it('completes a triple from two neighbours, forward first and then behind', () => {
    expect(gomokuSpan(empty(), at(5, 5), at(6, 5))).toEqual([at(5, 5), at(6, 5), at(7, 5)]);
    expect(gomokuSpan(empty(), at(18, 5), at(17, 5))).toEqual([at(16, 5), at(17, 5), at(18, 5)]);
    expect(gomokuSpan(empty(), at(5, 5), at(9, 5))).toBeNull();
  });
});

describe('marking the points', () => {
  it('makes the first press the first point and the second a triple', () => {
    const first = press(game(), 'a', {}, at(5, 5));
    expect(first).toEqual({ focus: at(5, 5), anchor: at(5, 5) });
    const second = press(game(), 'a', first, at(6, 5));
    expect(second.selected).toEqual([at(5, 5), at(6, 5), at(7, 5)]);
    expect(press(game(), 'a', second, at(5, 9))).toEqual({ focus: at(5, 9), anchor: at(5, 9) });
  });

  it('ignores a press from the seat that does not choose, or on a stone', () => {
    expect(press(game(), 'b', {}, at(5, 5))).toEqual({});
    const board = empty();
    board[at(5, 5)] = 1;
    expect(press(game({ board }), 'a', {}, at(5, 5))).toEqual({});
  });

  it('hints the points that finish a triple with the first, until one is chosen', () => {
    const marking = { anchor: at(5, 5) };
    const near = hints(game(), 'a', marking);
    expect(near.has(at(6, 5))).toBe(true);
    expect(near.has(at(7, 7))).toBe(true);
    expect(near.has(at(6, 7))).toBe(false);
    expect(hints(game(), 'a', { ...marking, selected: [1, 2, 3] }).size).toBe(0);
    expect(hints(game(), 'b', marking).size).toBe(0);
  });

  it('moves the cursor with the arrows and holds it at the edge', () => {
    expect(arrowTo('ArrowRight', undefined)).toBe(Math.floor(GOMOKU_FIELDS / 2) + 1);
    expect(arrowTo('ArrowLeft', at(0, 4))).toBe(at(0, 4));
    expect(arrowTo('ArrowDown', at(3, 18))).toBe(at(3, 18));
    expect(arrowTo('a', 4)).toBeUndefined();
  });
});

describe('the chips', () => {
  const marks = [at(5, 5), at(6, 5), at(7, 5)];
  const bidding = game({ phase: 'bid', marks, bid: [2, 3, 1] });

  it('shows the stepper counts while choosing and my sent bid once locked', () => {
    expect(stakes(bidding, 'a', [1, 4, 1])).toEqual([1, 4, 1]);
    const sent = game({
      phase: 'bid',
      marks,
      bid: [2, 3, 1],
      seats: bidding.seats.map((seat) => ({ ...seat, locked: seat.id === 'a' })),
    });
    expect(stakes(sent, 'a', [1, 1, 1])).toEqual([2, 3, 1]);
    expect(stakes(bidding, '', [1, 1, 1])).toEqual([]);
    expect(stakes(game(), 'a', [1, 1, 1])).toEqual([]);
  });

  it('stands all three on the same free side of the line', () => {
    expect(placeStakes(bidding.board, marks)).toEqual([
      [0, -1],
      [0, -1],
      [0, -1],
    ]);
  });

  it('moves to the other side when the first is taken, and to a neighbour when both are', () => {
    const board = empty();
    board[at(6, 4)] = 0;
    expect(placeStakes(board, marks).map((spot) => spot && [spot[0] + 0, spot[1] + 0])).toEqual([
      [0, 1],
      [0, 1],
      [0, 1],
    ]);
    board[at(6, 6)] = 1;
    const spots = placeStakes(board, marks);
    expect(spots).toHaveLength(3);
    const cells = spots.map((spot, index) => {
      expect(spot).not.toBeNull();
      const [dx = 0, dy = 0] = spot ?? [];
      return at(((marks[index] ?? 0) % 19) + dx, Math.floor((marks[index] ?? 0) / 19) + dy);
    });
    expect(new Set(cells).size).toBe(3);
    for (const cell of cells) {
      expect(board[cell]).toBeNull();
      expect(marks).not.toContain(cell);
    }
  });

  it('says what the rest carries over and who wins a tie', () => {
    expect(bidNote(bidding, 'a', 5).map(([text]) => text)).toEqual([
      '이대로 걸면 다음 라운드는 12개로 시작해요. ',
      '지점마다 1개 이상 걸어요. ',
      '내가 고른 라운드라 ',
      '같은 수면 상대 돌이에요.',
    ]);
    expect(bidNote(bidding, 'b', 0).at(-1)?.[0]).toBe('같은 수면 내 돌이에요.');
    expect(
      bidNote(game({ phase: 'bid', seats: bidding.seats.slice(0, 1) }), 'a', 1).at(-1)?.[0],
    ).toBe('혼자라 모두 내 돌이에요.');
  });
});

describe('the lines of the table', () => {
  it('echoes the key the server checks', () => {
    expect(turnKey(game())).toBe('target/2/3');
  });

  it('names whose turn it is, and how the game ended', () => {
    expect(messageLine(game(), 'a')).toBe('2라운드 · 내가 고를 차례');
    expect(messageLine(game(), 'b')).toBe('2라운드 · 가 님이 고를 차례');
    expect(messageParts(game(), 'b')).toEqual({
      lead: '2라운드 · ',
      name: '가',
      rest: ' 님이 고를 차례',
    });
    expect(messageLine(game({ phase: 'bid' }), 'a')).toBe('2라운드 · 비공개로 칩 걸기');
    const result = { winners: ['b'], lines: [], reason: 'five' as const, ranking: [], pieces: {} };
    expect(messageLine(game({ phase: 'finished', result }), 'a')).toBe('나 승리 · 오목 완성');
    expect(
      messageLine(game({ phase: 'finished', result: { ...result, reason: 'blocked' } }), 'a'),
    ).toBe('무승부 · 둘 곳 없음');
  });

  it('prompts the chooser, the waiting seat and the end', () => {
    expect(trayText(game(), 'a').title).toBe('세 지점 고르기');
    expect(trayText(game(), 'b').text).toBe(
      '가 님이 세 지점을 고르고 있어요. 공개되면 지점마다 칩을 걸어요.',
    );
    const result = { winners: [], lines: [], reason: 'left' as const, ranking: [], pieces: {} };
    expect(trayText(game({ phase: 'finished', result }), 'a').text).toBe(
      '상대가 나가서 대국이 끝났어요.',
    );
  });

  it('tags the seats with me, the computer, the chooser and the sent bid', () => {
    const sent = game({
      phase: 'bid',
      seats: [
        { id: 'a', name: '가', bot: false, color: 0, locked: true },
        { id: 'b', name: '나', bot: true, color: 1, locked: false },
      ],
    });
    expect(seatTags(sent, 'a')).toEqual([
      { id: 'a', color: 0, name: '가', mark: '(나)', selector: true, done: true },
      { id: 'b', color: 1, name: '나', mark: '(봇)', selector: false, done: false },
    ]);
  });

  it('counts the last round’s stones by colour, never the chips', () => {
    const board = empty();
    board[1] = 0;
    board[2] = 1;
    board[3] = 1;
    const played = game({ board, last: { cells: [1, 2, 3], round: 1 } });
    expect(lastParts(played, 'a')).toEqual([
      { color: 0, words: '내 돌', count: 1 },
      { color: 1, words: '상대 돌', count: 2 },
    ]);
    expect(lastParts(played, '').map((part) => part.words)).toEqual(['흑돌', '백돌']);
    expect(lastParts(game(), 'a')).toEqual([]);
  });

  it('finds the stones that are new, in board order', () => {
    const before = empty();
    const after = empty();
    after[7] = 0;
    after[3] = 1;
    expect(placedSince(before, after)).toEqual([3, 7]);
    expect(placedSince(undefined, after)).toEqual([]);
  });
});
