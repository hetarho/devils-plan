import { botLevel } from "./bot-level.mjs";
import { randomSource } from "./toolkit.mjs";

const size = 7;
const total = size * size;
const directions = [[1,0],[0,1],[-1,0],[0,-1]];
const botTimes = { easy: 1200, normal: 950, hard: 700 };

function neighbor(cell, [dx, dy]) {
  const x = cell % size + dx;
  const y = Math.floor(cell / size) + dy;
  return x < 0 || y < 0 || x >= size || y >= size ? -1 : y * size + x;
}

const edge = (a, b) => a < b ? `${a}:${b}` : `${b}:${a}`;

export function createWallBoard(players, seed, difficulty, now) {
  const random = randomSource(seed);
  const seats = random.shuffle(players).map(({ id, name, bot, botDifficulty }, color) => ({ id, name, color, botDifficulty, bot: Boolean(bot), breaker: true, left: false }));
  const game = {
    random, seats, difficulty, walls: new Set(), pieces: [],
    phase: "setup", index: 0, turn: 1, turns: 0, passes: 0, moved: null, result: null, round: 1,
    setup: [...seats, ...seats.slice().reverse()],
  };
  schedule(game, now);
  return game;
}

function actor(game) {
  return game.phase === "setup" ? game.setup[game.index] : game.seats[game.index];
}

const playing = (game, seat) => !seat.left && seat.id !== game.survivor;
const setupKind = game => game.round === 2 || game.index < game.seats.length ? "square" : "circle";
const orderByArea = (a, b) => b.points - a.points || b.biggest - a.biggest;

function schedule(game, now) {
  const current = actor(game);
  game.dueAt = game.phase === "finished" ? null : now + (current.left ? 0 : current.bot ? botTimes[botLevel(current, game.difficulty)] : 90000);
}

function choices(game, seat) {
  const occupied = new Set(game.pieces.map(piece => piece.cell));
  const paths = [];
  for (const piece of game.pieces.filter(piece => piece.id === seat.id)) {
    for (const [direction, vector] of directions.entries()) {
      const middle = neighbor(piece.cell, vector);
      if (middle < 0 || occupied.has(middle)) continue;
      const steps = piece.kind === "square" ? [direction] : [(direction + 1) % 4, (direction + 3) % 4];
      const first = edge(piece.cell, middle);
      if (piece.kind === "square" && (!game.walls.has(first) || seat.breaker)) {
        paths.push({ from: piece.cell, to: middle, ...(game.walls.has(first) && { break: first }) });
      }
      for (const turn of steps) {
        const to = neighbor(middle, directions[turn]);
        if (to < 0 || occupied.has(to)) continue;
        const blocks = [first, edge(middle, to)].filter(link => game.walls.has(link));
        if (!blocks.length || (blocks.length === 1 && seat.breaker)) {
          paths.push({ from: piece.cell, to, ...(blocks.length && { break: blocks[0] }) });
        }
      }
    }
  }
  return paths;
}

function borders(game, cell) {
  return directions.map(direction => neighbor(cell, direction))
    .filter(other => other >= 0 && !game.walls.has(edge(cell, other)))
    .map(other => ({ from: cell, to: other, edge: edge(cell, other) }));
}

function territory(game) {
  const entries = game.seats.filter(seat => playing(game, seat)).map(({ id }) => ({ id, points: 0, biggest: 0 }));
  const visited = new Set();
  let contested = false;
  for (let first = 0; first < total; first += 1) {
    if (visited.has(first)) continue;
    const cells = [first];
    visited.add(first);
    for (let position = 0; position < cells.length; position += 1) {
      for (const { to } of borders(game, cells[position])) {
        if (!visited.has(to)) {
          visited.add(to);
          cells.push(to);
        }
      }
    }
    const owners = new Set(game.pieces.filter(piece => cells.includes(piece.cell)).map(piece => piece.id));
    if (owners.size > 1) contested = true;
    if (owners.size === 1) {
      const seat = entries.find(entry => owners.has(entry.id));
      seat.points += cells.length;
      seat.biggest = Math.max(seat.biggest, cells.length);
    }
  }
  return { entries, contested };
}

function finish(game, map, forfeits = false) {
  const sorted = [...map.entries].sort(orderByArea);
  const first = sorted[0];
  const survivors = game.firstResult && game.seats.some(seat => seat.id === game.survivor && !seat.left) ? [game.firstResult] : [];
  game.result = {
    scores: [...survivors, ...map.entries],
    winners: survivors.map(seat => seat.id).concat(sorted.filter(seat => forfeits || orderByArea(first, seat) === 0).map(seat => seat.id)),
  };
  game.phase = "finished";
  game.turn += 1;
  game.dueAt = null;
}

function startRematch(game, ranked, now) {
  const [first, ...challengers] = ranked;
  const [a, b] = challengers.map(result => game.seats.find(seat => seat.id === result.id));
  game.round = 2;
  game.survivor = first.id;
  game.firstResult = first;
  game.setup = [a, b, b, a];
  game.walls.clear();
  game.pieces = [a, b].flatMap((seat, index) => [index ? 12 : 8, index ? 40 : 36].map(cell =>
    ({ id: seat.id, color: seat.color, kind: "circle", cell })));
  for (const seat of game.seats) seat.breaker = false;
  game.turns = 0;
  game.passes = 0;
  game.index = 0;
  game.moved = null;
  game.phase = "setup";
  game.turn += 1;
  schedule(game, now);
}

