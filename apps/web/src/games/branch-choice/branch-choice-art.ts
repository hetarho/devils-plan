import { GEMS_ATLAS, GEMS_PIECE_TOKEN, insetArt, type Art } from '../../match/match-art.ts';
import type { Model } from '../../match/match-model.ts';

// The two ballot boxes and star token from auction-atlas, the leader and piece from gems-atlas.
const AUCTION = '/assets/matches/auction-atlas.webp';

export function branchChoiceControl(
  { action, label, detail }: Model,
  phase?: string,
): Art | undefined {
  // Nested rounds keep their own controls even when a move shares a name with a ballot.
  if (!action || phase !== action.type) return;
  if (action.type === 'vote') {
    if (action.choice === 0 && typeof action.pieces === 'number' && action.pieces > 0)
      return insetArt(GEMS_ATLAS, GEMS_PIECE_TOKEN, 'pledge', 'label');
    if (action.choice === 0 || action.choice === 1)
      return insetArt(AUCTION, action.choice === 0 ? 3 : 4, 'ballot', 'label');
  }
  if (typeof action.target !== 'string') return;
  // Put a long name on a line of its own. The smaller badge then sits beside the short detail.
  const maxName = action.type === 'captain' ? 2 : 5;
  const inset = detail && (label?.length ?? 0) > maxName ? 'detail' : 'label';
  if (action.type === 'captain') return insetArt(GEMS_ATLAS, 10, 'captain', inset);
  if (action.type === 'token') return insetArt(AUCTION, 2, 'alliance', inset);
}
