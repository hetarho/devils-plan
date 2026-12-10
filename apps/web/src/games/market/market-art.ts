// Mystery Exchange's table and buttons drawn as objects (DESIGN-11): which picture stands for each control and each
// place the server sends. It reads only the types, roles and tones the view already names, never changes what is sent.

import { GEMS_ATLAS, GEMS_PIECE_TOKEN, type Art } from '../../match/match-art.ts';
import { frames } from '../../match/frames.ts';
import type { Model, Surface } from '../../match/match-model.ts';

const AUCTION_ATLAS = '/assets/matches/auction-atlas.webp';
const AUCTION_SECRET_SEAL = 15;

// Mystery Exchange's own objects. Frame order of market-atlas.json, the same 4×4 sheet of square cells.
const MARKET_ATLAS = '/assets/matches/market-atlas.webp';
const MARKET = frames([
  'stock-plaque',
  'stock-plaque-up',
  'stock-plaque-down',
  'stock-plaque-sealed',
  'arrow-up',
  'arrow-down',
  'cash-tray',
  'share-certificate',
  'buy-stamp',
  'sell-stamp',
  'market-bell',
  'rule-ledger',
  'disclosure-lock',
  'prize-token',
] as const);
type MarketFrame = keyof typeof MARKET;

// The picture lies under the words as a background (match.css), so it never takes a line of its own.
const marketProp = (name: MarketFrame): Art => ({
  atlas: MARKET_ATLAS,
  frame: MARKET[name],
  prop: name,
  overlay: false,
});

// A stamp for buying and selling, the auction's wax seal for the secret, a piece for what a piece buys and the desk
// bell for finishing the round. The words stay on the button.
export function marketControl(type: string | undefined, model: Model): Art | undefined {
  if (type === 'order')
    return marketProp(model.action?.side === 'sell' ? 'sell-stamp' : 'buy-stamp');
  if (type === 'buy') return marketProp('buy-stamp');
  if (type === 'sell') return marketProp('sell-stamp');
  if (type === 'seal')
    return {
      atlas: AUCTION_ATLAS,
      frame: AUCTION_SECRET_SEAL,
      prop: 'secret-seal',
      overlay: false,
    };
  if (type === 'research' || type === 'exchange')
    return { atlas: GEMS_ATLAS, frame: GEMS_PIECE_TOKEN, prop: 'piece-token', overlay: false };
  if (type === 'ready') return marketProp('market-bell');
  return undefined;
}

// Each stock on a ticker plaque lit by its last move or shut under the seal, my cash in its tray, the rule of the
// stock I trade on a ledger page and the rule facts by the lock of what is still closed.
export function marketCell(model: Model, parent: Surface | undefined): Art | undefined {
  if (parent?.style === 'market') {
    const plaque = marketProp(
      model.tone === 'red'
        ? 'stock-plaque-up'
        : model.tone === 'blue'
          ? 'stock-plaque-down'
          : model.tone === 'dark'
            ? 'stock-plaque-sealed'
            : 'stock-plaque',
    );
    // Last round's sells, the third of the tile's counts, stand on the plaque as its mark.
    return model.sold === undefined ? plaque : { ...plaque, mark: String(model.sold) };
  }
  if (parent?.style === 'market-account') return marketProp('cash-tray');
  if (parent?.style === 'market-rule') {
    if (model.role === 'rule') return marketProp('rule-ledger');
    if (model.role === 'facts') return marketProp('disclosure-lock');
  }
  return undefined;
}
