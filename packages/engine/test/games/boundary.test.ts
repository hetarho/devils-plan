import { describe, expect, it } from 'vitest';
import engine, {
  aiActor,
  aiOptions,
  aiQuestion,
  builtInActions,
  CLASSIC_FIXED_SQUARES,
  ENGINE_VERSION,
} from '../../src/games/boundary.ts';
import type { BotLevel } from '../../src/bots.ts';
import { searchRoots, type SearchRoot } from '../../src/games/boundary/search.ts';
import { UNAVAILABLE } from '../../src/games/shared/match.ts';
import { isRejection, type SeatInfo } from '../../src/types.ts';
import { expectGolden } from '../golden.ts';
import { SLOW_TIMEOUT } from '../timing.ts';
import {
  asRecorded,
  defined,
  goldenRecords,
  recordName,
  roundTripping,
  stateAt,
} from './replay.ts';

const records = goldenRecords('boundary');
type State = Parameters<typeof engine.act>[0];

describe('boundary golden records', () => {
  it.each(records.map((record) => [recordName(record), record] as const))(
    'reproduces %s',
    (_name, record) => {
      expectGolden(asRecorded(engine), record);
    },
  );

  it.each(records.map((record) => [recordName(record), record] as const))(
    'reproduces %s with the state round-tripped through JSON',
    (_name, record) => {
      expectGolden(roundTripping(asRecorded(engine)), record);
    },
  );

  it('does not reproduce a record from another seed', () => {
    const record = defined(records[0]);
    expect(() => {
      expectGolden(asRecorded(engine), { ...record, seed: record.seed + 1 });
    }).toThrow();
  });

  it('continues from a state restored midway and refuses a wrong move with the state unchanged', () => {
    const record = defined(records[0]);
    const middle = 40;
    const live = stateAt(asRecorded(engine), record, middle) as State;
    const restored = JSON.parse(JSON.stringify(live)) as State;
    const now = defined(record.steps[middle]).now;
    const next = defined(record.steps[middle + 1]);
    expect(JSON.stringify(engine.advance(restored, next.now).state)).toBe(
      JSON.stringify(engine.advance(live, next.now).state),
    );
    const before = JSON.stringify(restored);
    expect(restored.phase).toBe('move');
    const mover = Number(defined(restored.seats[restored.index]).id.slice(1));
    for (const [seat, move, reason] of [
      [9, { action: 'move', from: 0, to: 1 }, '내 차례가 되면 말을 움직일 수 있어요.'],
      [mover, { action: 'move', from: 0, to: 0 }, '고른 말로 이동할 수 있는 칸을 선택해 주세요.'],
      [mover, { action: 'wall', edge: '0:1' }, UNAVAILABLE],
      [mover, { type: 'golden-probe' }, UNAVAILABLE],
    ] as const) {
      const refused = engine.act(restored, seat, move, now);
      expect(isRejection(refused) && refused.reason).toBe(reason);
    }
    expect(JSON.stringify(restored)).toBe(before);
  });

  it('gives the room its result by seat index', () => {
    const record = defined(records[2]);
    const state = stateAt(asRecorded(engine), record, record.steps.length - 1) as State;
    const legacy = defined(record.steps.at(-1)).result as {
      winners: string[];
      scores: { id: string; points: number }[];
      pieces: Record<string, number>;
    };
    const room = engine.result(state);
    if (!room) throw new Error('the finished match has no result');
    expect(room.scores).toHaveLength(3);
    for (const [index, score] of room.scores.entries()) {
      const id = `p${String(index)}`;
      const points = legacy.scores.find((entry) => entry.id === id)?.points ?? 0;
      expect(score).toBe(legacy.winners.includes(id) ? 1 : points / 100);
      expect(room.messages[index]).toBe(`영역 ${String(points)}칸`);
      expect(room.pieces[index]).toBe(legacy.pieces[id] ?? 0);
    }
  });
});

