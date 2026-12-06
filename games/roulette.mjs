import { botLevel, levelTable } from "./bot-level.mjs";
import { randomSource, range } from "./toolkit.mjs";

const startingCredits = 16;
const swapThreshold = 6;
const botDelay = levelTable({ beginner: 1450, easy: 1050, normal: 650, hard: 450, expert: 300 });
const humanDelay = 60000;
const choiceDelay = 30000;
// Bot level calibration (GAMES-20, T079, spec/reports/261206-botcal.md) against five reference seats.
// Chance of a random affordable action instead of the level's rule.
const slip = levelTable({ beginner: 1, easy: 1, normal: 1 / 3, hard: 0, expert: 0 });
// Chance that a seat on a tile its checks showed as a penalty checks that tile again instead of leaving.
const doubt = levelTable({ beginner: .5, easy: 0, normal: 0, hard: 0, expert: 0 });
// Chance of leaving a penalty tile through the shared pool instead of turning the ring, and whether an unseen tile is
// checked privately while credits last. Both cost survival in the calibration, so `expert` turns the ring and checks
// publicly, and `hard` keeps them as its step below.
const quietEscape = levelTable({ beginner: 0, easy: 0, normal: 0, hard: 1 / 3, expert: 0 });
const privateCheck = levelTable({ beginner: false, easy: false, normal: false, hard: true, expert: false });

export const TOOLS = Object.freeze({
  public: { label: "공개 확인", cost: 1, pair: true },
  private: { label: "비공개 확인", cost: 2, pair: true },
  rotate1: { label: "한 칸 회전", cost: 3, steps: 1 },
  rotate2: { label: "두 칸 회전", cost: 4, steps: 2 },
  swap: { label: "비공개 교환 적립", min: 1, max: 3 },
});

// The broadcast table has six seats, six tiles with two penalties, and ends when three players are out of credits.
// A smaller table keeps one tile per seat so that every penalty still lands on a player. A lone player practises on
// the six-tile ring with five empty seats.
function layout(count) {
  if (count < 2) return { size: 6, penalties: 2, exhaustion: 1 };
  return { size: count, penalties: count >= 5 ? 2 : 1, exhaustion: Math.ceil(count / 2) };
}

// `pieces` is unused: no piece is spent in this match.
export function createRoulette(players, seed, difficulty, now, pieces) {
  const random = randomSource(seed);
  const seats = random.shuffle(players).map(({ id, name, bot, botDifficulty }) => ({
    id, name, botDifficulty, bot: Boolean(bot), credits: startingCredits, left: false,
  }));
  const { size, penalties, exhaustion } = layout(seats.length);
  const penaltyTiles = random.shuffle(range(size)).slice(0, penalties);
  const game = {
    seats, difficulty, random, size, exhaustion, hazards: range(size).map(tile => penaltyTiles.includes(tile)),
    offset: 0, pool: 0, current: 0, turn: 1, log: [], pending: null, leavers: [], result: null,
  };
  game.dueAt = now + delay(game, seats[0]);
  return game;
}

function delay(game, seat) {
  return seat.bot ? botDelay[botLevel(seat, game.difficulty)] : humanDelay;
}

function tileAtSeat(game, seat) {
  return (seat - game.offset + game.size) % game.size;
}

function pairAt(game, tile) {
  return [tile, (tile + 1) % game.size];
}

function inspection(game, tile) {
  return pairAt(game, tile).map(index => ({ tile: index + 1, penalty: game.hazards[index] }));
}

export function rouletteMoveError(game, value) {
  if (!value || typeof value !== "object" || typeof value.tool !== "string" || !Object.hasOwn(TOOLS, value.tool)) {
    return "사용할 도구를 먼저 골라 주세요.";
  }
  const { tool, tile, amount } = value;
  const entry = TOOLS[tool];
  const onRing = Number.isInteger(tile) && tile >= 0 && tile < game.size;
  if (game.pending) return tool === "swap" && onRing ? undefined : "바꿀 두 번째 타일을 골라 주세요.";
  const { credits } = game.seats[game.current];
  if (tool === "swap") {
    if (!Number.isInteger(amount) || amount < entry.min || amount > entry.max) {
      return `교환에 쓸 크레딧을 ${entry.min}~${entry.max}개 사이에서 골라 주세요.`;
    }
    if (amount > credits) return "보유한 크레딧보다 많이 쓸 수 없어요.";
    if (tile !== undefined && !onRing) return "교환할 타일을 원판에서 골라 주세요.";
  } else {
    if (entry.pair && !onRing) return "확인할 타일을 원판에서 골라 주세요.";
    if (entry.cost > credits) return "도구를 쓰기에는 크레딧이 부족해요.";
  }
}

