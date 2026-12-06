import { atMost, botLevel, botDueAt, levelTable, scheduleBots } from "./bot-level.mjs";
import { randomSource, range, sum } from "./toolkit.mjs";

const tintCount = 3;
const wild = 3;
const capacity = 13;
const firstPrize = 4;
const selectTime = 180000;
const revealTime = 2600;
const placeTime = 65000;
const resetInventory = seat => {
  seat.cards = range(7);
  seat.chips = [2, 2, 2, 1];
};
const botTimes = levelTable({ beginner: 1550, easy: 1150, normal: 920, hard: 650, expert: 450 });
// How much a bot fears a rival toppling the stand it picks, and the most random weight it adds to a choice. Expert fears
// nothing: against the reference table the fear cost expert its place above hard (GAMES-20 calibration, T096).
const dangerWeight = levelTable({ beginner: 0, easy: 0, normal: 1, hard: 2, expert: 0 });
const jitter = levelTable({ beginner: 2, easy: 2, normal: 2, hard: 1, expert: 0 });
// The share of choices a bot makes the simple way, a random rock with a random plain chip, instead of reading the stands.
// Beginner and easy always choose this way; normal does on most choices (GAMES-20 calibration, T096).
const simpleShare = levelTable({ beginner: 1, easy: 1, normal: .8, hard: 0, expert: 0 });

// The broadcast has no difficulty levels: every level plays the same rule card. `pieces` is unused because no piece is
// spent in this match. `options.first` names the seat that holds the first-player marker in round one.
export function createHeavyTable(players, seed, difficulty, botDifficulty, now, pieces, options = {}) {
  const random = randomSource(seed);
  const seats = random.shuffle(players).map(({ id, name, bot, botDifficulty }) => ({ id, name, botDifficulty, bot: Boolean(bot), choice: null,
    passed: false, penalty: 0, latestPenalty: 0, departed: false }));
  for (const seat of seats) resetInventory(seat);
  const first = (seats.find(seat => seat.id === options.first) ?? seats[0]).id;
  const game = {
    seats, random, phase: "select", turn: 1, round: 1, limit: 14, botDifficulty,
    stacks: [[], [], []], queue: [], first, nextFirst: first, placed: [], strikes: 0, leavers: [], result: null,
  };
  schedule(game, now);
  return game;
}

function schedule(game, now) {
  game.dueAt = now + ({ select: selectTime, reveal: revealTime }[game.phase] ?? placeTime);
  scheduleBots(game, now, botTimes[botLevel(undefined, game.botDifficulty)]);
}

// Chips are shown first. The cards and the placement order follow when this short step ends.
function startReveal(game, now) {
  game.phase = "reveal";
  game.turn += 1;
  schedule(game, now);
}

