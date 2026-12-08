// Card Janggi and Color Link reference players (GAMES-20): scripted one-on-one players that stand in for an average
// player who has learned the rules. Each decides only from the view of its own seat and acts only with the moves that
// view offers. It imports nothing from the engines and shares no code with the bots. The rival's sealed card program
// is never shown to it: it reads only the face-up cards. Timing does not change either game's outcome while a seat
// acts inside its clock, so both act as soon as their view lets them.
// Ported from games/calibration/reference-arena-duels.mjs.
//
// Rules, fixed before the first baseline run and not changed to reach a target:
//
// Card Janggi. It finds its own seat by its name on the seat tags (`janggi-seats`) and its colour by that tag's tone.
// - Cards: the hand shows each card's name and diagram; the diagram cells decode to the card's offsets (cell =
//   (dy + 2) × 5 + dx + 2). A card with two-step diagonal offsets cannot jump over a piece on the first step (the help).
// - Moves: the board's drop targets (`dropFrom`) are the legal moves; with none it presses the pass control.
// - A move scores 100 if it captures the rival's big piece or brings its own big piece onto the rival camp. Otherwise a
//   capture adds 10, each row gained toward the rival side adds 1, and a landing square the rival can reach scores −6
//   for a small piece, −60 for the big piece; −60 also when its big piece can be reached after the move. "Reach" uses the
//   rival's face-up card when one is shown, else any of the eight neighbouring squares of a rival piece.
// - Moving: it plays its highest-scoring legal move, ties in a seeded order. When the rival is late and it moves the
//   rival's piece (`force`), it plays the move that scores lowest for the rival.
// - Programming (the first program and each reorder): it scores every legal order of its available cards for the
//   slot count shown by playing its own moves one by one on the shown board, the rival's pieces standing still and
//   captured pieces removed, each step choosing its best move as above with the rival's cards unknown. An order's worth
//   is the sum of its steps' scores, step k weighted 0.85^k. It takes the best order, ties in a seeded order. With chance
//   15% a program is a random legal order instead. It places the cards one by one from the first slot, then seals.
//
// Color Link. Pieces are the board's upper-case letters; a colour's index comes from its placement or trace control.
// - Its search: a depth-first search for non-crossing paths for every colour on the shown board. A pair needs a path of
//   the selected step's minimum number of cells from end to end. A lone piece needs exactly that length ending on an empty cell. Paths never
//   step on another piece or path. Colours go longest gap first. For each colour, path lengths are tried from the
//   shortest legal one up to four cells longer; a step toward the goal is tried first. After each colour's path a
//   breadth-first check makes sure every remaining colour's ends can still meet through free cells. The search stops
//   after 30000 visited nodes; finding nothing by then counts as no solution.
// - Declaring: at the start of a turn where it may declare, it runs the search on the shown board and declares the
//   arrangement impossible only when the search finds no solution. With no colour or empty cell left it declares.
// - Placing (one piece on the first turn, then two of different colours): from the solution it found it either closes a
//   lone colour, putting the partner on the end of that colour's path, or starts a new colour at the start of a
//   free path of the minimum length (breadth-first walk) through cells the solution does not use. It picks among these options in a
//   seeded order, so its own paths stay shortest and still free. With chance 15% a turn's placements are random legal
//   ones instead. When no option is left it tries up to 12 seeded random placements and keeps the first its search
//   (same budget) still solves, else it places randomly.
// - Proving: it traces the paths of the solution it kept for its last placement, or searches again with a budget of
//   200000 nodes; a lone colour's path ends with the partner placed there. With no solution it concedes.
// - Choosing who places first after losing a round: a seeded coin flip.

import { DEFAULT_GAME_LEVEL, levelValues } from '../src/levels.ts';
import type { Millis } from '../src/types.ts';
import type { Plan, Reference, ReferenceContext } from './harness.ts';
import { randomSource, type Random } from './random.ts';

const RANDOM_SHARE = 0.15;
const chance = (random: Random, probability: number): boolean =>
  random.int(1, 10000) <= Math.round(probability * 10000);
const required = <T>(value: T | null | undefined, what: string): T => {
  if (value === null || value === undefined) throw new Error(`missing ${what}`);
  return value;
};

