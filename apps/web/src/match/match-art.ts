// Which picture stands for a place or a button the server sends without one (DESIGN-11). The server names moves,
// not pictures; this file is the only place that turns a kind of move into a drawn object, and it never changes what
// is sent. Ported from the legacy match-art.js; the atlases are the copies under /assets/matches/.

import type { Model, Surface } from './match-model.ts';
import { wordCell } from '../games/word-compass/word-art.ts';

export const PROPS_ATLAS = '/assets/matches/props-atlas.webp';
const GEMS_ATLAS = '/assets/matches/gems-atlas.webp';

const frames = <T extends string>(names: readonly T[]): Readonly<Record<T, number>> =>
  Object.freeze(Object.fromEntries(names.map((name, index) => [name, index])) as Record<T, number>);

// Piggy Bank's own objects. Frame order of bank-atlas.json, the same 4×4 sheet of square cells. The marks on a seat
// and the crops of the wide frames are drawn by match.css from this sheet, under the words that stay text.
const BANK_ATLAS = '/assets/matches/bank-atlas.webp';
const BANK = frames([
  'bank-seat-plate',
  'bank-seat-plate-lit',
  'lead-marker',
  'reset-flag',
  'pass-hand',
  'bank-cradle',
  'coin-tray',
  'call-plaque',
  'reset-button-pressed',
] as const);
type BankFrame = keyof typeof BANK;

/** Frame order of props-atlas.json: a 4×4 sheet of square cells. */
export const PROPS = frames([
  'sealed-envelope',
  'open-envelope',
  'word-slip',
  'buzzer',
  'buzzer-lit',
  'reset-button',
  'piggy-bank',
  'piggy-bank-open',
  'black-coin',
  'white-coin',
  'card-face',
  'card-back',
  'card-slot',
  'card-deck',
  'chip',
  'chip-stack',
] as const);
type PropFrame = keyof typeof PROPS;

const GEMS_PIECE_TOKEN = 8;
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

/** One drawn object: an atlas frame, the prop class it gets and how its words sit on it. */
export interface Art {
  atlas: string;
  frame: number;
  prop: string;
  overlay: boolean;
  /** The frame shown while pressed or hovered. */
  lit?: number;
  /** A short sign drawn on the picture itself (the number on an envelope's seal). */
  mark?: string;
}

// The picture lies under the words as a background (match.css), so it never takes a line of its own.
const marketProp = (name: MarketFrame): Art => ({
  atlas: MARKET_ATLAS,
  frame: MARKET[name],
  prop: name,
  overlay: false,
});
const bankProp = (name: string, frame: BankFrame = name as BankFrame): Art => ({
  atlas: BANK_ATLAS,
  frame: BANK[frame],
  prop: name,
  overlay: false,
});

/** Where one frame of a 4×4 sheet sits, as a CSS background position for a sheet drawn at 400% of its element. */
export const frameAt = (frame: number) =>
  `${String(((frame % 4) * 100) / 3)}% ${String((Math.floor(frame / 4) * 100) / 3)}%`;

// HIT, STAY's own objects. Frame order of hit-atlas.json, the same 4×4 sheet of square cells.
export const HIT_ATLAS = '/assets/matches/hit-atlas.webp';
export const HIT = frames([
  'seat-plate',
  'seat-plate-lit',
  'seat-plate-dim',
  'dealer-marker',
  'limit-plaque',
  'limit-plaque-exact',
  'limit-plaque-over',
  'pot-tray',
  'pot-pile-small',
  'pot-pile-large',
  'stay-plaque',
  'stay-plaque-lit',
  'stay-token',
  'fold-pile',
  'card-face-private',
  'deck-empty',
] as const);
type HitFrame = keyof typeof HIT;

// The blank faces, chips and markers of 하나와 스물 in the order of hi-lo-atlas.json.
const HI_LO_ATLAS = '/assets/matches/hi-lo-atlas.webp';
const HI_LO = frames([
  'gold',
  'silver',
  'bronze',
  'black',
  'root',
  'multiply',
  'plus',
  'minus',
  'divide',
  'back',
  'chip',
  'pot',
  'high',
  'low',
  'swing',
] as const);
export type HiLoFrame = keyof typeof HI_LO;
export const hiLoArt = (name: HiLoFrame): Icon => ({
  atlas: HI_LO_ATLAS,
  frame: HI_LO[name],
});

const LONE_NUMBER_ATLAS = '/assets/matches/lone-number-atlas.webp';
const LONE_NUMBER = frames([
  'red',
  'blue',
  'amber',
  'green',
  'purple',
  'teal',
  'rose',
  'neutral',
  'back',
  'slot',
  'marker',
] as const);

const LONE_NUMBER_SEATS = ['red', 'blue', 'amber', 'green', 'purple', 'teal', 'rose'] as const;

