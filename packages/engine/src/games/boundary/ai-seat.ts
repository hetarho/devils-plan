// The Wall Go AI seat (ADMIN-3, ADMIN-8): the options an AI seat may choose, the `expert` bot's actions for it and the
// question it is asked, all pure over the game state.

import { cloneState } from '../shared/match.ts';
import { required } from '../shared/required.ts';
import {
  actor,
  borders,
  choices,
  edge,
  isClassic,
  playing,
  playingIds,
  setupKinds,
  SIZE,
  territoryNow,
  TOTAL,
  type Kind,
  type Move,
  type WallAction,
  type WallSeat,
  type WallState,
} from './board.ts';
import { automated, influence, placementValue } from './bot.ts';
import { play } from './rules.ts';
import { searchRoots } from './search.ts';

/** The room seat (the number `act` takes) whose AI turn is open, else null (ADMIN-3). */
export function aiActor(game: WallState): number | null {
  if (game.phase === 'finished') return null;
  const seat = actor(game);
  return seat.ai && playing(game, seat) ? Number(seat.id.slice(1)) : null;
}

export interface AiOption {
  id: string;
  text: string;
  actions: WallAction[];
}

const COLUMNS = 'abcdefg';
const cellName = (cell: number): string =>
  `${COLUMNS[cell % SIZE] ?? '?'}${String(Math.floor(cell / SIZE) + 1)}`;
const sideName = (from: number, to: number): string =>
  ({ [-SIZE]: 'north', [SIZE]: 'south', 1: 'east', [-1]: 'west' })[to - from] ?? 'side';
const kindName = (kind: Kind): string => (kind === 'circle' ? 'round' : 'square');

/**
 * Every option the AI seat in turn may choose, each as the actions to apply in order through `act`: a placement is
 * one action, a turn is a move and the wall its destination allows, breaks included. Ids are indexes in this list.
 */
export function aiOptions(game: WallState): AiOption[] {
  if (aiActor(game) === null) return [];
  const seat = actor(game);
  const list: Omit<AiOption, 'id'>[] = [];
  if (game.phase === 'setup') {
    const kinds = setupKinds(game);
    for (let cell = 0; cell < TOTAL; cell += 1) {
      if (game.pieces.some((piece) => piece.cell === cell)) continue;
      for (const kind of kinds) {
        list.push({
          text: `place ${kindName(kind)} pawn at ${cellName(cell)}`,
          actions: [{ action: 'setup', kind, cell }],
        });
      }
    }
  } else if (game.phase === 'move') {
    for (const move of choices(game, seat, new Set(game.walls), game.pieces)) {
      const base = new Set(game.walls);
      if (move.break) base.delete(move.break);
      const [a, b] = move.break ? move.break.split(':').map(Number) : [];
      const breaking = move.break ? `, break wall ${cellName(a ?? 0)}|${cellName(b ?? 0)}` : '';
      for (const side of borders(base, move.to)) {
        list.push({
          text: `${move.from === move.to ? `stay at ${cellName(move.from)}` : `move ${cellName(move.from)}→${cellName(move.to)}`}${breaking}, wall ${cellName(move.to)} ${sideName(side.from, side.to)}`,
          actions: [
            { action: 'move', ...move },
            { action: 'wall', edge: side.edge },
          ],
        });
      }
    }
  } else {
    for (const side of borders(new Set(game.walls), required(game.moved, 'moved pawn'))) {
      list.push({
        text: `wall ${cellName(side.from)} ${sideName(side.from, side.to)}`,
        actions: [{ action: 'wall', edge: side.edge }],
      });
    }
  }
  return list.map((option, id) => ({ id: String(id), ...option }));
}

/** The expert bot's actions for the seat in turn, read on a copy so the state and its RNG stay as they were. */
export function builtInActions(game: WallState): WallAction[] {
  if (game.phase === 'finished') return [];
  const copy = cloneState(game);
  const seat = actor(copy);
  seat.ai = true;
  const first = automated(copy, seat);
  if (first === null) return [];
  return first.action === 'move' ? [first, { action: 'wall', edge: copy.plan }] : [first];
}

/** What an AI seat is asked on its turn: the board as text with its counts, and the `expert` bot's best options. */
export interface AiQuestion {
  context: string;
  options: AiOption[];
}

