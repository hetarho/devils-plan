export const CONTRACTS_PACKAGE = 'contracts';
export const CONTRACTS_ENGINE = 'engine';
export * from './match-view.ts';
export * from './room.ts';
export * from './messages.ts';
export { GAME_VIEWS } from './games/index.ts';
// The per-viewer view of the games whose web models read it by type (type-only, nothing at runtime).
export type { View as WallGoView } from './games/boundary.ts';
export type { View as GemExchangeView, Table as GemExchangeTable } from './games/gem-exchange.ts';
export type { View as GradationView, Table as GradationTable } from './games/gradation.ts';
export type { View as SymmetricView, Bench as SymmetricBench } from './games/symmetric.ts';
export type { View as HoldBidView } from './games/hold-bid.ts';
export type {
  View as AuctionMosaicView,
  Table as AuctionMosaicTable,
} from './games/auction-mosaic.ts';