function startPlacement(game, now) {
  const first = game.seats.findIndex(seat => seat.id === game.first);
  const priority = seat => (game.seats.indexOf(seat) - first + game.seats.length) % game.seats.length;
  game.queue = game.seats.filter(seat => !seat.departed).sort((a, b) => Number(b.choice.tint === wild) - Number(a.choice.tint === wild) ||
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

// Fewer penalty points rank higher. On equal points the player penalised more recently ranks lower. Players who were
// never penalised stay level: they share first place and keep seat order in `ranking`.
function finalize(game) {
  const ranked = game.seats.filter(seat => !seat.departed).sort((a, b) => a.penalty - b.penalty || a.latestPenalty - b.latestPenalty);
  const winners = ranked.filter(seat => seat.penalty === ranked[0].penalty && seat.latestPenalty === ranked[0].latestPenalty).map(seat => seat.id);
  const span = Math.max(1, game.seats.length - 1);
  game.result = {
    winners,
    ranking: [...ranked.map(seat => seat.id), ...[...game.leavers].reverse()],
    scores: Object.fromEntries(game.seats.map(seat => [seat.id, seat.departed ? 0 :
      winners.includes(seat.id) ? 1 : 1 - ranked.indexOf(seat) / span])),
    pieces: Object.fromEntries((game.seats.length > 1 ? winners : []).map(id => [id, Math.floor(firstPrize / winners.length)])),
  };
  game.phase = "finished";
  game.turn += 1;
  game.dueAt = null;
}

// A rock with a colour chip that can no longer pass has nothing to decide, so the table places it like a dealer would.
function forced(game, seat) {
  return seat.choice.tint !== wild && (seat.passed || game.queue.length <= 1);
}

export function playHeavyTable(game, id, move, now, reject = () => false) {
  const seat = game.seats.find(entry => entry.id === id);
  if (!seat || seat.departed || !move || typeof move !== "object") return false;
  if (game.phase === "select" && move.action === "select" && !seat.choice) {
    const { weight, tint } = move;
    if (!Number.isInteger(weight) || !seat.cards.includes(weight)) return reject("아직 쓰지 않은 무게 카드를 골라 주세요.");
    if (!Number.isInteger(tint) || !seat.chips[tint]) return reject("남아 있는 색 칩을 골라 주세요.");
    seat.cards.splice(seat.cards.indexOf(weight), 1);
    seat.chips[tint] -= 1;
    seat.choice = { weight, tint };
    if (game.seats.every(entry => entry.departed || entry.choice)) startReveal(game, now);
    return true;
  }
  if (game.phase === "select" && seat.choice) return reject("이미 바위와 색 칩을 골랐어요.");
  if (game.phase !== "place" || game.queue[0] !== seat) return reject("내 차례가 되면 바위를 올릴 수 있어요.");
  if (move.action === "pass") {
    if (seat.passed) return reject("이번 차례에는 이미 한 번 넘겼어요.");
    if (game.queue.length <= 1) return reject("마지막 순서에는 차례를 넘길 수 없어요.");
    seat.passed = true;
    game.queue.shift();
    const position = game.queue.findIndex(entry => entry.passed);
    game.queue.splice(position < 0 ? game.queue.length : position, 0, seat);
    game.turn += 1;
    schedule(game, now);
    return true;
  }
  if (move.action !== "place" || !Number.isInteger(move.stack) || move.stack < 0 || move.stack >= tintCount ||
    (seat.choice.tint !== wild && seat.choice.tint !== move.stack)) return reject("바위와 같은 색의 받침대를 골라 주세요.");
  const { weight, tint } = seat.choice;
  const stack = game.stacks[move.stack];
  const penalty = sum(stack) + weight >= capacity ? stack.length : 0;
  if (penalty) {
    seat.penalty += penalty;
    game.strikes += 1;
    seat.latestPenalty = game.strikes;
    game.nextFirst = seat.id;
    game.stacks[move.stack] = [];
  }
  game.stacks[move.stack].push(weight);
  game.placed.push({ id, weight, tint, stack: move.stack, round: game.round, penalty });
  game.queue.shift();
  if (game.queue.length) {
    game.turn += 1;
    schedule(game, now);
  } else nextRound(game, now);
  return true;
}

// A rainbow rock goes where it does not topple a stand. If every stand topples, it takes the fewest rocks.
function wildStack(game, weight) {
  const totals = game.stacks.map(sum);
  const safe = range(tintCount).filter(index => totals[index] + weight < capacity);
  if (safe.length) return safe.sort((a, b) => totals[a] - totals[b])[0];
  return range(tintCount).sort((a, b) => game.stacks[a].length - game.stacks[b].length)[0];
}

function automated(game, seat) {
  const level = seat.bot ? botLevel(seat, game.botDifficulty) : "easy";
  if (game.phase === "place") {
    const { weight, tint } = seat.choice;
    const stack = tint === wild ? wildStack(game, weight) : tint;
    const topples = sum(game.stacks[stack]) + weight >= capacity;
    if (seat.bot && !atMost(level, "easy") && topples && !seat.passed && game.queue.length > 1) return { action: "pass" };
    return { action: "place", stack };
  }
  const kinds = seat.chips.flatMap((amount, tint) => amount ? [tint] : []);
  const totals = game.stacks.map(sum);
  // Only a level with a share between none and all draws for it, so the other levels keep their random sequence.
  const share = simpleShare[level];
  if (share >= 1 || share > 0 && game.random.int(1, 100) <= share * 100) {
    const plain = kinds.filter(tint => tint !== wild);
    const pool = plain.length ? plain : kinds;
    // About half the time beginner reads the public stands backwards and picks the colour of the heaviest one.
    const heaviest = pool.filter(tint => tint === wild || totals[tint] === Math.max(...pool.map(other => totals[other] ?? 0)));
    const tints = level === "beginner" && heaviest.length && game.random.int(0, 1) ? heaviest : pool;
    return { action: "select", weight: game.random.pick(seat.cards), tint: game.random.pick(tints) };
  }
  const rivals = game.seats.filter(entry => !entry.departed).length - 1;
  const options = kinds.flatMap(tint => seat.cards.map(weight => {
    const index = tint === wild ? wildStack(game, weight) : tint;
    const total = totals[index] + weight;
    const rocks = game.stacks[index].length;
    if (total >= capacity) return { action: "select", weight, tint, score: -20 - 4 * rocks };
    // A rival who places an equal or heavier rock on the same stand first can push this rock over the limit.
    const exposed = weight > 0 && totals[index] + 2 * weight >= capacity;
    const danger = exposed && tint !== wild ? Math.min(.8, rivals * (7 - weight) / 21) * (rocks + 1) * dangerWeight[level] : 0;
    return { action: "select", weight, tint, score: (weight ? weight * 1.2 : -2) + (capacity - 1 - total) / 4 - danger -
      (tint === wild ? 4 : 0) + game.random.int(0, jitter[level]) };
  }));
  options.sort((a, b) => b.score - a.score);
  const { action, weight, tint } = options[0];
  return { action, weight, tint };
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
    } else if (game.phase === "reveal") {
      if (now < due) return;
      startPlacement(game, due);
    } else {
      const seat = game.queue[0];
      const at = seat.bot || forced(game, seat) ? botDueAt(game, seat) : due;
      if (now < at) return;
      playHeavyTable(game, seat.id, automated(game, seat), at);
    }
  }
}

