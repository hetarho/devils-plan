// Card Janggi and Color Link reference players (GAMES-20): scripted one-on-one players that stand in for an average
// player who has learned the rules. Each decides only from `rules.view(game, id, now)` of its own seat and acts only
// through `rules.act` with the moves that view offers. It imports nothing from `games/matches/arena.mjs` and shares no
// code with the bots. The rival's sealed card program is never shown to it: it reads only the face-up cards. Timing does
// not change either game's outcome while a seat acts inside its clock, so both act as soon as their view lets them.
//
// Rules, fixed before the first baseline run and not changed to reach a target:
//
// Card Janggi. It finds its own seat by its name on the seat tags (`janggi-seats`) and its colour by that tag's tone.
// - Cards: the hand shows each card's name and diagram; the diagram cells decode to the card's offsets (cell =
//   (dy + 2) × 5 + dx + 2). A card with two-step diagonal offsets cannot jump over a piece on the first step (the help).
// - Moves: the board's drop targets (`drop.to` with `dropFrom`) are the legal moves; with none it presses the pass control.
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
//   six or more cells from end to end; a lone piece a path of exactly six cells ending on an empty cell. Paths never
//   step on another piece or path. Colours go longest gap first. For each colour, path lengths are tried from the
//   shortest legal one up to four cells longer; a step toward the goal is tried first. After each colour's path a
//   breadth-first check makes sure every remaining colour's ends can still meet through free cells. The search stops
//   after 30000 visited nodes; finding nothing by then counts as no solution.
// - Declaring: at the start of a turn where it may declare, it runs the search on the shown board and declares the
//   arrangement impossible only when the search finds no solution. With no colour or empty cell left it declares.
// - Placing (one piece on the first turn, then two of different colours): from the solution it found it either closes a
//   lone colour, putting the partner on the end of that colour's six-cell path, or starts a new colour at the start of a
//   free six-cell path (breadth-first walk) through cells the solution does not use. It picks among these options in a
//   seeded order, so its own paths stay shortest and still free. With chance 15% a turn's placements are random legal
//   ones instead. When no option is left it tries up to 12 seeded random placements and keeps the first its search
//   (same budget) still solves, else it places randomly.
// - Proving: it traces the paths of the solution it kept for its last placement, or searches again with a budget of
//   200000 nodes; a lone colour's path ends with the partner placed there. With no solution it concedes.
// - Choosing who places first after losing a round: a seeded coin flip.

import { randomSource } from "../toolkit.mjs";

const randomShare = .15;
const chance = (random, probability) => random.int(1, 10000) <= Math.round(probability * 10000);
const controls = view => (view.groups ?? []).flatMap(group => group.controls ?? []);
const group = (view, style) => (view.groups ?? []).find(entry => entry.style === style);

// ---------------------------------------------------------------- Card Janggi

const width = 5;
const height = 6;
const offsetsOf = diagram => diagram.map(cell => [cell % 5 - 2, Math.floor(cell / 5) - 2]);
const neighbours = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]];
const cellAt = (x, y) => x < 0 || x >= width || y < 0 || y >= height ? -1 : y * width + x;

function reachOf(pieces, owner, offsets) {
  const reach = new Set();
  const slide = offsets.some(([dx, dy]) => Math.abs(dx) === 2 && Math.abs(dy) === 2);
  for (const piece of pieces.filter(entry => entry.tone === owner)) {
    const x = piece.cell % width;
    const y = Math.floor(piece.cell / width);
    for (const [dx, dy] of offsets) {
      const to = cellAt(x + dx, y + dy);
      if (to < 0 || pieces.some(entry => entry.cell === to && entry.tone === owner)) continue;
      if (slide && Math.abs(dx) === 2 && Math.abs(dy) === 2 && pieces.some(entry => entry.cell === cellAt(x + dx / 2, y + dy / 2))) continue;
      reach.add(to);
    }
  }
  return reach;
}

// Score of one move for the side `tone` on `pieces`; `threat` is the rival's offsets or null for the eight neighbours.
function scoreMove(state, tone, move, threat) {
  const { pieces, camps, forward } = state;
  const piece = pieces.find(entry => entry.cell === move.from);
  const taken = pieces.find(entry => entry.cell === move.to && entry.tone !== tone);
  const rivalCamp = camps.find(entry => entry.tone !== tone)?.cell;
  if (taken?.royal || (piece.royal && move.to === rivalCamp)) return { score: 100, after: null };
  const after = pieces.filter(entry => entry !== taken).map(entry => entry === piece ? { ...entry, cell: move.to } : entry);
  const rival = after.find(entry => entry.tone !== tone)?.tone;
  const reach = rival ? reachOf(after, rival, threat ?? neighbours) : new Set();
  const royal = after.find(entry => entry.tone === tone && entry.royal);
  let score = (taken ? 10 : 0) + (Math.floor(move.to / width) - Math.floor(move.from / width)) * forward[tone];
  if (reach.has(move.to)) score -= piece.royal ? 60 : 6;
  if (!piece.royal && royal && reach.has(royal.cell)) score -= 60;
  return { score, after };
}