type Move = Record<string, unknown> & { type?: string };
interface Control {
  label?: string;
  tone?: string;
  diagram?: number[];
  disabled?: boolean;
  appearance?: string;
  action?: Move & { card?: number };
  drag?: { color?: unknown };
}
interface Cell {
  text?: string;
  tone?: string;
  home?: string;
  dropFrom?: number[];
}
interface Group {
  style?: string;
  label?: string;
  columns?: number;
  controls?: Control[];
}
interface DuelView {
  boards?: { cells: Cell[] }[];
  groups?: Group[];
}
const controlsOf = (view: DuelView): Control[] =>
  (view.groups ?? []).flatMap((entry) => entry.controls ?? []);
const groupOf = (view: DuelView, style: string): Group | undefined =>
  (view.groups ?? []).find((entry) => entry.style === style);

// ---------------------------------------------------------------- Card Janggi

const WIDTH = 5;
const HEIGHT = 6;
type Offset = readonly [number, number];
const offsetsOf = (diagram: readonly number[]): Offset[] =>
  diagram.map((cell): Offset => [(cell % 5) - 2, Math.floor(cell / 5) - 2]);
const NEIGHBOURS: readonly Offset[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [-1, 1],
  [1, -1],
  [-1, -1],
];
const cellAt = (x: number, y: number): number =>
  x < 0 || x >= WIDTH || y < 0 || y >= HEIGHT ? -1 : y * WIDTH + x;

interface Pawn {
  cell: number;
  tone: string;
  royal: boolean;
}
interface JanggiState {
  own: string;
  pieces: Pawn[];
  camps: { cell: number; tone: string }[];
  forward: Record<string, number>;
  rivalOffsets: Offset[] | null;
}
interface Step {
  from: number;
  to: number;
}

const slides = (offsets: readonly Offset[]): boolean =>
  offsets.some(([dx, dy]) => Math.abs(dx) === 2 && Math.abs(dy) === 2);

function reachOf(pieces: readonly Pawn[], owner: string, offsets: readonly Offset[]): Set<number> {
  const reach = new Set<number>();
  const slide = slides(offsets);
  for (const piece of pieces.filter((entry) => entry.tone === owner)) {
    const x = piece.cell % WIDTH;
    const y = Math.floor(piece.cell / WIDTH);
    for (const [dx, dy] of offsets) {
      const to = cellAt(x + dx, y + dy);
      if (to < 0 || pieces.some((entry) => entry.cell === to && entry.tone === owner)) continue;
      if (
        slide &&
        Math.abs(dx) === 2 &&
        Math.abs(dy) === 2 &&
        pieces.some((entry) => entry.cell === cellAt(x + dx / 2, y + dy / 2))
      )
        continue;
      reach.add(to);
    }
  }
  return reach;
}

// Score of one move for the side `tone` on `pieces`; `threat` is the rival's offsets or null for the eight neighbours.
function scoreMove(
  state: Pick<JanggiState, 'pieces' | 'camps' | 'forward'>,
  tone: string,
  move: Step,
  threat: readonly Offset[] | null,
): { score: number; after: Pawn[] | null } {
  const { pieces, camps, forward } = state;
  const piece = required(
    pieces.find((entry) => entry.cell === move.from),
    'moving piece',
  );
  const taken = pieces.find((entry) => entry.cell === move.to && entry.tone !== tone);
  const rivalCamp = camps.find((entry) => entry.tone !== tone)?.cell;
  if (taken?.royal || (piece.royal && move.to === rivalCamp)) return { score: 100, after: null };
  const after = pieces
    .filter((entry) => entry !== taken)
    .map((entry) => (entry === piece ? { ...entry, cell: move.to } : entry));
  const rival = after.find((entry) => entry.tone !== tone)?.tone;
  const reach = rival ? reachOf(after, rival, threat ?? NEIGHBOURS) : new Set<number>();
  const royal = after.find((entry) => entry.tone === tone && entry.royal);
  let score =
    (taken ? 10 : 0) +
    (Math.floor(move.to / WIDTH) - Math.floor(move.from / WIDTH)) * (forward[tone] ?? 0);
  if (reach.has(move.to)) score -= piece.royal ? 60 : 6;
  if (!piece.royal && royal && reach.has(royal.cell)) score -= 60;
  return { score, after };
}

