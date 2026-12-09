import { describe, expect, it } from 'vitest';
import { levelValues, SPOT_KIND_NAMES, type GameLevel } from '../../levels.ts';
import { createRng } from '../../rng.ts';
import { required } from './required.ts';
import {
  dealSpotLayers,
  SPOT_DEAL,
  SPOT_LAYER_SCENES,
  spotHitBox,
  spotLayerScene,
  type SpotLayerRequest,
} from './spot-layer-deal.ts';
import { spotLayerPairKind, type SpotLayerKind, type SpotLayerPair } from './spot-layers.ts';

// The window shares the steps will get from T316: ¾×½, ¾×¾, 1×¾, 1×1, 1×1.
const STEPS: readonly (readonly [
  GameLevel,
  { w: number; h: number },
  SpotLayerRequest['kinds'][number],
])[] = [
  ['1', { w: 0.75, h: 0.5 }, 'gone'],
  ['2', { w: 0.75, h: 0.75 }, 'gone'],
  ['3', { w: 1, h: 0.75 }, 'thing'],
  ['4', { w: 1, h: 1 }, 'colour'],
  ['5', { w: 1, h: 1 }, 'detail'],
];

/** The kinds of change the step's `kinds` row allows, read the same way the game reads it (spotRequestOf). */
function spotKindsOf(level: string): (SpotLayerKind | 'gone')[] {
  const names = String(levelValues('spot-diff', level).kinds).split('·');
  const kinds = (Object.entries(SPOT_KIND_NAMES) as [SpotLayerKind | 'gone', string][]).flatMap(
    ([kind, name]) => (names.includes(name) ? [kind] : []),
  );
  if (kinds.length !== names.length) throw new Error(`bad spot kinds ${names.join('·')}`);
  return kinds;
}

/** The pair of two states in the order the layered manifest keys them. */
const spotPairOf = (a: number, b: number) =>
  `${String(Math.min(a, b))}-${String(Math.max(a, b))}` as SpotLayerPair;

const campsite = required(spotLayerScene('camping'), 'campsite');

describe('layered spot dealer', () => {
  it('reads a scene by id', () => {
    expect(SPOT_LAYER_SCENES).toContain(campsite);
    expect(spotLayerScene('nowhere')).toBeUndefined();
  });

  it.each(STEPS)(
    'deals the step’s changes inside a free window over 200 seeds, step %s',
    (level, share, newest) => {
      const request: SpotLayerRequest = {
        share,
        changes: levelValues('spot-diff', level).changes as number,
        kinds: spotKindsOf(level),
      };
      const dealtKinds = new Set<string>();
      for (let seed = 1; seed <= 200; seed += 1) {
        const deal = dealSpotLayers(campsite, request, createRng(seed));
        const { window, before, after, changes } = deal;
        expect(window.w).toBe(Math.round(share.w * 1000));
        expect(window.h).toBe(Math.round(share.h * 1000));
        expect(window.x).toBeGreaterThanOrEqual(0);
        expect(window.y).toBeGreaterThanOrEqual(0);
        expect(window.x + window.w).toBeLessThanOrEqual(1000);
        expect(window.y + window.h).toBeLessThanOrEqual(1000);
        expect(before).toHaveLength(campsite.things.length);
        expect(after).toHaveLength(campsite.things.length);
        expect(changes).toHaveLength(request.changes);

        const scale = 1000 / campsite.size;
        for (const change of changes) {
          const thing = required(campsite.things[change.thing], 'thing');
          const pair = spotPairOf(change.from, change.to);
          expect(thing.open[pair]).toBe(true);
          expect(request.kinds).toContain(change.kind);
          expect(change.kind).toBe(spotLayerPairKind(thing, pair));
          expect(change.box).toEqual(thing.places[pair]);
          expect(['0', '1']).toContain(String(Math.min(change.from, change.to)));
          expect(before[change.thing]).toBe(change.from);
          expect(after[change.thing]).toBe(change.to);
          dealtKinds.add(change.kind);
          // The place and every drawn state of the thing lie inside the window.
          const [bx, by, bw, bh] = change.box;
          expect(bx).toBeGreaterThanOrEqual(window.x);
          expect(by).toBeGreaterThanOrEqual(window.y);
          expect(bx + bw).toBeLessThanOrEqual(window.x + window.w);
          expect(by + bh).toBeLessThanOrEqual(window.y + window.h);
          for (const state of thing.states) {
            expect(state.at[0] * scale).toBeGreaterThanOrEqual(window.x);
            expect(state.at[1] * scale).toBeGreaterThanOrEqual(window.y);
            expect((state.at[0] + state.frame[2]) * scale).toBeLessThanOrEqual(window.x + window.w);
            expect((state.at[1] + state.frame[3]) * scale).toBeLessThanOrEqual(window.y + window.h);
          }
        }
        // The grown places never touch, so one X never falls on two.
        const grown = changes.map((change) => spotHitBox(change.box));
        for (const [a, first] of grown.entries()) {
          for (const second of grown.slice(a + 1)) {
            const apart =
              first[2] < second[0] ||
              second[2] < first[0] ||
              first[3] < second[1] ||
              second[3] < first[1];
            expect(apart).toBe(true);
          }
        }
        // Only the changed things differ, and each shows a drawn state or is gone.
        const moved = before.flatMap((state, index) => (state === after[index] ? [] : [index]));
        expect(moved).toEqual(changes.map((change) => change.thing));
        before.forEach((state, index) => {
          const drawn = required(campsite.things[index], 'thing').states.length;
          expect(state).toBeGreaterThanOrEqual(0);
          expect(state).toBeLessThanOrEqual(drawn);
          if (!changes.some((change) => change.thing === index)) expect(state).toBeGreaterThan(0);
        });
        // The same seed gives the same deal.
        expect(dealSpotLayers(campsite, request, createRng(seed))).toEqual(deal);
      }
      expect(dealtKinds.has(newest)).toBe(true);
    },
  );

  it('throws when no window can supply the changes', () => {
    const request: SpotLayerRequest = { share: { w: 0.1, h: 0.1 }, changes: 5, kinds: ['gone'] };
    expect(() => dealSpotLayers(campsite, request, createRng(1))).toThrow(/no window/);
    expect(SPOT_DEAL.windowTries).toBe(50);
  });
});
