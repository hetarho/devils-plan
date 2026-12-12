// Which picture stands for a place or a button the server sends without one (DESIGN-11). The server names moves,
// not pictures; this file is the only place that turns a kind of move into a drawn object, and it never changes what
// is sent. Ported from the legacy match-art.js; the atlases are the copies under /assets/matches/.

import type { Model, Surface } from './match-model.ts';
import { frames } from './frames.ts';
import { branchChoiceControl } from '../games/branch-choice/branch-choice-art.ts';
import { vaultCell } from '../games/vault/vault-art.ts';
import { coinTraceCell, coinTraceControl } from '../games/coin-trace/coin-trace-art.ts';
import { drawLimitCell, drawLimitControl } from '../games/draw-limit/draw-limit-art.ts';
import { marketCell, marketControl } from '../games/market/market-art.ts';
import { wordCell } from '../games/word-compass/word-art.ts';

export const PROPS_ATLAS = '/assets/matches/props-atlas.webp';
export const GEMS_ATLAS = '/assets/matches/gems-atlas.webp';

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

export const GEMS_PIECE_TOKEN = 8;
/** One drawn object: an atlas frame, the prop class it gets and how its words sit on it. */
export interface Art {
  atlas: string;
  frame: number;
  prop: string;
  overlay: boolean;
  /** A small picture inside the original control, retaining its tone and hit box. */
  inset?: 'cell' | 'label' | 'detail';
  /** The frame shown while pressed or hovered. */
  lit?: number;
  /** A short sign drawn on the picture itself (the number on an envelope's seal). */
  mark?: string;
}

export const insetArt = (
  atlas: string,
  frame: number,
  prop: string,
  inset: NonNullable<Art['inset']>,
): Art => ({ atlas, frame, prop, inset, overlay: false });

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
export const prop = (
  name: string,
  overlay: boolean,
  lit?: PropFrame,
  frame = name as PropFrame,
): Art => ({
  atlas: PROPS_ATLAS,
  frame: PROPS[frame],
  prop: name,
  overlay,
  ...(lit && { lit: PROPS[lit] }),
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
export const num = (value: unknown) => (typeof value === 'number' ? value : undefined);

/**
 * `surface` is "cell" or "control"; `parent` is the board or group the model sits in. Answers the object to draw,
 * or undefined to draw the place as before.
 */
export function artFor(
  gameId: string,
  surface: 'cell' | 'control',
  model: Model | undefined,
  parent: Surface | undefined,
  phase?: string,
): Art | undefined {
  if (!model) return undefined;
  if (surface === 'cell') return cellArt(gameId, model, parent, phase);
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
  if (gameId === 'branch-choice') return branchChoiceControl(model, phase);
  if (gameId === 'draw-limit') return drawLimitControl(type, model, parent);
  if (gameId === 'coin-trace') return coinTraceControl(type, model, parent);
  if (gameId === 'market') return marketControl(type, model);
  if (type === 'use-piece' && gameId === 'word-compass')
    return { atlas: GEMS_ATLAS, frame: GEMS_PIECE_TOKEN, prop: 'piece-token', overlay: false };
  return undefined;
}

// Places on a board. Each game's rules live in its own folder; the rules are keyed by game id, so none shadows another.
function cellArt(
  gameId: string,
  model: Model,
  parent: Surface | undefined,
  phase?: string,
): Art | undefined {
  if (gameId === 'vault') return vaultCell(model, parent, phase);
  if (gameId === 'market') return marketCell(model, parent);
  if (gameId === 'draw-limit') return drawLimitCell(model, parent);
  if (gameId === 'coin-trace') return coinTraceCell(model, parent);
  if (gameId === 'word-compass') return wordCell(model, parent);
  return undefined;
}