function readJanggi(view: DuelView, id: string): JanggiState | null {
  const board = view.boards?.[0];
  const seats = groupOf(view, 'janggi-seats')?.controls ?? [];
  const own = seats.find((seat) => seat.label === id)?.tone;
  if (!board || !own) return null;
  const pieces = board.cells.flatMap((cell, index): Pawn[] =>
    cell.tone ? [{ cell: index, tone: cell.tone, royal: cell.text === '王' }] : [],
  );
  const camps = board.cells.flatMap((cell, index) =>
    cell.home ? [{ cell: index, tone: cell.home }] : [],
  );
  // A side moves toward the rival's camp: rows grow for the side whose camp is on the top row.
  const forward = Object.fromEntries(camps.map((camp) => [camp.tone, camp.cell < WIDTH ? 1 : -1]));
  const rivalCard = (groupOf(view, 'janggi-revealed')?.controls ?? []).find(
    (card) => card.label !== id && card.diagram,
  );
  return {
    own,
    pieces,
    camps,
    forward,
    rivalOffsets: rivalCard?.diagram ? offsetsOf(rivalCard.diagram) : null,
  };
}

function movesOf(pieces: readonly Pawn[], tone: string, offsets: readonly Offset[]): Step[] {
  const slide = slides(offsets);
  return pieces
    .filter((piece) => piece.tone === tone)
    .flatMap((piece) =>
      offsets.flatMap(([dx, dy]): Step[] => {
        const x = piece.cell % WIDTH;
        const y = Math.floor(piece.cell / WIDTH);
        const to = cellAt(x + dx, y + dy);
        if (to < 0 || pieces.some((entry) => entry.cell === to && entry.tone === tone)) return [];
        if (
          slide &&
          Math.abs(dx) === 2 &&
          Math.abs(dy) === 2 &&
          pieces.some((entry) => entry.cell === cellAt(x + dx / 2, y + dy / 2))
        )
          return [];
        return [{ from: piece.cell, to }];
      }),
    );
}

function bestMove(
  state: Pick<JanggiState, 'pieces' | 'camps' | 'forward'>,
  tone: string,
  offsets: readonly Offset[],
): { move: Step; score: number; after: Pawn[] | null } | null {
  let best: { move: Step; score: number; after: Pawn[] | null } | null = null;
  for (const move of movesOf(state.pieces, tone, offsets)) {
    const result = scoreMove(state, tone, move, null);
    if (!best || result.score > best.score) best = { move, ...result };
  }
  return best;
}

function permutations<T>(items: readonly T[], length: number): T[][] {
  if (!length) return [[]];
  return items.flatMap((item) =>
    permutations(
      items.filter((other) => other !== item),
      length - 1,
    ).map((rest) => [item, ...rest]),
  );
}

interface HandCard {
  index: number;
  offsets: Offset[];
}

function chooseProgram(
  state: JanggiState,
  hand: readonly Control[],
  slots: number,
  random: Random,
): number[] {
  const cards = hand
    .filter((card) => !card.disabled)
    .map((card): HandCard => ({
      index: required(card.action?.card, 'card index'),
      offsets: offsetsOf(required(card.diagram, 'card diagram')),
    }));
  const orders = random.shuffle(permutations(cards, Math.min(slots, cards.length)));
  if (chance(random, RANDOM_SHARE)) return required(orders[0], 'order').map((card) => card.index);
  let best: { worth: number; order: HandCard[] } | null = null;
  for (const order of orders) {
    let worth = 0;
    let pieces = state.pieces;
    for (const [step, card] of order.entries()) {
      const found = bestMove({ ...state, pieces }, state.own, card.offsets);
      if (!found) continue;
      worth += found.score * 0.85 ** step;
      if (!found.after) break;
      pieces = found.after;
    }
    if (!best || worth > best.worth) best = { worth, order };
  }
  return required(best, 'program').order.map((card) => card.index);
}

