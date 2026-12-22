import { MIN_ZOOM } from '../games/gem-exchange/stage-fit.ts';

/**
 * The checks of ARCH-16: text sizes come from the shared steps, words start inside the rim and
 * clear of the ornaments of their kit, and a fixed height holds its lines. Everything is computed
 * from declared values, so a size or padding taken from the parent is not seen here.
 */

const SIDES = ['top', 'right', 'bottom', 'left'] as const;
type Side = (typeof SIDES)[number];

/** A line without a declared line height is at least this many times its size. */
const NORMAL_LINE = 1.2;
const ROOT_PX = 16;

export interface Sheet {
  file: string;
  text: string;
}

export interface Violation {
  file: string;
  selector: string;
  value: string;
  kind: 'size' | 'zoom' | 'padding' | 'ornament' | 'height';
  /** The at-rules around the declaration. */
  at?: string;
}

export interface KitInset {
  inset: Record<Side, number>;
}

/** A box whose kit is drawn by one rule and whose padding comes from others. */
export interface KitBox {
  /** Selectors that draw the kits or ornaments of this box, or assign them to a variable. */
  draws: string[];
  kits: string[];
  /** The rules that set the room for words, from the weakest to the strongest. */
  padding: string[];
  /** `size` names the variable of an ornament that is drawn smaller than its file. */
  ornaments?: { name: string; side: Side; size?: string }[];
  /** How far the frame starts inside the box. */
  offset?: Partial<Record<Side, number>>;
  /** The fixed grid rows of the padding rules hold one line of words each. */
  textRows?: boolean;
}

/** A place that is right for a stated reason. */
export interface Exception {
  file: string;
  selector: string;
  reason: string;
}

export interface TextRules {
  boxes: KitBox[];
  /** Kit surfaces that carry no words. */
  wordless: Exception[];
  /** Text sizes that no one reads on screen. */
  unread: Exception[];
}

const WORD = "[data-match-layout='word']";
const WORD_CELL = `#game ${WORD} .match-cell.match-prop`;
const GAUGE = "[data-match-style='word-gauge']";
const ART = ':root[data-theme]:not([data-image-free])';
const JANGGI_HAND = "[data-match-style='janggi-hand']";
const JANGGI_LIVE = "[data-match-style='janggi-revealed']";
const TIGHT_JANGGI = "#game .match-panel[data-match-layout='janggi'][data-density='2']";
const TIGHT_PANEL = ".match-panel:is([data-density='1'], [data-density='2'])";
const CARD_SLOTS =
  ':where(:root[data-theme]:not([data-image-free])) :is(.match-janggi-empty, .match-janggi-used, .match-code-empty):not(.match-drop-over)';
const BOARD_ART = 'match/styles/board-art.css';
const BANK_TABLE = "[data-match-style='bank-table']";
const MARKET = "#game .match-panel[data-match-layout='market']";
const STOCK = `${MARKET} [data-match-style='market'] .match-cell`;
const LEDGER = `${MARKET} .match-prop-rule-ledger > .match-picture`;
const HIT_TRAY = "[data-match-style='hit-gauge'] :is(.match-prop-pot-tray, .match-prop-deck-empty)";
const GRAD_BANNER =
  ":root:not([data-image-free]):has(#game .grad) .fx-banner[data-tone='gold'] .fx-banner-plate";

