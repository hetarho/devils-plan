import { botLevel } from "./bot-level.mjs";
import { randomSource, range } from "./toolkit.mjs";

const seatCount = 6;
const startingCredits = 16;
const swapThreshold = 6;
const botDelay = { easy: 1050, normal: 650, hard: 450 };
const humanDelay = 60000;

export const TOOLS = Object.freeze({
  public: { label: "공개 확인", cost: 1, pair: true },
  private: { label: "비공개 확인", cost: 2, pair: true },
  rotate1: { label: "한 칸 회전", cost: 3, steps: 1 },
  rotate2: { label: "두 칸 회전", cost: 4, steps: 2 },
  swap: { label: "비공개 교환 적립", pair: true },
});

export function createRoulette(players, seed, difficulty, now) {
  const random = randomSource(seed);
  const seats = [players[0], ...random.shuffle(players.slice(1))].map(({ id, name, bot, botDifficulty }) => ({
    id, name, botDifficulty, bot: Boolean(bot), credits: startingCredits,
  }));
  const penaltyTiles = random.shuffle(range(seatCount)).slice(0, 2);
  return {
    seats, difficulty, random, hazards: range(seatCount).map(tile => penaltyTiles.includes(tile)),
    offset: random.int(0, seatCount - 1), pool: 0, current: 0, turn: 1, log: [],
    dueAt: now + (seats[0].bot ? botDelay[botLevel(seats[0], difficulty)] : humanDelay), result: null,
  };
}

function tileAtSeat(game, seat) {
  return (seat - game.offset + seatCount) % seatCount;
}

function inspection(game, tile) {
  return [tile, (tile + 1) % seatCount].map(index => ({ tile: index + 1, penalty: game.hazards[index] }));
}

export function validTurn(game, value) {
  if (!value || typeof value !== "object" || typeof value.tool !== "string" || !Object.hasOwn(TOOLS, value.tool)) return false;
  const { tool, tile, amount } = value;
  const entry = TOOLS[tool];
  if (entry.pair && !(Number.isInteger(tile) && tile >= 0 && tile < seatCount)) return false;
  if (tool === "swap" && !(Number.isInteger(amount) && amount >= 1 && amount <= 3)) return false;
  return (entry.cost ?? amount) <= game.seats[game.current].credits;
}

function roundFor(game) {
  return Math.ceil(game.turn / game.seats.length);
}

function nextSeat(game, now) {
  if (game.seats.filter(seat => !seat.credits).length >= Math.min(3, game.seats.length)) {
    game.result = game.seats.map((seat, index) => ({
      id: seat.id, survived: !game.hazards[tileAtSeat(game, index)],
    }));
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
  const active = game.seats[game.current];
  game.dueAt = now + (active.bot ? botDelay[botLevel(active, game.difficulty)] : humanDelay);
}

export function playTurn(game, { tool, tile, amount }, now, timedOut = false) {
  const seat = game.seats[game.current];
  const { label, cost, steps } = TOOLS[tool];
  seat.credits -= cost ?? amount;
  const event = { turn: game.turn, actor: seat.id, name: seat.name, tool, label };
  if (steps) {
    game.offset = (game.offset + steps) % seatCount;
  } else if (tool === "swap") {
    game.pool += amount;
    const swapped = game.pool >= swapThreshold;
    if (swapped) {
      const next = (tile + 1) % seatCount;
      [game.hazards[tile], game.hazards[next]] = [game.hazards[next], game.hazards[tile]];
      game.pool = 0;
      event.tiles = inspection(game, tile);
    }
    event.amount = amount;
    event.swapped = swapped;
  } else {
    event.tiles = inspection(game, tile);
  }
  if (timedOut) event.timedOut = true;
  game.log.push(event);
  nextSeat(game, now);
}

function knownTiles(game, seat) {
  const known = new Map();
  for (const event of game.log) {
    if (event.tool !== "public" && event.actor !== seat.id) continue;
    for (const observation of event.tiles ?? []) known.set(observation.tile - 1, observation.penalty);
  }
  return known;
}

function automatedMove(game, seat) {
  const tile = tileAtSeat(game, game.current);
  if (!seat.bot) return { tool: "public", tile };
  const random = game.random;
  const amount = Math.min(seat.credits, random.int(1, 3));
  const available = [
    { tool: "public", tile },
    { tool: "private", tile },
    { tool: "rotate1" },
    { tool: "rotate2" },
    { tool: "swap", tile, amount },
  ].filter(value => validTurn(game, value));

  if (botLevel(seat, game.difficulty) !== "easy") {
    const known = knownTiles(game, seat);
    const risk = steps => known.get((tile - steps + seatCount) % seatCount);
    const rotations = available.filter(move => TOOLS[move.tool].steps && risk(TOOLS[move.tool].steps) === false);
    if (risk(0) === true && rotations.length) return rotations[0];
    if (botLevel(seat, game.difficulty) === "hard" && !known.has(tile) && seat.credits >= 2) return { tool: "private", tile };
    if (risk(0) === false && random.int(0, 1)) return { tool: "swap", tile: (tile + 1) % seatCount, amount };
  }
  return random.pick(available);
}

export function advanceRoulette(game, now) {
  while (!game.result && now >= game.dueAt) {
    const seat = game.seats[game.current];
    playTurn(game, automatedMove(game, seat), game.dueAt, !seat.bot);
  }
}

export function leaveRoulette(game, id, now) {
  const seat = game.seats.find(player => player.id === id);
  if (!seat) return;
  seat.credits = 0;
  if (game.seats[game.current] === seat) nextSeat(game, now);
}

export function rouletteView(game, selfId) {
  return {
    credits: game.seats.find(seat => seat.id === selfId)?.credits,
    activeId: game.result ? null : game.seats[game.current].id,
    round: roundFor(game),
    tileCount: seatCount,
    exhaustionLimit: Math.min(3, game.seats.length),
    positions: range(seatCount).map(index => tileAtSeat(game, index) + 1),
    turn: game.turn,
    dueAt: game.dueAt,
    tools: TOOLS,
    seats: game.seats.map(({ id, name, bot }, index) => ({
      id, name, bot, position: index, tile: tileAtSeat(game, index) + 1,
    })),
    log: game.log.map(event => {
      if (event.actor === selfId || (event.tool !== "private" && event.tool !== "swap" && event.tool !== "pass")) return event;
      const { turn, actor, name } = event;
      return { turn, actor, name, label: "비공개 행동" };
    }),
    result: game.result,
  };
}