export function createJanggiReference(
  _seat: number,
  seed: number,
  context: ReferenceContext,
): Reference {
  const id = context.name;
  const random = randomSource(seed);
  let program: number[] | null = null;
  return {
    plan(raw: unknown, now: Millis): Plan | null {
      const view = raw as DuelView;
      const state = readJanggi(view, id);
      if (!state) return null;
      const hand = groupOf(view, 'janggi-hand');
      if (hand) {
        const queue = required(groupOf(view, 'janggi-queue'), 'card queue');
        const handCards = hand.controls ?? [];
        const columns = required(queue.columns, 'slot count');
        const placed = (queue.controls ?? [])
          .filter((slot) => slot.appearance !== 'janggi-empty')
          .map((slot) => slot.label);
        const name = (index: number | undefined): string | undefined =>
          handCards.find((card) => card.action?.card === index)?.label;
        if (
          !placed.length ||
          !program ||
          placed.some((label, index) => name(program?.[index]) !== label)
        ) {
          if (placed.length) return { at: now, move: { type: 'unpick' } };
          program = chooseProgram(state, handCards, columns, random);
        }
        if (placed.length >= columns) return { at: now, move: { type: 'seal' } };
        return { at: now, move: { type: 'card', card: program[placed.length] } };
      }
      const pass = controlsOf(view).find((control) => control.action?.type === 'pass');
      if (pass) return { at: now, move: pass.action };
      const board = required(view.boards?.[0], 'board');
      const moves = board.cells.flatMap((cell, to) =>
        (cell.dropFrom ?? []).map((from): Step => ({ from, to })),
      );
      const first = moves[0];
      if (!first) return null;
      const mover = required(
        state.pieces.find((piece) => piece.cell === first.from),
        'mover',
      ).tone;
      const ordered = random.shuffle(moves);
      if (mover === state.own) {
        const scored = ordered.map((move) => ({
          move,
          score: scoreMove(state, mover, move, state.rivalOffsets).score,
        }));
        const best = scored.reduce((top, item) => (item.score > top.score ? item : top));
        return { at: now, move: { type: 'move', ...best.move } };
      }
      // Moving a late rival's piece with its face-up card: the move worst for the rival.
      const scored = ordered.map((move) => ({
        move,
        score: scoreMove(state, mover, move, null).score,
      }));
      const worst = scored.reduce((low, item) => (item.score < low.score ? item : low));
      return { at: now, move: { type: 'move', ...worst.move } };
    },
  };
}

// ---------------------------------------------------------------- Color Link

const PLACE_BUDGET = 30000;
const PROOF_BUDGET = 200000;
const SLACK = 4;
const FALLBACK_TRIES = 12;

function linkGrid(size: number, reach: number) {
  const count = size * size;
  const neighbours = Array.from({ length: count }, (_, cell) =>
    [
      cell - size,
      cell + size,
      ...(cell % size ? [cell - 1] : []),
      ...(cell % size < size - 1 ? [cell + 1] : []),
    ].filter((next) => next >= 0 && next < count),
  );
  return {
    count,
    reach,
    near: (cell: number) => required(neighbours[cell], 'cell neighbours'),
    gap: (a: number, b: number) =>
      Math.abs((a % size) - (b % size)) + Math.abs(Math.floor(a / size) - Math.floor(b / size)),
  };
}

type LinkGrid = ReturnType<typeof linkGrid>;

type Ends = Record<string, number[]>;
type Routes = Record<string, number[]>;

// Every colour's ends from the shown board: { label: [cells] }.
function readEnds(board: { cells: Cell[] }): Ends {
  const ends: Ends = {};
  board.cells.forEach((cell, index) => {
    const text = cell.text ?? '';
    if (text !== '' && text === text.toUpperCase()) (ends[text] ??= []).push(index);
  });
  return ends;
}

interface Job {
  label: string;
  start: number;
  goal: number | undefined;
}

// Can every remaining job's ends meet or reach the step's minimum through free cells?
function stillOpen(
  jobs: readonly Job[],
  from: number,
  blocked: Uint8Array,
  grid: LinkGrid,
): boolean {
  for (let index = from; index < jobs.length; index += 1) {
    const { start, goal } = required(jobs[index], 'job');
    const seen = new Set([start]);
    const queue = [start];
    let found = false;
    while (queue.length && !found) {
      const cell = required(queue.shift(), 'cell');
      for (const next of grid.near(cell)) {
        if (next === goal) {
          found = true;
          break;
        }
        if (blocked[next] || seen.has(next)) continue;
        seen.add(next);
        queue.push(next);
      }
      if (goal === undefined && seen.size >= grid.reach) found = true;
    }
    if (!found) return false;
  }
  return true;
}

