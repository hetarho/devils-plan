import { atLeast, atMost, botLevel, botDueAt, levelTable, scheduleBots } from "./bot-level.mjs";
import { GOMOKU_AXES, GOMOKU_FIELDS, GOMOKU_SIZE, gomokuField, gomokuLine, gomokuOptions, gomokuWins } from "../public/gomoku-rules.js";
import { randomSource } from "./toolkit.mjs";

const turnTime = 90000;
const roundCoins = 10;
const minimumBid = 1;
const returnPieces = 5;
const five = 10000;
const patterns = [[], [0, 1, 3], [0, 8, 30], [0, 60, 300], [0, 400, 2000]];
const automatedTime = levelTable({ beginner: 1850, easy: 1350, normal: 940, hard: 700, expert: 500 });
// The most random weight added to a line's value when a bot chooses its target, in tenths.
const targetNoise = levelTable({ beginner: 180, easy: 90, normal: 10, hard: 10, expert: 10 });
// How much of the rival's shape on a point a bot counts against marking it.
const targetGuard = levelTable({ beginner: 0, easy: 0, normal: 0, hard: .5, expert: 1 });
// How many coins a bot's planned budget may stray either way. Beginner bids at random instead.
const budgetSwing = levelTable({ beginner: 5, easy: 5, normal: 2, hard: 0, expert: 0 });

// The broadcast gave the first choice to whoever had waited longer; options.first names that player, otherwise it is drawn.
export function createGomoku(players, seed, difficulty, now, pieces, options = {}) {
  const random = randomSource(seed);
  const order = random.shuffle(players).sort((a, b) => (b.id === options.first) - (a.id === options.first));
  const seats = order.map(({ id, name, bot, botDifficulty }, color) => ({ id, name, bot, botDifficulty, color, coins: roundCoins, bid: null }));
  const game = { board: Array(GOMOKU_FIELDS).fill(null), seats, random, difficulty, phase: "target", round: 1, revision: 1, selector: 0, marks: [], past: null, result: null };
  schedule(game, now);
  return game;
}

function schedule(game, now) {
  game.dueAt = game.phase === "finished" ? null : now + turnTime;
  if (game.dueAt !== null) scheduleBots(game, now, automatedTime[botLevel(undefined, game.difficulty)]);
}

