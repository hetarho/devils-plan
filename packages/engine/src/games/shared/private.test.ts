import { describe, expect, it } from 'vitest';
import fixture from '../../../test/fixtures/shared/private.json' with { type: 'json' };
import { int as drawInt, type RngState } from '../../rng.ts';
import {
  board,
  botDelay,
  control,
  engineGame,
  finish,
  finishByPoints,
  finishOpponent,
  group,
  numberEntry,
  privateDelay,
  publicScores,
  seatFor,
  seatName,
  step,
  textEntry,
  validIndex,
  type PrivateGame,
} from './private.ts';
import { required } from './required.ts';

// private.json holds games/matches/private-common.mjs results for the same calls.
const json = (value: unknown): unknown => JSON.parse(JSON.stringify(value ?? null));
const snap = (game: PrivateGame): unknown => {
  return json({ ...game, rng: undefined });
};
const draws = (rng: RngState): number[] => [
  drawInt(rng, 0, 1000000),
  drawInt(rng, 0, 1000000),
  drawInt(rng, 0, 1000000),
];
const fork = (game: PrivateGame): PrivateGame => JSON.parse(JSON.stringify(game)) as PrivateGame;

describe('private match helpers', () => {
  it.each(fixture.cases.map((item, index) => [index, item] as const))(
    'reproduces the legacy game flow, case %i',
    (_, item) => {
      const game = engineGame(item.options, item.withHouse);
      const expected = [...item.steps];
      const next = (name: string): (typeof expected)[number] => {
        const entry = expected.shift();
        expect(entry?.name).toBe(name);
        return required(entry, name);
      };
      expect(snap(game)).toEqual(next('make').state);
      step(game, 'play', 1000, 20000);
      expect(snap(game)).toEqual(next('step').state);
      step(game, 'vote', 9000, 5000, 1500);
      expect(snap(game)).toEqual(next('step-delay').state);
      const first = game.seats[0];
      const last = game.seats[game.seats.length - 1];
      if (!first || !last) throw new Error('no seats');
      first.points = 3;
      last.points = 8;
      const lookup = next('lookup');
      expect(lookup.extra).toEqual({
        found: {
          for: json(seatFor(game, first.id)),
          forMissing: json(seatFor(game, 'zzz')),
          name: seatName(game, first.id),
          nameMissing: seatName(game, 'zzz'),
        },
        botDelay: botDelay(game),
      });
      const scores = next('public-scores');
      expect(scores.extra).toEqual({
        publicBoard: json(publicScores(game)),
        withSuffix: json(publicScores(game, '원')),
      });
      const base = fork(game);
      finishByPoints(game);
      expect(snap(game)).toEqual(next('finish-by-points').state);
      if (base.seats.length > 1) {
        const leave = fork(base);
        finishOpponent(leave, leave.seats[1]?.id ?? '');
        const departed = next('finish-opponent');
        expect(snap(leave)).toEqual(departed.state);
        finishOpponent(leave, 'zzz');
        expect((departed.extra as { again: unknown }).again).toEqual(snap(leave));
        const leftSeat = fork(base);
        (leftSeat.seats[0] as { left?: boolean }).left = true;
        finishByPoints(leftSeat);
        expect(snap(leftSeat)).toEqual(next('finish-by-points-left').state);
      }
      const tied = fork(base);
      for (const points of [0, 4]) {
        for (const seat of tied.seats) seat.points = points;
        finishByPoints(tied);
        expect(snap(tied)).toEqual(next(`finish-tied-${String(points)}`).state);
      }
      const manual = fork(base);
      finish(manual, { [manual.seats[0]?.id ?? '']: 0.5 }, { x: 'y' });
      expect(snap(manual)).toEqual(next('finish-manual').state);
      expect(draws(game.rng)).toEqual(item.draws);
    },
  );

  it('builds the legacy tables and descriptors', () => {
    const { misc } = fixture;
    expect(json(privateDelay)).toEqual(misc.privateDelay);
    expect([json(control('확인', 'go', 'tone', 'detail')), json(control('x'))]).toEqual(
      misc.control,
    );
    expect(json(group('g', [control('x')]))).toEqual(misc.group);
    expect([
      json(board('b', 2, [{ text: 't' }], { w: 1 })),
      json(board('b', 2, [{ text: 't' }])),
    ]).toEqual(misc.board);
    expect([json(textEntry('l', 'a', 's')), json(textEntry('l', 'a', 's', 5))]).toEqual(
      misc.textEntry,
    );
    expect(json(numberEntry('l', 'a', 's', 1, 9))).toEqual(misc.numberEntry);
  });

  it.each(fixture.misc.validIndex)('checks an index, %j', (item) => {
    const [value, length] = item.args as [unknown, number];
    expect(validIndex(value, length)).toBe(item.result);
  });
});
