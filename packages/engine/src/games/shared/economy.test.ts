import { describe, expect, it } from 'vitest';
import fixture from '../../../test/fixtures/shared/economy.json' with { type: 'json' };
import { int as drawInt, type RngState } from '../../rng.ts';
import {
  advanceGroup,
  board,
  botSchedule,
  cell,
  control,
  finish,
  int,
  makeGame,
  stage,
  type EconomyGame,
  type EconomyOptions,
} from './economy.ts';
import { required } from './required.ts';

// economy.json holds games/matches/economy-shared.mjs results for the same calls; the legacy closure RNG
// is compared by the next three draws.
const snap = (game: EconomyGame): unknown => {
  return JSON.parse(JSON.stringify({ ...game, rng: undefined }));
};
const draws = (rng: RngState): number[] => [
  drawInt(rng, 0, 1000000),
  drawInt(rng, 0, 1000000),
  drawInt(rng, 0, 1000000),
];

describe('economy helpers', () => {
  it.each(fixture.cases.map((item, index) => [index, item] as const))(
    'reproduces the legacy game flow, case %i',
    (_, item) => {
      const options = item.options as EconomyOptions;
      const game = makeGame(options);
      const expected = [...item.steps];
      const next = (name: string): (typeof expected)[number] => {
        const step = expected.shift();
        expect(step?.name).toBe(name);
        return required(step, name);
      };
      expect(snap(game)).toEqual(next('make').state);
      stage(game, 'bid', 1000);
      expect(snap(game)).toEqual(next('stage').state);
      stage(game, 'reveal', 5000, 12000);
      expect(snap(game)).toEqual(next('stage-duration').state);
      for (const trigger of [undefined, options.players[1]?.id]) {
        const acted = new Set<string>();
        const log: unknown[] = [];
        stage(game, 'act', 20000, 30000);
        const now = trigger ? 1e9 : 20000 + 4000;
        advanceGroup(
          game,
          now,
          (player) => !acted.has(player.id),
          (g, player, at, bot) => {
            acted.add(player.id);
            log.push([player.id, at, bot]);
            if (player.id === trigger) stage(g, 'moved', at, 9000);
          },
        );
        const step = next('advance');
        expect(snap(game)).toEqual(step.state);
        expect(step.extra).toEqual({ trigger: trigger ?? null, now, log });
      }
      for (let round = 0; round < 4; round += 1) {
        const step = next('finish');
        const { ranked } = step.extra as { ranked: { id: string; value: number }[] };
        finish(game, ranked, (row) => `m${row.id}${String(row.value)}`);
        expect(snap(game)).toEqual(step.state);
      }
      finish(
        game,
        [
          { id: 'a', value: 4 },
          { id: 'b', value: 1 },
        ],
        (row) => row.id,
        777,
      );
      expect(snap(game)).toEqual(next('finish-now').state);
      expect(draws(game.rng)).toEqual(item.draws);
    },
  );

  it('continues the same RNG sequence after JSON', () => {
    const game = makeGame(fixture.cases[0]?.options as EconomyOptions);
    const restored = JSON.parse(JSON.stringify(game)) as EconomyGame;
    expect(draws(restored.rng)).toEqual(draws(game.rng));
  });

  it('builds the legacy tables and descriptors', () => {
    const { misc } = fixture;
    expect(JSON.parse(JSON.stringify(botSchedule))).toEqual(misc.botSchedule);
    expect([
      JSON.parse(JSON.stringify(control('확인', 'go', 'd', 't'))),
      JSON.parse(JSON.stringify(control('x'))),
    ]).toEqual(misc.control);
    expect([
      JSON.parse(JSON.stringify(cell('t', 'd', 'tone', 'act'))),
      JSON.parse(JSON.stringify(cell('t'))),
    ]).toEqual(misc.cell);
    expect(JSON.parse(JSON.stringify(board('라벨', 3, [cell('t')])))).toEqual(misc.board);
  });

  it.each(fixture.misc.int)('checks an integer range, %j', (item) => {
    const [value, lo, hi] = item.args as [unknown, number, number];
    const input = item.isNull ? null : item.isUndefined ? undefined : value;
    expect(int(input, lo, hi)).toBe(item.result);
  });
});
