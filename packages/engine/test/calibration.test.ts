/// <reference types="node" />
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  matchSeeds,
  playMatch,
  relativeRank,
  resultScores,
  seatPlayers,
  tableHeader,
  wilson,
  winShare,
} from '../calibration/harness.ts';
import { adapters, parseOptions, simulate } from '../calibration/simulate.ts';

const fixtures = new URL('../calibration/fixtures/', import.meta.url);
const recorded = (name: string): string => readFileSync(new URL(name, fixtures), 'utf8').trimEnd();
const comparisonTimeout = 120_000;

describe('calibration harness', () => {
  it('ranks the bot against the other seats, ties counting half', () => {
    expect(relativeRank([3, 1, 2, 3], 3)).toBeCloseTo((1 + 1 + 0.5) / 3);
    expect(relativeRank([1, 0], 0)).toBe(1);
    expect(winShare([3, 3, 1], 0)).toBe(0.5);
    expect(winShare([3, 3, 1], 2)).toBe(0);
    expect(() => relativeRank([1], 0)).toThrow('two seats');
  });

  it('keeps the Wilson interval inside 0 and 1 and around the rate', () => {
    const [low, high] = wilson(0.5, 400);
    expect(low).toBeCloseTo(0.4512, 3);
    expect(high).toBeCloseTo(0.5488, 3);
    expect(wilson(1, 10)[1]).toBe(1);
  });

  it('draws the same match seeds for every run of a seed', () => {
    expect(matchSeeds(1, 3)).toEqual(matchSeeds(1, 5).slice(0, 3));
    expect(matchSeeds(1, 3)).not.toEqual(matchSeeds(2, 3));
  });

  it('rotates the bot among the reference seats', () => {
    const seats = [0, 1, 2, 3, 4].map((match) =>
      seatPlayers(4, 'normal', match).findIndex((seat) => seat.bot),
    );
    expect(seats).toEqual([0, 1, 2, 3, 0]);
  });

  it('reads the settled scores from the result of a state or an engine', () => {
    const state = { seats: [{}, {}], result: { scores: { p0: 1, p1: 0.5 } } };
    expect(resultScores({} as never, state)).toEqual([1, 0.5]);
    expect(resultScores({} as never, { seats: [{}], result: null })).toBeNull();
  });

  it('deals each match at the given game step, step 3 by default', async () => {
    const fence = adapters['loop-fence'];
    if (!fence) throw new Error('missing the Loop Fence adapter');
    const spec = { level: 'expert', seed: 5, index: 0, seats: 4, variant: undefined } as const;
    const width = async (step?: '1' | '5') =>
      ((await playMatch(fence, { ...spec, step })).state as { width: number }).width;
    expect([await width('1'), await width(), await width('5')]).toEqual([4, 6, 10]);
    expect(parseOptions(['loop-fence', '--step', '1']).step).toBe('1');
    expect(parseOptions(['loop-fence']).step).toBeUndefined();
    expect(() => parseOptions(['loop-fence', '--step', 'normal'])).toThrow('steps are');
  });

  it('prints the legacy table header for every recorded legacy game', () => {
    const files = readdirSync(fixtures).filter(
      (file) => file.startsWith('legacy-') && file.endsWith('.txt'),
    );
    let compared = 0;
    for (const file of files) {
      const text = recorded(file);
      if (!text) continue; // a legacy run that crashed leaves an empty file (see fixtures/README.md)
      const [first = '', second = ''] = text.split('\n');
      const [, name = '', variant] = /^legacy-(.+?)(?:-(team|exile))?\.txt$/.exec(file) ?? [];
      const base = adapters[name.startsWith('rect-sum') ? 'rect-sum' : name];
      const adapter = (variant ? base?.variants?.[variant] : undefined) ?? base;
      expect(adapter, file).toBeDefined();
      if (!adapter || first.includes('stages ')) continue;
      const matches = Number(/matches (\d+) per level/.exec(first)?.[1]);
      const header = tableHeader(adapter, {
        name: name.startsWith('rect-sum') ? 'rect-sum' : name,
        matches,
        seed: 1,
        levels: [],
        seats: adapter.seats,
        variant,
      });
      expect(header.join('\n'), file).toBe(`${first}\n${second}`);
      compared += 1;
    }
    expect(compared).toBeGreaterThan(15);
  });

  it(
    'prints the same table as the legacy simulator for the demo reference',
    async () => {
      const options = parseOptions(['demo', '--matches', '20', '--seed', '1']);
      expect(await simulate(options)).toBe(recorded('legacy-demo.txt'));
    },
    comparisonTimeout,
  );

  // Games whose reference player is ported (T186–T189): the whole recorded table, not only its header. Spot the
  // Difference left this list at T213: its steps and X marks changed what the bots and the reference play, so only its
  // header still matches the legacy table until T223 re-measures it. Secret Code left it at T214: letter numbering and
  // the step's clue mix change the deal the bots and the reference play. Equation Tower left it at T216: the goals now
  // lie in the step's range of moves and are drawn level by level, so the towers the bots and the reference play change;
  // its header still matches the legacy table until GAMES-20 re-measures it. Piece Puzzle left it at T218: the step's
  // four to eight pieces change what the bots and the reference play, so its header alone still matches until then.
  // Color Link left it at T222: step 3 now plays a 6×6 board with routes of five cells, so the bots' own play differs
  // from the legacy 7×7 table until GAMES-20 re-measures it.
  // Equation Code left it at T221: its reference still plays nine cells, and the step's five to nine cells need the
  // reference to read the length, so its header alone still matches until GAMES-20 re-measures it.
  // Loop Fence left it at T206: step 3 now deals a 6×6 winding loop that the bots draw edge by edge, while the
  // legacy reference still plays the 4×4 board, so the bot rates move (beginner 93%, easy and normal 100% against
  // 7%, 43%, 47%); its header alone still matches until GAMES-20 re-measures it with the reference reading the size.
  // Symmetry Puzzle left it at T220: step 3 now deals three-piece sets in all three colours, so the bots' own play
  // differs from the legacy four-piece table until GAMES-20 re-measures it; its header alone still matches.
  // T223 re-measured `normal` of every game above at step 3 and retuned the misses; their tables are in the all-game
  // calibration report, not here, because the legacy tables played the older deals.
  // Wall Go's `expert` row was re-measured at T276 for the tree search (10 of 10, as at T254); its other rows are the
  // legacy table's.
  const ported = [
    ['wall', undefined],
    ['gomoku', undefined],
    ['rect-sum', undefined],
    ['rect-sum', 'exile'],
    ['rect-sum', 'team'],
    // T187
    ['memory-hands', undefined],
    ['draw-limit', undefined],
    ['gem-exchange', undefined],
    ['coin-trace', undefined],
    // T188 (cube-count and flag-memory run the engine's own room flow, so their tables are not the legacy replay's)
    ['gradation', undefined],
    ['auction-mosaic', undefined],
    // T189
    ['card-program', undefined],
  ] as const;
  it.each(ported)(
    'prints the same table as the legacy simulator for %s %s',
    async (game, variant) => {
      const argv = [
        game,
        '--matches',
        '10',
        '--seed',
        '1',
        ...(variant ? ['--variant', variant] : []),
      ];
      const file = `legacy-${game}${variant ? `-${variant}` : ''}.txt`;
      expect(await simulate(parseOptions(argv))).toBe(recorded(file));
    },
    comparisonTimeout,
  );

  // T303: the legend games' reference players act only through legal moves of their own view, so a whole match finishes
  // without a rejection, and the same seed plays the same match.
  it.each([
    ['hi-lo', 4],
    ['lone-number', 5],
    ['hold-bid', 4],
    ['wall-classic', 2],
    ['wall-classic-3', 3],
  ] as const)(
    'plays a %s match against its reference to a result, the same on every run',
    async (game, seats) => {
      const adapter = adapters[game];
      if (!adapter) throw new Error(`missing the ${game} adapter`);
      const spec = { level: 'normal', seed: 3, index: 1, seats, variant: undefined } as const;
      const first = await playMatch(adapter, spec);
      const scores = resultScores(first.engine, first.state);
      expect(scores).toHaveLength(seats);
      expect(resultScores(first.engine, (await playMatch(adapter, spec)).state)).toEqual(scores);
    },
    comparisonTimeout,
  );
});
