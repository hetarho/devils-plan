import { describe, expect, it } from 'vitest';
import gameIds from '../test/fixtures/game-ids.json' with { type: 'json' };
import { GAME_IDS, isGameId, loadEngine } from './registry.ts';

// game-ids.json is the legacy catalogue order of public/catalog.js.
describe('registry', () => {
  it('lists every catalogue game id in catalogue order', () => {
    expect(GAME_IDS).toEqual(gameIds);
    expect(isGameId('no-such-game')).toBe(false);
  });

  it.each(gameIds)('loads the module of %s', async (id) => {
    if (!isGameId(id)) throw new Error(`unknown id ${id}`);
    const engine = await loadEngine(id);
    expect(engine.id).toBe(id);
    if (engine.version === 0) {
      expect(() => engine.create({}, 1, [], 0)).toThrow(`not ported: ${id}`);
    }
  });
});
