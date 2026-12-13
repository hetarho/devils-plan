import { assetImage } from '../themes/assets.ts';
import { matchCues } from '../games/draw-limit/draw-limit-cue.ts';
import { hiLoBoard, hiLoBuilder, hiLoCard, hiLoTurn } from '../games/hi-lo/hi-lo-table.ts';
import type { HiLoDraft, HiLoTable } from '../games/hi-lo/hi-lo-table.ts';
import { loneNumberBoard, loneNumberDock } from '../games/lone-number/lone-number-table.ts';
import type { LoneNumberTable } from '../games/lone-number/lone-number-table.ts';
import { element, paint, sprite, text } from './dom.ts';
// The server-driven match renderer, ported from the legacy match-view.js (ARCH-13: the same screen, the same
// classes, the same sends). It draws the boards, cells, controls, entry and results a match view carries, fits
// them to the one play screen (DESIGN-7) and sends each press, tap or drag as the legacy action. It stays
// imperative DOM because its fit is measured on the drawn nodes; MatchTable mounts it in React.

import { animateClass as animate, sound } from '../ui/effects.ts';
import { arrive } from '../ui/motion.ts';
import { artFor, frameAt, seatArt } from './match-art.ts';
import type { Icon, SeatModel } from './match-art.ts';
import {
  accepts,
  columnsOf,
  informative,
  loneNumberHeading,
  looks,
  matchScoreText,
  onJanggiTable,
  recordName,
  relocated,
  squareStyles,
  stem,
  token,
  words,
} from './match-model.ts';
import type { Look, Model, Payload, Surface, View } from './match-model.ts';

/** Sends a move for the view's turn; settles when the server has taken it. */
export type OnPlay = (trigger: HTMLElement, turn: string, action: Payload) => unknown;

/** The turning 3D cube pile a match may show above its surfaces (the cube screen task supplies it). */
export interface CubeBoard {
  set(board: unknown, elapsed: number): void;
  clear(): void;
  dispose(): void;
}

export interface MatchViewHost {
  /** Opens the play sheet with this node moved into it; the node returns to its place when it closes. */
  openSheet(title: string, node: HTMLElement): void;
  /** Closes the sheet, or only the sheet that shows this node. */
  closeSheet(node?: HTMLElement): void;
  /** Where standings and records wait (the game information). */
  info: HTMLElement;
  createCube?: (canvas: HTMLCanvasElement) => CubeBoard;
}

export interface MatchViewHandle {
  update(view: View, self?: string, serverTime?: number): void;
  destroy(): void;
}

// Several games share the mosaic layout. Put the material on the object itself so a drag
// ghost keeps it when it moves out of the board and into document.body.
function puzzleTile(gameId: string, model: Model, style: Surface['style']) {
  if (model.tone === 'mosaic-void') return;
  if (style === 'tower-board') return 'tower';
  if (gameId === 'equation-code' && model.tone === 'blue') return 'symbol';
  if (style !== 'mosaic' && !model.drag && model.action?.type !== 'trace-color') return;
  if (model.tone === 'mosaic-recess') return 'socket';
  if (gameId === 'magic') return 'number';
  if (gameId === 'color-path') {
    if (!model.tone) return 'slot';
    // Lowercase letters are paths. Uppercase letters are endpoints, including the fixed X and Y.
    return typeof model.text === 'string' && /^[a-z]$/.test(model.text) ? 'route' : 'peg';
  }
  if (style === 'mosaic' && (gameId === 'piece-fit' || gameId === 'vault')) return 'block';
}

function appendShape(parent: HTMLElement, cells: Model['shape']) {
  if (!cells?.length) return;
  const xs = cells.map(([x]) => x);
  const ys = cells.map(([, y]) => y);
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  const shape = element('div', undefined, 'match-shape');
  shape.style.setProperty('--piece-width', String(Math.max(...xs) - left + 1));
  shape.style.setProperty('--piece-height', String(Math.max(...ys) - top + 1));
  shape.setAttribute('aria-hidden', 'true');
  for (const [x, y] of cells) {
    const block = element('i');
    block.style.gridArea = `${String(y - top + 1)} / ${String(x - left + 1)}`;
    shape.append(block);
  }
  parent.append(shape);
}

function appendDiagram(parent: HTMLElement, destinations: readonly number[]) {
  const diagram = element('span', undefined, 'match-diagram');
  diagram.setAttribute('aria-hidden', 'true');
  for (const position of [12, ...destinations]) {
    const mark = element(
      'i',
      undefined,
      position === 12 ? 'match-diagram-origin' : 'match-diagram-landing',
    );
    mark.style.gridArea = `${String(Math.floor(position / 5) + 1)} / ${String((position % 5) + 1)}`;
    diagram.append(mark);
  }
  parent.append(diagram);
}

// A hand of this many cards or more is fanned: each card leaves uncovered only what shows its value (match.css).
const FAN_FROM = 4;

// A seat at a card table, drawn from its `seat` and `cards`: a nameplate with the name and chips on one line, a small
// card for each card held and a mark for each thing that sets the seat apart, in words as well as pictures.
const seatWords: Record<string, string> = {
  choosing: '고르는 중',
  chosen: '선택 완료',
  stayed: '스테이',
  folded: '폴드',
  out: '탈락',
  left: '퇴장',
};
function appendSeat(node: HTMLElement, seat: SeatModel, cards: NonNullable<Model['cards']>) {
  const art = seatArt(seat);
  node.classList.add('match-seat');
  if (token(seat.state)) node.dataset.seatState = token(seat.state);
  if (seat.turn) node.dataset.seatTurn = '';
  if (seat.me) node.dataset.seatMe = '';
  if (Number.isInteger(seat.award)) node.dataset.seatAward = '';
  const plate = element('div', undefined, 'match-seat-plate');
  plate.setAttribute('aria-hidden', 'true');
  paint(plate, art.plate);
  // The plate's two ends, drawn unstretched over its ends by match.css, keep the rim as thick at the sides as on top.
  for (const [end, crop] of [
    ['start', art.plateStart],
    ['end', art.plateEnd],
  ] as const) {
    plate.style.setProperty(`--plate-${end}-size`, crop.size);
    plate.style.setProperty(`--plate-${end}-position`, crop.position);
  }
  const head = element('div', undefined, 'match-seat-head');
  if (seat.dealer) {
    const dealer = sprite('match-seat-dealer', art.dealer);
    dealer.textContent = '선';
    head.append(dealer);
  }
  if (seat.me) head.append(element('span', '나', 'match-seat-me'));
  head.append(
    element('b', seat.name, 'match-seat-name'),
    element('span', `${String(seat.chips)}칩`, 'match-seat-chips'),
  );
  const row = element('div', undefined, 'match-seat-row');
  const hand = element('span', undefined, 'match-seat-hand');
  // A long hand overlaps like a fanned hand; the next card never covers a value, however wide ("−1").
  if (cards.length >= FAN_FROM) hand.dataset.fan = '';
  for (const card of cards) {
    const face = typeof card?.face === 'string' ? card.face : null;
    const mini = element(
      'i',
      face,
      face === null ? 'match-mini-card match-mini-back' : 'match-mini-card',
    );
    paint(mini, art.card(face));
    if (face && face.length > 1) mini.dataset.wide = '';
    if (card?.drawn) mini.dataset.drawn = '';
    hand.append(mini);
  }
  const marks = element('span', undefined, 'match-seat-marks');
  const mark = (words: string, name: string, icon?: Icon) => {
    const item = element('span', undefined, `match-seat-mark match-seat-${name}`);
    if (icon) item.append(sprite('match-seat-icon', icon));
    item.append(element('span', words, 'match-seat-word'));
    marks.append(item);
  };
  if (seat.turn) mark('차례', 'turn');
  const state = seat.state ?? '';
  const stateWord = seatWords[state];
  if (stateWord) {
    const icon = state === 'stayed' ? art.stayed : state === 'folded' ? art.folded : undefined;
    mark(stateWord, state, icon);
  }
  if (Number.isInteger(seat.bet) && (seat.bet ?? 0) > 0)
    mark(`${String(seat.bet)}칩`, 'bet', art.chip);
  if (Number.isInteger(seat.sum)) mark(`합 ${String(seat.sum)}`, 'sum');
  if (Number.isInteger(seat.place)) mark(`${String(seat.place)}위`, 'place');
  if (Number.isInteger(seat.award)) mark(`+${String(seat.award)}칩`, 'award');
  if (cards.length) row.append(hand);
  row.append(marks);
  plate.append(head, row);
  node.append(plate);
}

