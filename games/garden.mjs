import { botLevel } from "./bot-level.mjs";
import { GARDEN_TILES, PARK_HEIGHT, PARK_WIDTH, cellKey, gardenPlacement, gardenTerrain } from "../public/garden-rules.js";
import { randomSource } from "./toolkit.mjs";

const gardenMaxScore = 17;
const humanTime = { choose: 90000, place: 150000 };
const botTime = { easy: 1100, normal: 850, hard: 650 };

function landscape(random, difficulty) {
  const locations = [];
  for (let y = 1; y < PARK_HEIGHT - 1; y += 1) {
    for (let x = 1; x < PARK_WIDTH - 1; x += 1) locations.push({ x, y });
  }
  const trees = { easy: 3, normal: 6, hard: 9 }[difficulty];
  const kinds = [...Array(trees).fill("tree"), ...Array(4).fill("plus"), ...Array(4).fill("minus")];
  const shuffled = random.shuffle(locations);
  return kinds.map((kind, index) => ({ ...shuffled[index], kind }));
}

export function createGarden(players, seed, difficulty, botDifficulty, now) {
  const random = randomSource(seed);
  const seats = players.map(({ id, name, bot, botDifficulty, gameScores }, color) => ({
    id, name, bot: Boolean(bot), botDifficulty, color, tile: null, points: 0, status: null,
    seriesScore: gameScores.reduce((sum, score) => sum + score, 0),
  }));
  const priority = random.shuffle(seats);
  priority.forEach((seat, index) => { seat.priority = index + 1; });
  const game = {
    seats, random, botDifficulty, features: landscape(random, difficulty), placements: [],
    phase: "choose", order: priority.sort((a, b) => a.seriesScore - b.seriesScore || a.priority - b.priority),
    turn: 1, index: 0, events: [],
  };
  scheduleGarden(game, now);
  return game;
}

function scheduleGarden(game, now) {
  const seat = game.order[game.index];
  if (!seat) {
    game.dueAt = null;
    return;
  }
  game.dueAt = now + (seat.left ? 0 : seat.bot ? botTime[botLevel(seat, game.botDifficulty)] : humanTime[game.phase]);
}

function nextGardenTurn(game, now) {
  game.index += 1;
  game.turn += 1;
  if (game.index === game.order.length) {
    if (game.phase === "choose") {
      game.phase = "place";
      game.order = game.seats.filter(seat => !seat.left).sort((a, b) => a.tile - b.tile || a.priority - b.priority);
      game.index = 0;
    }
    if (game.index === game.order.length) game.phase = "finished";
  }
  scheduleGarden(game, now);
}

export function gardenActor(game) {
  return game.order[game.index];
}

export function playGarden(game, move, now, timedOut = false) {
  const actor = gardenActor(game);
  if (!actor || !move || typeof move !== "object") return false;
  if (game.phase === "choose") {
    if (move.action !== "choose" || !GARDEN_TILES.some(tile => tile.value === move.tile)) return false;
    actor.tile = move.tile;
  } else if (game.phase === "place") {
    if (move.action === "place") {
      const { x, y, rotation } = move;
      if (![x, y, rotation].every(Number.isInteger) || rotation < 0 || rotation > 3 || x < 0 || y < 0 || x >= PARK_WIDTH || y >= PARK_HEIGHT) return false;
      const terrain = gardenTerrain(game.features, game.placements);
      const placement = gardenPlacement(actor.tile, rotation, x, y, terrain);
      if (!placement.valid) return false;
      actor.points = placement.points;
      actor.status = "placed";
      game.placements.push({ id: actor.id, tile: actor.tile, rotation, x, y, color: actor.color });
    } else if (move.action === "pass") actor.status = "passed";
    else return false;
  } else return false;
  game.events.push({ turn: game.turn, id: actor.id, action: move.action, tile: actor.tile, points: actor.points, timedOut });
  nextGardenTurn(game, now);
  return true;
}

function legalMoves(tile, terrain) {
  const moves = [];
  for (let rotation = 0; rotation < 4; rotation += 1) {
    for (let y = 0; y < PARK_HEIGHT; y += 1) {
      for (let x = 0; x < PARK_WIDTH; x += 1) {
        const result = gardenPlacement(tile, rotation, x, y, terrain);
        if (result.valid) moves.push({ action: "place", x, y, rotation, ...result });
      }
    }
  }
  return moves;
}

function chooseBotMove(game, seat) {
  const { random } = game;
  const botDifficulty = botLevel(seat, game.botDifficulty);
  const terrain = gardenTerrain(game.features, game.placements);
  if (game.phase === "choose") {
    if (!seat.bot || botDifficulty === "easy") return { action: "choose", tile: seat.bot ? random.pick(GARDEN_TILES).value : 3 };
    const choices = GARDEN_TILES.map(({ value }) => {
      const space = legalMoves(value, terrain).length;
      const earlier = game.seats.filter(other => other.tile !== null && other.tile <= value).length;
      return { value, score: space ? value + space / (botDifficulty === "hard" ? 35 : 60) - earlier * value * 0.09 + random.int(0, 3) : -1 };
    });
    choices.sort((a, b) => b.score - a.score);
    return { action: "choose", tile: choices[0].value };
  }
  if (!seat.bot) return { action: "pass" };
  const moves = legalMoves(seat.tile, terrain);
  if (!moves.length) return { action: "pass" };
  if (botDifficulty === "easy") return random.pick(moves);
  const next = game.order.slice(game.index + 1).find(player => !player.left);
  const nextMoves = botDifficulty === "hard" && next ? legalMoves(next.tile, terrain) : [];
  const scarcity = new Map();
  for (const move of nextMoves) for (const { x, y } of move.cells) {
    const key = cellKey(x, y);
    scarcity.set(key, (scarcity.get(key) ?? 0) + 1);
  }
  for (const move of moves) {
    const pressure = move.cells.reduce((sum, cell) => sum + (cell.mark !== "o" ? scarcity.get(cellKey(cell.x, cell.y)) ?? 0 : 0), 0);
    move.rank = move.points * 4 + pressure / Math.max(1, nextMoves.length);
  }
  moves.sort((a, b) => b.rank - a.rank);
  const best = moves[0].rank;
  return random.pick(moves.filter(move => move.rank === best));
}

export function advanceGarden(game, now) {
  while (game.dueAt !== null && now >= game.dueAt) {
    const seat = gardenActor(game);
    if (seat.left) nextGardenTurn(game, game.dueAt);
    else playGarden(game, chooseBotMove(game, seat), game.dueAt, !seat.bot);
  }
}

export function leaveGarden(game, id, now) {
  const seat = game.seats.find(player => player.id === id);
  if (!seat) return;
  seat.left = true;
  if (gardenActor(game) === seat) game.dueAt = now;
  advanceGarden(game, now);
}

export function gardenView(game) {
  const { phase, seats, order, turn, features, placements, dueAt, events } = game;
  return { phase, seats, order: order.map(seat => seat.id), activeId: gardenActor(game)?.id ?? null, turn, features, placements, dueAt, events };
}

export const gardenCredit = points => points / gardenMaxScore;