function readJanggi(view, id) {
  const board = view.boards?.[0];
  const seats = group(view, "janggi-seats")?.controls ?? [];
  const own = seats.find(seat => seat.label === id)?.tone;
  if (!board || !own) return null;
  const pieces = board.cells.flatMap((cell, index) => cell.tone ? [{ cell: index, tone: cell.tone, royal: cell.text === "王" }] : []);
  const camps = board.cells.flatMap((cell, index) => cell.home ? [{ cell: index, tone: cell.home }] : []);
  // A side moves toward the rival's camp: rows grow for the side whose camp is on the top row.
  const forward = Object.fromEntries(camps.map(camp => [camp.tone, camp.cell < width ? 1 : -1]));
  const rivalCard = (group(view, "janggi-revealed")?.controls ?? []).find(card => card.label !== id && card.diagram);
  return { own, pieces, camps, forward, rivalOffsets: rivalCard ? offsetsOf(rivalCard.diagram) : null };
}

function bestMove(state, tone, offsets, threat, order) {
  let best = null;
  for (const move of order(movesOf(state.pieces, tone, offsets))) {
    const result = scoreMove(state, tone, move, threat);
    if (!best || result.score > best.score) best = { move, ...result };
  }
  return best;
}

function movesOf(pieces, tone, offsets) {
  const slide = offsets.some(([dx, dy]) => Math.abs(dx) === 2 && Math.abs(dy) === 2);
  return pieces.filter(piece => piece.tone === tone).flatMap(piece => offsets.flatMap(([dx, dy]) => {
    const x = piece.cell % width;
    const y = Math.floor(piece.cell / width);
    const to = cellAt(x + dx, y + dy);
    if (to < 0 || pieces.some(entry => entry.cell === to && entry.tone === tone)) return [];
    if (slide && Math.abs(dx) === 2 && Math.abs(dy) === 2 && pieces.some(entry => entry.cell === cellAt(x + dx / 2, y + dy / 2))) return [];
    return [{ from: piece.cell, to }];
  }));
}

function permutations(items, length) {
  if (!length) return [[]];
  return items.flatMap(item => permutations(items.filter(other => other !== item), length - 1).map(rest => [item, ...rest]));
}

function chooseProgram(state, hand, slots, random) {
  const cards = hand.filter(card => !card.disabled).map(card => ({ index: card.action.card, offsets: offsetsOf(card.diagram) }));
  const orders = random.shuffle(permutations(cards, Math.min(slots, cards.length)));
  if (chance(random, randomShare)) return orders[0].map(card => card.index);
  let best = null;
  for (const order of orders) {
    let worth = 0;
    let pieces = state.pieces;
    for (const [step, card] of order.entries()) {
      const found = bestMove({ ...state, pieces }, state.own, card.offsets, null, moves => moves);
      if (!found) continue;
      worth += found.score * .85 ** step;
      if (!found.after) break;
      pieces = found.after;
    }
    if (!best || worth > best.worth) best = { worth, order };
  }
  return best.order.map(card => card.index);
}

export function createJanggiReference(id, seed) {
  const random = randomSource(seed);
  let program = null;
  return {
    plan(view, now) {
      const state = readJanggi(view, id);
      if (!state) return null;
      const hand = group(view, "janggi-hand");
      if (hand) {
        const queue = group(view, "janggi-queue");
        const placed = queue.controls.filter(slot => slot.appearance !== "janggi-empty").map(slot => slot.label);
        const name = index => hand.controls.find(card => card.action.card === index)?.label;
        if (!placed.length || !program || placed.some((label, index) => name(program[index]) !== label)) {
          if (placed.length) return { at: now, move: { type: "unpick" } };
          program = chooseProgram(state, hand.controls, queue.columns, random);
        }
        if (placed.length >= queue.columns) return { at: now, move: { type: "seal" } };
        return { at: now, move: { type: "card", card: program[placed.length] } };
      }
      const pass = controls(view).find(control => control.action?.type === "pass");
      if (pass) return { at: now, move: pass.action };
      const board = view.boards?.[0];
      const moves = board.cells.flatMap((cell, to) => (cell.dropFrom ?? []).map(from => ({ from, to })));
      if (!moves.length) return null;
      const mover = state.pieces.find(piece => piece.cell === moves[0].from).tone;
      const ordered = random.shuffle(moves);
      if (mover === state.own) {
        const scored = ordered.map(move => ({ move, score: scoreMove(state, mover, move, state.rivalOffsets).score }));
        const best = scored.reduce((top, item) => item.score > top.score ? item : top);
        return { at: now, move: { type: "move", ...best.move } };
      }
      // Moving a late rival's piece with its face-up card: the move worst for the rival.
      const scored = ordered.map(move => ({ move, score: scoreMove(state, mover, move, null).score }));
      const worst = scored.reduce((low, item) => item.score < low.score ? item : low);
      return { at: now, move: { type: "move", ...worst.move } };
    },
  };
}

