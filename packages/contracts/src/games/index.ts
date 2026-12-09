import type { z } from 'zod';
import * as branchChoice from './branch-choice.ts';
import * as cubeCount from './cube-count.ts';
import * as rectSum from './rect-sum.ts';
import * as memoryHands from './memory-hands.ts';
import * as shelf from './shelf.ts';
import * as vault from './vault.ts';
import * as market from './market.ts';
import * as circuit from './circuit.ts';
import * as pieceFit from './piece-fit.ts';
import * as spotDiff from './spot-diff.ts';
import * as secretCode from './secret-code.ts';
import * as gemExchange from './gem-exchange.ts';
import * as loopFence from './loop-fence.ts';
import * as coinTrace from './coin-trace.ts';
import * as magic from './magic.ts';
import * as auctionMosaic from './auction-mosaic.ts';
import * as symmetric from './symmetric.ts';
import * as boundary from './boundary.ts';
import * as wordCompass from './word-compass.ts';
import * as flagMemory from './flag-memory.ts';
import * as equationTower from './equation-tower.ts';
import * as linkAuction from './link-auction.ts';
import * as drawLimit from './draw-limit.ts';
import * as gradation from './gradation.ts';
import * as cardProgram from './card-program.ts';
import * as colorPath from './color-path.ts';
import * as equationCode from './equation-code.ts';
import * as loneNumber from './lone-number.ts';
import * as holdBid from './hold-bid.ts';
import * as hiLo from './hi-lo.ts';

// The game-specific view payload of every catalogue game, keyed by catalogue id. Each engine port
// replaces its own stub so the room view checks that game's payload.
export const GAME_VIEWS: Readonly<Record<string, z.ZodType>> = Object.freeze({
  'branch-choice': branchChoice.view,
  'cube-count': cubeCount.view,
  'rect-sum': rectSum.view,
  'memory-hands': memoryHands.view,
  shelf: shelf.view,
  vault: vault.view,
  market: market.view,
  circuit: circuit.view,
  'piece-fit': pieceFit.view,
  'spot-diff': spotDiff.view,
  'secret-code': secretCode.view,
  'gem-exchange': gemExchange.view,
  'loop-fence': loopFence.view,
  'coin-trace': coinTrace.view,
  magic: magic.view,
  'auction-mosaic': auctionMosaic.view,
  symmetric: symmetric.view,
  boundary: boundary.view,
  'word-compass': wordCompass.view,
  'flag-memory': flagMemory.view,
  'equation-tower': equationTower.view,
  'link-auction': linkAuction.view,
  'draw-limit': drawLimit.view,
  gradation: gradation.view,
  'card-program': cardProgram.view,
  'color-path': colorPath.view,
  'equation-code': equationCode.view,
  'lone-number': loneNumber.view,
  'hold-bid': holdBid.view,
  'hi-lo': hiLo.view,
});