/** The boxes of the site. A screen that is repaired adds its boxes here. */
export const TEXT_RULES: TextRules = {
  boxes: [
    // The shared frame and the boxes that set a padding of their own in it.
    { draws: ['.frame'], kits: ['panel'], padding: ['.frame'] },
    ...[
      ':where(button).frame',
      '.form-panel',
      '.answer-panel',
      '.game-choice',
      '.mode-card',
      '.room-code',
      '.reveal-box',
      '.invite',
      '.tour-stage',
      '.tour-me',
      '.tour-trial',
      '.tour-zone',
      '.tour-log',
    ].map((box): KitBox => ({ draws: ['.frame'], kits: ['panel'], padding: ['.frame', box] })),
    { draws: ['.heavy-slot'], kits: ['panel'], padding: ['.heavy-slot'] },
    ...["input:not([type='checkbox'], [type='radio'])", 'select', '.puzzle-tile'].map(
      (field): KitBox => ({ draws: [field], kits: ['field'], padding: [field] }),
    ),
    { draws: ['select'], kits: ['field'], padding: ['select', '.settings-grid select'] },
    { draws: ['.inductee-choice'], kits: ['inductee-card'], padding: ['.inductee-choice'] },
    {
      draws: [':where(:root:not([data-image-free])) .primary'],
      kits: ['button-primary'],
      padding: ['.primary'],
    },
    {
      draws: [':where(:root:not([data-image-free])) .secondary'],
      kits: ['button-secondary'],
      padding: ['.secondary'],
    },
    {
      draws: ['.match-prop-hint-card'],
      kits: ['paper-card'],
      padding: [`${WORD_CELL}:is(.match-prop-hint-card, .match-prop-hint-card-hot)`],
    },
    {
      draws: ['.match-prop-hint-card-hot'],
      kits: ['paper-card'],
      padding: [
        `${WORD_CELL}:is(.match-prop-hint-card, .match-prop-hint-card-hot)`,
        `${WORD_CELL}.match-prop-hint-card-hot`,
      ],
      ornaments: [{ name: 'green-bow', side: 'right' }],
    },
    {
      draws: ['.match-prop-answer-slip'],
      kits: ['paper-slip'],
      padding: [`${WORD_CELL}:is(.match-prop-answer-slip, .match-prop-answer-slip-correct)`],
    },
    {
      draws: ['.match-prop-answer-slip-correct'],
      kits: ['paper-slip'],
      padding: [
        `${WORD_CELL}:is(.match-prop-answer-slip, .match-prop-answer-slip-correct)`,
        `${WORD_CELL}.match-prop-answer-slip-correct`,
      ],
      ornaments: [{ name: 'wax-seal', side: 'right' }],
    },
    {
      draws: [
        '.match-prop-word-seat',
        '.match-prop-word-seat-done',
        '.match-prop-word-seat-setting',
        `${WORD} [data-match-style='word-players'] .match-picture::before`,
      ],
      kits: ['walnut-plate', 'walnut-plate-lit'],
      padding: [`#game ${WORD} [data-match-style='word-players'] .match-cell.match-prop`],
      ornaments: [
        { name: 'brass-rivet', side: 'left', size: '--word-rivet-size' },
        { name: 'brass-rivet', side: 'right', size: '--word-rivet-size' },
      ],
      textRows: true,
    },
    {
      draws: ['.match-prop-stage-tab'],
      kits: ['brass-counter'],
      padding: [`${WORD} ${GAUGE} .match-cell`, `#game ${WORD} .match-cell.match-prop-stage-tab`],
    },
    {
      draws: ['.match-prop-hint-counter'],
      kits: ['brass-counter'],
      padding: [`${WORD} ${GAUGE} .match-prop-hint-counter > .match-token-label`],
      ornaments: [{ name: 'crest', side: 'left' }],
    },
    {
      draws: ['.match-prop-result-banner'],
      kits: ['ribbon'],
      padding: [
        `#game ${WORD} [data-match-style='word-result'] .match-cell.match-prop-result-banner`,
      ],
    },
    {
      draws: [
        `${WORD} .match-prop-word-envelope::before`,
        `${WORD} .match-entry[data-role='first-answer'] .match-entry-word::after`,
      ],
      kits: ['paper-slip'],
      padding: [`#game ${WORD} .match-cell.match-prop-word-envelope`],
      // The slip starts under the envelope mark.
      offset: { left: 18 },
    },
    {
      draws: ['.match-prop-word-slip > .match-picture'],
      kits: ['match-word-slip'],
      // The label lies over the slip and is exactly as wide.
      padding: [`${WORD} .match-dock .match-prop-word-slip > .match-token-label`],
    },
    // The tiles of the shared match renderer: every one is a cell, padded by the base rule.
    {
      draws: [
        `${ART} [data-puzzle='number'].match-tone-amber`,
        `${ART} [data-puzzle='number'].match-tone-ivory`,
      ],
      kits: ['puzzle-brass', 'puzzle-ivory'],
      // A number tile also waits in a tray, whose rule narrows the sides.
      padding: [
        '.match-cell',
        '#game .match-rack > .match-control-list[data-rack]:not(:has(.match-shape, .match-picture)) > *',
      ],
    },
    {
      draws: ['ivory', 'stone', 'amber', 'mint'].map(
        (tone) => `${ART} [data-puzzle='tower'].match-tone-${tone}`,
      ),
      kits: ['puzzle-ivory', 'puzzle-slate', 'puzzle-plinth-tile', 'puzzle-jade'],
      padding: ['.match-cell'],
    },
    {
      draws: ['block', 'peg', 'route'].map((tile) => `${ART} [data-puzzle='${tile}']::before`),
      kits: ['puzzle-neutral'],
      padding: ['.match-cell'],
    },
    {
      draws: [`${ART} .match-control:has(> .match-shape)::before`],
      kits: ['puzzle-neutral'],
      padding: ['.match-control', '.match-control:has(> .match-shape)'],
    },
    {
      // The stone of an empty Vault chamber lies under the words of its cell, on wide tables only.
      draws: [`${ART} .match-cell > .match-inset.match-inset-stone`],
      kits: ['puzzle-neutral'],
      padding: [
        '.match-cell',
        "[data-match-style='vault-wall'] .match-cell",
        `${ART} [data-match-style='vault-wall'] .match-cell:has(> .match-inset-stone)`,
      ],
    },
    {
      draws: [`${ART} [data-match-style='paper'] .match-cell`],
      kits: ['puzzle-paper'],
      padding: ['.match-cell', "[data-match-style='paper'] .match-cell"],
    },
    {
      draws: [`${ART} [data-match-style='fence'] .match-grid`],
      kits: ['puzzle-sand-board'],
      padding: ["[data-match-style='fence'] .match-grid"],
    },
    {
      draws: [`${ART} [data-match-style='paper'] .match-grid`],
      kits: ['puzzle-plinth'],
      padding: [`${ART} [data-match-style='paper'] .match-grid`],
    },
    // The four card games.
    {
      draws: [':where(:root[data-theme]:not([data-image-free])) .match-janggi-card'],
      kits: ['match-card-stock'],
      padding: ['.match-janggi-card'],
    },
    {
      draws: [':where(:root[data-theme]:not([data-image-free])) .match-janggi-card'],
      kits: ['match-card-stock'],
      padding: ['.match-janggi-card', '.match-janggi-card:has(> .match-badge)'],
    },
    {
      draws: [':where(:root[data-theme]:not([data-image-free])) .match-janggi-card'],
      kits: ['match-card-stock'],
      padding: [
        '.match-janggi-card',
        `${JANGGI_HAND} .match-janggi-card`,
        `${TIGHT_JANGGI} ${JANGGI_HAND} .match-control`,
      ],
    },
    {
      draws: [':where(:root[data-theme]:not([data-image-free])) .match-janggi-card'],
      kits: ['match-card-stock'],
      padding: [
        '.match-janggi-card',
        `${JANGGI_LIVE} .match-janggi-card`,
        `${TIGHT_JANGGI} ${JANGGI_LIVE} .match-control`,
      ],
    },
    {
      draws: [CARD_SLOTS],
      kits: ['match-card-slot'],
      padding: [
        '.match-janggi-empty',
        `${TIGHT_JANGGI} [data-match-style='janggi-queue'] .match-janggi-empty`,
      ],
    },
    {
      draws: ['.match-poker-face'],
      kits: ['match-card-stock'],
      padding: [
        '.match-poker-face',
        "[data-match-style^='poker-'] .match-cell",
        "#game .match-panel[data-density='2'] .match-table [data-match-style='poker-board'] .match-cell",
      ],
    },
    {
      draws: ['.match-poker-face'],
      kits: ['match-card-stock'],
      padding: [
        '.match-poker-face',
        "[data-match-style^='poker-'] .match-cell",
        "#game .match-panel[data-density='2'] .match-table [data-match-style='poker-shared'] .match-cell",
      ],
    },
    {
      draws: ['.match-code-card'],
      kits: ['match-card-stock'],
      padding: ['.match-code-card', `${TIGHT_PANEL} .match-code-card`],
    },
    {
      draws: ['.match-code-clue'],
      kits: ['match-card-stock'],
      padding: ['.match-code-clue', `${TIGHT_PANEL} .match-code-clue`],
    },
    {
      draws: ['amber', 'mint', 'paper:has(.match-token-label)', 'red::before'].map(
        (tone) => `${ART} [data-match-style='eq-line'] .match-tone-${tone}`,
      ),
      kits: ['puzzle-brass', 'puzzle-jade', 'puzzle-ivory', 'puzzle-neutral'],
      padding: [
        '.match-cell',
        ".match-panel[data-density='1'] [data-match-style='eq-line'] .match-cell",
        ".match-panel[data-density='2'] [data-match-style='eq-line'] .match-cell",
      ],
    },
    {
      draws: [`${ART} [data-puzzle='symbol']`],
      kits: ['puzzle-denim'],
      // The symbol of a sealed line is a cell, the tile in the tray a control.
      padding: [
        '.match-cell',
        ".match-panel[data-density='1'] [data-match-style='eq-tiles'] .match-control",
        ".match-panel[data-density='2'] [data-match-style='eq-tiles'] .match-control",
      ],
    },
    // Piggy Bank: the seats, the announced and answered notices and the counted coins.
    {
      draws: [
        `${BANK_TABLE} .match-cell:is(.match-prop-bank-seat, .match-prop-bank-seat-lead)`,
        `${BANK_TABLE} .match-cell:is(.match-prop-bank-seat, .match-prop-bank-seat-lead).match-tone-gold`,
      ],
      kits: ['bank-seat', 'bank-seat-lit'],
      padding: [`${BANK_TABLE} .match-cell:is(.match-prop-bank-seat, .match-prop-bank-seat-lead)`],
    },
    {
      draws: ["[data-match-style='bank-notice'] .match-cell.match-prop-call-plaque"],
      kits: ['bank-call'],
      padding: ["[data-match-style='bank-notice'] .match-cell.match-prop-call-plaque"],
    },
    {
      draws: ["[data-match-style='bank-coins'] .match-prop-coin-tray > .match-picture"],
      kits: ['bank-coin-tray'],
      padding: [
        "#game .match-panel[data-match-layout='bank'] [data-match-style='bank-coins'] .match-prop.match-prop-coin-tray",
      ],
    },
    // HIT, STAY: the nameplates.
    {
      draws: [
        '.match-seat-plate',
        ".match-seat:is([data-seat-state='folded'], [data-seat-state='out'], [data-seat-state='left']) .match-seat-plate",
        '.match-seat[data-seat-turn] .match-seat-plate',
      ],
      kits: ['hit-plate', 'hit-plate-dim', 'hit-plate-lit'],
      padding: [
        '.match-seat-plate',
        ".match-panel[data-match-layout='hit']:is([data-density='1'], [data-density='2']) .match-seat-plate",
      ],
    },
    // Mystery Exchange: the stock tiles, the seal on the price line and the ledger page.
    {
      draws: [
        `${STOCK}.match-prop`,
        ...['up', 'down', 'sealed'].map((state) => `${STOCK}.match-prop-stock-plaque-${state}`),
      ],
      kits: ['market-stock', 'market-stock-up', 'market-stock-down', 'market-stock-sealed'],
      padding: ["[data-match-style='market'] .match-cell"],
    },
    {
      draws: [`${MARKET} .match-prop-stock-plaque-sealed > .match-picture::after`],
      // The tile's own padding clears the rim.
      kits: [],
      padding: [`${STOCK}.match-prop-stock-plaque-sealed > .match-token-detail`],
      ornaments: [{ name: 'market-seal', side: 'right' }],
    },
    ...[
      `${MARKET} [data-match-style='market-rule'] .match-cell[data-role='rule'].match-prop`,
      // On a phone the page holds the whole strip.
      `${MARKET}:not([data-arrange='side']) .match-table [data-match-style='market-rule']`,
    ].map((page): KitBox => ({
      draws: [
        `${MARKET} [data-match-style='market-rule'] .match-prop-rule-ledger > .match-picture`,
        `${LEDGER}::after`,
      ],
      kits: ['market-ledger'],
      padding: [page],
      ornaments: [{ name: 'market-ledger-curl', side: 'right' }],
    })),
    {
      draws: ['high', 'low', 'swing'].map(
        (marker) => `.hi-lo-marker[data-match-key='hi-lo-${marker}']`,
      ),
      kits: ['hi-lo-high', 'hi-lo-low', 'hi-lo-swing'],
      padding: ['.hi-lo-marker'],
    },
    // 13 선반: the total on the plinth of a stand.
    {
      draws: ['.heavy-plinth::before'],
      kits: ['heavy-plinth'],
      padding: ['.heavy-plinth'],
    },
    // Wall Go: the dock under or beside the board. Its rim is drawn 2px outside the box.
    {
      draws: ['.wall-tray'],
      kits: ['board-tray'],
      padding: ['.wall-tray', '#game .wall-tray'],
      offset: { top: -2, right: -2, bottom: -2, left: -2 },
    },
    // Auction Bingo: the seats, the name tags and the exchange. A narrow stage leaves the ornaments out.
    {
      draws: ['.auc-seat', '.auc-seat[data-self]'],
      kits: ['auc-seat', 'auc-seat-lit'],
      padding: ['.auc-seat', '#game .auc .auc-seat'],
    },
    {
      draws: ['.auc-ticket', '.auc-ticket::before'],
      kits: ['auc-ticket'],
      padding: ['.auc-ticket'],
      ornaments: [{ name: 'auc-eyelet', side: 'left' }],
    },
    {
      draws: ['.auc-ticket'],
      kits: ['auc-ticket'],
      padding: ['.auc-ticket', '.auc-box[data-crowd] .auc-ticket'],
    },
    {
      draws: [
        '.auc-plaque',
        ...[1, 2, 3].map((place) => `.auc-exchange-ornaments i:nth-child(${String(place)})`),
      ],
      kits: ['auc-exchange'],
      padding: ['.auc-plaque'],
      ornaments: ['auc-piece', 'auc-arrow', 'auc-exchange-coin'].map((name) => ({
        name,
        side: 'left' as const,
      })),
    },
    {
      draws: ['.auc-plaque'],
      kits: ['auc-exchange'],
      padding: ['.auc-plaque', '#game .auc .auc-actions > .auc-plaque'],
    },
    {
      draws: ['.auc-tray-bed'],
      kits: ['auc-tray'],
      padding: ['.auc-tray-bed', '#game .auc .auc-tray-bed'],
    },
    {
      draws: ['.auc-last', '#game .auc .auc-box .auc-last'],
      kits: ['auc-price-tag', 'auc-ticket'],
      padding: ['.auc-last', '#game .auc .auc-box .auc-last'],
    },
    // Gem Exchange: the papers of the pins and the plaque of the cards in play.
    {
      draws: ['.gem-pin-tag', '.gem-pin[data-stale] .gem-pin-tag'],
      kits: ['gem-memo', 'gem-memo-stale'],
      padding: ['.gem-pin-tag'],
    },
    {
      draws: ['.gem-catalogue'],
      kits: ['gem-catalogue'],
      padding: ['.gem-catalogue', '#game .gem .gem-catalogue'],
    },
    // Gradation: the seat plates, the place in the waiting order, the round track and the ribbon of a won duel.
    {
      draws: ['.grad-plate', ".grad-plate[data-state='duel']", ".grad-plate[data-state='away']"],
      kits: ['gradation-plate', 'gradation-plate-lit', 'gradation-plate-dim'],
      padding: ['.grad-plate'],
    },
    {
      draws: ['.grad-plaque-score'],
      kits: ['gradation-plaque'],
      padding: ['.grad-plaque-score'],
    },
    {
      draws: [".grad-plate[data-state='waiting'] small"],
      kits: ['gradation-queue'],
      padding: [".grad-plate[data-state='waiting'] small"],
    },
    ...['.grad-cups', '.grad-track'].map((rail): KitBox => ({
      draws: [rail],
      kits: ['gradation-rail'],
      padding: [rail],
    })),
    {
      draws: [GRAD_BANNER, `${GRAD_BANNER}::before`],
      kits: ['gradation-ribbon'],
      padding: ['.fx-banner-plate'],
      ornaments: [
        { name: 'gradation-ribbon-left', side: 'left' },
        { name: 'gradation-ribbon-right', side: 'right' },
      ],
    },
    // Russian Roulette: the nameplates and the exchange, as a tool and as the chip of a fresh action.
    { draws: ['.roulette-plate'], kits: ['roulette-plate'], padding: ['.roulette-plate'] },
    ...[
      ".roulette-tool[data-tool='swap']:enabled",
      ".roulette-chip.is-fresh[data-tool='swap']",
    ].map((voucher): KitBox => ({
      draws: [voucher],
      kits: ['roulette-voucher'],
      padding: [voucher],
    })),
    // 버티는 손: the clock face.
    {
      draws: ['.hold-bid-clock::before'],
      kits: ['hold-bid-clock'],
      padding: ['.hold-bid-clock'],
    },
  ],
  wordless: [
    {
      file: 'play/styles/tables.css',
      selector: '.gem-tray',
      reason: 'The tray under a market card; the name of the place stands below it.',
    },
    {
      file: 'play/styles/tabletop.css',
      selector: '.wall-edge::before',
      reason: 'The rail of a wall, between two squares.',
    },
    {
      file: 'match/styles/match.css',
      selector: `${HIT_TRAY} > .match-picture`,
      reason: 'The empty pot or deck tray; its words stand beside or under it.',
    },
    {
      file: BOARD_ART,
      selector: `${ART} [data-match-style='eq-line'] .match-tone-paper`,
      reason: 'An empty assembly slot; a symbol turns it into an ivory tile.',
    },
    {
      file: BOARD_ART,
      selector: `${ART} [data-match-style='paper'] .match-cell.match-tone-hole`,
      reason: 'A hole cut out of the board has no number.',
    },
    {
      file: BOARD_ART,
      selector: `${ART} [data-match-style='fence'] :is(.match-tone-fence-h-on, .match-tone-fence-v-on)::before`,
      reason: 'A rail between two posts.',
    },
    {
      file: BOARD_ART,
      selector: `${ART} [data-puzzle='socket']`,
      reason: 'An empty place of the assembly board.',
    },
    {
      file: BOARD_ART,
      selector: `${ART} [data-puzzle='slot']`,
      reason: 'A free cell of the link board; a letter turns it into a peg or a route.',
    },
  ],
  unread: [
    {
      file: 'play/styles/tabletop.css',
      selector: '.wall-cell',
      reason: 'The coordinates of a cell are for assistive technology; the board shows the piece.',
    },
  ],
};

