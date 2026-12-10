import { describe, expect, it } from 'vitest';
import engine, { type GradationState, type GradationView } from '../../src/games/gradation.ts';
import { isRejection } from '../../src/types.ts';
import type { Viewer } from '../../src/types.ts';
import { asRecorded, goldenRecords } from './replay.ts';

const records = goldenRecords('gradation');
const SHADES = ['먹빛', '짙은 회색', '밝은 회색', '백색'];
const recorded = asRecorded(engine);

type Board = GradationView['boards'][number];
const boardOf = (view: GradationView, start: string): Board | undefined =>
  view.boards.find((board) => board.label.startsWith(start));
const texts = (board: Board | undefined): string[] =>
  board?.cells.map((cell) => String(cell.text)) ?? [];
const details = (board: Board | undefined): string[] =>
  board?.cells.map((cell) => String(cell.detail)) ?? [];

// Replays every record and hands each step's state with every viewer's view to the check.
function eachView(
  check: (view: GradationView, viewer: Viewer, state: GradationState) => void,
): number {
  let seen = 0;
  for (const record of records) {
    let state: GradationState | undefined;
    for (const step of record.steps) {
      const { input } = step;
      if (input.kind === 'create') {
        state = recorded.create(record.options, record.seed, record.seats, step.now)
          .state as GradationState;
      } else if (input.kind === 'advance') {
        state = recorded.advance(state, step.now).state as GradationState;
      } else {
        const outcome = recorded.act(state, input.seat, input.action, step.now);
        if (!isRejection(outcome)) state = outcome.state as GradationState;
      }
      if (!state) throw new Error('no state');
      const viewers: Viewer[] = [...record.seats.keys(), 'spectator'];
      for (const viewer of viewers) {
        check(engine.view(state, viewer), viewer, state);
        seen += 1;
      }
    }
  }
  return seen;
}

describe('gradation view table', () => {
  it('agrees with the boards for every step and viewer of every golden record', () => {
    const seen = eachView((view) => {
      const { table } = view;
      if (!table) throw new Error('no table');
      expect(table.phase).toBe(view.phase);
      expect(table.rounds).toBe(7);
      expect(table.limit).toBe(30);
      expect(table.goal).toBe(2);

      const seats = boardOf(view, '참가자');
      expect(table.seats.map((seat) => seat.name)).toEqual(texts(seats));
      expect(details(seats)).toEqual(
        table.seats.map((seat) =>
          seat.left
            ? '자리 비움'
            : `${String(seat.points)}승 · ${String(seat.streak)}연승${
                table.pair.some((pair) => pair.id === seat.id) ? '' : ' · 대기'
              }`,
        ),
      );
      // The waiting order is 0, 1, ... among the waiting seats that are still in.
      const waiting = table.seats.flatMap((seat) => (seat.waiting === null ? [] : [seat.waiting]));
      expect(waiting.sort()).toEqual(waiting.map((_, index) => index));

      const duel = boardOf(view, `${String(table.duel)}번째 대결`);
      expect(duel).toBeDefined();
      expect(texts(duel)).toEqual(
        table.pair.map((pair) => `${pair.name}${table.leading === pair.id ? ' · 선' : ''}`),
      );
      if (table.phase === 'set-cups') {
        expect(details(duel)).toEqual(table.pair.map((p) => (p.locked ? '배열 완료' : '배열 중')));
      } else {
        expect(details(duel)).toEqual(table.pair.map((p) => `승점 ${String(p.captures)}점`));
        expect(duel?.label).toContain(
          `${String(table.round + Number(table.phase === 'play-cup'))}/${String(table.rounds)} 라운드`,
        );
        const left = boardOf(view, '남은 컵 색');
        expect(texts(left)).toEqual(
          table.pair.flatMap((pair) =>
            pair.left.map((count, tone) => `${SHADES[tone] ?? ''} ${String(count)}개`),
          ),
        );
      }

      const stand = boardOf(view, '공개 대결 받침');
      expect(texts(stand).filter((text) => text !== '컵 놓는 곳')).toEqual(
        table.stand.map((cup) =>
          cup.value === null ? (SHADES[Math.min(cup.cup, 6 - cup.cup)] ?? '') : String(cup.value),
        ),
      );
      expect(table.stand.map((cup) => cup.id)).toEqual(
        details(stand)
          .slice(0, table.stand.length)
          .map((name) => table.seats.find((seat) => seat.name === name)?.id),
      );

      const history = boardOf(view, '공개 컵 기록');
      expect(texts(history)).toEqual(
        table.samples.flatMap((sample) =>
          sample.cups.map(
            (cup) =>
              `${table.seats.find((seat) => seat.id === cup.id)?.name ?? ''} · ${String(cup.value)}`,
          ),
        ),
      );
      const past = boardOf(view, '지난 대결');
      expect(texts(past)).toEqual(
        table.log.map(
          (entry) =>
            `${entry.names[0] ?? ''} ${String(entry.totals[0])} : ${String(entry.totals[1])} ${entry.names[1] ?? ''}`,
        ),
      );

      const tray = boardOf(view, '내 가림막');
      if (table.mine) {
        expect(tray?.label).toContain(`합 ${String(table.mine.total)}/${String(table.limit)}`);
        expect(texts(tray)).toEqual(
          Array.from({ length: 7 }, (_, index) =>
            table.mine?.used.includes(index) ? '비움' : String(table.mine?.tray[index] ?? '빈 컵'),
          ),
        );
      } else {
        expect(tray).toBeUndefined();
      }
    });
    expect(seen).toBeGreaterThan(100);
  });

  it('holds a cube value only where the boards show that number to the viewer', () => {
    eachView((view, viewer, state) => {
      const { table } = view;
      if (!table) throw new Error('no table');
      const reveal = state.phase === 'reveal-cups' || state.phase === 'finished';
      const me = viewer === 'spectator' ? undefined : `p${String(viewer)}`;
      for (const cup of table.stand) {
        expect(cup.value === null).toBe(!(reveal || cup.id === me));
      }
      // Another seat's tray never reaches the viewer, spectators get none.
      expect(table.mine === null).toBe(me === undefined || !table.pair.some((p) => p.id === me));
      if (table.mine && me) expect(table.mine.tray).toEqual(state.entries[me]?.tray);
      // The only cube values in the whole table are the stand, the played samples, the log totals and the own tray.
      const hidden = JSON.stringify({ ...table, mine: null, stand: [], samples: [], log: [] });
      for (const [id, entry] of Object.entries(state.entries)) {
        if (id === me || entry.tray.length < 7) continue;
        expect(hidden).not.toContain(JSON.stringify(entry.tray));
      }
    });
  });

  it('lists the ten cubes with the copies left and whether one can be added', () => {
    const record = records[0];
    if (!record) throw new Error('no record');
    const state = engine.create(record.options as never, record.seed, record.seats, 0).state;
    const table = engine.view(state, 0).table;
    expect(table?.mine?.cubes).toHaveLength(10);
    expect(table?.mine?.cubes.every((cube) => cube.left === 2 && cube.add)).toBe(true);
    const next = engine.act(state, 0, { type: 'add', value: 9 }, 0);
    if (isRejection(next)) throw new Error(next.reason);
    const nine = engine.view(next.state, 0).table?.mine?.cubes[9];
    expect(nine).toEqual({ value: 9, left: 1, add: true });
  });
});
