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
  const seats = random.shuffle(players).map(({ id, name, bot }, color) => ({ id, name, color, bot: Boolean(bot), breaker: true, left: false }));
  const game = {
    random, seats, difficulty, walls: new Set(), pieces: [],
    phase: "setup", index: 0, turn: 1, turns: 0, passes: 0, moved: null, result: null,
  };
  schedule(game, now);
  return game;
}

function actor(game) {
  const { index, phase, seats } = game;
  if (phase === "setup" && index >= seats.length) return seats[2 * seats.length - 1 - index];
  return seats[index];
}

function schedule(game, now) {
  const current = actor(game);
  game.dueAt = game.phase === "finished" ? null : now + (current.left ? 0 : current.bot ? botTimes[game.difficulty] : 90000);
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
  const entries = game.seats.filter(seat => !seat.left).map(({ id }) => ({ id, points: 0, biggest: 0 }));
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
  const sorted = [...map.entries].sort((a, b) => b.points - a.points || b.biggest - a.biggest);
  const first = sorted[0];
  game.result = {
    scores: map.entries,
    winners: sorted.filter(seat => forfeits || (seat.points === first.points && seat.biggest === first.biggest)).map(seat => seat.id),
  };
  game.phase = "finished";
  game.turn += 1;
  game.dueAt = null;
}

function endTurn(game, now, passed = false) {
  game.turns += 1;
  game.passes = passed ? game.passes + 1 : 0;
  const remaining = game.seats.filter(seat => !seat.left).length;
  const map = territory(game);
  if ((!map.contested && remaining > 1) || game.passes >= remaining || (game.seats.length === 1 && game.turns >= 8)) {
    finish(game, map);
    return;
  }
  do game.index = (game.index + 1) % game.seats.length;
  while (game.seats[game.index].left);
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
    game.pieces.push({ id, color: seat.color, kind: game.index < game.seats.length ? "square" : "circle", cell: move.cell });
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
  if (game.index === game.seats.length * 2) {
    game.phase = "move";
    game.index = game.seats.findIndex(seat => !seat.left);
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
    const wall = game.difficulty === "easy" ? random.pick(options) :
      options.find(option => game.pieces.some(piece => piece.cell === option.to && piece.id !== seat.id)) ?? random.pick(options);
    return { action: "wall", edge: wall.edge };
  }
  const moves = choices(game, seat);
  if (!moves.length) return { action: "pass" };
  const withoutBreak = moves.filter(move => !move.break);
  const choice = game.difficulty === "hard" && withoutBreak.length ? random.pick(withoutBreak) : random.pick(moves);
  return { action: "move", ...choice };
}

export function advanceWallBoard(game, now) {
  while (game.dueAt !== null && now >= game.dueAt) {
    const seat = actor(game);
    if (seat.left) advanceSetup(game, game.dueAt);
    else playWallBoard(game, seat.id, automated(game, seat), game.dueAt);
  }
}

export function leaveWallBoard(game, id, now) {
  const seat = game.seats.find(player => player.id === id);
  seat.left = true;
  game.pieces = game.pieces.filter(piece => piece.id !== id);
  const map = territory(game);
  if (map.entries.length === 1) finish(game, map, true);
  else if (actor(game) === seat) {
    if (game.phase === "setup") advanceSetup(game, now);
    else endTurn(game, now, true);
  }
}

export function wallBoardView(game, selfId) {
  const seat = actor(game);
  const mine = seat.id === selfId && game.phase !== "finished";
  return {
    size, turn: game.turn, phase: game.phase, round: game.turns + 1,
    activeId: game.phase === "finished" ? null : seat.id,
    seats: game.seats, pieces: game.pieces, walls: [...game.walls], dueAt: game.dueAt,
    setupKind: game.phase === "setup" ? game.index < game.seats.length ? "square" : "circle" : null,
    moves: mine && game.phase === "move" ? choices(game, seat) : [],
    borders: mine && game.phase === "wall" ? borders(game, game.moved) : [],
    moved: game.moved, result: game.result,
  };
}