// A picture in a place: a whole image, or one square frame of a 4×4 sheet. A prop picture keeps its frame in custom
// properties so the stylesheet can show a lit frame while it is pressed.
function appendPicture(
  node: HTMLElement,
  image: string,
  frame: number | undefined,
  { turn, lit, prop }: { turn?: number | undefined; lit?: number | undefined; prop?: string } = {},
) {
  const figure = element(
    'div',
    undefined,
    prop ? 'match-picture match-prop-picture' : 'match-picture',
  );
  if (frame !== undefined && Number.isInteger(frame)) {
    figure.style.backgroundImage = assetImage(image);
    figure.style.backgroundSize = '400% 400%';
    if (!prop) figure.style.backgroundPosition = frameAt(frame);
    else {
      figure.style.setProperty('--prop-frame', frameAt(frame));
      if (lit !== undefined && Number.isInteger(lit))
        figure.style.setProperty('--prop-lit', frameAt(lit));
    }
  } else {
    figure.style.backgroundImage = assetImage(image);
    figure.style.backgroundSize = 'contain';
    figure.style.backgroundPosition = 'center';
  }
  if (turn !== undefined && Number.isInteger(turn)) figure.style.rotate = `${String(turn * 90)}deg`;
  figure.setAttribute('aria-hidden', 'true');
  node.append(figure);
}

// A redraw that the view starts itself (after a drag, after a size change) is tried again this many times,
// this long apart, when it throws.
const REDRAW_RETRY_MS = 400;
const REDRAW_RETRIES = 2;
const SQUARE_GRIDS =
  ':is([data-match-style="janggi-board"], [data-match-style="mosaic"], [data-match-style="chess"], [data-match-style="fence"], [data-match-style="scene"], [data-match-style="paper"]) > .match-grid';

interface Piece {
  node: HTMLElement;
  order: number;
  id: string;
  keepVisible: boolean;
  name: string;
  weight: number;
}
interface Layout {
  janggi: boolean;
  hit: boolean;
  tableNodes: HTMLElement[];
  tabled: HTMLElement[];
  racks: HTMLElement[];
  dockNodes: HTMLElement[];
}
interface SurfaceEntry {
  kind: 'board' | 'group';
  model: Surface;
  label: string;
  id?: string | undefined;
  fresh?: boolean;
  section?: HTMLElement | undefined;
}
interface Drag {
  source: HTMLElement;
  payload: Payload;
  pointer: number;
  startX: number;
  startY: number;
  ghost?: HTMLElement | undefined;
  over?: HTMLElement | undefined;
}

