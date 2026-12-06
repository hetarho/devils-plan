import { atLeast, botLevel, levelTable } from "./bot-level.mjs";
import { randomSource } from "./toolkit.mjs";

const size = 7;
const total = size * size;
const directions = [[1,0],[0,1],[-1,0],[0,-1]];
const kinds = ["square", "circle"];
const turnTime = 90000;
const soloTurns = 8;
const duelCircles = [[8, 40], [12, 36]];
const breakCost = 2.5;
const clutter = .8;
const openBorder = .6;
// How a computer weighs a board, in cells of lead.
const decided = 60; // a board that ends won; one that a rival's reply ends lost costs as much
const closing = .5; // ending a board it trails beats playing on for the same margin
const cutCost = 100; // each settled cell of its own a move gives up: above decided, so land is never traded for time
const candidates = 6; // moves the hard level reads ahead
const replies = 3; // rival answers it braces for after each of them
// How far below its best move each level strays, calibrated against the reference player (GAMES-20, T077 report).
// easy also keeps to the better half of its moves; beginner takes any legal move and wall.
const slack = levelTable({ beginner: Infinity, easy: 7, normal: 4.5, hard: 3, expert: 0 });
// The levels that read ahead, and how far: expert reads two more moves and braces for one more answer.
const lookahead = levelTable({ beginner: null, easy: null, normal: null, hard: { candidates, replies },
  expert: { candidates: candidates + 2, replies: replies + 1 } });
const botTimes = levelTable({ beginner: 1650, easy: 1200, normal: 950, hard: 700, expert: 500 });

function neighbor(cell, [dx, dy]) {
  const x = cell % size + dx;
  const y = Math.floor(cell / size) + dy;
  return x < 0 || y < 0 || x >= size || y >= size ? -1 : y * size + x;
}

const edge = (a, b) => a < b ? `${a}:${b}` : `${b}:${a}`;

// Three seats play the broadcast match (round one, then a one-on-one); two seats play the one-on-one rules; one seat practises.
export function createWallBoard(players, seed, difficulty, now) {
  const random = randomSource(seed);
  const seats = random.shuffle(players).map(({ id, name, bot, botDifficulty }, color) => ({ id, name, color, botDifficulty, bot: Boolean(bot), breaker: true, left: false }));
  const game = {
    random, seats, difficulty, walls: new Set(), pieces: [],
    phase: "setup", index: 0, turn: 1, turns: 0, moved: null, result: null, round: 1, duel: false,
    skipped: [], departed: [], standings: null, plan: null,
    setup: [...seats, ...seats.slice().reverse()],
  };
  if (seats.length === 2) layDuel(game, seats[0], seats[1]);
  schedule(game, now);
  return game;
}

function actor(game) {
  return game.phase === "setup" ? game.setup[game.index] : game.seats[game.index];
}

const playing = (game, seat) => !seat.left && seat.id !== game.survivor;
const orderByArea = (a, b) => b.points - a.points || b.biggest - a.biggest;
const weight = entry => entry.points + entry.biggest / 100;

function setupKinds(game) {
  if (game.duel) return ["square"];
  const placed = game.pieces.filter(piece => piece.id === actor(game).id).map(piece => piece.kind);
  return kinds.filter(kind => !placed.includes(kind));
}

function layDuel(game, first, second) {
  game.duel = true;
  game.setup = [first, second, second, first];
  game.walls.clear();
  game.pieces = [first, second].flatMap((seat, index) => duelCircles[index].map(cell =>
    ({ id: seat.id, color: seat.color, kind: "circle", cell })));
  for (const seat of game.seats) seat.breaker = false;
}

function schedule(game, now, keep = false) {
  if (game.phase === "finished") {
    game.dueAt = null;
    return;
  }
  const current = actor(game);
  if (current.left) game.dueAt = now;
  else if (current.bot) game.dueAt = now + botTimes[botLevel(current, game.difficulty)];
  else if (!keep) game.dueAt = now + turnTime;
}

