import { botLevel, botDueAt, scheduleBots } from "./bot-level.mjs";
import { GOMOKU_FIELDS, GOMOKU_SIZE, gomokuLine, gomokuOptions, gomokuWins } from "../public/gomoku-rules.js";
import { randomSource } from "./toolkit.mjs";

const turnTime = 90000;
const roundCoins = 10;
const automatedTime = { easy: 1350, normal: 940, hard: 700 };

export function createGomoku(players, seed, difficulty, now) {
  const random = randomSource(seed);
  const seats = random.shuffle(players).map(({ id, name, bot, botDifficulty }, color) => ({ id, name, bot, botDifficulty, color, coins: roundCoins, bid: null }));
  const board = Array(GOMOKU_FIELDS).fill(null);
  for (const index of [0, GOMOKU_SIZE - 1, GOMOKU_FIELDS - GOMOKU_SIZE, GOMOKU_FIELDS - 1]) board[index] = -1;
  const game = { board, seats, random, difficulty, phase: "target", round: 1, revision: 1, selector: 0, marks: [], past: null, result: null };
  schedule(game, now);
  return game;
}

function schedule(game, now) {
  game.dueAt = game.phase === "finished" ? null : now + turnTime;
  if (game.dueAt !== null) scheduleBots(game, now, automatedTime[game.difficulty]);
}

function finish(game, winners, lines = []) {
  game.phase = "finished";
  game.revision += 1;
  game.result = { winners, lines };
  game.dueAt = null;
  game.botAt = null;
}

function reveal(game, now) {
  for (const [index, cell] of game.marks.entries()) {
    const owner = game.seats.length === 1 ? 0 :
      game.seats[0].bid[index] === game.seats[1].bid[index] ? 1 - game.selector :
      Number(game.seats[1].bid[index] > game.seats[0].bid[index]);
    game.board[cell] = game.seats[owner].color;
  }
  const lines = game.seats.map(seat => gomokuWins(game.board, seat.color));
  const longest = Math.max(...lines.map(line => line.length));
  game.past = { cells: game.marks, round: game.round };
  if (longest) {
    finish(game, game.seats.filter((_, index) => lines[index].length === longest).map(seat => seat.id), lines.flat());
  } else if (!gomokuOptions(game.board).length) finish(game, game.seats.map(seat => seat.id));
  else {
    for (const seat of game.seats) {
      seat.coins = roundCoins + Math.floor((seat.coins - seat.bid.reduce((sum, coin) => sum + coin, 0)) / 2);
      seat.bid = null;
    }
    game.selector = (game.selector + 1) % game.seats.length;
    game.round += 1;
    game.revision += 1;
    game.marks = [];
    game.phase = "target";
    schedule(game, now);
  }
}

export function playGomoku(game, id, move, now) {
  const player = game.seats.find(seat => seat.id === id);
  if (!player || !move || typeof move !== "object") return false;
  if (game.phase === "target" && move.action === "target") {
    if (game.seats[game.selector] !== player) return false;
    const line = gomokuLine(game.board, move.start, move.end);
    if (!line) return false;
    game.marks = line;
    game.phase = "bid";
    game.revision += 1;
    schedule(game, now);
    return true;
  }
  if (game.phase !== "bid" || move.action !== "bid" || player.bid) return false;
  const { coins } = move;
  if (!Array.isArray(coins) || coins.length !== 3 || coins.some(coin => !Number.isInteger(coin) || coin < 1) ||
      coins.reduce((total, coin) => total + coin, 0) > player.coins) return false;
  player.bid = coins.slice();
  if (game.seats.every(seat => seat.bid)) reveal(game, now);
  return true;
}

function strength(board, index, color) {
  const test = board.slice();
  test[index] = color;
  if (gomokuWins(test, color).length) return 30;
  const x = index % GOMOKU_SIZE;
  const y = Math.floor(index / GOMOKU_SIZE);
  let adjacency = 0;
  for (let py = Math.max(0, y - 1); py <= Math.min(GOMOKU_SIZE - 1, y + 1); py += 1) {
    for (let px = Math.max(0, x - 1); px <= Math.min(GOMOKU_SIZE - 1, x + 1); px += 1) {
      if (board[py * GOMOKU_SIZE + px] === color) adjacency += 1;
    }
  }
  return adjacency;
}

function targets(game, seat) {
  const options = gomokuOptions(game.board);
  if (!seat.bot || botLevel(seat, game.difficulty) === "easy") return game.random.pick(options);
  const importance = new Map();
  for (const line of options) {
    for (const index of line) {
      if (!importance.has(index)) importance.set(index, strength(game.board, index, seat.color) +
        (botLevel(seat, game.difficulty) === "hard" ? strength(game.board, index, 1 - seat.color) * .55 : 0));
    }
  }
  let best = -Infinity;
  let selected;
  for (const line of options) {
    const value = line.reduce((sum, cell) => sum + importance.get(cell), game.random.int(0, 10) / 10);
    if (value > best) {
      best = value;
      selected = line;
    }
  }
  return selected;
}

function bid(game, seat) {
  const plan = [1, 1, 1];
  if (!seat.bot) return plan;
  const focus = botLevel(seat, game.difficulty) === "easy" ? game.random.int(0, 2) : game.marks
    .map((cell, index) => ({ index, rating: strength(game.board, cell, seat.color) + strength(game.board, cell, 1 - seat.color) / 2 + game.random.int(0, 3) }))
    .sort((a, b) => b.rating - a.rating)[0].index;
  plan[focus] += Math.min(seat.coins - 3, botLevel(seat, game.difficulty) === "hard" ? 7 : game.random.int(2, 5));
  return plan;
}

export function advanceGomoku(game, now) {
  while (game.dueAt !== null) {
    const limit = game.dueAt;
      if (game.phase === "target") {
      const seat = game.seats[game.selector];
      const at = seat.bot ? botDueAt(game, seat, game.difficulty) : limit;
      if (now < at) return;
      const line = targets(game, seat);
      playGomoku(game, seat.id, { action: "target", start: line[0], end: line[2] }, at);
    } else {
      const outstanding = game.seats.filter(seat => !seat.bid).sort((a, b) => (a.bot ? botDueAt(game, a, game.difficulty) : limit) - (b.bot ? botDueAt(game, b, game.difficulty) : limit));
      for (const seat of outstanding) {
        const at = seat.bot ? botDueAt(game, seat, game.difficulty) : limit;
        if (now < at) return;
        playGomoku(game, seat.id, { action: "bid", coins: bid(game, seat) }, at);
      }
    }
  }
}

export function leaveGomoku(game, id) {
  finish(game, game.seats.filter(seat => seat.id !== id).map(seat => seat.id));
}

export function gomokuView(game, selfId) {
  return {
    board: game.board, phase: game.phase, round: game.round, turn: game.revision, dueAt: game.dueAt,
    activeId: game.phase === "target" ? game.seats[game.selector].id : null,
    seats: game.seats.map(({ id, name, bot, color, bid }) => ({ id, name, bot, color, locked: Boolean(bid) })),
    coins: game.seats.find(seat => seat.id === selfId)?.coins,
    marks: game.marks, last: game.past, result: game.result,
  };
}
