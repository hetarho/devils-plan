import { type AnyEngine, GAME_IDS, type GameId, loadEngine } from '@archive/engine';

/** Every catalogue engine, loaded once at boot so starting a game never waits on an import. */
export async function loadEngines(
  ids: readonly GameId[] = GAME_IDS,
): Promise<ReadonlyMap<string, AnyEngine>> {
  const engines = await Promise.all(ids.map(async (id) => [id, await loadEngine(id)] as const));
  return new Map(engines);
}

/** A stub left by T129 until the game's port lands; it throws on every call. */
export const isPorted = (engine: AnyEngine | undefined): engine is AnyEngine =>
  engine !== undefined && engine.version > 0;