export function validTurn(game, value) {
  return !rouletteMoveError(game, value);
}

function roundFor(game) {
  return Math.ceil(Math.floor(game.turn) / game.seats.length);
}

// Tiles are opened from tile 1 clockwise. Players away from a penalty tile survive and earn one piece each.
function finish(game) {
  const hit = seat => game.hazards[tileAtSeat(game, game.seats.indexOf(seat))];
  const present = game.seats.filter(seat => !seat.left);
  const survivors = present.filter(seat => !hit(seat));
  const result = game.seats.map(seat => ({ id: seat.id, survived: !hit(seat) }));
  result.ranking = [...survivors.map(seat => seat.id), ...present.filter(hit).map(seat => seat.id), ...[...game.leavers].reverse()];
  result.scores = Object.fromEntries(game.seats.map(seat => [seat.id, Number(survivors.includes(seat))]));
  result.pieces = Object.fromEntries((game.seats.length > 1 ? survivors : []).map(seat => [seat.id, 1]));
  game.result = result;
}

function nextSeat(game, now) {
  if (game.seats.filter(seat => !seat.credits).length >= game.exhaustion) {
    finish(game);
    return;
  }
  do {
    game.turn += 1;
    const firstSeat = roundFor(game) - 1;
    const turnInRound = (game.turn - 1) % game.seats.length;
    game.current = (firstSeat + turnInRound) % game.seats.length;
    const seat = game.seats[game.current];
    if (!seat.credits) game.log.push({ turn: game.turn, actor: seat.id, name: seat.name, tool: "pass", label: "자동 패스" });
  } while (!game.seats[game.current].credits);
  game.dueAt = now + delay(game, game.seats[game.current]);
}

// The seat whose deposit fills the pool names two neighbouring tiles. Without a tile the right lapses.
function settleExchange(game, tile, now) {
  const { event } = game.pending;
  game.pending = null;
  game.turn = Math.floor(game.turn);
  if (tile === undefined) event.forfeited = true;
  else {
    const [first, second] = pairAt(game, tile);
    [game.hazards[first], game.hazards[second]] = [game.hazards[second], game.hazards[first]];
    event.pair = [first + 1, second + 1];
  }
  event.swapped = tile !== undefined;
  game.log.push(event);
  nextSeat(game, now);
}

export function playTurn(game, { tool, tile, amount }, now, timedOut = false) {
  if (game.pending) {
    settleExchange(game, tile, now);
    return;
  }
  const seat = game.seats[game.current];
  const { label, cost, steps } = TOOLS[tool];
  const event = { turn: game.turn, actor: seat.id, name: seat.name, tool, label };
  if (timedOut) event.timedOut = true;
  if (tool === "swap") {
    seat.credits -= amount;
    game.pool += amount;
    event.amount = amount;
    if (game.pool >= swapThreshold) {
      // Credits beyond the threshold are lost with the pool.
      game.pool = 0;
      game.pending = { event, publicDueAt: game.dueAt };
      if (tile !== undefined) {
        settleExchange(game, tile, now);
        return;
      }
      game.turn += .5;
      game.dueAt = now + choiceDelay;
      return;
    }
    event.swapped = false;
  } else {
    seat.credits -= cost;
    if (steps) game.offset = (game.offset + steps) % game.size;
    else event.tiles = inspection(game, tile);
  }
  game.log.push(event);
  nextSeat(game, now);
}

// What a seat can know: every public check, its own private checks, and the tiles it exchanged itself.
function knownTiles(game, seat) {
  const known = new Map();
  for (const event of game.log) {
    const mine = event.actor === seat.id;
    if (event.tiles && (mine || event.tool === "public")) for (const { tile, penalty } of event.tiles) known.set(tile - 1, penalty);
    if (mine && event.swapped) {
      const [first, second] = event.pair.map(tile => tile - 1);
      const moved = [[first, known.get(second)], [second, known.get(first)]];
      for (const [tile, penalty] of moved) {
        if (penalty === undefined) known.delete(tile);
        else known.set(tile, penalty);
      }
    }
  }
  return known;
}

