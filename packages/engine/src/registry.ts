// One lazy import per catalogue game, written out statically so bundlers resolve each module.
// Every module default-exports its engine; a port replaces its own stub and never edits this file.

import type { AnyEngine, GameEngine } from './types.ts';

const loaders = {
  'branch-choice': () => import('./games/branch-choice.ts'),
  'cube-count': () => import('./games/cube-count.ts'),
  'rect-sum': () => import('./games/rect-sum.ts'),
  'memory-hands': () => import('./games/memory-hands.ts'),
  shelf: () => import('./games/shelf.ts'),
  vault: () => import('./games/vault.ts'),
  market: () => import('./games/market.ts'),
  circuit: () => import('./games/circuit.ts'),
  'piece-fit': () => import('./games/piece-fit.ts'),
  'spot-diff': () => import('./games/spot-diff.ts'),
  'secret-code': () => import('./games/secret-code.ts'),
  'gem-exchange': () => import('./games/gem-exchange.ts'),
  'loop-fence': () => import('./games/loop-fence.ts'),
  'coin-trace': () => import('./games/coin-trace.ts'),
  magic: () => import('./games/magic.ts'),
  'auction-mosaic': () => import('./games/auction-mosaic.ts'),
  symmetric: () => import('./games/symmetric.ts'),
  boundary: () => import('./games/boundary.ts'),
  'word-compass': () => import('./games/word-compass.ts'),
  'flag-memory': () => import('./games/flag-memory.ts'),
  'equation-tower': () => import('./games/equation-tower.ts'),
  'link-auction': () => import('./games/link-auction.ts'),
  'draw-limit': () => import('./games/draw-limit.ts'),
  gradation: () => import('./games/gradation.ts'),
  'card-program': () => import('./games/card-program.ts'),
  'color-path': () => import('./games/color-path.ts'),
  'equation-code': () => import('./games/equation-code.ts'),
  'lone-number': () => import('./games/lone-number.ts'),
  'hold-bid': () => import('./games/hold-bid.ts'),
  'hi-lo': () => import('./games/hi-lo.ts'),
} satisfies Record<string, () => Promise<{ default: AnyEngine }>>;

export type GameId = keyof typeof loaders;

/** The catalogue game ids in catalogue order. */
export const GAME_IDS = Object.freeze(Object.keys(loaders)) as readonly GameId[];

export const isGameId = (id: string): id is GameId => Object.hasOwn(loaders, id);

export async function loadEngine(id: GameId): Promise<AnyEngine> {
  const module = await loaders[id]();
  return module.default;
}

/** The engine of a game whose port has not landed yet: every call throws `not ported: <id>`. */
export function notPorted(id: string): GameEngine<never, never, never, never> {
  const fail = (): never => {
    throw new Error(`not ported: ${id}`);
  };
  return { id, version: 0, create: fail, act: fail, advance: fail, leave: fail, view: fail };
}