// The reference's own search for non-crossing paths. Returns { routes } or null.
function searchLinks(ends: Ends, budget: number, grid: LinkGrid): { routes: Routes } | null {
  const { near, gap, reach } = grid;
  const blocked = new Uint8Array(grid.count);
  for (const list of Object.values(ends)) for (const cell of list) blocked[cell] = 1;
  const jobs = Object.entries(ends)
    .map(([label, list]): Job => ({ label, start: required(list[0], 'end'), goal: list[1] }))
    .sort(
      (a, b) =>
        (b.goal === undefined ? 0 : gap(b.start, b.goal)) -
        (a.goal === undefined ? 0 : gap(a.start, a.goal)),
    );
  const routes: Routes = {};
  let nodes = 0;

  function walk(index: number, path: number[], limit: number): boolean {
    if (++nodes > budget) return false;
    const { label, goal } = required(jobs[index], 'job');
    const head = required(path.at(-1), 'head');
    if (goal === undefined && path.length === reach) {
      routes[label] = [...path];
      if (next(index + 1)) return true;
      Reflect.deleteProperty(routes, label);
      return false;
    }
    if (
      goal !== undefined &&
      path.length >= reach - 1 &&
      near(head).includes(goal) &&
      path.length + 1 === limit
    ) {
      routes[label] = [...path, goal];
      if (next(index + 1)) return true;
      Reflect.deleteProperty(routes, label);
      return false;
    }
    if (path.length >= limit - (goal === undefined ? 0 : 1)) return false;
    const options = near(head)
      .filter((cell) => !blocked[cell])
      .sort((a, b) => (goal === undefined ? 0 : gap(a, goal) - gap(b, goal)));
    for (const cell of options) {
      if (goal !== undefined && path.length + 1 + gap(cell, goal) > limit) continue;
      blocked[cell] = 1;
      path.push(cell);
      const done = walk(index, path, limit);
      path.pop();
      blocked[cell] = 0;
      if (done) return true;
      if (nodes > budget) return false;
    }
    return false;
  }

  function next(index: number): boolean {
    if (index === jobs.length) return true;
    if (!stillOpen(jobs, index, blocked, grid)) return false;
    const { start, goal } = required(jobs[index], 'job');
    const shortest = goal === undefined ? reach : Math.max(reach, gap(start, goal) + 1);
    const longest = goal === undefined ? reach : shortest + SLACK;
    for (let limit = shortest; limit <= longest; limit += 1) {
      if (walk(index, [start], limit)) return true;
      if (nodes > budget) return false;
    }
    return false;
  }

  return next(0) ? { routes } : null;
}

// A free path of the step's minimum length, searched breadth-first from a seeded start.
function freePath(busy: ReadonlySet<number>, random: Random, grid: LinkGrid): number[] | null {
  const starts = Array.from({ length: grid.count }, (_, cell) => cell).filter(
    (cell) => !busy.has(cell),
  );
  for (const start of random.shuffle(starts)) {
    const queue: number[][] = [[start]];
    while (queue.length) {
      const path = required(queue.shift(), 'path');
      if (path.length === grid.reach) return path;
      for (const cell of grid.near(required(path.at(-1), 'head'))) {
        if (!busy.has(cell) && !path.includes(cell)) queue.push([...path, cell]);
      }
      if (queue.length > 400) break;
    }
  }
  return null;
}

interface Placement {
  color: unknown;
  cell: number;
  label: string;
}
interface LinkTurn {
  declare?: Move;
  moves: Placement[];
  routes?: Routes;
}

function linkTurn(view: DuelView, ends: Ends, random: Random, grid: LinkGrid): LinkTurn {
  const place = required(
    (view.groups ?? []).find((entry) => entry.label?.startsWith('색 말 놓기')),
    'placement group',
  );
  const needed = Number(/\/(\d+)$/.exec(place.label ?? '')?.[1]);
  const placeControls = place.controls ?? [];
  const colours = placeControls.filter((control) => control.drag && !control.disabled);
  const empty = required(view.boards?.[0], 'board').cells.flatMap((cell, index) =>
    cell.text ? [] : [index],
  );
  const declare = placeControls.find((control) => control.action?.type === 'challenge');
  const solution = searchLinks(ends, PLACE_BUDGET, grid);
  if (declare && (!solution || !colours.length || !empty.length)) {
    return { declare: required(declare.action, 'challenge'), moves: [] };
  }
  const randomTurn = (): Placement[] => {
    const spots = random.shuffle(empty);
    return random
      .shuffle(colours)
      .slice(0, needed)
      .map((control, index) => ({
        color: control.drag?.color,
        cell: required(spots[index], 'empty cell'),
        label: required(control.label, 'label'),
      }));
  };
  if (!solution || chance(random, RANDOM_SHARE)) return { moves: randomTurn() };
  const routes: Routes = { ...solution.routes };
  const busy = new Set([...Object.values(ends).flat(), ...Object.values(routes).flat()]);
  const moves: Placement[] = [];
  const options = random.shuffle(colours);
  for (const control of options) {
    if (moves.length >= needed) break;
    const label = required(control.label, 'label');
    const own = ends[label] ?? [];
    const route = routes[label];
    if (own.length === 1 && route) {
      moves.push({ color: control.drag?.color, cell: required(route.at(-1), 'route end'), label });
      continue;
    }
    if (!own.length) {
      const path = freePath(busy, random, grid);
      if (!path) continue;
      for (const cell of path) busy.add(cell);
      routes[label] = path;
      moves.push({ color: control.drag?.color, cell: required(path[0], 'path start'), label });
    }
  }
  if (moves.length < needed) {
    // No option left in the found solution: seeded random placements its search still solves, else a random one.
    for (let attempt = 0; attempt < FALLBACK_TRIES; attempt += 1) {
      const trial = randomTurn();
      const next: Ends = Object.fromEntries(
        Object.entries(ends).map(([key, list]) => [key, [...list]]),
      );
      for (const move of trial) (next[move.label] ??= []).push(move.cell);
      const found = searchLinks(next, PLACE_BUDGET, grid);
      if (found) return { moves: trial, routes: found.routes };
    }
    return { moves: randomTurn() };
  }
  // The new colour keeps its path until its partner is placed during the proof.
  return { moves, routes };
}