function borders(walls, cell) {
  return directions.map(direction => neighbor(cell, direction))
    .filter(other => other >= 0 && !walls.has(edge(cell, other)))
    .map(other => ({ from: cell, to: other, edge: edge(cell, other) }));
}

function choices(game, seat, walls = game.walls, pieces = game.pieces) {
  const occupied = new Set(pieces.map(piece => piece.cell));
  const paths = new Map();
  const add = (from, to, links) => {
    const [broken, ...more] = links.filter(link => walls.has(link));
    if (more.length || (broken && !seat.breaker)) return;
    paths.set(`${from}>${to}>${broken ?? ""}`, { from, to, ...(broken && { break: broken }) });
  };
  for (const piece of pieces) {
    if (piece.id !== seat.id) continue;
    for (const [direction, vector] of directions.entries()) {
      const middle = neighbor(piece.cell, vector);
      if (middle < 0 || occupied.has(middle)) continue;
      const first = edge(piece.cell, middle);
      add(piece.cell, middle, [first]);
      for (const turn of piece.kind === "square" ? [direction] : [(direction + 1) % 4, (direction + 3) % 4]) {
        const to = neighbor(middle, directions[turn]);
        if (to >= 0 && !occupied.has(to)) add(piece.cell, to, [first, edge(middle, to)]);
      }
    }
  }
  return [...paths.values()];
}

function passages(walls) {
  return Array.from({ length: total }, (_, cell) => directions.map(vector => neighbor(cell, vector))
    .filter(other => other >= 0 && !walls.has(edge(cell, other))));
}

function regions(open) {
  const region = Array(total).fill(-1);
  const sizes = [];
  for (let first = 0; first < total; first += 1) {
    if (region[first] >= 0) continue;
    const cells = [first];
    region[first] = sizes.length;
    for (let position = 0; position < cells.length; position += 1) {
      for (const to of open[cells[position]]) {
        if (region[to] < 0) {
          region[to] = sizes.length;
          cells.push(to);
        }
      }
    }
    sizes.push(cells.length);
  }
  return { region, sizes };
}

// contested: rivals share an area in which a pawn can still move. Rivals stuck together can never be walled apart.
function territory(game, walls = game.walls, pieces = game.pieces) {
  const open = passages(walls);
  const { region, sizes } = regions(open);
  const owners = sizes.map(() => new Set());
  for (const piece of pieces) owners[region[piece.cell]].add(piece.id);
  const shared = new Set(pieces.filter(piece => owners[region[piece.cell]].size > 1).map(piece => piece.cell));
  const entries = game.seats.filter(seat => playing(game, seat)).map(({ id }) => ({ id, points: 0, biggest: 0 }));
  for (const [index, ids] of owners.entries()) {
    const entry = ids.size === 1 && entries.find(seat => ids.has(seat.id));
    if (!entry) continue;
    entry.points += sizes[index];
    entry.biggest = Math.max(entry.biggest, sizes[index]);
  }
  const contested = shared.size > 0 && game.seats.some(seat => playing(game, seat) &&
    choices(game, seat, walls, pieces).some(move => shared.has(move.from)));
  return { entries, contested, open };
}

function finish(game, ranked) {
  const watcher = game.seats.find(seat => seat.id === game.survivor && !seat.left);
  const ranking = [...(watcher ? [watcher.id] : []), ...ranked.map(entry => entry.id), ...game.departed.slice().reverse()];
  const trio = game.seats.length === 3;
  const stayed = id => !game.departed.includes(id);
  const winners = trio ? ranking.slice(0, 2).filter(stayed) :
    ranked.filter(entry => orderByArea(ranked[0], entry) === 0).map(entry => entry.id);
  if (trio) game.survivor ??= winners[0];
  game.result = {
    winners, ranking,
    scores: ranking.map(id => (id === game.firstResult?.id ? game.firstResult : ranked.find(entry => entry.id === id)) ??
      { id, points: 0, biggest: 0, left: true }),
    pieces: Object.fromEntries(game.seats.length > 1 ? winners.map(id => [id, 1]) : []),
  };
  game.phase = "finished";
  game.plan = null;
  game.turn += 1;
  game.dueAt = null;
}