function finish(game, winners, reason, lines = [], left = []) {
  const place = id => left.includes(id) ? 2 : Number(winners.length !== 1 || winners[0] !== id);
  game.phase = "finished";
  game.revision += 1;
  game.result = {
    winners, lines, reason,
    ranking: game.seats.map(seat => seat.id).sort((a, b) => place(a) - place(b)),
    pieces: game.seats.length > 1 && winners.length === 1 ? { [winners[0]]: returnPieces } : {},
  };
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
  const most = Math.max(...lines.map(line => line.length));
  game.past = { cells: game.marks, round: game.round };
  if (most) {
    const winners = game.seats.filter((_, index) => lines[index].length === most).map(seat => seat.id);
    finish(game, winners, winners.length === 1 ? "five" : "tie", lines.flat());
  } else if (!gomokuOptions(game.board).length) finish(game, game.seats.map(seat => seat.id), "blocked");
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

export function playGomoku(game, id, move, now, reject = () => false) {
  const player = game.seats.find(seat => seat.id === id);
  if (!player || !move || typeof move !== "object") return false;
  if (game.phase === "target" && move.action === "target") {
    if (game.seats[game.selector] !== player) return reject("지점을 고를 차례인 참가자를 기다려 주세요.");
    const line = gomokuLine(game.board, move.start, move.end);
    if (!line) return reject("한 줄에 이어진 빈 지점 세 곳을 골라 주세요.");
    game.marks = line;
    game.phase = "bid";
    game.revision += 1;
    schedule(game, now);
    return true;
  }
  if (player.bid) return reject("이미 세 지점의 칩을 제출했어요.");
  if (game.phase !== "bid" || move.action !== "bid") return reject("지점 세 곳이 정해지면 칩을 걸 수 있어요.");
  const { coins } = move;
  if (!Array.isArray(coins) || coins.length !== 3 || coins.some(coin => !Number.isInteger(coin) || coin < minimumBid)) {
    return reject(`지점 세 곳에 각각 칩 ${minimumBid}개 이상을 걸어 주세요.`);
  }
  if (coins.reduce((total, coin) => total + coin, 0) > player.coins) return reject("걸려는 칩이 보유한 칩보다 많아요.");
  player.bid = coins.slice();
  if (game.seats.every(seat => seat.bid)) reveal(game, now);
  return true;
}

// Bot estimate of one stone: the longest run it would join on each axis, counted only where exactly five can still fit.
function shape(board, index, color) {
  const x = index % GOMOKU_SIZE;
  const y = Math.floor(index / GOMOKU_SIZE);
  const at = (step, dx, dy) => board[gomokuField(x + step * dx, y + step * dy)];
  let value = 0;
  for (const [dx, dy] of GOMOKU_AXES) {
    let run = 1;
    let room = 0;
    let open = 0;
    for (const sign of [1, -1]) {
      let step = sign;
      while (at(step, dx, dy) === color) step += sign;
      run += Math.abs(step) - 1;
      open += Number(at(step, dx, dy) === null);
      for (let reach = 0; reach < 4 && [null, color].includes(at(step + reach * sign, dx, dy)); reach += 1) room += 1;
    }
    value += run === 5 ? five : run > 5 || run + room < 5 ? 0 : patterns[run][open];
  }
  return value;
}

function centre(index) {
  const middle = (GOMOKU_SIZE - 1) / 2;
  return -(Math.abs(index % GOMOKU_SIZE - middle) + Math.abs(Math.floor(index / GOMOKU_SIZE) - middle)) / 20;
}

function targets(game, seat) {
  const options = gomokuOptions(game.board);
  if (!seat.bot) return game.random.pick(options);
  const level = botLevel(seat, game.difficulty);
  const worth = new Map();
  for (const cell of new Set(options.flat())) {
    worth.set(cell, shape(game.board, cell, seat.color) + centre(cell) -
      targetGuard[level] * shape(game.board, cell, 1 - seat.color));
  }
  let best = -Infinity;
  let selected;
  for (const line of options) {
    const value = line.reduce((sum, cell) => sum + worth.get(cell), game.random.int(0, targetNoise[level]) / 10);
    if (value > best) {
      best = value;
      selected = line;
    }
  }
  return selected;
}

// Stones that would finish exactly five when one side takes them together count as decisive for both sides.
function decisive(game, color) {
  const boost = game.marks.map(() => 0);
  for (let subset = 1; subset < 8; subset += 1) {
    const cells = game.marks.filter((_, index) => subset & (1 << index));
    const board = game.board.slice();
    for (const cell of cells) board[cell] = color;
    if (!gomokuWins(board, color).length) continue;
    for (const [index, cell] of game.marks.entries()) {
      if (cells.includes(cell)) boost[index] = Math.max(boost[index], five / cells.length ** 2);
    }
  }
  return boost;
}

function bid(game, seat) {
  const plan = game.marks.map(() => minimumBid);
  const spare = seat.coins - minimumBid * plan.length;
  if (!seat.bot || spare <= 0) return plan;
  const level = botLevel(seat, game.difficulty);
  if (atMost(level, "beginner")) {
    for (let coin = game.random.int(1, Math.min(spare, 6)); coin > 0; coin -= 1) plan[game.random.int(0, 2)] += 1;
    return plan;
  }
  const rival = 1 - seat.color;
  const [attack, defence] = [decisive(game, seat.color), decisive(game, rival)];
  const stakes = game.marks.map((cell, index) => Math.max(attack[index], shape(game.board, cell, seat.color)) +
    Math.max(defence[index], shape(game.board, cell, rival)) * (atLeast(level, "hard") ? 1 : .7));
  const top = Math.max(...stakes);
  const share = top >= five / 9 ? 1 : top >= 300 ? .75 : top >= 60 ? .5 : top >= 8 ? .35 : .2;
  const budget = Math.max(0, Math.min(spare, Math.round(spare * share) + (budgetSwing[level] ? game.random.int(-budgetSwing[level], budgetSwing[level]) : 0)));
  const weights = stakes.map(stake => top >= five / 9 && stake < top / 4 ? 0 : stake + 1);
  const total = weights.reduce((sum, value) => sum + value, 0);
  let left = budget;
  for (const [index, value] of weights.entries()) {
    const coins = Math.floor(budget * value / total);
    plan[index] += coins;
    left -= coins;
  }
  plan[stakes.indexOf(top)] += left;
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
  if (game.phase === "finished" || !game.seats.some(seat => seat.id === id)) return;
  finish(game, game.seats.filter(seat => seat.id !== id).map(seat => seat.id), "left", [], [id]);
}

export function gomokuView(game, selfId) {
  const mine = game.seats.find(seat => seat.id === selfId);
  const selector = game.seats[game.selector].id;
  return {
    size: GOMOKU_SIZE, board: game.board, phase: game.phase, round: game.round, turn: game.revision, dueAt: game.dueAt,
    activeId: game.phase === "target" ? selector : null,
    selectorId: game.phase === "finished" ? null : selector,
    seats: game.seats.map(({ id, name, bot, color, bid }) => ({ id, name, bot, color, locked: Boolean(bid) })),
    coins: mine?.coins, bid: mine?.bid ?? null,
    marks: game.marks, last: game.past, result: game.result,
  };
}
