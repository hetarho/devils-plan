// HIT, STAY's table and buttons drawn as objects (DESIGN-11): which picture stands for each control and each place the
// server sends. It reads only the types, roles and tones the view already names and never changes what is sent.

import { HIT, HIT_ATLAS, num, prop, type Art } from '../../match/match-art.ts';
import type { Model, Surface } from '../../match/match-model.ts';

type HitFrame = keyof typeof HIT;

// A pot of this many chips or more is drawn as the large heap.
const POT_HEAP_FROM = 12;

const hitProp = (name: HitFrame, overlay: boolean, lit?: HitFrame): Art => ({
  atlas: HIT_ATLAS,
  frame: HIT[name],
  prop: name,
  overlay,
  ...(lit && { lit: HIT[lit] }),
});

/** The deck, plaques and chips of the buttons: hit, stay, fold, call and the raise amounts. */
export function drawLimitControl(
  type: string | undefined,
  model: Model,
  parent: Surface | undefined,
): Art | undefined {
  if (type === 'hit') return prop('card-deck', false);
  if (type === 'stay') return hitProp('stay-plaque', false, 'stay-plaque-lit');
  if (type === 'fold') return prop('card-back', false);
  if (type === 'call') return prop('chip', false);
  if (type === 'raise') {
    const amounts = (parent?.controls ?? [])
      .filter((other) => other.action?.type === 'raise')
      .map((other) => num(other.action?.amount) ?? 0);
    const amount = num(model.action?.amount);
    if (amount === 1) return prop('chip', false);
    if (amount === Math.max(...amounts)) return prop('chip-stack', false);
  }
  return undefined;
}

// Gradation also lays its cards on a `card-board`; the gauge strip shows the limit on a medallion that lights up at my
// exact sum and cracks once I am over it, the pot in its tray and the deck in its tray.
export function drawLimitCell(model: Model, parent: Surface | undefined): Art | undefined {
  if (parent?.style === 'card-board') {
    if (model.drop?.type === 'reveal') return prop('card-slot', false);
    // My hand: shown to all on paper, hidden from the others on purple.
    if (!model.drop && model.tone === 'purple') return hitProp('card-face-private', true);
    if (!model.drop && model.tone === 'paper') return prop('card-face', true);
  }
  if (parent?.style === 'hit-gauge') {
    if (model.role === 'limit') {
      const fit = (parent.cells ?? []).find((other) => other?.role === 'sum')?.tone;
      return hitProp(
        fit === 'over'
          ? 'limit-plaque-over'
          : fit === 'exact'
            ? 'limit-plaque-exact'
            : 'limit-plaque',
        true,
      );
    }
    if (model.role === 'pot') {
      const chips = parseInt(String(model.text), 10) || 0;
      return hitProp(
        !chips ? 'pot-tray' : chips < POT_HEAP_FROM ? 'pot-pile-small' : 'pot-pile-large',
        false,
      );
    }
    if (model.role === 'deck')
      return model.text === '0' ? hitProp('deck-empty', false) : prop('card-deck', false);
  }
  return undefined;
}