function startRematch(game, ranked, now) {
  const [first, ...challengers] = ranked;
  const [a, b] = challengers.map(result => game.seats.find(seat => seat.id === result.id));
  game.round = 2;
  game.survivor = first.id;
  game.firstResult = first;
  game.standings = ranked;
  // The settled first-round board, kept so each screen can show whose land was whose before the one-on-one is laid out.
  game.closing = { walls: [...game.walls], pieces: game.pieces.map(piece => ({ ...piece })) };
  layDuel(game, a, b);
  game.turns = 0;
  game.index = 0;
  game.moved = null;
  game.plan = null;
  game.skipped = [];
  game.phase = "setup";
  game.turn += 1;
  schedule(game, now);
}

function settle(game, map, now) {
  const lead = entry => game.setup.findIndex(seat => seat.id === entry.id);
  const ranked = [...map.entries].sort((a, b) => orderByArea(a, b) || lead(a) - lead(b));
  if (game.round === 1 && game.seats.length === 3 && ranked.length === 3) startRematch(game, ranked, now);
  else finish(game, ranked);
}

function proceed(game, now, from) {
  const map = territory(game);
  game.plan = null;
  if ((!map.contested && map.entries.length > 1) || (game.seats.length === 1 && game.turns >= soloTurns)) return settle(game, map, now);
  game.skipped = [];
  for (let step = 0; step < game.seats.length; step += 1) {
    const index = (from + step) % game.seats.length;
    const seat = game.seats[index];
    if (!playing(game, seat)) continue;
    if (choices(game, seat).length) {
      game.index = index;
      game.phase = "move";
      game.moved = null;
      game.turn += 1;
      return schedule(game, now);
    }
    game.skipped.push(seat.id);
  }
  settle(game, map, now);
}

export function playWallBoard(game, id, move, now, reject = () => false) {
  if (game.phase === "finished" || !move || typeof move !== "object") return false;
  const seat = actor(game);
  if (seat.id !== id || seat.left) return reject("내 차례가 되면 말을 움직일 수 있어요.");
  if (game.phase === "setup" && move.action === "setup") {
    const allowed = setupKinds(game);
    const kind = move.kind ?? allowed[0];
    if (!allowed.includes(kind) || !Number.isInteger(move.cell) || move.cell < 0 || move.cell >= total ||
      game.pieces.some(piece => piece.cell === move.cell)) return reject("놓을 말과 비어 있는 칸을 골라 주세요.");
    game.pieces.push({ id, color: seat.color, kind, cell: move.cell });
    advanceSetup(game, now);
    return true;
  }
  if (game.phase === "move" && move.action === "move") {
    const option = choices(game, seat).find(path => path.from === move.from && path.to === move.to &&
      (path.break ?? null) === (move.break ?? null));
    if (!option) return reject("고른 말로 이동할 수 있는 칸을 선택해 주세요.");
    if (option.break) {
      game.walls.delete(option.break);
      seat.breaker = false;
    }
    game.pieces.find(piece => piece.cell === option.from).cell = option.to;
    game.moved = option.to;
    game.phase = "wall";
    game.turn += 1;
    schedule(game, now, true);
    return true;
  }
  if (game.phase === "wall" && move.action === "wall") {
    const option = borders(game.walls, game.moved).find(link => link.edge === move.edge);
    if (!option) return reject("이동한 칸에 맞닿은 빈 변에 벽을 놓아 주세요.");
    game.walls.add(option.edge);
    game.turns += 1;
    proceed(game, now, game.index + 1);
    return true;
  }
  return false;
}

function advanceSetup(game, now) {
  game.index += 1;
  if (game.index < game.setup.length) {
    game.turn += 1;
    return schedule(game, now);
  }
  proceed(game, now, game.seats.indexOf(game.setup[0]));
}

function distances(open, sources) {
  const steps = Array(total).fill(Infinity);
  for (const cell of sources) steps[cell] = 0;
  const queue = [...sources];
  for (let position = 0; position < queue.length; position += 1) {
    for (const to of open[queue[position]]) {
      if (steps[to] === Infinity) {
        steps[to] = steps[queue[position]] + 1;
        queue.push(to);
      }
    }
  }
  return steps;
}