// ---------------------------------------------------------------- Color Link

const size = 7;
const cells = size * size;
const near = Array.from({ length: cells }, (_, cell) => [cell - size, cell + size,
  ...(cell % size ? [cell - 1] : []), ...(cell % size < size - 1 ? [cell + 1] : [])].filter(next => next >= 0 && next < cells));
const gap = (a, b) => Math.abs(a % size - b % size) + Math.abs(Math.floor(a / size) - Math.floor(b / size));
const placeBudget = 30000;
const proofBudget = 200000;
const slack = 4;
const minCells = 6;
const fallbackTries = 12;

// Every colour's ends from the shown board: { label: [cells] }.
function readEnds(board) {
  const ends = {};
  board.cells.forEach((cell, index) => {
    if (cell.text && cell.text === cell.text.toUpperCase()) (ends[cell.text] ??= []).push(index);
  });
  return ends;
}

// Can every remaining job's ends still meet through free cells (a lone piece: reach five more free cells)?
function stillOpen(jobs, from, blocked) {
  for (let index = from; index < jobs.length; index += 1) {
    const { start, goal } = jobs[index];
    const seen = new Set([start]);
    const queue = [start];
    let found = false;
    while (queue.length && !found) {
      const cell = queue.shift();
      for (const next of near[cell]) {
        if (next === goal) { found = true; break; }
        if (blocked[next] || seen.has(next)) continue;
        seen.add(next);
        queue.push(next);
      }
      if (goal === undefined && seen.size >= minCells) found = true;
    }
    if (!found) return false;
  }
  return true;
}