export function leaveHeavyTable(game, id, now) {
  const seat = game.seats.find(entry => entry.id === id);
  if (!seat || seat.departed || game.result) return;
  seat.departed = true;
  game.leavers.push(id);
  const remaining = game.seats.filter(entry => !entry.departed);
  if (remaining.length <= 1) {
    finalize(game);
    return;
  }
  const index = game.seats.indexOf(seat);
  const heir = range(game.seats.length).map(step => game.seats[(index + step) % game.seats.length]).find(entry => !entry.departed).id;
  if (game.nextFirst === id) game.nextFirst = heir;
  if (game.first === id) game.first = heir;
  if (game.phase === "select" && remaining.every(entry => entry.choice)) startReveal(game, now);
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
  const actor = phase === "place" ? game.queue[0] : undefined;
  const open = phase === "place" || phase === "finished";
  return {
    phase, turn, round, limit, stacks, placed, result, dueAt, firstId: game.first,
    seats: game.seats.map(({ id, name, bot, choice, penalty, passed, departed }) => ({
      id, name, bot, penalty, passed, departed, locked: Boolean(choice),
      ...(choice && phase !== "select" && { chip: choice.tint }),
      ...(choice && (id === self || open) && { choice }),
    })),
    activeId: actor?.id ?? null,
    forced: Boolean(actor && forced(game, actor)),
    order: game.queue.map(({ id }) => id),
    inventory: game.seats.filter(({ id }) => id === self).map(({ chips, cards }) => ({ chips, cards }))[0],
  };
}