// Bot estimate: a cell leans to the player whose nearest piece is strictly closest; equal distances lean to nobody.
function influence(ids, open, pieces) {
  const reach = ids.map(id => distances(open, pieces.filter(piece => piece.id === id).map(piece => piece.cell)));
  const owner = Array(total).fill(-1);
  const counts = ids.map(() => 0);
  for (let cell = 0; cell < total; cell += 1) {
    let best = Infinity;
    for (const [index, steps] of reach.entries()) {
      if (steps[cell] < best) {
        best = steps[cell];
        owner[cell] = index;
      } else if (steps[cell] === best) owner[cell] = -1;
    }
    if (owner[cell] >= 0) counts[owner[cell]] += 1;
  }
  return { owner, counts };
}

// A seat's standing on a board, in cells of lead. reply marks a board the rival moved last.
function outlook(game, id, walls, pieces, built, reply = false) {
  const map = territory(game, walls, pieces);
  const mine = map.entries.findIndex(entry => entry.id === id);
  const settled = map.entries[mine].points;
  if (map.entries.length === 1) return { value: settled, settled, live: true };
  const lead = values => values[mine] - Math.max(...values.filter((_, index) => index !== mine));
  if (!map.contested) {
    const margin = lead(map.entries.map(weight));
    return { value: margin + (margin > 0 ? decided : margin === 0 ? decided / 2 : reply ? -decided : closing), settled, live: false };
  }
  const { owner, counts } = influence(map.entries.map(entry => entry.id), map.open, pieces);
  const [a, b] = built ? built.split(":").map(cell => owner[cell]) : [-1, -1];
  let gaps = 0;
  for (let cell = 0; cell < total; cell += 1) {
    if (owner[cell] === mine) gaps += map.open[cell].filter(other => owner[other] !== mine).length;
  }
  return { value: lead(counts) - gaps * openBorder + (a !== b ? 0 : a === mine ? -clutter : a >= 0 ? clutter / 2 : 0), settled, live: true };
}

// Every move and wall a seat can make, best first. toll is what the move itself costs: a spent break and settled land given up.
function prospects(game, seat, walls, pieces) {
  const held = territory(game, walls, pieces).entries.find(entry => entry.id === seat.id).points;
  const list = [];
  for (const move of choices(game, seat, walls, pieces)) {
    const moved = pieces.map(piece => piece.cell === move.from ? { ...piece, cell: move.to } : piece);
    const base = new Set(walls);
    base.delete(move.break);
    for (const side of borders(base, move.to)) {
      const built = new Set(base).add(side.edge);
      const { value, settled, live } = outlook(game, seat.id, built, moved, side.edge);
      const toll = (move.break ? breakCost : 0) + (live ? Math.max(0, held - settled) * cutCost : 0);
      list.push({ move, edge: side.edge, walls: built, pieces: moved, live, toll, value: value - toll });
    }
  }
  return list.sort((a, b) => b.value - a.value);
}

function foresight(game, seat, option, depth) {
  if (!option.live) return option.value;
  const start = game.seats.indexOf(seat);
  for (let step = 1; step < game.seats.length; step += 1) {
    const rival = game.seats[(start + step) % game.seats.length];
    if (!playing(game, rival)) continue;
    const answers = prospects(game, rival, option.walls, option.pieces).slice(0, depth.replies);
    if (answers.length) return Math.min(...answers.map(reply => outlook(game, seat.id, reply.walls, reply.pieces, null, true).value)) - option.toll;
  }
  return option.value;
}

function scheme(game, seat) {
  const level = botLevel(seat, game.difficulty);
  let options = prospects(game, seat, game.walls, game.pieces);
  const depth = lookahead[level];
  if (depth) {
    options = options.slice(0, depth.candidates);
    for (const option of options) option.value = foresight(game, seat, option, depth);
    options.sort((a, b) => b.value - a.value);
  }
  const near = options.filter(option => option.value >= options[0].value - slack[level]);
  return game.random.pick(level === "easy" ? near.slice(0, Math.ceil(options.length / 2)) : near);
}