// The kept placement routes when they cover every colour on the shown board with its ends, else a fresh search.
function proofRoutes(ends: Ends, kept: { routes: Routes } | null, grid: LinkGrid): Routes | null {
  const covered =
    kept &&
    Object.entries(ends).every(([label, list]) => {
      const route = kept.routes[label];
      return route && list.every((cell) => route.includes(cell));
    });
  if (kept && covered) return kept.routes;
  return searchLinks(ends, PROOF_BUDGET, grid)?.routes ?? null;
}

const PROOF_ACTIONS = ['trace-color', 'trace', 'end-trace', 'concede'];

export function createLinkReference(
  _seat: number,
  seed: number,
  context?: ReferenceContext,
): Reference {
  const random = randomSource(seed);
  const rules = levelValues('color-path', context?.step ?? DEFAULT_GAME_LEVEL);
  const grid = linkGrid(Number(rules.size), Number(rules.reach));
  let turn: LinkTurn | null = null;
  // Routes of the board as it stood after this seat's last placement, and the routes of a proof under way.
  let kept: { routes: Routes } | null = null;
  let proving: Routes | null = null;
  return {
    plan(raw: unknown, now: Millis): Plan | null {
      const view = raw as DuelView;
      const board = view.boards?.[0];
      if (!board) return null;
      const all = controlsOf(view);
      const lead = all.filter((control) => control.action?.type === 'lead');
      if (lead.length) return { at: now, move: required(lead[random.int(0, 1)], 'lead').action };
      const ends = readEnds(board);
      const place = (view.groups ?? []).find((entry) => entry.label?.startsWith('색 말 놓기'));
      if (place) {
        proving = null;
        const used = Number(/· (\d+)\//.exec(place.label ?? '')?.[1]);
        if (!used || !turn) {
          turn = linkTurn(view, ends, random, grid);
          if (turn.declare) {
            const { declare } = turn;
            turn = null;
            return { at: now, move: declare };
          }
          kept = turn.routes ? { routes: turn.routes } : null;
        }
        const move = turn.moves[used];
        if (!move) return null;
        if (used + 1 >= turn.moves.length) turn = null;
        return { at: now, move: { type: 'place', color: move.color, cell: move.cell } };
      }
      const proof = all.filter((control) => PROOF_ACTIONS.includes(control.action?.type ?? ''));
      if (!proof.length) {
        proving = null;
        return null;
      }
      turn = null;
      proving ??= proofRoutes(ends, kept, grid);
      if (!proving) return { at: now, move: { type: 'concede' } };
      const route = (view.groups ?? []).find((entry) => entry.label?.startsWith('경로 · '));
      if (route) {
        const [, label, length] = /경로 · (\S+) (\d+)칸/.exec(route.label ?? '') ?? [];
        const path = proving[label ?? ''];
        if (!path) return { at: now, move: { type: 'concede' } };
        if (Number(length) >= path.length) return { at: now, move: { type: 'end-trace' } };
        return { at: now, move: { type: 'trace', cell: path[Number(length)] } };
      }
      const pick = all.find(
        (control) =>
          control.action?.type === 'trace-color' && proving?.[control.label ?? ''] !== undefined,
      );
      return { at: now, move: pick ? pick.action : { type: 'concede' } };
    },
  };
}