/** The tables that `useStageFit` and the Gradation table zoom down to fit the stage. */
const ZOOMED_TABLE = /\.(auc|gem|grad)(?![\w])/;

/** A step of a zoomed box, divided so that it keeps its size on screen. */
const UNZOOMED_STEP = /^calc\(([\d.]+)px \/ var\(--stage-zoom, 1\)\)$/;

// Reading CSS

interface Declaration {
  property: string;
  value: string;
  important: boolean;
}

interface Rule {
  file: string;
  selectors: string[];
  at: string;
  declarations: Declaration[];
}

/** Split at a separator that stands outside brackets and quotes. */
function split(text: string, separator: RegExp): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote = '';
  let part = '';
  for (const char of text) {
    if (quote) {
      if (char === quote) quote = '';
    } else if (char === '"' || char === "'") quote = char;
    else if ('([{'.includes(char)) depth++;
    else if (')]}'.includes(char)) depth--;
    else if (!depth && separator.test(char)) {
      parts.push(part);
      part = '';
      continue;
    }
    part += char;
  }
  parts.push(part);
  return parts.map((item) => item.trim()).filter(Boolean);
}

/** One spelling for the same selector: single quotes and plain spaces. */
function selectorKey(selector: string): string {
  return selector
    .replaceAll('"', "'")
    .replace(/\s+/g, ' ')
    .replace(/\s*([>+~,])\s*/g, '$1')
    .replace(/([>+~,])/g, ' $1 ')
    .replace(/ , /g, ', ')
    .replace(/(\[[^\]]*?) ([~|^$*]?) ?= ?/g, '$1$2=')
    .replace(/\( /g, '(')
    .replace(/ \)/g, ')')
    .trim();
}

