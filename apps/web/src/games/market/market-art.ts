// Mystery Exchange's table and buttons drawn as objects (DESIGN-11): which picture stands for each control and each
// place the server sends. It reads only the types, roles and tones the view already names, never changes what is sent.

import type { Art } from '../../match/match-art.ts';
import type { Model, Surface } from '../../match/match-model.ts';

const marketProp = (prop: string, atlas: string): Art => ({
  atlas,
  frame: 0,
  prop,
  overlay: false,
});

const deskSign = (name: string) => marketProp(name, `/assets/matches/market-${name}.svg`);

// A stamp for buying and selling, a wax seal for the secret, a piece for what a piece buys and the desk
// bell for finishing the round. The words stay on the button.
export function marketControl(type: string | undefined, model: Model): Art | undefined {
  if (type === 'order') return deskSign(model.action?.side === 'sell' ? 'sell-stamp' : 'buy-stamp');
  if (type === 'buy') return deskSign('buy-stamp');
  if (type === 'sell') return deskSign('sell-stamp');
  if (type === 'seal') return deskSign('secret-seal');
  if (type === 'research' || type === 'exchange') return deskSign('piece-token');
  if (type === 'ready') return marketProp('market-bell', '/assets/matches/market-bell.svg');
  return undefined;
}

// Each stock on a ticker plaque lit by its last move or shut under the seal, my cash in its tray, the rule of the
// stock I trade on a ledger page and the rule facts by the lock of what is still closed.
export function marketCell(model: Model, parent: Surface | undefined): Art | undefined {
  if (parent?.style === 'market') {
    const state =
      model.tone === 'red'
        ? '-up'
        : model.tone === 'blue'
          ? '-down'
          : model.tone === 'dark'
            ? '-sealed'
            : '';
    const plaque = marketProp(`stock-plaque${state}`, `/assets/ui/market-stock${state}.webp`);
    // Last round's sells, the third of the tile's counts, stand on the plaque as its mark.
    return model.sold === undefined ? plaque : { ...plaque, mark: String(model.sold) };
  }
  if (parent?.style === 'market-account')
    return marketProp('cash-tray', '/assets/matches/market-cash-tray.webp');
  if (parent?.style === 'market-rule') {
    if (model.role === 'rule') return marketProp('rule-ledger', '/assets/ui/market-ledger.webp');
    if (model.role === 'facts')
      return marketProp('disclosure-lock', '/assets/matches/market-lock.svg');
  }
  return undefined;
}