function automatedMove(game, seat) {
  const { size, random } = game;
  const mine = tileAtSeat(game, game.current);
  if (!seat.bot) return { tool: "public", tile: mine };
  const level = botLevel(seat, game.difficulty);
  const most = Math.min(seat.credits, TOOLS.swap.max);
  const available = [
    { tool: "public", tile: mine },
    { tool: "private", tile: mine },
    { tool: "rotate1" },
    { tool: "rotate2" },
    { tool: "swap", tile: random.int(0, size - 1), amount: random.int(1, most) },
  ].filter(value => validTurn(game, value));
  const chance = value => value >= 1 || (value > 0 && random.int(0, 999) < value * 1000);
  const known = knownTiles(game, seat);
  if (doubt[level] && known.get(mine) === true) {
    // It checks its own tile again even when its checks already showed a penalty there.
    const recheck = available.filter(({ tool }) => tool === "public" || tool === "private");
    if (recheck.length && chance(doubt[level])) return random.pick(recheck);
  }
  if (chance(slip[level])) return random.pick(available);

  const after = steps => known.get((mine - steps % size + size) % size);
  const next = (mine + 1) % size;
  const previous = (mine + size - 1) % size;
  if (after(0) === true) {
    // Leave a penalty tile by turning the ring, or quietly by trading it to a neighbour through the shared pool.
    const escape = [next, previous].find(tile => known.get(tile) === false) ?? [next, previous].find(tile => !known.has(tile));
    const deposit = escape === undefined ? undefined : { tool: "swap", tile: escape === next ? mine : previous, amount: most };
    if (deposit && seat.credits >= swapThreshold && chance(quietEscape[level])) return deposit;
    for (const wanted of [false, undefined]) {
      const turn = available.find(({ tool }) => TOOLS[tool].steps % size && after(TOOLS[tool].steps) === wanted);
      if (turn) return turn;
    }
    return deposit ?? available[0];
  }
  if (after(0) === undefined) {
    const tile = known.has(next) && !known.has(previous) ? previous : mine;
    return { tool: privateCheck[level] && seat.credits > swapThreshold ? "private" : "public", tile };
  }
  const unseen = range(size).find(tile => !known.has(tile));
  return { tool: "public", tile: unseen === undefined ? mine : known.has((unseen + 1) % size) ? (unseen + size - 1) % size : unseen };
}

export function advanceRoulette(game, now) {
  while (!game.result && now >= game.dueAt) {
    const seat = game.seats[game.current];
    if (game.pending) settleExchange(game, undefined, game.dueAt);
    else playTurn(game, automatedMove(game, seat), game.dueAt, !seat.bot);
  }
}

export function leaveRoulette(game, id, now) {
  const seat = game.seats.find(player => player.id === id);
  if (!seat || seat.left || game.result) return;
  seat.left = true;
  seat.credits = 0;
  game.leavers.push(id);
  if (game.seats[game.current] !== seat) return;
  if (game.pending) settleExchange(game, undefined, now);
  else nextSeat(game, now);
}

export function rouletteView(game, selfId) {
  const viewer = game.seats.find(seat => seat.id === selfId);
  const choosing = Boolean(game.pending) && game.seats[game.current] === viewer;
  return {
    credits: viewer?.credits,
    activeId: game.result ? null : game.seats[game.current].id,
    round: roundFor(game),
    tileCount: game.size,
    penaltyCount: game.hazards.filter(Boolean).length,
    exhaustionLimit: game.exhaustion,
    positions: range(game.size).map(index => tileAtSeat(game, index) + 1),
    // Only the seat that won the exchange sees the extra half step, so the others cannot tell that it happened.
    turn: choosing ? game.turn : Math.floor(game.turn),
    dueAt: game.pending && !choosing ? game.pending.publicDueAt : game.dueAt,
    choosing,
    tools: TOOLS,
    seats: game.seats.map(({ id, name, bot }, index) => ({
      id, name, bot, position: index, tile: tileAtSeat(game, index) + 1,
    })),
    log: game.log.map(event => {
      if (event.actor === selfId || (event.tool !== "private" && event.tool !== "swap" && event.tool !== "pass")) return event;
      const { turn, actor, name } = event;
      return { turn, actor, name, label: "비공개 행동" };
    }),
    opened: game.result ? range(game.size).map(tile => ({
      tile: tile + 1, id: game.seats[(tile + game.offset) % game.size]?.id ?? null, penalty: game.hazards[tile],
    })) : undefined,
    result: game.result,
  };
}