const SHORTLIST = 3;
// A move-turn option needs at least this share of the most visited root's visits (ADMIN-8).
const AI_SHORTLIST = { share: 0.5 };
const BOARD_RULES = [
  'Wall Go, 7x7 board. Columns a-g left to right, rows 1-7 top to bottom; north is up (row 1 side).',
  'Each turn you move ONE of your pawns, then build ONE wall on an open side of the cell it moved to. The move and the wall are one option.',
  'Square pawns (#) go 1 or 2 cells straight. Round pawns (o) go 1 cell, then may turn left or right for 1 more. Pawns cannot pass through walls or other pawns.',
  "The board ends when walls separate every player's pawns from every rival's. You score every cell of each closed area your pawns stand in; an area shared with a rival scores for no one if nobody can move there.",
  'Winning plan: keep your pawns in the largest area, build walls that close that area off with only your pawns inside, and build walls that squeeze rivals into small areas. A wall that leaves a gap a rival can walk through gains nothing.',
  'In the board below: Y = your pawn, R = rival pawn, o = round, # = square, | and --- are walls, the frame is the edge.',
].join('\n');
const CLASSIC_RULES = [
  'Wall Go (season 2 rules), 7x7 board. Columns a-g left to right, rows 1-7 top to bottom; north is up (row 1 side).',
  'Each turn you move ONE of your pawns 0, 1 or 2 cells (2 cells straight or with one turn, never through a pawn or a wall; 0 means it stays), then build ONE wall on an open side of the cell it ends on. The move and the wall are one option.',
  'With three or more players you may once break one wall beside one of your pawns before moving; that is part of the option.',
  "The board ends when walls separate every player's pawns from every rival's. You score every cell of each closed area only your pawns stand in; rivals stuck in one area score only the cells their pawns stand on.",
  'Winning plan: keep your pawns in the largest area, build walls that close that area off with only your pawns inside, and squeeze rivals into small areas.',
  'In the board below: Y = your pawn, R = rival pawn, o = pawn, | and --- are walls, the frame is the edge.',
].join('\n');
const SHORTLIST_GAP = 0.5; // how far below the best placement value an AI placement option may be (ADMIN-8)
const COUNTS_TEXT =
  'Each option lists what the board looks like right after it: "cells you reach first" counts the open cells your pawns can walk to in fewer steps than any rival pawn (your likely territory); "sealed" counts cells in closed areas only your pawns occupy.';
const KEEP_TEXT =
  'Keep o1 unless another option clearly wins more: it ends the board with you winning, or seals clearly more cells for you.';
// The guide for two playing seats and for three: o1 is the search's choice, and the counts cannot see the replies (ADMIN-8).
const RANKED_GUIDE = {
  two: `The options are the strongest found by a search that plays many turns ahead, listed strongest first: o1 is the search's choice. ${COUNTS_TEXT} Counts right after a move can mislead, because the rival answers next; the search has already read that answer. ${KEEP_TEXT}`,
  three: `The options are the strongest found by a search that plays many turns ahead (your move, then each rival's best reply in turn), listed strongest first: o1 is the search's choice. ${COUNTS_TEXT} Counts right after a move can mislead, because the rivals answer next; the search has already read those answers. ${KEEP_TEXT}`,
};

/** The seat's own value and its largest rival's, from values listed by `ids`. */
function versus(ids: readonly string[], id: string, values: readonly number[]): [number, number] {
  const mine = ids.indexOf(id);
  return [values[mine] ?? 0, Math.max(0, ...values.filter((_, index) => index !== mine))];
}

// Cells reached first and sealed cells for the seat and its largest rival, as the `expert` bot reads them.
function boardCounts(
  game: WallState,
  id: string,
): { near: [number, number]; sealed: [number, number]; contested: boolean } {
  const ids = playingIds(game);
  const map = territoryNow(game);
  const { counts } = influence(ids, map.open, game.pieces);
  return {
    near: versus(ids, id, counts),
    sealed: versus(
      map.entries.map((entry) => entry.id),
      id,
      map.entries.map((entry) => entry.points),
    ),
    contested: map.contested,
  };
}

// The board as text, in the cell names the options use: Y the seat's own pawns, R (R1, R2) the rivals', o round, # square.
function boardText(game: WallState, id: string): string {
  const rivals = playingIds(game).filter((other) => other !== id);
  const who = (owner: string): string =>
    owner === id ? 'Y' : rivals.length > 1 ? `R${String(rivals.indexOf(owner) + 1)}` : 'R';
  const walls = new Set(game.walls);
  const lines = ['     a   b   c   d   e   f   g', `   +${'---+'.repeat(SIZE)}`];
  for (let y = 0; y < SIZE; y += 1) {
    let row = `${String(y + 1).padStart(2)} |`;
    let under = '   +';
    for (let x = 0; x < SIZE; x += 1) {
      const cell = y * SIZE + x;
      const piece = game.pieces.find((pawn) => pawn.cell === cell);
      row += piece ? `${who(piece.id)}${piece.kind === 'circle' ? 'o' : '#'}`.padEnd(3) : ' . ';
      row += x === SIZE - 1 || walls.has(edge(cell, cell + 1)) ? '|' : ' ';
      under += `${y === SIZE - 1 || walls.has(edge(cell, cell + SIZE)) ? '---' : '   '}+`;
    }
    lines.push(row, under);
  }
  return lines.join('\n');
}