function placement(game, seat) {
  const level = botLevel(seat, game.difficulty);
  const ids = game.seats.filter(other => playing(game, other)).map(other => other.id);
  const mine = ids.indexOf(seat.id);
  const open = passages(game.walls);
  const options = Array.from({ length: total }, (_, cell) => cell).filter(cell => !game.pieces.some(piece => piece.cell === cell)).map(cell => {
    const { counts } = influence(ids, open, [...game.pieces, { id: seat.id, cell }]);
    const offset = Math.abs(cell % size - 3) + Math.abs(Math.floor(cell / size) - 3);
    return { cell, value: counts[mine] - Math.max(0, ...counts.filter((_, index) => index !== mine)) - offset / 10 };
  }).sort((a, b) => b.value - a.value);
  const pool = options.slice(0, atLeast(level, "hard") ? 2 : level === "normal" ? 5 : Math.ceil(options.length / 2));
  return { action: "setup", kind: game.random.pick(setupKinds(game)), cell: game.random.pick(pool).cell };
}

function automated(game, seat) {
  const random = game.random;
  if (game.phase === "setup") {
    if (seat.bot) return placement(game, seat);
    const open = Array.from({ length: total }, (_, index) => index).filter(cell => !game.pieces.some(piece => piece.cell === cell));
    return { action: "setup", kind: random.pick(setupKinds(game)), cell: random.pick(open) };
  }
  if (game.phase === "wall") {
    const options = borders(game.walls, game.moved);
    return { action: "wall", edge: (options.find(option => option.edge === game.plan) ?? random.pick(options)).edge };
  }
  if (seat.bot) {
    const choice = scheme(game, seat);
    game.plan = choice.edge;
    return { action: "move", ...choice.move };
  }
  const moves = choices(game, seat);
  const free = moves.filter(move => !move.break);
  return { action: "move", ...random.pick(free.length ? free : moves) };
}

export function advanceWallBoard(game, now) {
  while (game.dueAt !== null && now >= game.dueAt) {
    const seat = actor(game);
    const at = game.dueAt;
    if (!playing(game, seat)) {
      if (game.phase === "setup") advanceSetup(game, at);
      else proceed(game, at, game.index + 1);
    } else if (!playWallBoard(game, seat.id, automated(game, seat), at)) proceed(game, at, game.index + 1);
  }
}

export function leaveWallBoard(game, id, now) {
  const seat = game.seats.find(player => player.id === id);
  if (!seat || seat.left || game.phase === "finished") return;
  const acting = actor(game) === seat;
  seat.left = true;
  game.departed.push(id);
  game.pieces = game.pieces.filter(piece => piece.id !== id);
  const map = territory(game);
  if (map.entries.length <= 1) finish(game, map.entries);
  else if (!acting) return;
  else if (game.phase === "setup") advanceSetup(game, now);
  else proceed(game, now, game.index + 1);
}

export function wallBoardView(game, selfId) {
  const seat = game.phase === "finished" ? null : actor(game);
  const mine = seat?.id === selfId;
  const allowed = game.phase === "setup" ? setupKinds(game) : [];
  return {
    size, turn: game.turn, phase: game.phase, round: game.round, duel: game.duel, survivor: game.survivor,
    activeId: seat?.id ?? null,
    seats: game.seats.map(({ id, name, color, bot, botDifficulty, breaker, left }) => ({ id, name, color, bot, botDifficulty, breaker, left })),
    pieces: game.pieces, walls: [...game.walls], dueAt: game.dueAt,
    setupKind: allowed.length === 1 ? allowed[0] : null, setupKinds: allowed,
    moves: mine && game.phase === "move" ? choices(game, seat) : [],
    borders: mine && game.phase === "wall" ? borders(game.walls, game.moved) : [],
    moved: game.moved, skipped: game.skipped, standings: game.standings, closing: game.closing ?? null, result: game.result,
  };
}
