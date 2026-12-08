import { describe, expect, it } from 'vitest';
import engine, {
  aiActor,
  aiOptions,
  aiQuestion,
  builtInActions,
  expertRanking,
} from '../../src/games/boundary.ts';
import { UNAVAILABLE } from '../../src/games/shared/match.ts';
import { isRejection, type SeatInfo } from '../../src/types.ts';
import { expectGolden } from '../golden.ts';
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

  it('plays only legal expert turns through whole two- and three-seat games', () => {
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
    // Two whole matches of three-turn `expert` readings: about 4.4 s alone, past the 5 s default
    // when the full workspace suite runs beside it.
  }, 30_000);

  it('ranks the eight options the expert reading starts from, best first', () => {
    const state = toTurn(6);
    const ranked = expertRanking(state, defined(state.seats[state.index]));
    expect(ranked).toHaveLength(8);
    const values = ranked.map((entry) => entry.value);
    expect(values).toEqual([...values].sort((a, b) => b - a));
    const [move, wall] = builtInActions(state) as [{ from: number; to: number }, { edge: string }];
    const best = defined(values[0]);
    const chosen = ranked.find(
      (entry) =>
        entry.prospect.edge === wall.edge &&
        entry.prospect.move.from === move.from &&
        entry.prospect.move.to === move.to,
    );
    expect(chosen?.value).toBe(best);
  });

  // Seed 12 of an all-expert table reaches its first move with three equal best roots (scanned seeds 1–40).
  const experts = (seed: number): State => {
    const table = Array.from({ length: 2 }, (_, index) => ({
      name: `e${String(index)}`,
      bot: true,
      botDifficulty: 'expert' as const,
    }));
    let state = engine.create({}, seed, table, 0).state;
    while (state.phase === 'setup') state = engine.advance(state, state.dueAt ?? 0).state;
    return state;
  };

  it('plays the first of the equal best roots in the one-turn order (T259)', () => {
    const state = experts(12);
    const ranked = expertRanking(state, defined(state.seats[state.index]));
    const best = defined(ranked[0]);
    expect(ranked.filter((entry) => entry.value === best.value).length).toBeGreaterThanOrEqual(2);
    const [move, wall] = builtInActions(state);
    expect(move).toEqual({ action: 'move', ...best.prospect.move });
    expect(wall).toEqual({ action: 'wall', edge: best.prospect.edge });
  });

  it('draws nothing from the game RNG on an expert move-and-wall turn (T259)', () => {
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

  it('reads three playing seats for their own lead and plays the first of its ranking (T260)', () => {
    const table = Array.from({ length: 3 }, (_, index) => ({
      name: `e${String(index)}`,
      bot: true,
      botDifficulty: 'expert' as const,
    }));
    let state = engine.create({}, 5, table, 0).state;
    while (state.phase === 'setup') state = engine.advance(state, state.dueAt ?? 0).state;
    for (let moves = 0; moves < 6; moves += 1) {
      const mover = Number(defined(state.seats[state.index]).id.slice(1));
      const [move, wall] = builtInActions(state);
      state = accepted(accepted(state, mover, defined(move)), mover, defined(wall));
    }
    expect(state.phase).toBe('move');
    expect(state.seats.filter((seat) => !seat.left)).toHaveLength(3);
    const ranked = expertRanking(state, defined(state.seats[state.index]));
    expect(ranked).toHaveLength(8);
    const values = ranked.map((entry) => entry.value);
    expect(values).toEqual([...values].sort((a, b) => b - a));
    const best = defined(ranked[0]);
    const [move, wall] = builtInActions(state);
    expect(move).toEqual({ action: 'move', ...best.prospect.move });
    expect(wall).toEqual({ action: 'wall', edge: best.prospect.edge });
  });

  // The cells of every area that holds one seat's pawns alone, counted from the board's walls and pawns.
  const sealedCells = (state: State): number => {
    const walls = new Set(state.walls);
    const region = Array<number>(49).fill(-1);
    let sealed = 0;
    for (let first = 0; first < 49; first += 1) {
      if ((region[first] ?? -1) >= 0) continue;
      const cells = [first];
      region[first] = first;
      for (const cell of cells) {
        const [x, y] = [cell % 7, Math.floor(cell / 7)];
        for (const [dx, dy] of [
          [1, 0],
          [0, 1],
          [-1, 0],
          [0, -1],
        ] as const) {
          if (x + dx < 0 || x + dx > 6 || y + dy < 0 || y + dy > 6) continue;
          const to = cell + dx + dy * 7;
          const link =
            cell < to ? `${String(cell)}:${String(to)}` : `${String(to)}:${String(cell)}`;
          if (walls.has(link) || (region[to] ?? -1) >= 0) continue;
          region[to] = first;
          cells.push(to);
        }
      }
      const owners = new Set(
        state.pieces.filter((piece) => cells.includes(piece.cell)).map((piece) => piece.id),
      );
      if (owners.size === 1) sealed += cells.length;
    }
    return sealed;
  };

  // Seed 1 of an all-expert three-seat table first ranks break roots after 23 turns, with 16 cells sealed
  // (scanned seeds 1–4: the first break roots came after 23–35 turns).
  const BREAK_SEED = 1;
  const BREAK_TURN = 23;

  it('prices a break in the expert reading by how open the board is, and at 2.5 for a lower-level mover (T261)', () => {
    const table = Array.from({ length: 3 }, (_, index) => ({
      name: `e${String(index)}`,
      bot: true,
      botDifficulty: 'expert' as const,
    }));
    let state = engine.create({}, BREAK_SEED, table, 0).state;
    while (state.phase === 'setup') state = engine.advance(state, state.dueAt ?? 0).state;
    // The toll is the break's price plus any settled land given up, CUT_COST (100) a cell.
    const cut = (toll: number, price: number): number => (toll - price) / 100;
    for (let moves = 0; moves < BREAK_TURN; moves += 1) {
      const mover = Number(defined(state.seats[state.index]).id.slice(1));
      const [move, wall] = builtInActions(state);
      state = accepted(accepted(state, mover, defined(move)), mover, defined(wall));
    }
    expect(state.phase).toBe('move');
    expect(state.round).toBe(1);
    const seat = defined(state.seats[state.index]);
    const breaks = expertRanking(state, seat).filter((entry) => entry.prospect.move.break);
    expect(breaks.length).toBeGreaterThan(0);
    const price = Math.max(2.5, 12 * (1 - sealedCells(state) / 49));
    expect(price).toBeGreaterThan(2.5);
    for (const { prospect } of breaks) {
      expect(cut(prospect.toll, price)).toBeGreaterThanOrEqual(0);
      expect(cut(prospect.toll, price)).toBeCloseTo(Math.round(cut(prospect.toll, price)), 9);
    }
    // The same seat at `hard` breaks at the flat 2.5 inside the expert reading.
    const hard = {
      ...state,
      seats: state.seats.map((other) =>
        other.id === seat.id ? { ...other, botDifficulty: 'hard' as const } : other,
      ),
    };
    const flat = expertRanking(hard, defined(hard.seats[hard.index])).filter(
      (entry) => entry.prospect.move.break,
    );
    expect(flat.length).toBeGreaterThan(0);
    for (const { prospect } of flat) {
      expect(cut(prospect.toll, 2.5)).toBeGreaterThanOrEqual(0);
      expect(cut(prospect.toll, 2.5)).toBeCloseTo(Math.round(cut(prospect.toll, 2.5)), 9);
    }
    // 23 three-seat `expert` turns and two rankings: about 2 s alone.
  }, 15_000);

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

  it('offers the expert ranking entries within 0.5 of its best, at most three, in its order (ADMIN-8)', () => {
    const asMoves = (ranked: ReturnType<typeof expertRanking>) =>
      ranked.map(({ prospect }) => [
        { action: 'move', ...prospect.move },
        { action: 'wall', edge: prospect.edge },
      ]);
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
      const ranking = expertRanking(state, defined(state.seats[state.index]));
      const best = defined(ranking[0]).value;
      const near = ranking.filter((entry) => entry.value >= best - 0.5).slice(0, 3);
      const offered = asked(state).options.map((option) => option.actions);
      expect(offered).toEqual(asMoves(near));
      // o1 is always the search's choice.
      expect(offered[0]).toEqual(asMoves(ranking.slice(0, 1))[0]);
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
      "reads three turns ahead (your move, the rival's best reply, your next move), listed best first: o1 is the search's choice.",
    );
    expect(two).toContain(
      'because the rival answers next; the search has already read that answer.',
    );
    expect(three).toContain(
      "reads three turns ahead (your move, then each rival's best reply in turn), listed best first: o1 is the search's choice.",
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