export function loneNumberArt(piece: 'face' | 'back' | 'slot' | 'marker', seat?: number): Icon {
  const name = piece === 'face' ? (LONE_NUMBER_SEATS[seat ?? -1] ?? 'neutral') : piece;
  return { atlas: LONE_NUMBER_ATLAS, frame: LONE_NUMBER[name] };
}

type BoxFractions = readonly [number, number, number, number];
// Where a flat object lies inside its square cell, as [left, top, right, bottom] fractions, measured on the atlases.
// A nameplate is stretched to its seat and a small card to its slot from this box, so the empty margin never shows.
const PLATE_BOX: BoxFractions = [0.07, 0.33, 0.93, 0.672];
const CARD_BOX: BoxFractions = [0.191, 0.066, 0.812, 0.932];
/** A stretched nameplate keeps an even rim: its two ends are drawn unstretched, each this share of the seat's height. */
export const PLATE_END = 0.5;
const plateEnd = (side: 0 | 1): BoxFractions => {
  const [left, top, right, bottom] = PLATE_BOX;
  const width = (bottom - top) * PLATE_END;
  return side ? [right - width, top, right, bottom] : [left, top, left + width, bottom];
};
// A pot of this many chips or more is drawn as the large heap.
const POT_HEAP_FROM = 12;

const prop = (name: string, overlay: boolean, lit?: PropFrame, frame = name as PropFrame): Art => ({
  atlas: PROPS_ATLAS,
  frame: PROPS[frame],
  prop: name,
  overlay,
  ...(lit && { lit: PROPS[lit] }),
});
const hitProp = (name: HitFrame, overlay: boolean, lit?: HitFrame): Art => ({
  atlas: HIT_ATLAS,
  frame: HIT[name],
  prop: name,
  overlay,
  ...(lit && { lit: HIT[lit] }),
});

export interface Crop {
  image: string;
  size: string;
  position: string;
}

/** One frame of a 4×4 sheet cut to `box` and stretched over a whole element: CSS background size and position. */
export function crop(atlas: string, frame: number, box: BoxFractions): Crop {
  const [left, top, right, bottom] = box;
  const along = (offset: number, span: number) => `${((offset / (4 - span)) * 100).toFixed(3)}%`;
  return {
    image: `url("${atlas}")`,
    size: `${(400 / (right - left)).toFixed(3)}% ${(400 / (bottom - top)).toFixed(3)}%`,
    position: `${along((frame % 4) + left, right - left)} ${along(Math.floor(frame / 4) + top, bottom - top)}`,
  };
}

/** The fields HIT, STAY sends on a table cell for a seat. */
export interface SeatModel {
  name?: string;
  chips?: number;
  state?: string;
  turn?: boolean;
  me?: boolean;
  dealer?: boolean;
  bet?: number;
  sum?: number;
  place?: number;
  award?: number;
}

export interface Icon {
  atlas: string;
  frame: number;
}

export interface SeatArt {
  plate: Crop;
  plateStart: Crop;
  plateEnd: Crop;
  card: (face: string | null) => Crop;
  dealer: Icon;
  chip: Icon;
  stayed: Icon;
  folded: Icon;
}

/** A HIT, STAY seat: its nameplate, a small card for each card it holds, and the marks beside them. */
export function seatArt(seat: SeatModel): SeatArt {
  const plate: HitFrame = seat.turn
    ? 'seat-plate-lit'
    : ['folded', 'out', 'left'].includes(seat.state ?? '')
      ? 'seat-plate-dim'
      : 'seat-plate';
  return {
    plate: crop(HIT_ATLAS, HIT[plate], PLATE_BOX),
    plateStart: crop(HIT_ATLAS, HIT[plate], plateEnd(0)),
    plateEnd: crop(HIT_ATLAS, HIT[plate], plateEnd(1)),
    card: (face) => crop(PROPS_ATLAS, PROPS[face === null ? 'card-back' : 'card-face'], CARD_BOX),
    dealer: { atlas: HIT_ATLAS, frame: HIT['dealer-marker'] },
    chip: { atlas: PROPS_ATLAS, frame: PROPS.chip },
    stayed: { atlas: HIT_ATLAS, frame: HIT['stay-token'] },
    folded: { atlas: HIT_ATLAS, frame: HIT['fold-pile'] },
  };
}

const actionType = (model: Model) => model.action?.type ?? model.drag?.type;
const num = (value: unknown) => (typeof value === 'number' ? value : undefined);

/**
 * `surface` is "cell" or "control"; `parent` is the board or group the model sits in. Answers the object to draw,
 * or undefined to draw the place as before.
 */