function nest(parents: string[], selector: string): string[] {
  const children = split(selector, /,/).map(selectorKey);
  if (!parents.length) return children;
  return parents.flatMap((parent) =>
    children.map((child) =>
      child.includes('&') ? child.replaceAll('&', parent) : `${parent} ${child}`,
    ),
  );
}

/** The style rules of a sheet in source order. Keyframes and font faces hold no text rules. */
export function readRules({ file, text }: Sheet): Rule[] {
  const rules: Rule[] = [];
  const css = text.replace(/\/\*[\s\S]*?\*\//g, '');
  let position = 0;
  const block = (selectors: string[], at: string[], skip = false) => {
    let rule: Rule | undefined;
    let start = position;
    let depth = 0;
    let quote = '';
    const declare = (source: string) => {
      const colon = source.indexOf(':');
      if (skip || colon < 0 || !selectors.length) return;
      if (!rule) {
        rule = { file, selectors, at: at.join(' '), declarations: [] };
        rules.push(rule);
      }
      const raw = source.slice(colon + 1).replace(/\s+/g, ' ');
      const property = source.slice(0, colon).trim();
      rule.declarations.push({
        property: property.startsWith('--') ? property : property.toLowerCase(),
        value: raw.replace(/\s*!important\s*$/i, '').trim(),
        important: /!important\s*$/i.test(raw),
      });
    };
    while (position < css.length) {
      const char = css.charAt(position++);
      if (quote) {
        if (char === '\\') position++;
        else if (char === quote) quote = '';
      } else if (char === '"' || char === "'") quote = char;
      else if (char === '(') depth++;
      else if (char === ')') depth--;
      else if (depth) continue;
      else if (char === ';') {
        declare(css.slice(start, position - 1));
        start = position;
      } else if (char === '{') {
        const head = css
          .slice(start, position - 1)
          .trim()
          .replace(/\s+/g, ' ');
        if (/^@(?:-webkit-)?(?:keyframes|font-face|property)\b/.test(head)) block([], at, true);
        else if (head.startsWith('@')) block(selectors, [...at, head], skip);
        else block(nest(selectors, head), at, skip);
        start = position;
        // Declarations after a nested block come later in the cascade.
        rule = undefined;
      } else if (char === '}') {
        declare(css.slice(start, position - 1));
        return;
      }
    }
  };
  block([], []);
  return rules;
}

// Computing values

/** The range a value can take in px, and whether a shared step holds its lower end. */
interface Range {
  low: number;
  high: number;
  step: boolean;
  /** Divided by `--stage-zoom`. */
  unzoomed: boolean;
}

const range = (low: number, high = low): Range => ({ low, high, step: false, unzoomed: false });
const UNKNOWN = range(0, Infinity);

function largest(values: Range[]): Range {
  const lower = values.reduce((best, value) =>
    value.low > best.low || (value.low === best.low && value.step && !best.step) ? value : best,
  );
  return {
    ...lower,
    high: Math.max(...values.map((value) => value.high)),
    // The larger of a step and anything else never goes under the step, also when the other shrinks with a zoom.
    step: values.some((value) => value.step),
    unzoomed: values.some((value) => value.unzoomed),
  };
}

function smallest(values: Range[]): Range {
  const lower = values.reduce((best, value) =>
    value.low < best.low || (value.low === best.low && !value.step) ? value : best,
  );
  return { ...lower, high: Math.min(...values.map((value) => value.high)) };
}

function combine(a: Range, b: Range, operate: (x: number, y: number) => number): Range {
  const ends = [a.low, a.high].flatMap((x) => [b.low, b.high].map((y) => operate(x, y)));
  if (ends.some(Number.isNaN)) return UNKNOWN;
  return range(Math.min(...ends), Math.max(...ends));
}

const PX: Record<string, number> = { '': 1, px: 1, rem: ROOT_PX, pt: 4 / 3 };

/** Works out CSS lengths from the custom properties of all sheets. */
class Values {
  private readonly definitions = new Map<string, Set<string>>();
  private readonly open = new Set<string>();

  constructor(
    rules: Rule[],
    private readonly steps: ReadonlyMap<string, number>,
  ) {
    for (const { declarations } of rules) {
      for (const { property, value } of declarations) {
        if (!property.startsWith('--')) continue;
        const known = this.definitions.get(property) ?? new Set();
        this.definitions.set(property, known.add(value));
      }
    }
  }

  /** The range of a length. Units that follow the box, the parent or the window have no limit. */
  length(source: string): Range {
    const tokens = source.match(
      /-?-?[a-z][\w-]*\(|--[\w-]+|(?:\d+\.?\d*|\.\d+)(?:%|[a-z]+)?|[-+*/(),]|\S+?/gi,
    );
    if (!tokens) return UNKNOWN;
    let position = 0;
    const list = (): Range[] => {
      const values = [sum()];
      while (tokens[position] === ',') {
        position++;
        values.push(sum());
      }
      position++;
      return values;
    };
    const operand = (): Range => {
      const token = tokens[position++] ?? '';
      if (token === '-') return combine(range(0), operand(), (x, y) => x - y);
      if (token === '+') return operand();
      if (token === '(' || /^calc\($/i.test(token)) return list()[0] ?? UNKNOWN;
      if (/^var\($/i.test(token)) {
        const name = tokens[position++] ?? '';
        if (tokens[position] === ',') {
          position++;
          list();
        } else position++;
        return this.variable(name);
      }
      if (/^(?:max|min|clamp)\($/i.test(token)) {
        const values = list();
        if (/^max/i.test(token)) return largest(values);
        if (/^min/i.test(token)) return smallest(values);
        const [floor, value, ceiling] = values;
        return floor && value && ceiling ? largest([floor, smallest([value, ceiling])]) : UNKNOWN;
      }
      if (token.endsWith('(')) {
        list();
        return UNKNOWN;
      }
      const number = /^([\d.]+)(.*)$/.exec(token);
      const unit = number && PX[(number[2] ?? '').toLowerCase()];
      return unit ? range(Number(number[1]) * unit) : UNKNOWN;
    };
    const product = (): Range => {
      let left = operand();
      for (let sign = tokens[position]; sign === '*' || sign === '/'; sign = tokens[position]) {
        position++;
        if (
          sign === '/' &&
          /^var\($/i.test(tokens[position] ?? '') &&
          tokens[position + 1] === '--stage-zoom'
        ) {
          operand();
          left = { ...left, high: left.high / MIN_ZOOM, unzoomed: true };
          continue;
        }
        const right = operand();
        left =
          sign === '*'
            ? combine(left, right, (x, y) => x * y)
            : right.low > 0
              ? combine(left, right, (x, y) => x / y)
              : UNKNOWN;
      }
      return left;
    };
    const sum = (): Range => {
      let left = product();
      for (let sign = tokens[position]; sign === '+' || sign === '-'; sign = tokens[position]) {
        position++;
        left = combine(left, product(), sign === '+' ? (x, y) => x + y : (x, y) => x - y);
      }
      return left;
    };
    const value = sum();
    return position >= tokens.length ? value : UNKNOWN;
  }

  /** A variable that only a script sets, or that refers to itself, has no limit. */
  private variable(name: string): Range {
    const step = this.steps.get(name);
    if (step !== undefined) return { ...range(step), step: true };
    const sources = this.definitions.get(name);
    if (!sources || this.open.has(name)) return UNKNOWN;
    this.open.add(name);
    const values = [...sources].map((source) => this.length(source));
    this.open.delete(name);
    return { ...smallest(values), high: Math.max(...values.map((value) => value.high)) };
  }
}

// The checks

interface TextSize {
  value: string;
  size: string;
  line?: string | undefined;
}

/** The size and line height of a `font` shorthand; none for `inherit` and system fonts. */
function fontShorthand(value: string): TextSize | undefined {
  const [before = '', ...after] = split(value, /\//);
  const words = split(before, /\s/);
  const size = words.find((word) =>
    /^(?:[\d.]+(?:%|[a-z]+)|[a-z]+\(.*\)|(?:xx?-)?(?:small|large)|smaller|larger|medium)$/i.test(
      word,
    ),
  );
  return size ? { value, size, line: split(after.join('/'), /\s/)[0] } : undefined;
}

/** The text size a list of declarations ends with. */
function textSize(declarations: Declaration[]): TextSize | undefined {
  let found: TextSize | undefined;
  for (const { property, value } of declarations) {
    if (property === 'font-size') found = { ...found, value, size: value };
    if (property === 'font') found = fontShorthand(value);
    if (property === 'line-height' && found) found.line = value;
  }
  const line = declarations.findLast(({ property }) => property === 'line-height')?.value;
  return found && { ...found, line: found.line ?? line };
}

const KEPT = /^(?:inherit|unset|revert|revert-layer)$/i;

/** The four sides of a padding, inset by the declarations in cascade order. */
function paddings(declarations: Declaration[]): Partial<Record<Side, string>> {
  const sides: Partial<Record<Side, string>> = {};
  const pairs: Record<string, [Side, Side]> = {
    'padding-inline': ['left', 'right'],
    'padding-block': ['top', 'bottom'],
  };
  const single: Record<string, Side> = {
    'padding-inline-start': 'left',
    'padding-inline-end': 'right',
    'padding-block-start': 'top',
    'padding-block-end': 'bottom',
  };
  for (const side of SIDES) single[`padding-${side}`] = side;
  for (const { property, value } of declarations) {
    const [a = '0', b = a, c = a, d = b] = split(value, /\s/);
    const pair = pairs[property];
    const side = single[property];
    if (property === 'padding') Object.assign(sides, { top: a, right: b, bottom: c, left: d });
    else if (pair) Object.assign(sides, { [pair[0]]: a, [pair[1]]: b });
    else if (side) sides[side] = value;
  }
  return sides;
}

/** The four border widths. Words start inside them as well as inside the padding. */
function borders(declarations: Declaration[]): Record<Side, string> {
  const sides: Record<Side, string> = { top: '0', right: '0', bottom: '0', left: '0' };
  for (const { property, value } of declarations) {
    const words = split(value, /\s/);
    if (property === 'border') {
      const width = words.find((word) => /^(?:[\d.]|calc\(|max\(|var\(--frame)/.test(word)) ?? '0';
      for (const side of SIDES) sides[side] = width;
    } else if (property === 'border-width') {
      const [a = '0', b = a, c = a, d = b] = words;
      Object.assign(sides, { top: a, right: b, bottom: c, left: d });
    }
  }
  return sides;
}

/** The declarations of some rules under one set of at-rules, important ones last. */
function cascade(rules: Rule[], at: string): Declaration[] {
  const all = rules
    .filter((rule) => !rule.at || rule.at === at)
    .flatMap((rule) => rule.declarations);
  return [...all.filter((item) => !item.important), ...all.filter((item) => item.important)];
}

/** The zoomed table a selector is part of. */
const tableOf = (selector: string) =>
  // The condition of a :has() names another element.
  ZOOMED_TABLE.exec(selector.replace(/:has\((?:[^()]|\([^()]*\))*\)/g, ''))?.[1];

/** The zoomed tables a rule names, as `#variant-board:has(.auc)` does. */
const tablesIn = (rule: Rule) =>
  rule.selectors.flatMap((selector) =>
    [...selector.matchAll(new RegExp(ZOOMED_TABLE, 'g'))].map(([, name = '']) => name),
  );

/** The shared steps, read from the sheet that defines them. */
export function textSteps(designSystem: Sheet): Map<string, number> {
  const steps = new Map<string, number>();
  for (const { property, value } of readRules(designSystem).flatMap((rule) => rule.declarations)) {
    if (!property.startsWith('--type-')) continue;
    const px = /^([\d.]+)px$/.exec(value)?.[1];
    if (!px || steps.has(property)) throw new Error(`Invalid text step ${property}: ${value}`);
    steps.set(property, Number(px));
  }
  for (const name of ['--type-tight', '--type-note', '--type-body']) {
    if (!steps.has(name)) throw new Error(`Missing text step ${name}`);
  }
  return steps;
}

export interface TextSources {
  sheets: Sheet[];
  /** The sheet the kit builder writes: insets and ornament sizes. */
  kitSheet: Sheet;
  kits: ReadonlyMap<string, KitInset>;
  steps: ReadonlyMap<string, number>;
}

/**
 * Every violation in the sheets, the entries of the tables that name nothing, and the kits that are
 * neither the frame of a described box nor drawn by a surface named as wordless.
 */
export function checkSheets(
  { sheets, kitSheet, kits, steps }: TextSources,
  { boxes, wordless, unread }: TextRules,
): { violations: Violation[]; stale: string[]; undescribed: string[] } {
  const rules = sheets.flatMap(readRules);
  const values = new Values([...rules, ...readRules(kitSheet)], steps);
  const body = steps.get('--type-body') ?? ROOT_PX;
  const tightLine = (steps.get('--type-tight') ?? 0) * NORMAL_LINE;
  const violations: Violation[] = [];
  const used = new Set<Exception>();
  const report = (rule: Rule, selector: string, kind: Violation['kind'], value: string) =>
    violations.push({ file: rule.file, selector, value, kind, ...(rule.at && { at: rule.at }) });
  const excepted = (list: Exception[], rule: Rule, selector: string) => {
    const found = list.find(
      (item) => item.file === rule.file && selectorKey(item.selector) === selector,
    );
    if (found) used.add(found);
    return Boolean(found);
  };

  const bySelector = new Map<string, Rule[]>();
  for (const rule of rules) {
    for (const selector of rule.selectors) {
      bySelector.set(selector, [...(bySelector.get(selector) ?? []), rule]);
    }
  }

  // The tables whose box divides every step by the zoom: a step keeps its size in them.
  const divides = (rule: Rule, name: string) =>
    rule.declarations.some(
      ({ property, value }) =>
        property === name && Number(UNZOOMED_STEP.exec(value)?.[1]) === steps.get(name),
    );
  const unzoomedTables = new Set(
    rules
      .filter((rule) => [...steps.keys()].every((name) => divides(rule, name)))
      .flatMap(tablesIn),
  );

  // Sizes
  for (const rule of rules) {
    for (const declaration of rule.declarations) {
      const text = textSize([declaration]);
      if (!text || KEPT.test(text.size)) continue;
      const { low, step, unzoomed } = values.length(text.size);
      for (const selector of rule.selectors) {
        const table = tableOf(selector);
        const kept = unzoomed || (step && unzoomedTables.has(table ?? ''));
        if (!step && low < body) {
          if (!excepted(unread, rule, selector)) report(rule, selector, 'size', text.value);
        } else if (table && !kept && (step || low * MIN_ZOOM < body)) {
          report(rule, selector, 'zoom', text.value);
        }
      }
    }
  }

  // Fixed heights
  const lineOf = ({ size, line }: TextSize) => {
    const px = values.length(size).low;
    if (!line) return px * NORMAL_LINE;
    return /^[\d.]+$/.test(line) ? px * Number(line) : values.length(line).low || px * NORMAL_LINE;
  };
  for (const [selector, all] of bySelector) {
    for (const file of new Set(all.map((rule) => rule.file))) {
      const own = all.filter((rule) => rule.file === file);
      for (const at of new Set(own.map((rule) => rule.at))) {
        const declarations = cascade(own, at);
        const text = textSize(declarations);
        const height = declarations.findLast(({ property }) =>
          /^(?:max-)?(?:height|block-size)$/.test(property),
        );
        const source = own.findLast(
          (rule) =>
            rule.at === at &&
            rule.declarations.some(({ property }) =>
              /^(?:font|font-size|line-height|padding.*|(?:max-)?(?:height|block-size))$/.test(
                property,
              ),
            ),
        );
        if (!text || KEPT.test(text.size) || !height || !source) continue;
        const scrolls = declarations.some(
          ({ property, value }) => /^overflow(?:-y)?$/.test(property) && /auto|scroll/.test(value),
        );
        const { high } = values.length(height.value);
        const { top = '0', bottom = '0' } = paddings(declarations);
        const border = borders(declarations);
        const lines = [top, bottom, border.top, border.bottom].reduce(
          (sum, edge) => sum + values.length(edge).low,
          lineOf(text),
        );
        if (!scrolls && !excepted(unread, source, selector) && high < lines) {
          report(source, selector, 'height', `${height.property}: ${height.value}`);
        }
      }
    }
  }

  // Kits and ornaments
  const checkBox = (box: Omit<KitBox, 'draws'>, own: Rule[], selector: string) => {
    for (const at of new Set(own.map((rule) => rule.at))) {
      const declarations = cascade(own, at);
      const padding = paddings(declarations);
      const border = borders(declarations);
      const source = own.findLast(
        (rule) =>
          rule.at === at &&
          rule.declarations.some((d) => /^(?:padding|grid-template-rows)/.test(d.property)),
      );
      if (!source) continue;
      const room = (side: Side) =>
        values.length(padding[side] ?? '0').low +
        values.length(border[side]).low -
        (box.offset?.[side] ?? 0);
      const text = SIDES.map((side) => padding[side] ?? '0').join(' ');
      for (const name of box.kits) {
        const kit = kits.get(name);
        if (kit && SIDES.some((side) => room(side) < kit.inset[side])) {
          report(source, selector, 'padding', `${name}: ${text}`);
        }
      }
      for (const { name, side, size: drawn } of box.ornaments ?? []) {
        const axis = side === 'left' || side === 'right' ? 'width' : 'height';
        const size = values.length(`var(${drawn ?? `--orn-${name}-${axis}`})`).high;
        const rim = Math.max(0, ...box.kits.map((kit) => kits.get(kit)?.inset[side] ?? 0));
        if (room(side) < rim + size) {
          report(source, selector, 'ornament', `${name} ${side}: ${padding[side] ?? '0'}`);
        }
      }
      if (!box.textRows) continue;
      const rows = declarations.findLast(
        ({ property }) => property === 'grid-template-rows',
      )?.value;
      if (rows && split(rows, /\s/).some((row) => values.length(row).high < tightLine)) {
        report(source, selector, 'height', `grid-template-rows: ${rows}`);
      }
    }
  };
  const drawnBy = new Map(
    boxes.flatMap((box) => box.draws.map((selector) => [selectorKey(selector), box] as const)),
  );
  const stale: string[] = [];
  const drawn = new Set<string>();
  const described = new Set(boxes.flatMap((box) => box.kits));
  for (const rule of rules) {
    for (const { value } of rule.declarations) {
      const pieces = [...value.matchAll(/var\(--(kit|orn)-([a-z0-9-]+)\)/g)]
        .map(([, type, name = '']) => ({ type, name }))
        .filter(({ type, name }) => type === 'kit' || !/-(?:width|height)$/.test(name));
      for (const selector of rule.selectors) {
        for (const { type, name } of pieces) {
          if (excepted(wordless, rule, selector)) {
            if (type === 'kit') described.add(name);
            continue;
          }
          const box = drawnBy.get(selector);
          const known = type === 'kit' ? box?.kits : box?.ornaments?.map((item) => item.name);
          if (box && known?.includes(name)) {
            drawn.add(selector);
            continue;
          }
          const own = bySelector.get(selector) ?? [];
          if (type === 'orn' || !Object.keys(paddings(cascade(own, rule.at))).length) {
            // Nothing says where the words of this surface start.
            report(
              rule,
              selector,
              type === 'orn' ? 'ornament' : 'padding',
              `${name}: not described`,
            );
          } else checkBox({ kits: [name], padding: [] }, own, selector);
        }
      }
    }
  }
  for (const box of boxes) {
    const own = box.padding.flatMap((selector) => {
      const found = bySelector.get(selectorKey(selector)) ?? [];
      if (!found.length) stale.push(`no rule for the padding of ${selector}`);
      return found;
    });
    for (const kit of box.kits) if (!kits.has(kit)) stale.push(`unknown kit ${kit}`);
    for (const selector of box.draws) {
      const key = selectorKey(selector);
      if (!drawn.has(key)) stale.push(`${selector} draws no kit or ornament of its box`);
    }
    if (own.length) checkBox(box, own, selectorKey(box.padding.at(-1) ?? ''));
  }
  for (const item of [...wordless, ...unread]) {
    if (!used.has(item)) stale.push(`unused exception ${item.file} ${item.selector}`);
  }
  // A step has one value, wherever it is read. A zoomed table divides it by the zoom.
  for (const rule of rules) {
    for (const { property, value } of rule.declarations) {
      if (!property.startsWith('--type-') || value === `${String(steps.get(property))}px`) continue;
      if (tablesIn(rule).length && divides(rule, property)) continue;
      for (const selector of rule.selectors)
        report(rule, selector, 'size', `${property}: ${value}`);
    }
  }
  const undescribed = [...kits.keys()].filter((name) => !described.has(name));
  return { violations: unique(violations), stale, undescribed };
}

/** Text sizes set in a script: canvas fonts, inline styles and size utilities. */
export function checkScript(
  { file, text }: Sheet,
  steps: ReadonlyMap<string, number>,
): Violation[] {
  const violations: Violation[] = [];
  const values = new Values([], steps);
  const tight = steps.get('--type-tight') ?? 0;
  const body = steps.get('--type-body') ?? ROOT_PX;
  const report = (selector: string, value: string) =>
    violations.push({ file, selector, value, kind: 'size' });
  for (const [, , font = ''] of text.matchAll(/\.font\s*=\s*(['"`])(.*?)\1/g)) {
    // A canvas reads no variables, so its limit is a number.
    const size = /([\d.]+)px/.exec(font)?.[1] ?? /Math\.max\(\s*([\d.]+)/.exec(font)?.[1] ?? 0;
    if (Number(size) < tight) report('canvas font', font);
  }
  for (const [, raw = ''] of text.matchAll(
    /\bfontSize\s*(?::|=\{?)\s*(`[^`]*`|'[^']*'|"[^"]*"|[^,;}\n]+)/g,
  )) {
    const value = raw.trim().replace(/^(['"`])(.*)\1$/, '$2');
    const { low, step } = values.length(value);
    if (!KEPT.test(value) && !step && low < body) report('inline fontSize', value);
  }
  for (const [utility] of text.matchAll(/(?<![\w-])text-(?:xs|sm|\[[\d.]+[a-z]+\])(?![\w-])/g)) {
    report('text utility', utility);
  }
  return unique(violations);
}

const keyOf = ({ file, selector, value, kind, at = '' }: Violation) =>
  [file, selector, kind, at, value].join('\n');

function unique(violations: Violation[]): Violation[] {
  return [...new Map(violations.map((item) => [keyOf(item), item])).values()];
}
