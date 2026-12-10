import type { MatchView } from '@archive/contracts';
import type { HoldBidView } from './hold-bid-model.ts';

export function holdBidOf(match: MatchView | undefined): HoldBidView | undefined {
  return match?.layout === 'hold-bid' && match.table
    ? (match as unknown as HoldBidView)
    : undefined;
}