export function artFor(
  gameId: string,
  surface: 'cell' | 'control',
  model: Model | undefined,
  parent: Surface | undefined,
): Art | undefined {
  if (!model) return undefined;
  if (surface === 'cell') return cellArt(gameId, model, parent);
  const type = actionType(model);
  const index = num(model.action?.index);
  // The envelope's number sits on its wax seal; the full label stays under the picture.
  if (type === 'envelope')
    return {
      ...prop('sealed-envelope', false),
      ...(Number.isInteger(index) && { mark: String((index ?? 0) + 1) }),
    };
  if (type === 'choose' && gameId === 'word-compass') return prop('word-slip', true);
  if (type === 'buzz') return prop('buzzer', false, 'buzzer-lit');
  // Doubt and dare are buzzers in coin-trace; elsewhere "challenge" names other moves, such as peeling a charm off.
  if (gameId === 'coin-trace' && (type === 'challenge' || type === 'dare'))
    return prop('buzzer', false, 'buzzer-lit');
  if (gameId === 'draw-limit') {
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
  }
  if (gameId === 'coin-trace') {
    // Plus or minus and the colour name stay as the label on the coin; the count stays under it.
    if (type === 'coin' && (index === 0 || index === 1))
      return prop(index ? 'white-coin' : 'black-coin', true);
    // Only here is `vote` a reset request; in branch-choice it is a ballot.
    if (type === 'vote') return prop('reset-button', false);
    // The reset I have asked for: the same button, pressed down. It sends nothing, so only its group names it.
    if (parent?.style === 'bank-reset' && model.disabled && !model.action)
      return bankProp('reset-button-pressed');
    // The coins I am putting in, counted on their tray.
    if (model.appearance === 'bank-count') return bankProp('coin-tray');
  }
  if (type === 'use-piece' && gameId === 'word-compass')
    return { atlas: GEMS_ATLAS, frame: GEMS_PIECE_TOKEN, prop: 'piece-token', overlay: false };
  if (gameId === 'market') return marketControl(type, model);
  return undefined;
}

// Mystery Exchange's desk: a stamp for buying and selling, the auction's wax seal for the secret, a piece for what a
// piece buys and the desk bell for finishing the round. The words stay on the button.
function marketControl(type: string | undefined, model: Model): Art | undefined {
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

// Mystery Exchange's table: each stock on a ticker plaque lit by its last move or shut under the seal, my cash in its
// tray, the rule of the stock I trade on a ledger page and the rule facts by the lock of what is still closed.
function marketCell(model: Model, parent: Surface | undefined): Art | undefined {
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

// Places on a board. Each rule is keyed by game id: Gradation also lays its cards on a `card-board`.
function cellArt(gameId: string, model: Model, parent: Surface | undefined): Art | undefined {
  if (gameId === 'market') return marketCell(model, parent);
  if (gameId === 'draw-limit' && parent?.style === 'card-board') {
    if (model.drop?.type === 'reveal') return prop('card-slot', false);
    // My hand: shown to all on paper, hidden from the others on purple.
    if (!model.drop && model.tone === 'purple') return hitProp('card-face-private', true);
    if (!model.drop && model.tone === 'paper') return prop('card-face', true);
  }
  // The gauge strip: the limit on a medallion that lights up at my exact sum and cracks once I am over it, the pot
  // in its tray, the deck in its tray.
  if (gameId === 'draw-limit' && parent?.style === 'hit-gauge') {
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
  if (gameId === 'coin-trace') return bankCell(model, parent);
  if (gameId === 'word-compass') return wordCell(model, parent);
  return undefined;
}

// Piggy Bank's table: each seat on its nameplate, lit for the turn; the lead's seat is its own prop so match.css sets
// the brass token beside its 선; an empty place is a cradle; an opened bank is the open pig; the announcement and the
// answer sit on a plaque. The names, points, counts and verdicts stay text over the pictures.
function bankCell(model: Model, parent: Surface | undefined): Art | undefined {
  if (model.role === 'seat')
    return bankProp(
      model.lead ? 'bank-seat-lead' : 'bank-seat',
      model.tone === 'gold' ? 'bank-seat-plate-lit' : 'bank-seat-plate',
    );
  // A bank on the table: its number on the pig, its place under it. The bank just passed gets a ring as well as red.
  if (
    (model.tone === 'amber' || model.tone === 'red') &&
    /^\d+번$/.test(String(model.text ?? ''))
  ) {
    return prop(
      model.tone === 'red' ? 'piggy-bank-passed' : 'piggy-bank',
      true,
      undefined,
      'piggy-bank',
    );
  }
  if (model.role === 'bank' && model.tone === 'empty') return bankProp('bank-cradle');
  // The banks a dare opened before the reset, and the latest opening in the notice row.
  if (parent?.style === 'bank-dare' || (model.role === 'opened' && model.tone !== 'empty'))
    return prop('piggy-bank-open', false);
  if ((model.role === 'said' || model.role === 'answer') && model.tone !== 'empty')
    return bankProp('call-plaque');
  return undefined;
}
