import { describe, expect, it } from 'vitest';
import { GAME_LEVEL_IDS, levelValues, type GameLevel } from '../../levels.ts';
import { createRng } from '../../rng.ts';
import { required } from './required.ts';
import { SPOT_ART, spotPairKind, type SpotBox } from './spot-art.ts';
import {
  drawSpotScene,
  spotHitBox,
  spotInWindow,
  spotKindsOf,
  spotPairOf,
  spotScoredMarks,
  spotWindowRegions,
  SPOT_SCENES,
  type SpotDeck,
} from './spot-scenes.ts';

const deal = (level: GameLevel, seed: number) =>
  drawSpotScene({ seen: [] }, createRng(seed), level);

describe('spot scene dealer', () => {
  it.each(GAME_LEVEL_IDS.map((level) => [level] as const))(
    'deals whole regions with the step’s changes and kinds over 200 seeds, step %s',
    (level) => {
      const values = levelValues('spot-diff', level);
      const allowed = spotKindsOf(level);
      for (let seed = 1; seed <= 200; seed += 1) {
        const { scene, window, before, after, changes } = deal(level, seed);
        // Whole regions inside the 4×4 picture.
        expect(window.col + window.cols).toBeLessThanOrEqual(SPOT_ART.grid);
        expect(window.row + window.rows).toBeLessThanOrEqual(SPOT_ART.grid);
        expect(`${String(window.cols)}×${String(window.rows)}`).toBe(values.window);
        const inside = spotWindowRegions(window);
        expect(inside).toHaveLength(window.cols * window.rows);
        expect(before).toHaveLength(SPOT_ART.grid ** 2);
        // Exactly the step's regions change, inside the shown part, to a state whose pair kind the step allows.
        expect(changes).toHaveLength(values.changes as number);
        expect(new Set(changes.map((change) => change.region)).size).toBe(changes.length);
        for (const change of changes) {
          const region = required(scene.regions[change.region], 'region');
          expect(inside).toContain(change.region);
          expect(change.to).not.toBe(change.from);
          expect(before[change.region]).toBe(change.from);
          expect(after[change.region]).toBe(change.to);
          const pair = spotPairOf(change.from, change.to);
          expect(allowed).toContain(spotPairKind(region, pair));
          expect(change.kind).toBe(spotPairKind(region, pair));
          expect(change.box).toEqual(region.places[pair]);
        }
        const moved = before.flatMap((state, index) => (state === after[index] ? [] : [index]));
        expect(moved).toEqual(changes.map((change) => change.region));
        // The newest kinds are dealt when the window offers them.
        for (const kind of ['colour', 'detail'] as const) {
          if (!allowed.includes(kind)) continue;
          const offered = inside.some(
            (region) => scene.regions[region]?.kind === kind && (before[region] ?? 0) > 0,
          );
          if (offered) expect(changes.some((change) => change.kind === kind)).toBe(true);
        }
      }
    },
  );

  it('deals three different scenes in three rounds when the manifest has three, and reuses one otherwise', () => {
    const base = required(SPOT_SCENES[0], 'scene');
    const three = ['a', 'b', 'c'].map((id) => ({ ...base, id, image: `/assets/spot/${id}.webp` }));
    for (let seed = 1; seed <= 200; seed += 1) {
      const rng = createRng(seed);
      const deck: SpotDeck = { seen: [] };
      const ids = [1, 2, 3].map(() => drawSpotScene(deck, rng, '3', three).scene.id);
      expect(new Set(ids).size).toBe(3);
    }
    const rng = createRng(5);
    const deck: SpotDeck = { seen: [] };
    const first = drawSpotScene(deck, rng, '3', [base]);
    const second = drawSpotScene(deck, rng, '3', [base]);
    expect(second.scene.id).toBe(first.scene.id);
    expect([second.before, second.window]).not.toEqual([first.before, first.window]);
    // Two scenes for three rounds: the third round shows one again, not the scene just shown.
    const pair = three.slice(0, 2);
    const shared: SpotDeck = { seen: [] };
    const run = [1, 2, 3].map(() => drawSpotScene(shared, rng, '3', pair).scene.id);
    expect(run[2]).not.toBe(run[1]);
  });

  it('replays the same deal from a JSON copy of the deck and RNG', () => {
    const rng = createRng(77);
    const deck: SpotDeck = { seen: [] };
    drawSpotScene(deck, rng, '5');
    const copy = JSON.parse(JSON.stringify({ deck, rng })) as { deck: SpotDeck; rng: typeof rng };
    expect(drawSpotScene(copy.deck, copy.rng, '5')).toEqual(drawSpotScene(deck, rng, '5'));
  });
});

describe('spot hits', () => {
  // A 20×20 place at (100, 100) is below the 60 minimum: it first grows to 60×60 round its centre (110, 110), then by
  // the 15 margin to 65–155 on both sides.
  const small: SpotBox = [100, 100, 20, 20];
  const mark = (x: number, y: number) => ({ x, y });

  it('grows a small box to the minimum and every box by the margin', () => {
    expect(spotHitBox(small)).toEqual([65, 65, 155, 155]);
    expect(spotHitBox([100, 100, 200, 100])).toEqual([85, 85, 315, 215]);
  });

  it('scores a mark on, beside and between places, edges included', () => {
    const far: SpotBox = [600, 600, 100, 100];
    const places = [small, far];
    expect(spotScoredMarks(places, [mark(110, 110)])).toEqual([true]);
    expect(spotScoredMarks(places, [mark(155, 155)])).toEqual([true]);
    expect(spotScoredMarks(places, [mark(156, 110)])).toEqual([false]);
    expect(spotScoredMarks(places, [mark(64, 110)])).toEqual([false]);
    // Beside the large place by less than the margin, and between the two places.
    expect(spotScoredMarks(places, [mark(714, 650)])).toEqual([true]);
    expect(spotScoredMarks(places, [mark(716, 650)])).toEqual([false]);
    expect(spotScoredMarks(places, [mark(400, 400)])).toEqual([false]);
  });

  it('scores a place once and one mark for one place at most', () => {
    const near: SpotBox = [150, 100, 20, 20];
    // Two marks on one place score one.
    expect(spotScoredMarks([small], [mark(110, 110), mark(112, 112)]).filter(Boolean)).toHaveLength(
      1,
    );
    // One mark reaching two places scores one; a second mark on only one of them lets both score.
    expect(spotScoredMarks([small, near], [mark(130, 110)]).filter(Boolean)).toHaveLength(1);
    expect(spotScoredMarks([small, near], [mark(130, 110), mark(70, 110)])).toEqual([true, true]);
    expect(spotScoredMarks([small, near], [mark(70, 110), mark(130, 110)])).toEqual([true, true]);
  });

  it('keeps marks to the shown part', () => {
    const window = { col: 1, row: 0, cols: 2, rows: 2 };
    expect(spotInWindow(window, mark(250, 0))).toBe(true);
    expect(spotInWindow(window, mark(749, 499))).toBe(true);
    expect(spotInWindow(window, mark(249, 0))).toBe(false);
    expect(spotInWindow(window, mark(750, 0))).toBe(false);
    expect(spotInWindow(window, mark(250, 500))).toBe(false);
  });
});
