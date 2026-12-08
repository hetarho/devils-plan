import { describe, expect, it } from 'vitest';
import {
  SPOT_ART,
  spotRegionInterior,
  validateSpotScenes,
  type SpotBox,
  type SpotRegion,
  type SpotScene,
} from './spot-art.ts';
import { SPOT_SCENES } from './spot-scene-data.ts';

function region(index: number): SpotRegion {
  const [x, y] = spotRegionInterior(index);
  const box: SpotBox = [x + 10, y + 10, 40, 40];
  return { thing: '풍선', kind: 'colour', places: { '0-1': box, '0-2': box, '1-2': box } };
}

function scene(id = 'park'): SpotScene {
  return {
    id,
    title: '공원',
    image: `/assets/spot/${id}.webp`,
    regions: Array.from({ length: SPOT_ART.grid ** 2 }, (_, index) => region(index)),
  };
}

describe('spot art manifest', () => {
  it('holds the layer arithmetic of one place', () => {
    expect(SPOT_ART.regionSize * SPOT_ART.grid).toBe(SPOT_ART.layerSize);
    expect(SPOT_ART.states).toBe(3);
  });

  it('accepts the shipped scenes (none yet)', () => {
    expect(validateSpotScenes(SPOT_SCENES)).toEqual([]);
  });

  it('accepts a sound scene', () => {
    expect(validateSpotScenes([scene()])).toEqual([]);
  });

  it('refuses a wrong grid, a repeated id and a wrong image path', () => {
    const short = { ...scene('a'), regions: scene().regions.slice(1) };
    expect(validateSpotScenes([short])[0]).toContain('15 regions');
    expect(validateSpotScenes([scene(), scene()])[0]).toContain('used twice');
    expect(validateSpotScenes([{ ...scene(), image: '/x.webp' }])[0]).toContain('image');
  });

  it('refuses a kind that is not thing, colour or detail', () => {
    const bad = scene();
    const regions = bad.regions.map((r, i) => (i === 3 ? { ...r, kind: 'gone' as never } : r));
    expect(validateSpotScenes([{ ...bad, regions }])[0]).toContain('region 3');
  });

  it('refuses a place box outside its region interior, at the edge and beyond', () => {
    const edit = (box: SpotBox) => {
      const base = scene();
      const regions = base.regions.map((r, i) =>
        i === 5 ? { ...r, places: { ...r.places, '1-2': box } } : r,
      );
      return validateSpotScenes([{ ...base, regions }]);
    };
    const [x0, y0, x1, y1] = spotRegionInterior(5);
    expect(edit([x0, y0, x1 - x0, y1 - y0])).toEqual([]);
    expect(edit([x0 - 1, y0, 20, 20])).toHaveLength(1);
    expect(edit([x0, y0, x1 - x0 + 1, 20])).toHaveLength(1);
    expect(edit([x0, y0, 0, 20])).toHaveLength(1);
    expect(edit([x0 + 0.5, y0, 20, 20])).toHaveLength(1);
  });
});
