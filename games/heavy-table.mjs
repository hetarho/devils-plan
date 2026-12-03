import { botLevel, botDueAt, scheduleBots } from "./bot-level.mjs";
import { randomSource, range, sum } from "./toolkit.mjs";

const tintCount = 3;
const resetInventory = seat => {
  seat.cards = range(7);
  seat.chips = [2, 2, 2, 1];
};
const botTimes = { easy: 1150, normal: 920, hard: 650 };

export function createHeavyTable(players, seed, difficulty, botDifficulty, now) {
  const random = randomSource(seed);
  const seats = random.shuffle(players).map(({ id, name, bot, botDifficulty }) => ({ id, name, botDifficulty, bot: Boolean(bot), choice: null,
    passed: false, penalty: 0, latestPenalty: 0, departed: false }));
  for (const seat of seats) resetInventory(seat);
  const game = {
    seats, random, phase: "select", turn: 1, round: 1, limit: 14, botDifficulty,
    stacks: difficulty === "hard" ? [[2], [3], [4]] : [[], [], []], queue: [],
    first: seats[0].id, nextFirst: seats[0].id, placed: [], result: null,
  };
  schedule(game, now);
  return game;
}

function schedule(game, now) {
  game.dueAt = now + (game.phase === "select" ? 120000 : 65000);
  scheduleBots(game, now, botTimes[game.botDifficulty]);
}

function startPlacement(game, now) {
  const first = game.seats.findIndex(seat => seat.id === game.first);
  const priority = seat => (game.seats.indexOf(seat) - first + game.seats.length) % game.seats.length;
  game.queue = game.seats.filter(seat => !seat.departed).sort((a, b) => Number(b.choice.tint === 3) - Number(a.choice.tint === 3) ||
    b.choice.weight - a.choice.weight || priority(a) - priority(b));
  game.phase = "place";
  game.turn += 1;
  schedule(game, now);
}

function nextRound(game, now) {
  const seats = game.seats.filter(seat => !seat.departed);
  if (game.round >= game.limit || seats.length < Math.min(2, game.seats.length)) {
    finalize(game);
    return;
  }
  game.round += 1;
  game.turn += 1;
  game.phase = "select";
  game.first = game.nextFirst;
  for (const seat of seats) {
    if (game.round === 8) resetInventory(seat);
    seat.choice = null;
    seat.passed = false;
  }
  schedule(game, now);
}

function finalize(game) {
  const ranked = game.seats.filter(seat => !seat.departed).sort((a, b) => a.penalty - b.penalty || a.latestPenalty - b.latestPenalty);
  game.result = {
    winners: ranked.filter(seat => seat.penalty === ranked[0].penalty && seat.latestPenalty === ranked[0].latestPenalty).map(seat => seat.id),
  };
  game.phase = "finished";
  game.turn += 1;
  game.dueAt = null;
}

export function playHeavyTable(game, id, move, now) {
  const seat = game.seats.find(entry => entry.id === id);
  if (!seat || seat.departed || !move || typeof move !== "object") return false;
  if (game.phase === "select" && move.action === "select" && !seat.choice) {
    const { weight, tint } = move;
    if (!Number.isInteger(weight) || !seat.cards.includes(weight) || !Number.isInteger(tint) || !seat.chips[tint]) return false;
    seat.cards.splice(seat.cards.indexOf(weight), 1);
    seat.chips[tint] -= 1;
    seat.choice = { weight, tint };
    if (game.seats.every(entry => entry.departed || entry.choice)) startPlacement(game, now);
    return true;
  }
  if (game.phase !== "place" || game.queue[0] !== seat) return false;
  if (move.action === "pass") {
    if (seat.passed || game.queue.length <= 1) return false;
    seat.passed = true;
    game.queue.shift();
    const position = game.queue.findIndex(entry => entry.passed);
    game.queue.splice(position < 0 ? game.queue.length : position, 0, seat);
    game.turn += 1;
    schedule(game, now);
    return true;
  }
  if (move.action !== "place" || !Number.isInteger(move.stack) || move.stack < 0 || move.stack >= tintCount ||
    (seat.choice.tint !== 3 && seat.choice.tint !== move.stack)) return false;
  const { weight } = seat.choice;
  const stack = game.stacks[move.stack];
  const penalty = sum(stack) + weight >= 13 ? stack.length : 0;
  if (penalty) {
    seat.penalty += penalty;
    seat.latestPenalty = game.turn;
    game.nextFirst = seat.id;
    game.stacks[move.stack] = [];
  }
  game.stacks[move.stack].push(weight);
  game.placed.push({ id, weight, stack: move.stack, round: game.round, penalty });
  game.queue.shift();
  if (game.queue.length) {
    game.turn += 1;
    schedule(game, now);
  } else nextRound(game, now);
  return true;
}