// The option's text with the board right after it, played on a copy through the engine's own rules (ADMIN-8).
function withResult(game: WallState, id: string, option: AiOption): AiOption {
  const copy = cloneState(game);
  for (const action of option.actions) play(copy, id, action, 0);
  const ranked =
    copy.phase === 'finished'
      ? required(copy.result, 'result').scores
      : copy.round !== game.round
        ? copy.standings
        : null;
  if (ranked) {
    const ids = playingIds(game);
    const board = ranked.filter((entry) => ids.includes(entry.id));
    const [mine, rival] = versus(
      board.map((entry) => entry.id),
      id,
      board.map((entry) => entry.points),
    );
    const won =
      copy.phase === 'finished'
        ? required(copy.result, 'result').winners.includes(id)
        : ranked[0]?.id === id;
    return {
      ...option,
      text: `${option.text} → board ends now, you ${String(mine)} vs rival ${String(rival)}: you ${won ? 'WIN' : 'LOSE'}`,
    };
  }
  const { near, sealed } = boardCounts(copy, id);
  return {
    ...option,
    text: `${option.text} → after it: cells you reach first ${String(near[0])} vs rival ${String(near[1])}; sealed you ${String(sealed[0])} vs rival ${String(sealed[1])}`,
  };
}

// The `expert` bot's best options among aiOptions, at most SHORTLIST, best first (ADMIN-8): on a turn the search's roots
// with at least AI_SHORTLIST.share of the first root's visits, in its rank order; in setup those within SHORTLIST_GAP of
// the best placement value.
function shortlist(game: WallState, seat: WallSeat, options: readonly AiOption[]): AiOption[] {
  if (game.phase === 'setup') {
    return options
      .map((option, index) => ({
        option,
        index,
        value: placementValue(game, seat, (option.actions[0] as { cell: number }).cell),
      }))
      .sort((a, b) => b.value - a.value || a.index - b.index)
      .filter((entry, _, sorted) => entry.value >= (sorted[0]?.value ?? 0) - SHORTLIST_GAP)
      .slice(0, SHORTLIST)
      .map((entry) => entry.option);
  }
  const same = (option: AiOption, { move, edge: wall }: { move: Move; edge: string }): boolean => {
    const [step, built] = option.actions as [Move, { edge: string }];
    return (
      step.from === move.from &&
      step.to === move.to &&
      (step.break ?? null) === (move.break ?? null) &&
      built.edge === wall
    );
  };
  // One search serves the list; its first root is the expert move, so o1 is builtInActions' move (GAMES-14).
  const roots = searchRoots(game, seat);
  const top = required(roots[0], 'first search root').visits;
  const listed = roots
    .slice(0, SHORTLIST)
    .filter((root) => root.visits > 0 && root.visits >= AI_SHORTLIST.share * top);
  // a turn with one legal move is not searched: its root has no visits and is offered alone
  return (listed.length ? listed : roots.slice(0, 1)).map((root) =>
    required(
      options.find((option) => same(option, root)),
      'ranked option',
    ),
  );
}

/**
 * The question for the AI seat in turn (ADMIN-8): a rules summary, the text board, the sealed and reached-first
 * counts and the phase, with the `expert` bot's best options of `aiOptions`, at most 3, best first (the search's roots
 * with at least half the top visits on a turn), each ending with what it leads to; the guide names o1 the search's choice.
 * Null outside a placement or move of an AI seat. Pure: the state and its RNG stay as they were.
 */
export function aiQuestion(game: WallState): AiQuestion | null {
  if (aiActor(game) === null || (game.phase !== 'setup' && game.phase !== 'move')) return null;
  const seat = actor(game);
  const { near, sealed, contested } = boardCounts(game, seat.id);
  const context = [
    `${isClassic(game) ? CLASSIC_RULES : BOARD_RULES}\n${playingIds(game).length > 2 ? RANKED_GUIDE.three : RANKED_GUIDE.two}`,
    boardText(game, seat.id),
    `Sealed territory now: you ${String(sealed[0])} cells, best rival ${String(sealed[1])} cells. ${contested ? 'Some area is still shared and open.' : 'No area is shared.'} Cells you reach first now: you ${String(near[0])}, rival ${String(near[1])}.\nPhase: ${game.phase === 'setup' ? 'placing pawns' : 'move and wall'}.`,
  ].join('\n\n');
  const options = shortlist(game, seat, aiOptions(game)).map((option) =>
    withResult(game, seat.id, option),
  );
  return { context, options };
}