function endTurn(game, now, passed = false) {
  game.turns += 1;
  game.passes = passed ? game.passes + 1 : 0;
  const remaining = game.seats.filter(seat => playing(game, seat)).length;
  const map = territory(game);
  if ((!map.contested && remaining > 1) || game.passes >= remaining || (game.seats.length === 1 && game.turns >= 8)) {
    const ranked = [...map.entries].sort(orderByArea);
    if (game.round === 1 && ranked.length === 3) startRematch(game, ranked, now);
    else finish(game, map);
    return;
  }
  do game.index = (game.index + 1) % game.seats.length;
  while (!playing(game, game.seats[game.index]));
  game.phase = "move";
  game.moved = null;
  game.turn += 1;
  schedule(game, now);
}

export function playWallBoard(game, id, move, now) {
  if (game.phase === "finished" || !move || typeof move !== "object") return false;
  const seat = actor(game);
  if (seat.id !== id || seat.left) return false;
  if (game.phase === "setup" && move.action === "setup") {
    if (!Number.isInteger(move.cell) || move.cell < 0 || move.cell >= total ||
      game.pieces.some(piece => piece.cell === move.cell)) return false;
    game.pieces.push({ id, color: seat.color, kind: setupKind(game), cell: move.cell });
    advanceSetup(game, now);
    return true;
  }
  if (game.phase === "move" && move.action === "move") {
    const option = choices(game, seat).find(path => path.from === move.from && path.to === move.to &&
      (path.break ?? null) === (move.break ?? null));
    if (!option) return false;
    if (option.break) {
      game.walls.delete(option.break);
      seat.breaker = false;
    }
    game.pieces.find(piece => piece.cell === option.from).cell = option.to;
    game.moved = option.to;
    if (!borders(game, option.to).length) endTurn(game, now);
    else {
      game.phase = "wall";
      game.turn += 1;
      schedule(game, now);
    }
    return true;
  }
  if (game.phase === "wall" && move.action === "wall") {
    const option = borders(game, game.moved).find(link => link.edge === move.edge);
    if (!option) return false;
    game.walls.add(option.edge);
    endTurn(game, now);
    return true;
  }
  if (game.phase === "move" && move.action === "pass" && !choices(game, seat).length) {
    endTurn(game, now, true);
    return true;
  }
  return false;
}

function advanceSetup(game, now) {
  game.index += 1;
  if (game.index === game.setup.length) {
    game.phase = "move";
    game.index = game.seats.indexOf(game.setup.find(seat => playing(game, seat)));
  }
  game.turn += 1;
  schedule(game, now);
}

function automated(game, seat) {
  const random = game.random;
  if (game.phase === "setup") {
    const open = Array.from({ length: total }, (_, index) => index).filter(cell => !game.pieces.some(piece => piece.cell === cell));
    return { action: "setup", cell: random.pick(open) };
  }
  if (game.phase === "wall") {
    const options = borders(game, game.moved);
    const wall = botLevel(seat, game.difficulty) === "easy" ? random.pick(options) :
      options.find(option => game.pieces.some(piece => piece.cell === option.to && piece.id !== seat.id)) ?? random.pick(options);
    return { action: "wall", edge: wall.edge };
  }
  const moves = choices(game, seat);
  if (!moves.length) return { action: "pass" };
  const withoutBreak = moves.filter(move => !move.break);
  const choice = botLevel(seat, game.difficulty) === "hard" && withoutBreak.length ? random.pick(withoutBreak) : random.pick(moves);
  return { action: "move", ...choice };
}

export function advanceWallBoard(game, now) {
  while (game.dueAt !== null && now >= game.dueAt) {
    const seat = actor(game);
    if (!playing(game, seat)) advanceSetup(game, game.dueAt);
    else playWallBoard(game, seat.id, automated(game, seat), game.dueAt);
  }
}

export function leaveWallBoard(game, id, now) {
  const seat = game.seats.find(player => player.id === id);
  seat.left = true;
  game.pieces = game.pieces.filter(piece => piece.id !== id);
  const map = territory(game);
  if (map.entries.length <= 1) finish(game, map, true);
  else if (actor(game) === seat) {
    if (game.phase === "setup") advanceSetup(game, now);
    else endTurn(game, now, true);
  }
}

export function wallBoardView(game, selfId) {
  const seat = actor(game);
  const mine = seat.id === selfId && game.phase !== "finished";
  return {
    size, turn: game.turn, phase: game.phase, round: game.round, survivor: game.survivor,
    activeId: game.phase === "finished" ? null : seat.id,
    seats: game.seats, pieces: game.pieces, walls: [...game.walls], dueAt: game.dueAt,
    setupKind: game.phase === "setup" ? setupKind(game) : null,
    moves: mine && game.phase === "move" ? choices(game, seat) : [],
    borders: mine && game.phase === "wall" ? borders(game, game.moved) : [],
    moved: game.moved, result: game.result,
  };
}