describe('boundary AI seats', () => {
  const seats = (count: number): SeatInfo[] =>
    Array.from({ length: count }, (_, index) => ({
      name: `p${String(index)}`,
      bot: index > 0,
      ...(index > 0 && { ai: true }),
    }));
  const start = (seed: number, count = 2): State => engine.create({}, seed, seats(count), 0).state;
  const accepted = (
    state: State,
    seat: number,
    action: Record<string, unknown>,
    now = 0,
  ): State => {
    const next = engine.act(state, seat, action, now);
    if (isRejection(next)) throw new Error(next.reason);
    return next.state;
  };
  const aiSeat = (state: State): number => {
    const seat = aiActor(state);
    if (seat === null) throw new Error('no AI turn is open');
    return seat;
  };
  const toTurn = (seed: number): State => {
    let state = start(seed);
    while (state.phase === 'setup') {
      const seat = Number(defined(state.setup[state.index]).slice(1));
      state = accepted(state, seat, defined(builtInActions(state)[0]));
    }
    return state;
  };

  it('waits the turn limit for an AI seat and plays the expert move when it runs out', () => {
    const state = start(3);
    const open = aiActor(state);
    expect(open).not.toBeNull();
    expect(state.seats.every((seat) => seat.ai === undefined || seat.ai)).toBe(true);
    expect(state.dueAt).toBe(90000);
    expect(JSON.stringify(engine.advance(state, 89999).state)).toBe(JSON.stringify(state));
    const expected = defined(builtInActions(state)[0]);
    const timed = engine.advance(state, 90000).state;
    const placed = defined(timed.pieces.at(-1));
    expect(placed.cell).toBe(expected.cell);
    expect(placed.kind).toBe(expected.kind);
  });

  it('accepts an AI seat acting like a person and builds the expert wall when its limit runs out mid-turn', () => {
    let state = toTurn(5);
    expect(state.phase).toBe('move');
    for (let guard = 0; guard < 12 && state.phase !== 'finished'; guard += 1) {
      const seat = aiActor(state);
      if (seat === null) {
        state = engine.advance(state, state.dueAt ?? 0).state;
        continue;
      }
      const [first] = defined(aiOptions(state)[0]?.actions);
      state = accepted(state, seat, defined(first), state.dueAt ?? 0);
      if (state.phase === 'wall') {
        const late = engine.advance(state, state.dueAt ?? 0).state;
        expect(late.walls.length).toBe(state.walls.length + 1);
      }
    }
  });

  it('lists every legal placement and every move with each wall its destination allows', () => {
    for (const seed of [1, 2, 3]) {
      let state = start(seed, 3);
      const seat = aiSeat(state);
      const options = aiOptions(state);
      const kinds = state.phase === 'setup' ? 2 : 1;
      expect(seat).toBeGreaterThanOrEqual(0);
      expect(options.length).toBe(49 * kinds);
      expect(new Set(options.map((option) => option.id)).size).toBe(options.length);
      expect(defined(options[0]).text).toMatch(/^place (round|square) pawn at [a-g][1-7]$/);
      state = toTurn(seed);
      const turn = aiOptions(state);
      const seatIndex = aiSeat(state);
      expect(turn.length).toBeGreaterThan(0);
      const walls = new Set(turn.map((option) => (option.actions[1] as { edge: string }).edge));
      expect(walls.size).toBeGreaterThan(0);
      for (const option of turn) {
        let next = state;
        for (const action of option.actions)
          next = accepted(next, seatIndex, action, state.dueAt ?? 0);
        expect(next.turn).toBeGreaterThan(state.turn);
      }
      expect(turn.some((option) => option.text.includes('break wall'))).toBe(
        state.seats[seatIndex]?.breaker === true &&
          turn.some((option) => (option.actions[0] as { break?: string }).break !== undefined),
      );
    }
  });

  it('lists nothing outside an AI turn', () => {
    const state = start(4);
    const human = state.seats.findIndex((seat) => !seat.ai);
    const other = { ...state, index: state.setup.indexOf(defined(state.seats[human]).id) };
    expect(aiActor(other)).toBeNull();
    expect(aiOptions(other)).toEqual([]);
  });

  it('gives the expert actions without touching the state, and act accepts them', () => {
    for (const seed of [6, 7]) {
      const state = toTurn(seed);
      const before = JSON.stringify(state);
      const actions = builtInActions(state);
      expect(JSON.stringify(state)).toBe(before);
      expect(actions.map((action) => action.action)).toEqual(['move', 'wall']);
      let next = state;
      for (const action of actions) next = accepted(next, aiSeat(state), action);
      expect(next.turn).toBeGreaterThan(state.turn);
      expect(JSON.stringify(builtInActions(state))).toBe(JSON.stringify(actions));
    }
  });

  it(
    'plays only legal expert turns through whole two- and three-seat games',
    () => {
      for (const [seed, count] of [
        [11, 2],
        [12, 3],
      ] as const) {
        const table = Array.from({ length: count }, (_, index) => ({
          name: `e${String(index)}`,
          bot: true,
          botDifficulty: 'expert' as const,
        }));
        let state = engine.create({}, seed, table, 0).state;
        for (let guard = 0; guard < 600 && state.phase !== 'finished'; guard += 1) {
          if (state.phase === 'move') {
            const mover = Number(defined(state.seats[state.index]).id.slice(1));
            const [move, wall] = builtInActions(state);
            state = accepted(accepted(state, mover, defined(move)), mover, defined(wall));
          } else state = engine.advance(state, state.dueAt ?? 0).state;
        }
        expect(state.phase).toBe('finished');
        expect(engine.result(state)?.scores).toHaveLength(count);
      }
      // Two whole matches of `expert` tree searches (60,000 evaluations, about 40 ms a move): about 8 s alone.
    },
    SLOW_TIMEOUT,
  );

  const experts = (seed: number, count = 2): State => {
    const table = Array.from({ length: count }, (_, index) => ({
      name: `e${String(index)}`,
      bot: true,
      botDifficulty: 'expert' as const,
    }));
    let state = engine.create({}, seed, table, 0).state;
    while (state.phase === 'setup') state = engine.advance(state, state.dueAt ?? 0).state;
    return state;
  };
  const asTurn = ({ move, edge }: SearchRoot) => [
    { action: 'move', ...move },
    { action: 'wall', edge },
  ];

  it('plays the first root of the tree search on two and three playing seats (GAMES-14, T276)', () => {
    for (const state of [experts(12), experts(5, 3), toTurn(6)]) {
      const roots = searchRoots(state, defined(state.seats[state.index]));
      expect(roots.length).toBeGreaterThan(1);
      expect(builtInActions(state)).toEqual(asTurn(defined(roots[0])));
    }
  });

  it('draws nothing from the game RNG on an expert move-and-wall turn and plays the same turn again (T259, T276)', () => {
    const play = (): State => {
      let state = experts(12);
      const turn = state.turn;
      while (state.turn === turn) state = engine.advance(state, state.dueAt ?? 0).state;
      return state;
    };
    const before = experts(12);
    const after = play();
    expect(after.turn).toBeGreaterThan(before.turn);
    expect(after.rng).toEqual(before.rng);
    expect(JSON.stringify(play())).toBe(JSON.stringify(after));
  });

  const asked = (state: State): NonNullable<ReturnType<typeof aiQuestion>> => {
    const question = aiQuestion(state);
    if (!question) throw new Error('no question');
    return question;
  };
  const suffix =
    / → (after it: cells you reach first \d+ vs rival \d+; sealed you \d+ vs rival \d+|board ends now, you \d+ vs rival \d+: you (WIN|LOSE))$/;

  it('asks an AI seat about at most three of its legal options, leaving the state as it was', () => {
    for (const state of [start(3), start(8, 3), toTurn(6), toTurn(7)]) {
      const before = JSON.stringify(state);
      const { context, options } = asked(state);
      expect(JSON.stringify(state)).toBe(before);
      const legal = aiOptions(state);
      expect(options.length).toBeGreaterThanOrEqual(1);
      expect(options.length).toBeLessThanOrEqual(Math.min(3, legal.length));
      for (const option of options) {
        const same = defined(legal.find((entry) => entry.id === option.id));
        expect(option.actions).toEqual(same.actions);
        expect(option.text.startsWith(`${same.text} → `)).toBe(true);
        expect(option.text.slice(same.text.length)).toMatch(suffix);
      }
      expect(context).toContain(
        state.phase === 'setup' ? '\nPhase: placing pawns.' : '\nPhase: move and wall.',
      );
      expect(context).toMatch(/Cells you reach first now: you \d+, rival \d+\./);
      expect(context).not.toMatch(/\bp\d\b|activeId/);
    }
  });

  it('offers the search roots with at least half the top visits, at most three, in its order (ADMIN-8, T276)', () => {
    const lengths: number[] = [];
    // Seeds 6 and 7 deal the two seat draws of a two-seat table; three seats move on from start(1, 3).
    const turns = [toTurn(6), toTurn(7), toTurn(10)];
    let three = start(1, 3);
    while (three.phase === 'setup') {
      const seat = Number(defined(three.setup[three.index]).slice(1));
      three = accepted(three, seat, defined(builtInActions(three)[0]));
    }
    turns.push(three);
    for (const state of turns) {
      const roots = searchRoots(state, defined(state.seats[state.index]));
      const top = defined(roots[0]).visits;
      const listed = roots.slice(0, 3).filter((root) => root.visits > 0 && root.visits >= top / 2);
      const offered = asked(state).options.map((option) => option.actions);
      expect(offered).toEqual(listed.map(asTurn));
      // o1 is always the expert bot's move.
      expect(offered[0]).toEqual(builtInActions(state));
      lengths.push(offered.length);
    }
    // Some seeded turn leaves a single option, which the server plays without asking a model (ADMIN-3).
    expect(lengths).toContain(1);
  });

  it('carries the two-seat guide on two playing seats and the three-seat guide on three (ADMIN-8)', () => {
    const two = asked(toTurn(6)).context;
    const three = asked(start(1, 3)).context;
    const keep =
      'Keep o1 unless another option clearly wins more: it ends the board with you winning, or seals clearly more cells for you.';
    expect(two).toContain(
      "The options are the strongest found by a search that plays many turns ahead, listed strongest first: o1 is the search's choice.",
    );
    expect(two).toContain(
      'because the rival answers next; the search has already read that answer.',
    );
    expect(three).toContain(
      "The options are the strongest found by a search that plays many turns ahead (your move, then each rival's best reply in turn), listed strongest first: o1 is the search's choice.",
    );
    expect(three).toContain(
      'because the rivals answer next; the search has already read those answers.',
    );
    for (const context of [two, three]) {
      expect(context).toContain(keep);
      expect(context).toContain('"sealed" counts cells in closed areas only your pawns occupy.');
      expect(context).not.toContain('Prefer options that grow');
    }
    expect(two).not.toContain('each rival');
    expect(three).not.toContain("the rival's best reply");
  });

  it('asks nothing on a wall step, a finished board or a turn without an AI seat', () => {
    const state = toTurn(6);
    const [move] = builtInActions(state);
    expect(aiQuestion(accepted(state, aiSeat(state), defined(move)))).toBeNull();
    expect(aiQuestion({ ...state, phase: 'finished' })).toBeNull();
    const human = state.seats.findIndex((seat) => !seat.ai);
    expect(aiQuestion({ ...state, index: human })).toBeNull();
  });

  it('draws the board as text with Y, R1 and R2 and no seat id', () => {
    const state = start(1, 3);
    state.seats.sort((a, b) => a.id.localeCompare(b.id));
    Object.assign(state, {
      phase: 'move',
      index: 1,
      walls: ['0:1', '24:31', '9:16', '47:48'],
      pieces: [
        { id: 'p1', color: 1, kind: 'square', cell: 0 },
        { id: 'p1', color: 1, kind: 'circle', cell: 48 },
        { id: 'p0', color: 0, kind: 'circle', cell: 24 },
        { id: 'p0', color: 0, kind: 'square', cell: 8 },
        { id: 'p2', color: 2, kind: 'square', cell: 12 },
        { id: 'p2', color: 2, kind: 'circle', cell: 40 },
      ],
    });
    const { context } = asked(state);
    expect(context).toContain(
      [
        '     a   b   c   d   e   f   g',
        '   +---+---+---+---+---+---+---+',
        ' 1 |Y# | .   .   .   .   .   . |',
        '   +   +   +   +   +   +   +   +',
        ' 2 | .  R1#  .   .   .  R2#  . |',
        '   +   +   +---+   +   +   +   +',
        ' 3 | .   .   .   .   .   .   . |',
        '   +   +   +   +   +   +   +   +',
        ' 4 | .   .   .  R1o  .   .   . |',
        '   +   +   +   +---+   +   +   +',
        ' 5 | .   .   .   .   .   .   . |',
        '   +   +   +   +   +   +   +   +',
        ' 6 | .   .   .   .   .  R2o  . |',
        '   +   +   +   +   +   +   +   +',
        ' 7 | .   .   .   .   .   . |Yo |',
        '   +---+---+---+---+---+---+---+',
      ].join('\n'),
    );
    expect(context).toContain(
      'Sealed territory now: you 0 cells, best rival 0 cells. Some area is still shared and open.',
    );
    expect(context).not.toMatch(/\bp\d\b|activeId/);
  });

  it('says who wins after an option that ends the board', () => {
    const state = start(2);
    const seat = state.seats.findIndex((entry) => entry.ai);
    const me = defined(state.seats[seat]).id;
    const rival = defined(state.seats[1 - seat]).id;
    Object.assign(state, {
      phase: 'move',
      index: seat,
      // Column a is walled off but for the a1|b1 side; the rival's pawns stand in it.
      walls: ['7:8', '14:15', '21:22', '28:29', '35:36', '42:43'],
      pieces: [
        { id: rival, color: 0, kind: 'circle', cell: 7 },
        { id: rival, color: 0, kind: 'square', cell: 21 },
        { id: me, color: 1, kind: 'circle', cell: 2 },
        { id: me, color: 1, kind: 'square', cell: 30 },
      ],
    });
    expect(defined(asked(state).options[0]).text).toBe(
      'move c1→b1, wall b1 west → board ends now, you 42 vs rival 7: you WIN',
    );
  });

  it('leaves seats without ai as they were', () => {
    const plain = engine.create(
      {},
      9,
      [
        { name: 'a', bot: true },
        { name: 'b', bot: true },
      ],
      0,
    ).state;
    expect(plain.seats.some((seat) => 'ai' in seat)).toBe(false);
    expect(aiActor(plain)).toBeNull();
    expect(plain.dueAt).toBeLessThan(90000);
    expect(engine.view(plain, 'spectator').seats.every((seat) => !('ai' in seat))).toBe(true);
  });
});