function bestStack(game) {
  const totals = game.stacks.map(sum);
  return totals.indexOf(Math.min(...totals));
}

function automated(game, seat) {
  if (game.phase === "place") {
    if (seat.bot && botLevel(seat, game.botDifficulty) !== "easy" && !seat.passed && game.queue.length > 1 && seat.choice.tint !== 3 &&
      sum(game.stacks[seat.choice.tint]) + seat.choice.weight >= 13) return { action: "pass" };
    return { action: "place", stack: seat.choice.tint === 3 ? bestStack(game) : seat.choice.tint };
  }
  const kinds = seat.chips.flatMap((amount, tint) => amount ? [tint] : []);
  if (!seat.bot || botLevel(seat, game.botDifficulty) === "easy") return { action: "select", weight: game.random.pick(seat.cards), tint: game.random.pick(kinds) };
  const stacks = game.stacks.map(sum);
  const options = kinds.flatMap(tint => seat.cards.map(weight => {
    const index = tint === 3 ? bestStack(game) : tint;
    const total = stacks[index] + weight;
    return { action: "select", weight, tint, score: total >= 13 ? -30 - game.stacks[index].length :
      (tint === 3 ? -3 : 0) + weight - total / 2 + game.random.int(0, 2) };
  }));
  options.sort((a, b) => b.score - a.score);
  return options[0];
}

export function advanceHeavyTable(game, now) {
  while (game.dueAt !== null) {
    const due = game.dueAt;
    if (game.phase === "select") {
      const progress = game.seats.filter(seat => !seat.departed && !seat.choice).sort((a, b) => (a.bot ? botDueAt(game, a) : due) - (b.bot ? botDueAt(game, b) : due));
      for (const seat of progress) {
        const at = seat.bot ? botDueAt(game, seat) : due;
        if (now < at) return;
        playHeavyTable(game, seat.id, automated(game, seat), at);
      }
    } else {
      const seat = game.queue[0];
      const at = seat.bot ? botDueAt(game, seat) : due;
      if (now < at) return;
      playHeavyTable(game, seat.id, automated(game, seat), at);
    }
  }
}

export function leaveHeavyTable(game, id, now) {
  const seat = game.seats.find(entry => entry.id === id);
  seat.departed = true;
  const remaining = game.seats.filter(entry => !entry.departed);
  if (remaining.length === 1) {
    finalize(game);
    return;
  }
  if (game.nextFirst === id) game.nextFirst = remaining[0].id;
  if (game.first === id) game.first = game.nextFirst;
  if (game.phase === "select" && remaining.every(entry => entry.choice)) startPlacement(game, now);
  else if (game.phase === "place" && game.queue.includes(seat)) {
    const active = game.queue[0] === seat;
    game.queue = game.queue.filter(entry => entry !== seat);
    if (!game.queue.length) nextRound(game, now);
    else if (active) {
      game.turn += 1;
      schedule(game, now);
    }
  }
}

export function heavyTableView(game, self) {
  const { phase, turn, round, limit, stacks, placed, result, dueAt } = game;
  const actor = game.queue[0];
  return {
    phase, turn, round, limit, stacks, placed, result, dueAt,
    seats: game.seats.map(({ id, name, bot, choice, penalty, passed, departed }) => ({
      id, name, bot, penalty, passed, departed, locked: Boolean(choice),
      ...(id === self || phase !== "select" ? { choice } : {}),
    })),
    activeId: phase === "place" ? actor.id : null,
    order: game.queue.map(({ id }) => id),
    inventory: game.seats.filter(({ id }) => id === self).map(({ chips, cards }) => ({ chips, cards }))[0],
  };
}
