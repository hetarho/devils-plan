import { describe, expect, it } from 'vitest';
import {
  SPOT_LAYERS,
  spotLayerPairKind,
  spotLayerPairs,
  validateSpotLayerScenes,
  type SpotLayerBox,
  type SpotLayerPair,
  type SpotLayerScene,
  type SpotLayerThing,
} from './spot-layers.ts';
import { SPOT_LAYER_SCENES } from './spot-layer-data.ts';

const BOX: SpotLayerBox = [100, 100, 100, 100];
const state = (x: number) => ({ frame: [x, 1300, 80, 80] as const, at: [x, 40] as const });

/** A thing with `variants` variants, every dealt pair placed and open. */
function thing(index: number, variants = 1): SpotLayerThing {
  const pairs = spotLayerPairs(variants);
  const places: Partial<Record<SpotLayerPair, SpotLayerBox>> = {};
  const open: Partial<Record<SpotLayerPair, boolean>> = {};
  for (const pair of pairs) {
    places[pair] = BOX;
    open[pair] = true;
  }
  return {
    thing: `물건 ${String(index)}`,
    z: index,
    states: Array.from({ length: variants + 1 }, (_, at) => state(at * 90)),
    kinds: variants === 2 ? ['colour', 'detail'] : ['thing'],
    places,
    open,
  };
}

function scene(count = 24, change?: (things: SpotLayerThing[]) => void): SpotLayerScene {
  const things = Array.from({ length: count }, (_, index) => thing(index, index % 2 === 0 ? 1 : 2));
  change?.(things);
  return {
    id: 'market',
    title: '시장',
    image: '/assets/spot/layers/market.webp',
    size: SPOT_LAYERS.size,
    background: [0, 0, SPOT_LAYERS.size, SPOT_LAYERS.size],
    things,
  };
}

describe('spot layer manifest', () => {
  it('holds the numbers of GAMES-10', () => {
    expect(SPOT_LAYERS.things).toEqual({ min: 24, max: 30 });
    expect(SPOT_LAYERS.variants).toEqual({ min: 1, max: 2 });
    expect(SPOT_LAYERS.maxCover).toBe(0.1);
  });

  it('accepts a sound hand-written scene of 24 and of 30 things', () => {
    expect(validateSpotLayerScenes([scene(24)])).toEqual([]);
    expect(validateSpotLayerScenes([scene(30)])).toEqual([]);
  });

  it('deals the pairs of state 0 and of the base, never 2-3', () => {
    expect(spotLayerPairs(1)).toEqual(['0-1', '0-2', '1-2']);
    expect(spotLayerPairs(2)).toEqual(['0-1', '0-2', '0-3', '1-2', '1-3']);
    const two = thing(0, 2);
    expect(spotLayerPairKind(two, '0-3')).toBe('gone');
    expect(spotLayerPairKind(two, '1-2')).toBe('colour');
    expect(spotLayerPairKind(two, '1-3')).toBe('detail');
  });

  it('rejects a scene outside 24 to 30 things', () => {
    expect(validateSpotLayerScenes([scene(23)]).join('\n')).toContain(
      'has 23 things, not 24 to 30',
    );
    expect(validateSpotLayerScenes([scene(31)]).join('\n')).toContain('has 31 things');
    expect(validateSpotLayerScenes([scene(3)], { anyCount: true })).toEqual([]);
  });

  it('rejects a thing without a variant or with more than two', () => {
    const none = scene(24, (things) => {
      things[0] = { ...thing(0), states: [state(0)], kinds: [] };
    });
    expect(validateSpotLayerScenes([none]).join('\n')).toContain(
      'thing 0 (물건 0): has 0 variants',
    );
    const three = scene(24, (things) => {
      things[1] = { ...thing(1, 2), states: [state(0), state(90), state(180), state(270)] };
    });
    expect(validateSpotLayerScenes([three]).join('\n')).toContain(
      'thing 1 (물건 1): has 3 variants',
    );
  });

  it('rejects a box outside the picture, and a sprite outside it', () => {
    const outside = scene(24, (things) => {
      const base = things[2] ?? thing(2);
      things[2] = { ...base, places: { ...base.places, '0-1': [950, 100, 100, 100] } };
    });
    expect(validateSpotLayerScenes([outside]).join('\n')).toContain(
      '0-1: the place leaves the picture',
    );
    const sprite = scene(24, (things) => {
      const base = things[3] ?? thing(3);
      things[3] = {
        ...base,
        states: [{ frame: [0, 1300, 80, 80], at: [1250, 40] }, ...base.states.slice(1)],
      };
    });
    expect(validateSpotLayerScenes([sprite]).join('\n')).toContain('state 1 leaves the picture');
  });

  it('rejects a place larger than a place may be', () => {
    const large = scene(24, (things) => {
      const base = things[0] ?? thing(0);
      things[0] = { ...base, places: { ...base.places, '1-2': [100, 100, 300, 300] } };
    });
    expect(validateSpotLayerScenes([large]).join('\n')).toContain('1-2: the place is larger');
  });

  it('rejects duplicate z', () => {
    const twice = scene(24, (things) => {
      things[5] = { ...thing(5, 2), z: 4 };
    });
    expect(validateSpotLayerScenes([twice]).join('\n')).toContain('z 4 is used by another thing');
  });

  it('rejects a missing pair place, a missing open flag and a pair that is not dealt', () => {
    const missing = scene(24, (things) => {
      const base = things[1] ?? thing(1);
      const places = { ...base.places };
      delete places['1-3'];
      things[1] = { ...base, places };
    });
    const text = validateSpotLayerScenes([missing]).join('\n');
    expect(text).toContain('thing 1 (물건 1) 1-3: the place is missing');
    const extra = scene(24, (things) => {
      const base = things[0] ?? thing(0);
      things[0] = { ...base, places: { ...base.places, '2-3': BOX } as typeof base.places };
    });
    expect(validateSpotLayerScenes([extra]).join('\n')).toContain(
      '2-3: is not a pair this thing deals',
    );
    const noOpen = scene(24, (things) => {
      const base = things[0] ?? thing(0);
      things[0] = { ...base, open: {} };
    });
    expect(validateSpotLayerScenes([noOpen]).join('\n')).toContain('0-1: open is missing');
  });

  it('ships a valid campsite with enough open changes for every step', () => {
    expect(validateSpotLayerScenes(SPOT_LAYER_SCENES)).toEqual([]);
    const campsite = SPOT_LAYER_SCENES.find((entry) => entry.id === 'camping');
    expect(campsite).toBeDefined();
    expect(campsite?.image).toBe('/assets/spot/layers/camping.webp');
    const things = campsite?.things ?? [];
    expect(
      things.filter((entry) =>
        spotLayerPairs(entry.states.length - 1)
          .filter((pair) => pair.startsWith('0-'))
          .every((pair) => entry.open[pair]),
      ).length,
    ).toBeGreaterThanOrEqual(18);
    for (const kind of ['thing', 'colour', 'detail'] as const) {
      const count = things.flatMap((entry) =>
        spotLayerPairs(entry.states.length - 1).filter(
          (pair) => entry.open[pair] && spotLayerPairKind(entry, pair) === kind,
        ),
      ).length;
      expect(count).toBeGreaterThanOrEqual(4);
    }
  });
});