// The reference's own search for non-crossing paths. Returns { routes: { label: cells } } or null.
function searchLinks(ends, budget) {
  const blocked = new Uint8Array(cells);
  for (const list of Object.values(ends)) for (const cell of list) blocked[cell] = 1;
  const jobs = Object.entries(ends).map(([label, list]) => ({ label, start: list[0], goal: list[1] }))
    .sort((a, b) => (b.goal === undefined ? 0 : gap(b.start, b.goal)) - (a.goal === undefined ? 0 : gap(a.start, a.goal)));
  const routes = {};
  let nodes = 0;

  function walk(index, path, limit) {
    if (++nodes > budget) return false;
    const { label, goal } = jobs[index];
    const head = path.at(-1);
    if (goal === undefined && path.length === minCells) {
      routes[label] = [...path];
      if (next(index + 1)) return true;
      delete routes[label];
      return false;
    }
    if (goal !== undefined && path.length >= minCells - 1 && near[head].includes(goal) && path.length + 1 === limit) {
      routes[label] = [...path, goal];
      if (next(index + 1)) return true;
      delete routes[label];
      return false;
    }
    if (path.length >= limit - (goal === undefined ? 0 : 1)) return false;
    const options = near[head].filter(cell => !blocked[cell])
      .sort((a, b) => goal === undefined ? 0 : gap(a, goal) - gap(b, goal));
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

  function next(index) {
    if (index === jobs.length) return true;
    if (!stillOpen(jobs, index, blocked)) return false;
    const { start, goal } = jobs[index];
    const shortest = goal === undefined ? minCells : Math.max(minCells, gap(start, goal) + 1);
    const longest = goal === undefined ? minCells : shortest + slack;
    for (let limit = shortest; limit <= longest; limit += 1) {
      if (walk(index, [start], limit)) return true;
      if (nodes > budget) return false;
    }
    return false;
  }

  return next(0) ? { routes } : null;
}

// A free six-cell path (breadth-first from a seeded start) through cells nobody uses.
function freePath(busy, random) {
  for (const start of random.shuffle(Array.from({ length: cells }, (_, cell) => cell).filter(cell => !busy.has(cell)))) {
    const queue = [[start]];
    while (queue.length) {
      const path = queue.shift();
      if (path.length === minCells) return path;
      for (const cell of near[path.at(-1)]) if (!busy.has(cell) && !path.includes(cell)) queue.push([...path, cell]);
      if (queue.length > 400) break;
    }
  }
  return null;
}

function linkTurn(view, ends, random) {
  const place = (view.groups ?? []).find(entry => entry.label?.startsWith("색 말 놓기"));
  const needed = Number(place.label.match(/\/(\d+)$/)[1]);
  const colours = place.controls.filter(control => control.drag && !control.disabled);
  const empty = view.boards[0].cells.flatMap((cell, index) => cell.text ? [] : [index]);
  const declare = place.controls.find(control => control.action?.type === "challenge");
  const solution = searchLinks(ends, placeBudget);
  if (declare && (!solution || !colours.length || !empty.length)) return { declare: declare.action };
  const randomTurn = () => {
    const spots = random.shuffle(empty);
    return random.shuffle(colours).slice(0, needed).map((control, index) => ({ color: control.drag.color, cell: spots[index], label: control.label }));
  };
  if (!solution || chance(random, randomShare)) return { moves: randomTurn() };
  const routes = { ...solution.routes };
  const busy = new Set([...Object.values(ends).flat(), ...Object.values(routes).flat()]);
  const moves = [];
  const options = random.shuffle(colours);
  for (const control of options) {
    if (moves.length >= needed) break;
    const label = control.label;
    const own = ends[label] ?? [];
    if (own.length === 1 && routes[label]) {
      moves.push({ color: control.drag.color, cell: routes[label].at(-1), label });
      continue;
    }
    if (!own.length) {
      const path = freePath(busy, random);
      if (!path) continue;
      for (const cell of path) busy.add(cell);
      routes[label] = path;
      moves.push({ color: control.drag.color, cell: path[0], label });
    }
  }
  if (moves.length < needed) {
    // No option left in the found solution: seeded random placements its search still solves, else a random one.
    for (let attempt = 0; attempt < fallbackTries; attempt += 1) {
      const trial = randomTurn();
      const next = Object.fromEntries(Object.entries(ends).map(([label, list]) => [label, [...list]]));
      for (const move of trial) (next[move.label] ??= []).push(move.cell);
      const found = searchLinks(next, placeBudget);
      if (found) return { moves: trial, routes: found.routes };
    }
    return { moves: randomTurn() };
  }
  // Routes of the whole board after this turn; a new colour keeps its six-cell path, its partner placed at the proof.
  return { moves, routes };
}

export function createLinkReference(id, seed) {
  const random = randomSource(seed);
  let turn = null;
  // Routes of the board as it stood after this seat's last placement, and the routes of a proof under way.
  let kept = null;
  let proving = null;
  return {
    plan(view, now) {
      const board = view.boards?.[0];
      if (!board) return null;
      const lead = controls(view).filter(control => control.action?.type === "lead");
      if (lead.length) return { at: now, move: lead[random.int(0, 1)].action };
      const ends = readEnds(board);
      const place = (view.groups ?? []).find(entry => entry.label?.startsWith("색 말 놓기"));
      if (place) {
        proving = null;
        const used = Number(place.label.match(/· (\d+)\//)[1]);
        if (!used || !turn) {
          turn = linkTurn(view, ends, random);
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
        return { at: now, move: { type: "place", color: move.color, cell: move.cell } };
      }
      const proof = controls(view).filter(control => ["trace-color", "trace", "end-trace", "concede"].includes(control.action?.type));
      if (!proof.length) {
        proving = null;
        return null;
      }
      turn = null;
      if (!proving) proving = proofRoutes(ends, kept);
      if (!proving) return { at: now, move: { type: "concede" } };
      const route = (view.groups ?? []).find(entry => entry.label?.startsWith("경로 · "));
      if (route) {
        const [, label, length] = route.label.match(/경로 · (\S+) (\d+)칸/);
        const path = proving[label];
        if (!path) return { at: now, move: { type: "concede" } };
        if (Number(length) >= path.length) return { at: now, move: { type: "end-trace" } };
        return { at: now, move: { type: "trace", cell: path[Number(length)] } };
      }
      const pick = controls(view).find(control => control.action?.type === "trace-color" && proving[control.label]);
      return { at: now, move: pick ? pick.action : { type: "concede" } };
    },
  };
}

// The kept placement routes when they cover every colour on the shown board with its ends, else a fresh search.
function proofRoutes(ends, kept) {
  const covered = kept && Object.entries(ends).every(([label, list]) =>
    kept.routes[label] && list.every(cell => kept.routes[label].includes(cell)));
  if (covered) return kept.routes;
  return searchLinks(ends, proofBudget)?.routes ?? null;
}