describe('boundary season 2 rules (classic variant, GAMES-14)', () => {
  const present = <T>(value: T | null | undefined): T => {
    if (value === null || value === undefined) throw new Error('missing fixture value');
    return value;
  };
  const people = (count: number): SeatInfo[] =>
    Array.from({ length: count }, (_, index) => ({ name: `p${String(index)}`, bot: false }));
  const bots = (count: number, level: BotLevel): SeatInfo[] =>
    Array.from({ length: count }, (_, index) => ({
      name: `b${String(index)}`,
      bot: true,
      botDifficulty: level,
    }));
  const classic = (seats: SeatInfo[], seed = 5): State =>
    engine.create({ variant: 'classic' }, seed, seats, 0).state;
  const accepted = (
    state: State,
    seat: number,
    action: Record<string, unknown>,
    now = 0,
  ): State => {
    const next = engine.act(state, seat, action, now);
    if (isRejection(next)) throw new Error(next.reason);
    return next.state;
  };
  const reason = (state: State, seat: number, action: Record<string, unknown>): string => {
    const next = engine.act(state, seat, action, 0);
    return isRejection(next) ? next.reason : '';
  };
  const seatNumber = (state: State): number =>
    Number(defined(state.seats[state.index]).id.slice(1));
  const place = (state: State, cells: number[]): State => {
    let next = state;
    for (const cell of cells) {
      const seat = Number(defined(next.setup[next.index]).slice(1));
      next = accepted(next, seat, { action: 'setup', cell });
    }
    return next;
  };

  it('keeps the version raised past the recorded season 3 games', () => {
    expect(ENGINE_VERSION).toBeGreaterThanOrEqual(8);
  });

  it('seats two with two fixed pawns each and places two more in A, B, B, A order, with no break', () => {
    const state = classic(people(2));
    const [a, b] = state.seats;
    const cellOf = ([column, row]: readonly [number, number]): number => (row - 1) * 7 + column - 1;
    const fixed = CLASSIC_FIXED_SQUARES.map((squares) => squares.map(cellOf));
    expect(state.pieces.filter((piece) => piece.id === defined(a).id).map((p) => p.cell)).toEqual(
      fixed[0],
    );
    expect(state.pieces.filter((piece) => piece.id === defined(b).id).map((p) => p.cell)).toEqual(
      fixed[1],
    );
    expect(state.setup).toEqual([defined(a).id, defined(b).id, defined(b).id, defined(a).id]);
    expect(state.seats.every((seat) => !seat.breaker)).toBe(true);
    expect(state.phase).toBe('setup');
    const view = engine.view(state, 0);
    expect(view.variant).toBe('classic');
    expect(view.setupKinds).toEqual(['circle']);
    expect(view.duel).toBe(false);
    const done = place(state, [0, 6, 42, 48]);
    expect(done.phase).toBe('move');
    expect(done.pieces).toHaveLength(8);
    // a break is refused: the walled-in pawn may not pass a wall
    const mover = seatNumber(done);
    const pawn = defined(done.pieces.find((piece) => piece.id === done.seats[done.index]?.id));
    expect(
      reason(done, mover, { action: 'move', from: pawn.cell, to: pawn.cell, break: '0:1' }),
    ).not.toBe('');
  });

  it('seats three and four with two pawns each placed in order then in reverse, one break each', () => {
    for (const count of [3, 4]) {
      const state = classic(people(count));
      expect(state.pieces).toHaveLength(0);
      expect(state.seats.every((seat) => seat.breaker)).toBe(true);
      const order = state.seats.map((seat) => seat.id);
      expect(state.setup).toEqual([...order, ...order.slice().reverse()]);
      const done = place(
        state,
        Array.from({ length: count * 2 }, (_, index) => index * 3),
      );
      expect(done.phase).toBe('move');
      expect(done.pieces).toHaveLength(count * 2);
    }
  });

  const board = (): State => place(classic(people(3), 9), [0, 6, 42, 48, 24, 10]);

  it('moves 0, 1 or 2 squares and requires a wall on the moved pawn square, never through a pawn or wall', () => {
    const state = board();
    const seat = seatNumber(state);
    const own = state.pieces.filter((piece) => piece.id === `p${String(seat)}`);
    const pawn = defined(own[0]);
    const moves = engine.view(state, seat).moves;
    const cells = new Set(moves.filter((move) => move.from === pawn.cell).map((move) => move.to));
    expect(cells.has(pawn.cell)).toBe(true);
    const column = pawn.cell % 7;
    const row = Math.floor(pawn.cell / 7);
    const step = (dx: number, dy: number): number => (row + dy) * 7 + column + dx;
    const open = (x: number, y: number): boolean =>
      column + x >= 0 && column + x < 7 && row + y >= 0 && row + y < 7;
    if (open(2, 0)) expect(cells.has(step(2, 0))).toBe(true);
    if (open(1, 1)) expect(cells.has(step(1, 1))).toBe(true);
    if (open(3, 0)) expect(cells.has(step(3, 0))).toBe(false);
    if (open(2, 1)) expect(cells.has(step(2, 1))).toBe(false);
    // a turn with no wall built is refused, and the wall must touch the square it ends on
    const stay = { action: 'move', from: pawn.cell, to: pawn.cell };
    const moved = accepted(state, seat, stay);
    expect(moved.phase).toBe('wall');
    expect(engine.view(moved, seat).borders.length).toBeGreaterThan(0);
    expect(reason(moved, seat, { action: 'wall', edge: '30:31' })).not.toBe('');
    const built = accepted(moved, seat, {
      action: 'wall',
      edge: defined(engine.view(moved, seat).borders[0]).edge,
    });
    expect(built.walls).toHaveLength(1);
    expect(built.phase).toBe('move');
  });

  it('breaks one wall beside an own pawn once, with the move that turn', () => {
    let state = board();
    const first = seatNumber(state);
    const pawn = defined(state.pieces.find((piece) => piece.id === `p${String(first)}`));
    state = accepted(state, first, { action: 'move', from: pawn.cell, to: pawn.cell });
    const edge = defined(engine.view(state, first).borders[0]).edge;
    state = accepted(state, first, { action: 'wall', edge });
    const played = new Set<number>([first]);
    while (!played.has(seatNumber(state)) || seatNumber(state) !== first) {
      const seat = seatNumber(state);
      const mine = defined(state.pieces.find((piece) => piece.id === `p${String(seat)}`));
      state = accepted(state, seat, { action: 'move', from: mine.cell, to: mine.cell });
      const wall = defined(engine.view(state, seat).borders[0]).edge;
      state = accepted(state, seat, { action: 'wall', edge: wall });
      played.add(seat);
    }
    const options = engine.view(state, first).moves.filter((move) => move.break !== undefined);
    expect(options.length).toBeGreaterThan(0);
    expect(
      options.every((move) => move.break === edge || state.walls.includes(move.break ?? '')),
    ).toBe(true);
    const wanted = defined(options.find((move) => move.break === edge));
    const after = accepted(state, first, { action: 'move', ...wanted });
    expect(after.walls).not.toContain(edge);
    expect(after.seats.find((seat) => seat.id === `p${String(first)}`)?.breaker).toBe(false);
  });

  it('plays no move when the turn runs out and builds a random open wall on a random own pawn', () => {
    const state = board();
    const seat = seatNumber(state);
    const before = state.pieces.map((piece) => piece.cell);
    // one advance plays the stay and its wall: the wall step keeps the turn's deadline
    const after = engine.advance(state, present(state.dueAt)).state;
    expect(after.pieces.map((piece) => piece.cell)).toEqual(before);
    expect(after.walls).toHaveLength(1);
    const [a, b] = defined(after.walls[0]).split(':').map(Number);
    expect(
      after.pieces.some(
        (piece) => piece.id === `p${String(seat)}` && (piece.cell === a || piece.cell === b),
      ),
    ).toBe(true);
    expect(after.seats.every((who) => who.breaker)).toBe(true);
  });

  it('passes the turn when the time runs out and every own pawn is walled in, breaking nothing', () => {
    const state = board();
    const seat = seatNumber(state);
    const own = state.pieces.filter((piece) => piece.id === `p${String(seat)}`);
    expect(own).toHaveLength(2);
    // every side of both own pawns is a wall: no stay is legal, only a break followed by a move
    const walls = new Set<string>();
    for (const { cell } of own) {
      const column = cell % 7;
      const row = Math.floor(cell / 7);
      for (const other of [
        column > 0 ? cell - 1 : -1,
        column < 6 ? cell + 1 : -1,
        row > 0 ? cell - 7 : -1,
        row < 6 ? cell + 7 : -1,
      ]) {
        if (other >= 0)
          walls.add(`${String(Math.min(cell, other))}:${String(Math.max(cell, other))}`);
      }
    }
    const sealed: State = { ...state, walls: [...walls] };
    const moves = engine.view(sealed, seat).moves;
    expect(moves.length).toBeGreaterThan(0);
    expect(moves.every((move) => move.break !== undefined)).toBe(true);
    const after = engine.advance(sealed, present(sealed.dueAt)).state;
    expect(after.phase).toBe('move');
    expect(seatNumber(after)).not.toBe(seat);
    expect(after.pieces).toEqual(sealed.pieces);
    expect([...after.walls].sort()).toEqual([...sealed.walls].sort());
    expect(after.seats.find((who) => who.id === `p${String(seat)}`)?.breaker).toBe(true);
  });

  it('plays one deterministic expert reading for the move and the AI options on four seats', () => {
    const ai = (count: number): SeatInfo[] =>
      Array.from({ length: count }, (_, index) => ({
        name: `a${String(index)}`,
        bot: true,
        ai: true,
      }));
    let state = classic(ai(4), 17);
    while (state.phase === 'setup') state = engine.advance(state, present(state.dueAt)).state;
    expect(state.phase).toBe('move');
    expect(aiActor(state)).not.toBeNull();
    const actions = builtInActions(state);
    expect(actions).toHaveLength(2);
    expect(builtInActions(state)).toEqual(actions);
    // o1 is the expert move, and the list holds at most three options (ADMIN-8)
    const question = present(aiQuestion(state));
    expect(question.options.length).toBeGreaterThan(0);
    expect(question.options.length).toBeLessThanOrEqual(3);
    expect(present(question.options[0]).actions).toEqual(actions);
    // the time-out plays that same move and wall and draws nothing from the RNG
    const played = engine.advance(state, present(state.dueAt)).state;
    expect(JSON.stringify(played.rng)).toBe(JSON.stringify(state.rng));
    expect(played.walls.at(-1)).toBe((actions[1] as { edge: string }).edge);
    expect(engine.advance(state, present(state.dueAt)).state).toEqual(played);
  });

  it('scores stuck mixed areas by the occupied squares only and shares equal areas', () => {
    // a 2×2 pocket in the corner holds two pawns of each seat; none can move, so each seat counts its two squares
    const state = classic(people(2), 3);
    const [a, b] = state.seats.map((seat) => defined(seat).id);
    const pawn = (id: string | undefined, cell: number) => ({
      id: defined(id),
      color: id === a ? 0 : 1,
      kind: 'circle' as const,
      cell,
    });
    const pocket: State = {
      ...state,
      phase: 'move',
      index: 0,
      pieces: [pawn(a, 0), pawn(b, 1), pawn(b, 7), pawn(a, 8)],
      walls: ['1:2', '8:9', '7:14', '8:15'],
    };
    const mover = Number(defined(a).slice(1));
    const stay = accepted(pocket, mover, { action: 'move', from: 0, to: 0 });
    const done = accepted(stay, mover, { action: 'wall', edge: '0:1' });
    expect(done.phase).toBe('finished');
    const result = present(done.result);
    expect(result.scores.map((entry) => [entry.points, entry.biggest])).toEqual([
      [2, 2],
      [2, 2],
    ]);
    expect(result.winners).toEqual([a, b]);
    expect(result.pieces).toEqual({});
  });

  describe('bots', () => {
    const levels: BotLevel[] = ['beginner', 'easy', 'normal', 'hard', 'expert'];
    const finish = (seats: SeatInfo[], seed: number): State => {
      let state = engine.create({ variant: 'classic' }, seed, seats, 0).state;
      for (let guard = 0; guard < 3000 && state.phase !== 'finished'; guard += 1) {
        state = engine.advance(state, present(state.dueAt)).state;
      }
      return state;
    };
    it.each(levels.flatMap((level) => [2, 3, 4].map((count) => [level, count] as const)))(
      'finishes an all-%s table of %i with a valid result',
      (level, count) => {
        const state = finish(bots(count, level), count * 7);
        expect(state.phase).toBe('finished');
        const result = present(state.result);
        expect(result.ranking).toHaveLength(count);
        expect(result.winners.length).toBeGreaterThan(0);
        expect(result.pieces).toEqual({});
        expect(engine.result(state)?.scores).toHaveLength(count);
        expect(state.round).toBe(1);
      },
      120_000,
    );
  });
});
