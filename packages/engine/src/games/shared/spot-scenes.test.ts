import { describe, expect, it } from 'vitest';
import fixture from '../../../test/fixtures/shared/spot-scenes.json' with { type: 'json' };
import { createRng, int } from '../../rng.ts';
import {
  drawSpotScene,
  SPOT_CELL_COUNT,
  SPOT_DIFFERENCE_COUNT,
  SPOT_SCENE_COUNT,
  type SpotDeck,
} from './spot-scenes.ts';

// spot-scenes.json holds 70 consecutive draws per seed and level from games/matches/spot-scenes.mjs,
// enough to run through the 60-scene deck once and clear it.
describe('spot scenes', () => {
  it('keeps the legacy counts', () => {
    expect({
      cells: SPOT_CELL_COUNT,
      differences: SPOT_DIFFERENCE_COUNT,
      scenes: SPOT_SCENE_COUNT,
    }).toEqual(fixture.misc.counts);
  });

  it.each(fixture.cases.map((item) => [`${String(item.seed)} ${item.difficulty}`, item] as const))(
    'reproduces the legacy scenes and RNG draws, seed and level %s',
    (_, item) => {
      const rng = createRng(item.seed);
      const deck: SpotDeck = { seen: [] };
      const scenes = item.scenes.map(() => {
        const scene = drawSpotScene(deck, rng, item.difficulty);
        return JSON.parse(JSON.stringify({ ...scene, theme: scene.theme.id })) as unknown;
      });
      expect(scenes).toEqual(item.scenes);
      expect(JSON.parse(JSON.stringify(deck))).toEqual(item.deck);
      expect([int(rng, 0, 1000000), int(rng, 0, 1000000), int(rng, 0, 1000000)]).toEqual(
        item.draws,
      );
    },
  );

  it('resumes the same scenes from a JSON copy of the deck and RNG', () => {
    const item = fixture.cases[0];
    if (!item) throw new Error('no fixture');
    const rng = createRng(item.seed);
    const deck: SpotDeck = { seen: [] };
    const half = Math.floor(item.scenes.length / 2);
    for (let index = 0; index < half; index += 1) drawSpotScene(deck, rng, item.difficulty);
    const restored = JSON.parse(JSON.stringify({ deck, rng })) as {
      deck: SpotDeck;
      rng: typeof rng;
    };
    const rest = item.scenes.slice(half).map(() => {
      const scene = drawSpotScene(restored.deck, restored.rng, item.difficulty);
      return JSON.parse(JSON.stringify({ ...scene, theme: scene.theme.id })) as unknown;
    });
    expect(rest).toEqual(item.scenes.slice(half));
  });
});