export function createMatchView(
  target: HTMLElement,
  onPlay: OnPlay,
  gameId: string,
  host: MatchViewHost,
): MatchViewHandle {
  const openSheet = (title: string, node: HTMLElement) => {
    host.openSheet(title, node);
  };
  const closeSheet = (node?: HTMLElement) => {
    host.closeSheet(node);
  };
  // A stage that shows the turning 3D cube pile. It outlives the redraws of the surfaces below it.
  const cubeStage = element('div', undefined, 'match-cube');
  cubeStage.hidden = true;
  let cubeBoard: CubeBoard | undefined;
  let cubeShown: string | undefined;
  let cubeFailures = 0;
  const panel = element('section', undefined, 'match-panel');
  const heading = element('h2', undefined, 'match-action-heading');
  const help = element('p', undefined, 'match-help');
  // A table that names whose turn it is beside the phase heading writes it here (하나와 스물).
  const turn = element('p', undefined, 'match-turn hi-lo-step');
  turn.hidden = true;
  const surfaces = element('div', undefined, 'match-surfaces');
  // One screen, the same for every match: the table that scales to the room it gets and the dock that holds my move.
  const head = element('div', undefined, 'match-head');
  const table = element('div', undefined, 'match-table');
  const dock = element('div', undefined, 'match-dock');
  const chips = element('div', undefined, 'match-chips');
  const stash = element('div', undefined, 'match-stash');
  stash.hidden = true;
  // Everything put away waits on one shelf, so that many pieces can share a single chip and a single sheet.
  const shelf = element('div', undefined, 'match-shelf');
  stash.append(shelf);
  const more = element('button', '규칙', 'match-help-toggle');
  more.type = 'button';
  more.addEventListener('click', () => {
    openSheet('규칙', element('p', help.textContent, 'match-help'));
  });
  // Beside the table the status panel shows standings and records; in any narrower window they wait in its sheet.
  const wide = matchMedia('(min-width: 1180px) and (min-height: 600px)');
  let lastUpdate: [View, string | undefined, number | undefined] | undefined;
  let hiLoDraft: HiLoDraft | undefined;
  const redeal = () => {
    if (lastUpdate) {
      const args = lastUpdate;
      lastContent = undefined;
      ownRedraw(() => {
        update(...args);
      });
    }
  };
  wide.addEventListener('change', redeal);
  // The way into the rules is only offered while the folded line really hides something.
  const measureHelp = () =>
    head.classList.toggle('match-help-whole', help.scrollHeight <= help.clientHeight + 1);
  const helpWatch = new ResizeObserver(measureHelp);
  helpWatch.observe(help);
  // Card Janggi keeps its seats and board in one block that is never rebuilt while the cards beside it are edited.
  const janggiTable = element('div', undefined, 'match-janggi-table');
  const janggiDesk = element('div', undefined, 'match-janggi-desk');
  head.append(heading, turn, chips, help, more);
  table.append(cubeStage, surfaces);
  panel.append(head, table, dock, stash);
  target.replaceChildren(panel);
  const info = element('div', undefined, 'match-info');
  host.info.append(info);
  // An entry animation is over once it has run.
  const settleEntry = (event: Event) => {
    const node = event.target as HTMLElement;
    if (node.classList.contains('match-enter')) node.classList.remove('match-enter');
  };
  for (const zone of [panel, info]) zone.addEventListener('animationend', settleEntry);

  let current: View | undefined;
  let lastContent: string | undefined;
  let holding: { node: HTMLElement; payload: Payload } | undefined;
  let drag: Drag | undefined;
  let pendingView: View | undefined;
  let clickTimer: ReturnType<typeof setTimeout> | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let working = false;
  let suppressSource: HTMLElement | undefined;
  let controls = new WeakMap<HTMLElement, Model>();
  // The last drawing: every keyed place, its node, and the surfaces they stood on.
  let signatures = new Map<string, Look>();
  let drawn = new Map<string, Look>();
  let shown = new Map<string, HTMLElement>();
  let keyed = new Map<string, HTMLElement>();
  let surfaceIds: SurfaceEntry[] = [];
  let serial = 0;
  // My own piece, left where the pointer let it go until the table is drawn with the move made.
  let launch: { key: string | undefined; ghost: HTMLElement } | undefined;
  let layout: Layout | undefined;
  let pieces: Piece[] = [];
  const holders = new Map<string, HTMLElement>();

  const set = (parent: HTMLElement, nodes: HTMLElement[]) => {
    if (
      nodes.length !== parent.childElementCount ||
      nodes.some((node, index) => node !== parent.children[index])
    )
      parent.replaceChildren(...nodes);
  };
  const cssNumber = (node: HTMLElement | undefined, name: string) =>
    Number(node?.style.getPropertyValue(name)) || 0;

  function holderFor(piece: Piece) {
    let holder = holders.get(piece.id);
    if (!holder) {
      holder = element('div', undefined, 'match-panel match-put-away');
      holders.set(piece.id, holder);
      shelf.append(holder);
    }
    holder.dataset.matchLayout = panel.dataset.matchLayout ?? '';
    return holder;
  }

  // Seats every piece that is not put away, and leaves a chip in the heading for what is.
  function arrange(away: Set<HTMLElement>, beside = new Set<HTMLElement>()) {
    if (!layout) return;
    const on = (node: HTMLElement) => !away.has(node);
    const { janggi, tableNodes, tabled, racks, dockNodes } = layout;
    const seated = [...tableNodes, ...dockNodes];
    let boards: HTMLElement[];
    if (janggi) {
      // The seats stand over the board, and everything I handle goes to the desk in the dock.
      boards = seated
        .filter((node) => onJanggiTable(node.dataset.matchStyle))
        .reverse()
        .filter(on);
      set(janggiTable, boards);
      set(
        janggiDesk,
        [...racks, ...seated.filter((node) => !onJanggiTable(node.dataset.matchStyle))].filter(on),
      );
      if (janggiTable.parentNode !== surfaces) surfaces.replaceChildren(janggiTable);
      if (janggiDesk.parentNode !== dock) dock.replaceChildren(janggiDesk);
    } else {
      boards = [...tableNodes, ...tabled].filter((node) => on(node) && !beside.has(node));
      set(surfaces, boards);
      set(
        dock,
        [
          ...racks,
          ...dockNodes,
          ...[...tableNodes, ...tabled].filter((node) => beside.has(node)),
        ].filter(on),
      );
    }
    const put = pieces.filter((piece) => away.has(piece.node));
    for (const piece of put) set(holderFor(piece), [piece.node]);
    const ids = put.map((piece) => piece.id).join(' ');
    if (chips.dataset.ids !== ids) {
      chips.dataset.ids = ids;
      const chip = (name: string, title: string, box: () => HTMLElement) => {
        const button = element('button', name, 'match-chip');
        button.type = 'button';
        button.addEventListener('click', () => {
          openSheet(title, box());
        });
        return button;
      };
      // One or two put-away pieces are named on their own chips; more than that share one chip and one sheet.
      chips.replaceChildren(
        ...(put.length > 2
          ? [chip(`접어 둔 것 ${String(put.length)}`, '접어 둔 것', () => shelf)]
          : put.map((piece) => chip(piece.name, piece.name, () => holderFor(piece)))),
      );
    }
    dock.hidden = !(janggi ? janggiDesk : dock).childElementCount;
    // One board of square cells gets a column cut to its shape, and the dock takes the rest of the stage.
    const lone = janggi
      ? boards.find((node) => node.dataset.matchStyle === 'janggi-board')
      : boards.length === 1 &&
          cubeStage.hidden &&
          squareStyles.has(boards[0]?.dataset.matchStyle ?? '')
        ? boards[0]
        : undefined;
    panel.dataset.table = lone ? 'board' : 'spread';
    panel.style.setProperty(
      '--table-aspect',
      String(lone ? cssNumber(lone, '--match-columns') / cssNumber(lone, '--match-rows') : 1),
    );
    panel.style.setProperty(
      '--table-columns',
      lone ? lone.style.getPropertyValue('--match-columns') : '1',
    );
    table.hidden = !boards.length && cubeStage.hidden;
  }

  // A lone board is cut to the room the table really has: its frame, caption and seats are measured, and the width
  // that makes its squares fill the height that is left is worked out here.
  function gauge() {
    // Memory Poker's sixteen cards take the height that the surfaces stacked under them leave.
    const poker = !table.hidden && surfaces.querySelector('[data-match-style="poker-board"]');
    if (poker) {
      const left = poker.getBoundingClientRect().left;
      const gap = parseFloat(getComputedStyle(surfaces).rowGap) || 0;
      const under = [...surfaces.children].filter(
        (node) => node !== poker && Math.abs(node.getBoundingClientRect().left - left) < 4,
      );
      panel.style.setProperty(
        '--table-others',
        `${String(Math.ceil(under.reduce((sum, node) => sum + node.getBoundingClientRect().height + gap, 0)))}px`,
      );
    } else panel.style.removeProperty('--table-others');
    const grid =
      panel.dataset.table === 'board' && !table.hidden
        ? surfaces.querySelector<HTMLElement>(SQUARE_GRIDS)
        : null;
    if (!grid?.firstElementChild || !grid.parentElement) {
      panel.style.removeProperty('--dock-column');
      return;
    }
    const section = grid.parentElement;
    const columns = cssNumber(section, '--match-columns') || 1;
    const rows = cssNumber(section, '--match-rows') || 1;
    const outer = section.getBoundingClientRect();
    const inner = grid.getBoundingClientRect();
    const first = grid.firstElementChild.getBoundingClientRect();
    const style = getComputedStyle(grid);
    const gapX = parseFloat(style.columnGap) || 0;
    const gapY = parseFloat(style.rowGap) || 0;
    const ratio = first.width > 4 ? first.height / first.width : 1;
    const padX = outer.width - inner.width;
    const padY = outer.height - inner.height;
    const seats =
      section.parentNode === janggiTable
        ? janggiTable.querySelector('[data-match-style="janggi-seats"]')
        : null;
    const tags = seats ? [...seats.querySelectorAll('.match-janggi-seat')] : [];
    const tag = tags[0]?.getBoundingClientRect().height ?? 0;
    const roomY =
      panel.dataset.overflow === 'scroll' ? rows * 44 + padY + tag + 8 : table.clientHeight;
    // The width at which the squares, with their gaps and the frame, come to exactly this height.
    const widthFor = (height: number) =>
      columns * ((height - padY - (rows - 1) * gapY) / rows / ratio) + (columns - 1) * gapX + padX;
    // Beside the table the dock takes what a board at full height leaves, within what a dock can use.
    if (panel.dataset.arrange === 'side') {
      const frame = getComputedStyle(panel);
      const free =
        panel.clientWidth -
        parseFloat(frame.paddingLeft) -
        parseFloat(frame.paddingRight) -
        (parseFloat(frame.columnGap) || 0);
      panel.style.setProperty(
        '--dock-column',
        `${String(Math.round(Math.max(250, Math.min(440, free - widthFor(roomY) - (seats ? 132 : 0) - 6))))}px`,
      );
    }
    const roomX = table.clientWidth;
    const over = Math.min(roomX, widthFor(roomY - (seats ? tag + 8 : 0)));
    const beside =
      seats && roomY >= tags.length * tag + (tags.length - 1) * 6
        ? Math.min(roomX - 132, widthFor(roomY))
        : 0;
    janggiTable.dataset.seats = !seats ? 'none' : beside > over + 8 ? 'beside' : 'over';
    panel.style.setProperty(
      '--board-width',
      `${String(Math.max(0, Math.floor(Math.max(over, beside)) - 1))}px`,
    );
  }

  const spills = (node: HTMLElement) =>
    node.scrollHeight > node.clientHeight + 1 || node.scrollWidth > node.clientWidth + 1;
  // HIT, STAY's seats scroll as one piece inside the table when nothing tighter is left (match.css).
  const seatSpill = () =>
    [...table.querySelectorAll('[data-match-style="hit-table"]')].reduce(
      (most, node) => Math.max(most, node.scrollHeight - node.clientHeight),
      0,
    );
  // How badly the screen fits. 2: a zone runs over, a board's squares are too small to press although the board could
  // still be wider, or a name tag is squeezed out of its line. 1: the board is small beside what surrounds it.
  function pressure(): number {
    gauge();
    if ([panel, dock].some((node) => !node.hidden && spills(node))) return 2;
    if (!table.hidden && spills(table)) return layout?.hit ? 1 : 2;
    if (layout?.hit && seatSpill() > 1) return 1;
    if (table.hidden) return 0;
    if (
      [...table.querySelectorAll('.match-janggi-seat')].some(
        (seat) => seat.getBoundingClientRect().width < 100,
      )
    )
      return 2;
    let level = 0;
    for (const grid of table.querySelectorAll<HTMLElement>(SQUARE_GRIDS)) {
      const cell = grid.firstElementChild?.getBoundingClientRect();
      if (!cell || !grid.parentElement) continue;
      // Fence posts and rails share each square. The rails have their own press area in match.css.
      if (grid.parentElement.dataset.matchStyle === 'fence') continue;
      if (grid.parentElement.getBoundingClientRect().width >= table.clientWidth - 12) continue;
      // A board that is only read stays legible at a smaller square than one I press.
      const [least, roomy] = grid.querySelector('button') ? [30, 44] : [20, 32];
      level = Math.max(level, cell.width < least ? 2 : cell.width < roomy ? 1 : 0);
    }
    return level;
  }

  // Fit is measured. The comfortable faces come first, then tighter ones; after that whatever I cannot act on is put
  // away, least needed first. My move stands beside the table or under it, whichever fits better.
  function fit() {
    if (!layout || drag) return;
    const shape = layout;
    // My move is whatever the match lets me press, drag or drop on, whether or not it is open right now.
    const live = new Set(
      pieces
        .filter((piece) =>
          [...piece.node.querySelectorAll<HTMLElement>('button, .match-drop')].some((node) =>
            controls.has(node),
          ),
        )
        .map((piece) => piece.node),
    );
    const spare = pieces
      .filter((piece) => !piece.keepVisible && !live.has(piece.node))
      .sort((a, b) => a.weight - b.weight || b.order - a.order);
    // Nothing is measured in mid-flight: a piece still sliding to its place would count as running over.
    for (const node of panel.querySelectorAll('.match-enter')) node.classList.remove('match-enter');
    for (const animation of panel.getAnimations({ subtree: true })) {
      try {
        animation.finish();
      } catch {
        /* An endless one has no end to jump to. */
      }
    }
    panel.classList.add('match-measuring');
    let density = 0;
    const tighten = (level: number) => {
      density = level;
      panel.dataset.density = String(level);
    };
    const settle = (side: boolean) => {
      const away = new Set<HTMLElement>();
      const beside = new Set<HTMLElement>();
      panel.dataset.overflow = '';
      panel.dataset.arrange = side ? 'side' : 'stack';
      tighten(0);
      arrange(away, beside);
      for (let level = pressure(); level; level = pressure()) {
        if (density < 2) {
          tighten(density + 1);
          continue;
        }
        // A small board is only worth tighter faces. Putting things away is for what really does not fit.
        if (level < 2) break;
        // The picture everyone looks at goes last, and only while I still have a move to make beside it.
        const next = spare.find(
          (piece) => !away.has(piece.node) && (piece.weight < 3 || live.size),
        );
        if (!next) break;
        // A reference surface first tries the dock column, where my move often leaves room under it.
        if (side && !shape.janggi && next.weight === 2 && !beside.has(next.node)) {
          beside.add(next.node);
          arrange(away, beside);
          if (pressure() < 2) continue;
        }
        beside.delete(next.node);
        away.add(next.node);
        arrange(away, beside);
      }
      // With something put away there may be room for the comfortable faces again.
      while (away.size && density > 0) {
        tighten(density - 1);
        if (pressure()) {
          tighten(density + 1);
          break;
        }
      }
      const cell = table.hidden
        ? 0
        : (table.querySelector('.match-grid > *')?.getBoundingClientRect().width ?? 0);
      const level = pressure();
      return {
        side,
        away,
        density,
        level,
        cell,
        spill: table.hidden
          ? 0
          : Math.max(0, table.scrollHeight - table.clientHeight) + seatSpill(),
      };
    };
    arrange(new Set());
    const width = panel.clientWidth;
    const height = panel.clientHeight;
    const hiLo = panel.dataset.matchLayout === 'hi-lo';
    const either = !table.hidden && (!dock.hidden || hiLo) && width >= 520;
    // 하나와 스물 keeps its six seats across the whole table and my move under it; only a short stage, a phone
    // held sideways, starts with my move beside the table.
    let best = settle(either && (hiLo ? height < 420 : width >= height * 1.25));
    // 하나와 스물 leaves its arrangement only when the table would otherwise run over: beside a narrow table its
    // cards shrink without anything running over, which no measure here would count against it.
    if (either && (hiLo ? best.level > 1 : best.level || best.away.size || best.density)) {
      // The other arrangement wins when less runs over, less is put away or the faces are roomier; with all that
      // equal, only a clearly larger board is worth leaving the natural one.
      const other = settle(!best.side);
      const marks = (run: typeof best) => [
        run.level > 1 ? 1 : 0,
        run.away.size,
        run.density,
        ...(shape.hit ? [run.spill] : []),
      ];
      const bestMarks = marks(best);
      const gap = marks(other)
        .map((mark, index) => mark - (bestMarks[index] ?? 0))
        .find(Boolean);
      best = (gap === undefined ? other.cell > best.cell * 1.15 : gap < 0)
        ? other
        : settle(best.side);
    }
    if (best.level > 1) {
      panel.dataset.overflow = 'scroll';
      gauge();
    }
    // The seats get a scroller of their own only when they really are taller than their place (match.css).
    panel.toggleAttribute('data-seats-scroll', shape.hit && best.level < 2 && seatSpill() > 1);
    for (const [id, holder] of holders) {
      if (
        holder.childElementCount &&
        pieces.some((piece) => piece.id === id && best.away.has(piece.node))
      )
        continue;
      closeSheet(holder);
      holder.remove();
      holders.delete(id);
    }
    if (!holders.size) closeSheet(shelf);
    panel.classList.remove('match-measuring');
    measureHelp();
  }
  // When HIT, STAY's seats scroll, a turn that moves to a seat out of their view brings that seat into it.
  let turnSeat: string | null | undefined;
  function showTurnSeat() {
    const seats =
      layout?.hit && !table.hidden
        ? table.querySelector<HTMLElement>('[data-match-style="hit-table"]')
        : null;
    const turn = seats?.querySelector('.match-seat[data-seat-turn]');
    const key = turn?.querySelector('.match-seat-name')?.textContent;
    if (key === turnSeat) return;
    turnSeat = key;
    if (!seats || !turn || seats.scrollHeight <= seats.clientHeight + 1) return;
    const view = seats.getBoundingClientRect();
    const seat = turn.getBoundingClientRect();
    if (seat.top < view.top) seats.scrollTop -= view.top - seat.top;
    else if (seat.bottom > view.bottom)
      seats.scrollTop += Math.min(seat.bottom - view.bottom, seat.top - view.top);
  }
  // A seat that grows after the fit still gets the seats their scroller.
  const seatWatch = new ResizeObserver(() => {
    if (
      layout?.hit &&
      !panel.classList.contains('match-measuring') &&
      panel.dataset.overflow !== 'scroll'
    )
      panel.toggleAttribute('data-seats-scroll', seatSpill() > 1);
  });
  // Only the room the panel is given counts.
  const roomWatch = new ResizeObserver(fit);
  roomWatch.observe(panel, { box: 'border-box' });

  function land() {
    launch?.ghost.remove();
    launch = undefined;
  }

  async function send(trigger: HTMLElement, action: Payload | undefined) {
    if (working || !action || !current || current.phase === 'finished') return;
    working = true;
    try {
      await onPlay(trigger, current.turn, action);
    } finally {
      working = false;
    }
  }

  function dropAt(event: PointerEvent, source: HTMLElement, payload: Payload) {
    const node = document
      .elementFromPoint(event.clientX, event.clientY)
      ?.closest<HTMLElement>('.match-drop');
    if (
      node &&
      node !== source &&
      !(node as HTMLButtonElement).disabled &&
      accepts(controls.get(node), payload)
    )
      return node;
    return undefined;
  }

  function highlight(payload?: Payload) {
    panel.classList.toggle('match-holding', Boolean(payload));
    for (const node of panel.querySelectorAll<HTMLElement>('.match-drop')) {
      node.classList.toggle(
        'match-drop-ready',
        Boolean(payload && accepts(controls.get(node), payload)),
      );
    }
  }

  function release() {
    drag?.ghost?.remove();
    drag?.over?.classList.remove('match-drop-over');
    drag?.source.classList.remove('match-drag-source');
    drag = undefined;
    if (holding) holding.node.removeAttribute('aria-pressed');
    holding = undefined;
    highlight();
  }

  function activate(node: HTMLElement, model: Model) {
    if (model.disabled) return;
    if (holding && accepts(model, holding.payload) && node !== holding.node) {
      const { payload } = holding;
      release();
      void send(node, { ...payload, ...model.drop });
    } else if (model.drag) {
      if (holding?.node === node) release();
      else {
        release();
        holding = { node, payload: model.drag };
        node.setAttribute('aria-pressed', 'true');
        highlight(holding.payload);
      }
    } else if (model.action && !(holding && model.dropFrom)) {
      release();
      void send(node, model.action);
    }
  }

  function control(
    model: Model,
    type: 'cell' | 'control',
    index: number,
    identity: string,
    parent: Surface,
  ) {
    const interactive = Boolean(model.action ?? model.drag ?? model.drop);
    const tone = token(model.tone);
    const appearance = token(model.appearance);
    const served = Boolean(model.image?.startsWith('/') && !model.image.startsWith('//'));
    // A picture the server names wins; otherwise the art rules may draw the object the move stands for.
    const art = served ? undefined : artFor(gameId, type, model, parent, current?.phase);
    const node = element(
      interactive || (type === 'control' && !appearance) ? 'button' : 'div',
      undefined,
      [
        `match-${type}`,
        tone && `match-tone-${tone}`,
        model.drag && 'match-draggable',
        model.drop && 'match-drop',
        appearance && `match-${appearance}`,
        art && !art.inset && `match-prop match-prop-${art.prop}`,
        art?.overlay && 'match-prop-over',
      ]
        .filter(Boolean)
        .join(' '),
    );
    const tile = !served && !art && puzzleTile(gameId, model, parent.style);
    if (tile) node.dataset.puzzle = tile;
    if (model.home) node.dataset.home = token(model.home);
    if (type === 'cell' && token(model.role)) node.dataset.role = token(model.role);
    node.dataset.matchKey = identity;
    drawn.set(identity, looks(model, tone));
    keyed.set(identity, node);
    if (node instanceof HTMLButtonElement) {
      node.type = 'button';
      node.disabled = model.disabled === true || !interactive;
      node.addEventListener('click', () => {
        activate(node, model);
      });
    }
    if (interactive) controls.set(node, model);
    const name = model.text ?? model.label;
    if (model.badge !== undefined) {
      const badge = element('span', model.badge, 'match-badge');
      badge.setAttribute('aria-hidden', 'true');
      node.append(badge);
    }
    if (model.caption) node.append(element('small', model.caption, 'match-card-caption'));
    if (served && model.image) {
      appendPicture(node, model.image, model.sprite, { turn: model.imageTurn });
      if (parent.style === 'scene') {
        const picture = node.querySelector<HTMLElement>('.match-picture');
        if (picture) {
          const mark =
            model.sprite === undefined
              ? (model.image.split('/').at(-1)?.split('.')[0] ?? '')
              : String(model.sprite + 1).padStart(2, '0');
          const direction = ['↑', '→', '↓', '←'][(model.imageTurn ?? 0) % 4] ?? '';
          picture.dataset.imageToken = `${mark} ${direction}`;
        }
      }
    } else if (art && !art.inset) {
      appendPicture(node, art.atlas, art.frame, { lit: art.lit, prop: art.prop });
      if (art.mark) {
        const mark = element('span', art.mark, 'match-prop-mark');
        mark.setAttribute('aria-hidden', 'true');
        node.append(mark);
      }
    }
    appendShape(node, model.shape);
    if (type === 'cell' && model.seat && Array.isArray(model.cards))
      appendSeat(node, model.seat, model.cards);
    if (text(name)) node.append(element('span', name, 'match-token-label'));
    if (model.symbol) {
      const shape = token(model.symbol);
      const mark = element('span', shape ? undefined : model.symbol, 'match-card-symbol');
      if (shape) mark.dataset.shape = shape;
      mark.setAttribute('aria-hidden', 'true');
      node.append(mark);
    }
    if (model.diagram) appendDiagram(node, model.diagram);
    if (text(model.detail)) node.append(element('small', model.detail, 'match-token-detail'));
    if (art?.inset) {
      const slot = art.inset === 'cell' ? node : node.querySelector(`.match-token-${art.inset}`);
      slot?.prepend(sprite(`match-inset match-inset-${art.prop}`, art));
    }
    const accessibleName =
      model.ariaLabel ?? [name, model.detail].filter(text).map(String).join(' · ');
    if (interactive) node.setAttribute('aria-label', accessibleName || `자리 ${String(index + 1)}`);
    else if (model.ariaLabel) {
      node.setAttribute('role', 'img');
      node.setAttribute('aria-label', model.ariaLabel);
    }
    return node;
  }

  const onClick = (event: MouseEvent) => {
    if (!event.detail || !suppressSource?.contains(event.target as Node)) return;
    suppressSource = undefined;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  panel.addEventListener('click', onClick, { capture: true });
  panel.addEventListener('pointerdown', (event) => {
    suppressSource = undefined;
    const source = (event.target as HTMLElement).closest<HTMLElement>('.match-draggable');
    if (!source || (source as HTMLButtonElement).disabled || event.button !== 0 || working) return;
    const payload = controls.get(source)?.drag;
    if (!payload) return;
    drag = {
      source,
      payload,
      pointer: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
    };
    source.setPointerCapture(event.pointerId);
  });
  panel.addEventListener('pointermove', (event) => {
    if (event.pointerId !== drag?.pointer) return;
    if (!drag.ghost && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) > 7) {
      const { width, height } = drag.source.getBoundingClientRect();
      const ghost = drag.source.cloneNode(true) as HTMLElement;
      ghost.classList.add('match-drag-ghost');
      ghost.setAttribute('aria-hidden', 'true');
      ghost.style.width = `${String(width)}px`;
      ghost.style.height = `${String(height)}px`;
      document.body.append(ghost);
      drag.ghost = ghost;
      drag.source.classList.add('match-drag-source');
      highlight(drag.payload);
    }
    if (drag.ghost) {
      drag.ghost.style.left = `${String(event.clientX)}px`;
      drag.ghost.style.top = `${String(event.clientY)}px`;
      const over = dropAt(event, drag.source, drag.payload);
      if (over !== drag.over) {
        drag.over?.classList.remove('match-drop-over');
        drag.over = over;
        over?.classList.add('match-drop-over');
      }
    }
  });
  function clearPending() {
    clearTimeout(clickTimer);
    clickTimer = undefined;
    pendingView = undefined;
  }

  function flush() {
    if (!pendingView) return;
    const next = pendingView;
    clearPending();
    ownRedraw(() => {
      update(next);
    });
  }

  // Runs a redraw that no `update` call is waiting on. A throw is logged and the latest view is drawn again after
  // REDRAW_RETRY_MS, at most REDRAW_RETRIES times; a newer draw or `destroy` cancels the retry.
  function ownRedraw(run: () => void, retries = REDRAW_RETRIES) {
    clearTimeout(retryTimer);
    try {
      run();
    } catch (error) {
      lastContent = undefined;
      console.error(error);
      const args = lastUpdate;
      if (retries > 0 && args)
        retryTimer = setTimeout(() => {
          ownRedraw(() => {
            update(...args);
          }, retries - 1);
        }, REDRAW_RETRY_MS);
    }
  }

  panel.addEventListener('pointerup', (event) => {
    if (event.pointerId !== drag?.pointer) return;
    const { payload, ghost, source } = drag;
    if (!ghost) {
      drag = undefined;
      if (event.pointerType === 'touch') {
        // Complete a tap on a captured pointer even when the browser omits its click.
        const model = controls.get(source);
        if (model) activate(source, model);
        suppressSource = source;
      }
      // Replacing the button here loses the native click or its touch suppression.
      // The next task also runs when the browser omits the click.
      if (pendingView) clickTimer ??= setTimeout(flush, 0);
      return;
    }
    const destination = dropAt(event, source, payload);
    if (destination) {
      const model = controls.get(destination);
      land();
      launch = { key: source.dataset.matchKey, ghost };
      drag.ghost = undefined;
      release();
      void send(destination, { ...payload, ...model?.drop }).finally(land);
    } else release();
    flush();
    // The pointer sequence has already performed the action.
    suppressSource = source;
  });
  panel.addEventListener('pointercancel', () => {
    release();
    flush();
  });
  panel.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      release();
      flush();
    }
  });

  function showCube(cube: unknown, serverTime: number | undefined) {
    const key = cube ? JSON.stringify(cube) : undefined;
    if (key === cubeShown) return;
    // Without a cube renderer the stage stays hidden and the surfaces draw as before.
    cubeStage.hidden = !cube || !host.createCube;
    if (!cube || !host.createCube) {
      cubeBoard?.clear();
      cubeShown = key;
      cubeFailures = 0;
      return;
    }
    if (!cubeBoard) {
      // A canvas left by a failed first try is reused, not stacked.
      let canvas = cubeStage.querySelector('canvas');
      if (!canvas) {
        canvas = element('canvas');
        canvas.setAttribute('role', 'img');
        canvas.setAttribute('aria-label', '일정한 속도로 회전하는 3D 큐브 더미');
        cubeStage.append(canvas);
      }
      cubeBoard = host.createCube(canvas);
    }
    const { board, startedAt } = cube as { board: unknown; startedAt: number };
    cubeBoard.set(board, (serverTime ?? startedAt) - startedAt);
    // Marked only once it is set, so a throw above leaves the next `update` to set it again.
    cubeShown = key;
    cubeFailures = 0;
  }

  function update(view: View, self?: string, serverTime?: number) {
    lastUpdate = [view, self, serverTime];
    try {
      showCube(view.cube, serverTime);
    } catch (error) {
      // A cube that keeps failing must not keep the table from being drawn without it.
      if (++cubeFailures < 2) throw error;
      console.error(error);
    }
    const content = JSON.stringify(view);
    if (content === lastContent) {
      clearPending();
      clearTimeout(retryTimer);
      return;
    }
    try {
      redraw(view, content);
      if (lastContent === content) clearTimeout(retryTimer);
    } catch (error) {
      // A draw that threw must not make the next, identical view look already drawn.
      lastContent = undefined;
      panel.classList.remove('match-measuring');
      throw error;
    }
  }

  function redraw(view: View, content: string) {
    const oldEntry = dock.querySelector('input');
    const focused = panel.contains(document.activeElement)
      ? (document.activeElement as HTMLElement)
      : null;
    const focusKey = focused?.dataset.matchKey;
    const matchTurn = view.turn === current?.turn;
    const sameEntry = matchTurn && JSON.stringify(view.entry) === JSON.stringify(current?.entry);
    const oldHolding = matchTurn ? holding : undefined;
    if ((drag || clickTimer !== undefined) && matchTurn) {
      pendingView = view;
      return;
    }
    clearPending();
    release();
    const previousControls = controls;
    controls = new WeakMap();
    drawn = new Map();
    keyed = new Map();
    if (current && current.title !== view.title) animate(heading, 'fx-swap');
    lastContent = content;
    const previous = current;
    current = view;
    panel.dataset.matchLayout = token(view.layout);
    heading.textContent = view.title;
    help.textContent = words(view.help) ?? '';
    help.hidden = !help.textContent;
    measureHelp();
    const tableNodes: HTMLElement[] = [];
    const dockNodes: HTMLElement[] = [];
    const infoNodes: HTMLElement[] = [];
    const racks: HTMLElement[] = [];
    const groups = (view.groups ?? []) as Surface[];
    const loneNumber =
      view.layout === 'lone-number' ? (view.table as LoneNumberTable | undefined) : undefined;
    if (loneNumber) {
      const step = loneNumberHeading(view.phase, groups);
      if (step) heading.textContent = step;
      tableNodes.push(loneNumberBoard(loneNumber, view.phase));
      if (loneNumber.me) dockNodes.push(loneNumberDock(loneNumber.me, groups, control));
    }
    const hiLo = view.layout === 'hi-lo' ? (view.table as HiLoTable | undefined) : undefined;
    turn.hidden = !hiLo;
    // A seated viewer's table keeps the room of the equation step from the first deal (match.css).
    panel.toggleAttribute('data-playing', Boolean(hiLo?.me));
    if (hiLo) {
      const model = hiLo;
      const phase = view.phase;
      heading.textContent =
        phase === 'bet'
          ? '베팅 ' + String(model.betting)
          : phase === 'discard'
            ? '카드 버리기'
            : phase === 'equation'
              ? '식 만들기'
              : phase === 'reveal'
                ? '공개'
                : '하나와 스물 결과';
      tableNodes.push(hiLoBoard(model, phase, openSheet));
      turn.replaceChildren(...hiLoTurn(model, phase));
      const me = model.me;
      if (phase === 'equation' && me && !me.submitted) {
        if (hiLoDraft?.round !== model.round || hiLoDraft.seat !== me.index) {
          hiLoDraft = {
            round: model.round,
            seat: me.index,
            marker: null,
            side: 'high',
            orders: { high: [], low: [] },
          };
        }
        dockNodes.push(
          hiLoBuilder(
            hiLoDraft,
            me.hand,
            (trigger, action) => {
              void send(trigger, action);
            },
            (key, node) => keyed.set(key, node),
          ),
        );
      } else hiLoDraft = undefined;
    }
    // A surface is the same one as before when it kept its label, the name its label starts with, or its place
    // among those that were renamed.
    const spare = [...surfaceIds];
    const surfaceList: SurfaceEntry[] = [
      ...((view.boards ?? []) as Surface[]).map((model) => ({
        kind: 'board' as const,
        model,
        label: '',
      })),
      ...(loneNumber ? [] : groups).map((model) => ({
        kind: 'group' as const,
        model,
        label: '',
      })),
    ];
    for (const entry of surfaceList)
      entry.label = [entry.model.label, entry.model.style].find(Boolean) ?? '';
    for (const same of [
      (a: string, b: string) => a === b,
      (a: string, b: string) => stem(a) === stem(b),
    ]) {
      for (const entry of surfaceList) {
        const index = entry.id
          ? -1
          : spare.findIndex((old) => old.kind === entry.kind && same(old.label, entry.label));
        if (index >= 0) entry.id = spare.splice(index, 1)[0]?.id;
      }
    }
    const scrolls = new Map(
      [...dock.querySelectorAll<HTMLElement>('[data-rack]')].map((node) => [
        node.dataset.rack,
        node.scrollTop,
      ]),
    );
    for (const kind of ['board', 'group'] as const) {
      const renamed = surfaceList.filter((entry) => entry.kind === kind && !entry.id);
      const left = spare.filter((entry) => entry.kind === kind);
      for (const [index, entry] of renamed.entries()) {
        entry.fresh = left.length !== renamed.length;
        entry.id = entry.fresh ? `${kind}${String((serial += 1))}` : left[index]?.id;
      }
    }
    const first = !surfaceIds.length;
    const previousSurfaces = new Map(surfaceIds.map((surface) => [surface.id, surface]));
    function retainTableSection(surface: SurfaceEntry) {
      if (view.layout !== 'janggi' || !onJanggiTable(surface.model.style)) return false;
      const before = previousSurfaces.get(surface.id);
      if (!before?.section || JSON.stringify(before.model) !== JSON.stringify(surface.model))
        return false;
      surface.section = before.section;
      for (const node of surface.section.querySelectorAll<HTMLElement>('[data-match-key]')) {
        const key = node.dataset.matchKey ?? '';
        const signature = signatures.get(key);
        keyed.set(key, node);
        if (signature) drawn.set(key, signature);
        const model = previousControls.get(node);
        if (model) controls.set(node, model);
      }
      tableNodes.push(surface.section);
      return true;
    }
    for (const surface of surfaceList.filter((entry) => entry.kind === 'board')) {
      if (retainTableSection(surface)) continue;
      const board = surface.model;
      const cells = board.cells ?? [];
      const columns = columnsOf(board.columns);
      const section = element('section', undefined, 'match-surface');
      surface.section = section;
      section.dataset.matchStyle = token(board.style) || 'table';
      section.style.setProperty('--match-columns', String(columns));
      section.style.setProperty(
        '--match-rows',
        String(Math.max(1, Math.ceil(cells.length / columns))),
      );
      if (board.scene) section.dataset.matchScene = token(board.scene);
      // A board of seats or players that states each one's points is the match score on the table.
      if (cells.some((cell) => matchScoreText.test(cell?.detail ?? '')))
        section.dataset.matchScore = '';
      if (board.label) section.append(element('h3', board.label, 'match-caption'));
      const grid = element('div', undefined, 'match-grid');
      if (board.label) grid.setAttribute('aria-label', board.label);
      grid.style.setProperty('--match-columns', String(columns));
      if (board.compact) grid.classList.add('match-grid-compact');
      grid.append(
        ...cells.map((cell, offset) =>
          control(cell ?? {}, 'cell', offset, `${String(surface.id)}-${String(offset)}`, board),
        ),
      );
      section.append(grid);
      // A rack is where I lay out my own answer: it belongs with my buttons, not on the shared table.
      (informative(board)
        ? infoNodes
        : (board.style ?? '').endsWith('-rack')
          ? racks
          : tableNodes
      ).push(section);
    }
    for (const [index, surface] of surfaceList
      .filter((entry) => entry.kind === 'group')
      .entries()) {
      if (retainTableSection(surface)) continue;
      const group = surface.model;
      const models = group.controls ?? [];
      const row = element('section', undefined, 'match-controls');
      surface.section = row;
      if (group.style) row.dataset.matchStyle = token(group.style);
      if (Number.isInteger(group.columns))
        row.style.setProperty('--match-columns', String(Math.max(1, group.columns ?? 1)));
      if (group.label) row.append(element('h3', group.label, 'match-caption'));
      const list = element('div', undefined, 'match-control-list');
      list.append(
        ...models.map((model, offset) => {
          const button = control(
            model,
            'control',
            offset,
            `${String(surface.id)}-${String(offset)}`,
            group,
          );
          if (group.style === 'hi-lo-discard') {
            const card = hiLo?.me?.hand.find(({ id }) => id === model.action?.card);
            if (card) {
              const face = hiLoCard(card);
              const name = face.getAttribute('aria-label') ?? '';
              button.setAttribute('aria-label', name + ' 버리기');
              face.setAttribute('aria-hidden', 'true');
              button.querySelector('.match-token-label')?.replaceChildren('버리기');
              button.prepend(face);
            }
          }
          return button;
        }),
      );
      row.append(list);
      if (models.some((model) => model.drag)) {
        row.classList.add('match-rack');
        if (models.length > 18) list.dataset.rack = String(index);
        racks.push(row);
      } else dockNodes.push(row);
    }
    if (view.entry) {
      const descriptor = view.entry;
      const form = element('form', undefined, 'match-entry');
      // An entry with a role (Hidden Word's first answer) keeps its words in a span the game's sheet can draw on. Its
      // own word, when it carries one, is cut off the end of the label into a span of its own: the label, which names
      // the field, reads the same whole.
      const role = token(descriptor.role);
      if (role) form.dataset.role = role;
      const multiple = descriptor.fields !== undefined;
      const fields = descriptor.fields ?? [
        {
          field: descriptor.field ?? 'value',
          label: descriptor.label,
          maxLength: descriptor.maxLength,
        },
      ];
      if (multiple) form.dataset.fields = String(fields.length);
      const oldValues = new Map<string, string>();
      if (multiple && sameEntry) {
        for (const input of dock.querySelectorAll<HTMLInputElement>('.match-entry input[name]')) {
          oldValues.set(input.name, input.value);
        }
      }
      const inputs = fields.map((field) => {
        const label = element('label', role ? undefined : field.label);
        if (role) {
          const word = typeof descriptor.word === 'string' ? descriptor.word : '';
          if (word && field.label.endsWith(word)) {
            label.append(
              element('span', field.label.slice(0, -word.length), 'match-entry-caption'),
              element('span', word, 'match-entry-word'),
            );
          } else label.append(element('span', field.label, 'match-entry-caption'));
        }
        const input = element('input');
        input.type = descriptor.type === 'number' ? 'number' : 'text';
        if (input.type === 'number') input.inputMode = 'numeric';
        input.required = true;
        input.autocomplete = 'off';
        input.dataset.matchKey = 'entry';
        const placeholder = descriptor.placeholder;
        if (typeof placeholder === 'string' && placeholder) input.placeholder = placeholder;
        if (Number.isFinite(descriptor.min)) input.min = String(descriptor.min);
        if (Number.isFinite(descriptor.max)) input.max = String(descriptor.max);
        if (Number.isInteger(field.maxLength) && input.type === 'text')
          input.maxLength = field.maxLength ?? 0;
        if (multiple) {
          input.name = field.field;
          input.dataset.matchKey = 'entry:' + field.field;
          keyed.set(input.dataset.matchKey, input);
          input.value = oldValues.get(field.field) ?? '';
        } else {
          const value = descriptor.value;
          input.value =
            sameEntry && oldEntry
              ? oldEntry.value
              : typeof value === 'string' || typeof value === 'number'
                ? String(value)
                : '';
        }
        label.append(input);
        form.append(label);
        return { input, field: field.field };
      });
      const submit = element('button', descriptor.submitLabel, 'frame primary');
      submit.type = 'submit';
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        const blank = inputs.find(
          ({ input }) => input.type === 'text' && !input.value.trim(),
        )?.input;
        if (blank) {
          blank.value = '';
          blank.reportValidity();
          return;
        }
        const values = Object.fromEntries(
          inputs.map(({ input, field }) => [
            field,
            input.type === 'number' ? input.valueAsNumber : input.value.trim(),
          ]),
        );
        void send(submit, { ...descriptor.action, ...values });
      });
      form.append(submit);
      if (multiple) dockNodes.unshift(form);
      else dockNodes.push(form);
    }
    const results = view.results as unknown[] | undefined;
    if (Array.isArray(results) && results.length) {
      const list = element('ul', undefined, 'match-results');
      list.append(
        ...results.map((value) => {
          if (value && typeof value === 'object') {
            const line = value as { label?: string; detail?: string; text?: string };
            return element('li', [line.label, line.detail, line.text].filter(Boolean).join(' · '));
          }
          return element(
            'li',
            typeof value === 'number' || typeof value === 'string' ? value : JSON.stringify(value),
          );
        }),
      );
      infoNodes.push(list);
    }
    // Where the pieces that moved stood, measured while the last drawing is still on screen.
    const moves = relocated(signatures, drawn);
    // Pieces of a surface that was cleared away went with it.
    const standing = new Set(surfaceList.map((entry) => entry.id));
    for (const [key, old] of moves)
      if (!standing.has(old.slice(0, old.lastIndexOf('-')))) moves.delete(key);
    const from = new Map(
      [...moves].map(([key, old]) => [
        key,
        (launch?.key === old ? launch.ghost : shown.get(old))?.getBoundingClientRect(),
      ]),
    );
    const vacated = new Set(moves.values());
    if (launch?.key !== undefined && vacated.has(launch.key)) land();
    const kept = new Set(
      [surfaces, dock, info, stash].flatMap((zone) =>
        Array.from(
          zone.querySelectorAll('.match-entry, .match-results'),
          (node) => node.classList[0],
        ),
      ),
    );
    // Standings and records leave the table only when something else needs it.
    const bare = !tableNodes.length && cubeStage.hidden;
    const tabled = bare && (!wide.matches || (!racks.length && !dockNodes.length)) ? infoNodes : [];
    layout = {
      janggi: view.layout === 'janggi',
      hit: view.layout === 'hit',
      tableNodes,
      tabled,
      racks,
      dockNodes,
    };
    info.replaceChildren(...(tabled.length ? [] : infoNodes));
    // Every seated piece that is not a form: what it is called on its chip and how soon it may be put away.
    const named = new Map(surfaceList.map((entry) => [entry.section, entry]));
    const tableSet = new Set(
      layout.janggi
        ? [...tableNodes, ...dockNodes].filter((node) => onJanggiTable(node.dataset.matchStyle))
        : [...tableNodes, ...tabled],
    );
    const anchor = layout.janggi
      ? [...tableSet].find((node) => node.dataset.matchStyle === 'janggi-board')
      : [...tableSet][0];
    pieces = [...tableNodes, ...tabled, ...racks, ...dockNodes]
      .filter((node) => !node.matches('.match-entry'))
      .map((node, order) => {
        const entry = named.get(node);
        const caption = entry?.model.label ?? '';
        const label = stem(caption).trim();
        const record = node.matches('.match-results');
        const roster =
          record || (node.dataset.matchStyle ?? '').endsWith('-seats') || recordName.test(label);
        // A board the match marks `keep` is never put away.
        return {
          node,
          order,
          id: entry?.id ?? 'results',
          keepVisible:
            entry?.model.keep === true ||
            node.matches('.hi-lo-board, .hi-lo-builder, .lone-number-board, .lone-number-dock'),
          name:
            label ||
            (record ? '결과' : roster ? '참가자' : entry?.kind === 'board' ? '판' : '더 보기'),
          weight: roster ? 0 : !tableSet.has(node) ? 1 : node === anchor ? 3 : 2,
        };
      });
    fit();
    seatWatch.disconnect();
    if (layout.hit)
      for (const grid of table.querySelectorAll('[data-match-style="hit-table"] > .match-grid'))
        seatWatch.observe(grid);
    showTurnSeat();
    const nodes = [...tableNodes, ...dockNodes, ...infoNodes];
    // A new surface settles in as a whole. On one that stays, only the pieces that changed move.
    let stirred = 0;
    for (const { id, fresh, section } of surfaceList) {
      if (!section || section === previousSurfaces.get(id)?.section) continue;
      const keys = [...drawn.keys()].filter((key) => key.startsWith(`${String(id)}-`));
      const changed = keys.filter((key) => signatures.get(key)?.sign !== drawn.get(key)?.sign);
      const turned = (key: string) =>
        signatures.has(key) &&
        (signatures.get(key)?.tone === 'card-back') !== (drawn.get(key)?.tone === 'card-back');
      const loose = changed.filter((key) => !moves.has(key) && !turned(key));
      if (first || fresh || (keys.length > 3 && loose.length > keys.length * 0.6)) {
        section.classList.add('match-enter');
        continue;
      }
      stirred += changed.length;
      for (const key of changed) {
        const node = keyed.get(key);
        if (!node) continue;
        const old = signatures.get(key);
        if (glide(node, section, from.get(key)) || (vacated.has(key) && !drawn.get(key)?.face))
          continue;
        node.classList.add(!old ? 'match-arrive' : turned(key) ? 'match-flipped' : 'match-changed');
      }
    }
    for (const node of nodes) {
      if (node.matches('.match-entry, .match-results') && !kept.has(node.classList[0]))
        node.classList.add('match-enter');
    }
    if (stirred && stirred <= 8) sound('place');
    matchCues[gameId]?.(previous, view, panel);
    signatures = drawn;
    shown = keyed;
    surfaceIds = surfaceList.map(({ kind, label, id, model, section }) => ({
      kind,
      label,
      id,
      model,
      section,
    }));
    for (const list of dock.querySelectorAll<HTMLElement>('[data-rack]'))
      list.scrollTop = scrolls.get(list.dataset.rack) ?? 0;
    if (oldHolding) {
      const next = keyed.get(oldHolding.node.dataset.matchKey ?? '');
      if (
        next &&
        !(next as HTMLButtonElement).disabled &&
        JSON.stringify(controls.get(next)?.drag) === JSON.stringify(oldHolding.payload)
      ) {
        holding = { node: next, payload: oldHolding.payload };
        next.setAttribute('aria-pressed', 'true');
        highlight(holding.payload);
      }
    }
    if (focusKey)
      (focusKey === 'entry' ? dock.querySelector('input') : keyed.get(focusKey))?.focus({
        preventScroll: true,
      });
  }

  // Slides a piece in from where it stood, over whatever lies between. A surface that scrolls keeps its pieces inside.
  function glide(node: HTMLElement, section: HTMLElement, from: DOMRect | undefined) {
    if (
      !from?.width ||
      !node.offsetParent ||
      node.closest('[data-rack]') ||
      section.scrollWidth > section.clientWidth + 1 ||
      section.scrollHeight > section.clientHeight + 1
    )
      return false;
    const slide = arrive(node, from, { duration: 340 });
    if (!slide) return false;
    section.classList.add('match-lifted');
    node.classList.add('match-moving');
    const settle = () => {
      node.classList.remove('match-moving');
      if (!section.querySelector('.match-moving')) section.classList.remove('match-lifted');
    };
    void slide.finished.then(settle, settle);
    return true;
  }

  return {
    update,
    destroy() {
      clearPending();
      clearTimeout(retryTimer);
      release();
      land();
      cubeBoard?.dispose();
      helpWatch.disconnect();
      roomWatch.disconnect();
      seatWatch.disconnect();
      wide.removeEventListener('change', redeal);
      closeSheet(shelf);
      for (const holder of holders.values()) closeSheet(holder);
      info.remove();
      target.replaceChildren();
    },
  };
}
