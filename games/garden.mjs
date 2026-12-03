import { botLevel } from "./bot-level.mjs";
import {
  GARDEN_CHOICES, GARDEN_FEATURE_NAMES, GARDEN_TILES, PARK_HEIGHT, PARK_WIDTH, cellKey, gardenFeatureAllowed,
  gardenPlacement, gardenTerrain, tileFootprint, validGardenTrim,
} from "../public/garden-rules.js";
import { randomSource } from "./toolkit.mjs";

const humanTime = { choose: 90000, stance: 45000, alliance: 45000, equipment: 45000, install: 90000, place: 150000, share: 45000 };
const botTime = { easy: 1100, normal: 850, hard: 650 };

export function createGarden(players, seed, botDifficulty, now) {
  const random = randomSource(seed);
  const seats = players.map(({ id, name, bot, botDifficulty, gameScores, priority, informed }, color) => ({
    id, name, bot: Boolean(bot), botDifficulty, color, tile: null, points: 0, status: null, priority, informed,
    seriesScore: (gameScores ?? []).reduce((sum, score) => sum + score, 0),
  }));
  if (!seats.every(seat => Number.isInteger(seat.priority))) {
    random.shuffle(seats).forEach((seat, index) => { seat.priority = index + 1; });
  }
  const draftOrder = [...seats].sort((a, b) => a.seriesScore - b.seriesScore || a.priority - b.priority);
  const game = {
    seats, random, botDifficulty, features: [], placements: [], pairs: [],
    phase: "choose", order: draftOrder, draftOrder, turn: 1, index: 0, events: [],
  };
  scheduleGarden(game, now);
  return game;
}

export function gardenActor(game) {
  return game.order[game.index];
}

function scheduleGarden(game, now) {
  const seat = gardenActor(game);
  game.dueAt = seat ? now + (seat.left ? 0 : seat.bot ? botTime[botLevel(seat, game.botDifficulty)] : humanTime[game.phase]) : null;
}

function phase(game, name, order) {
  game.phase = name;
  game.order = order;
  game.index = 0;
}

function connectPartners(game, occupied) {
  for (const seat of occupied) {
    const partner = occupied.find(other => other.id === seat.alliance && other.alliance === seat.id);
    if (partner && !seat.partner) {
      seat.partner = partner.id;
      partner.partner = seat.id;
      game.pairs.push({ first: seat, second: partner, points: 0, offer: null });
    }
  }
}

function tileOrder(game) {
  return game.seats.filter(seat => !seat.left).sort((a, b) => a.tile - b.tile || a.priority - b.priority);
}

function setupInstall(game) {
  const ordered = tileOrder(game);
  game.install = [
    ...ordered.filter(seat => seat.equipment === "manholes")
      .flatMap(seat => [{ seat, kind: "plus" }, { seat, kind: "minus" }]),
    ...ordered.filter(seat => seat.equipment === "tree").map(seat => ({ seat, kind: "tree" })),
  ];
  if (game.install.length) phase(game, "install", game.install.map(item => item.seat));
  else phase(game, "finished", []);
}

function footprint(game, seat) {
  const piece = game.placements.find(piece => piece.id === seat.id);
  return piece ? tileFootprint(piece.tile, piece.rotation, piece.trim)
    .filter(cell => cell.mark !== "o").map(({ x, y }) => ({ x: x + piece.x, y: y + piece.y })) : [];
}

function settlePlanting(game) {
  const placed = game.seats.filter(seat => seat.status === "placed");
  if (placed.length <= 9) for (const seat of placed) {
    if (!seat.partner) seat.points += 5;
  }
  for (const pair of game.pairs) {
    if (pair.first.left || pair.second.left) continue;
    const other = new Set(footprint(game, pair.second).map(({ x, y }) => x + "," + y));
    for (const { x, y } of footprint(game, pair.first)) {
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        if (other.has((x + dx) + "," + (y + dy))) pair.points += 1;
      }
    }
  }
  game.shares = game.pairs.filter(pair => pair.points > 0);
  if (game.shares.length) phase(game, "share", game.shares.flatMap(({ first, second }) => [first, second]));
  else phase(game, "finished", []);
}

function nextGardenTurn(game, now) {
  game.index += 1;
  game.turn += 1;
  if (game.index === game.order.length) {
    const occupied = game.draftOrder.filter(seat => !seat.left);
    switch (game.phase) {
      case "choose": phase(game, "stance", occupied); break;
      case "stance": phase(game, "alliance", occupied); break;
      case "alliance": connectPartners(game, occupied); phase(game, "equipment", occupied); break;
      case "equipment": setupInstall(game); break;
      case "install": phase(game, "place", tileOrder(game)); break;
      case "place": settlePlanting(game); break;
      case "share": phase(game, "finished", []); break;
    }
    if (!game.order.length && game.phase !== "finished") phase(game, "finished", []);
  }
  scheduleGarden(game, now);
}

export function playGarden(game, move, now, timedOut = false) {
  const actor = gardenActor(game);
  if (!actor || !move || typeof move !== "object") return false;
  const action = move.action;
  switch (game.phase) {
    case "choose":
      if (action !== "choose" || !GARDEN_TILES.some(tile => tile.value === move.tile)) return false;
      actor.tile = move.tile;
      break;
    case "stance":
    case "equipment":
      if (action !== "decide" || !GARDEN_CHOICES[game.phase].options.some(({ value }) => move.value === value)) return false;
      actor[game.phase] = move.value;
      break;
    case "alliance":
      if (action !== "decide" || (move.value !== "rival" && !game.seats.some(seat => seat !== actor && !seat.left && seat.id === move.value))) return false;
      actor.alliance = move.value;
      break;
    case "install": {
      if (action === "skip-install" && timedOut) break;
      if (action !== "install" || !gardenFeatureAllowed(move.x, move.y, gardenTerrain(game.features, game.placements))) return false;
      game.features.push({ x: move.x, y: move.y, kind: game.install[game.index].kind, id: actor.id });
      break;
    }
    case "place": {
      if (action === "pass") {
        actor.status = "passed";
        actor.points = actor.stance === "attack" ? -4 : 0;
        break;
      }
      const { x, y, rotation, trim = [] } = move;
      if (action !== "place" || ![x, y, rotation].every(Number.isInteger) || rotation < 0 || rotation > 3 ||
          (x < 0 || y < 0 || x >= PARK_WIDTH || y >= PARK_HEIGHT) || !validGardenTrim(actor.tile, trim) || (trim.length && actor.stance !== "defend")) return false;
      const placement = gardenPlacement(actor.tile, rotation, x, y, gardenTerrain(game.features, game.placements), trim);
      if (!placement.valid) return false;
      actor.points = actor.tile * (actor.stance === "attack" ? 2 : 1) + placement.bonus;
      actor.status = "placed";
      game.placements.push({ id: actor.id, tile: actor.tile, rotation, x, y, trim, color: actor.color });
      break;
    }
    case "share": {
      const pair = game.shares[Math.floor(game.index / 2)];
      if (game.index % 2 === 0) {
        if (action !== "share-offer" || !Number.isInteger(move.points) || move.points < 0 || move.points > pair.points) return false;
        pair.offer = move.points;
      } else {
        if (action !== "share-accept" && action !== "share-even") return false;
        if (!pair.first.left && !pair.second.left) {
          const second = action === "share-accept" ? pair.offer ?? Math.ceil(pair.points / 2) : Math.ceil(pair.points / 2);
          pair.first.points += pair.points - second;
          pair.second.points += second;
        }
      }
      break;
    }
    default: return false;
  }
  game.events.push({ turn: game.turn, phase: game.phase, id: actor.id, action, tile: actor.tile, points: actor.points, timedOut });
  nextGardenTurn(game, now);
  return true;
}

function legalMoves(tile, terrain, trim = []) {
  const moves = [];
  for (let rotation = 0; rotation < 4; rotation += 1) {
    for (let y = 0; y < PARK_HEIGHT; y += 1) {
      for (let x = 0; x < PARK_WIDTH; x += 1) {
        const result = gardenPlacement(tile, rotation, x, y, terrain, trim);
        if (result.valid) moves.push({ action: "place", x, y, rotation, trim, ...result });
      }
    }
  }
  return moves;
}

function automaticMove(game, seat) {
  const { random } = game;
  const level = botLevel(seat, game.botDifficulty);
  switch (game.phase) {
    case "choose":
      return { action: "choose", tile: !seat.bot ? 3 : level === "hard" ? random.pick([5, 6, 7, 9]) : random.pick(GARDEN_TILES).value };
    case "stance": return { action: "decide", value: seat.bot && seat.tile <= 7 ? "attack" : "defend" };
    case "alliance": return { action: "decide", value: "rival" };
    case "equipment": return { action: "decide", value: seat.bot && random.int(0, 2) ? "manholes" : "tree" };
    case "install": {
      if (!seat.bot) return { action: "skip-install" };
      const terrain = gardenTerrain(game.features, game.placements);
      const open = Array.from({ length: PARK_WIDTH * PARK_HEIGHT }, (_, index) => ({ x: index % PARK_WIDTH, y: Math.floor(index / PARK_WIDTH) }))
        .filter(({ x, y }) => gardenFeatureAllowed(x, y, terrain));
      return { action: "install", ...random.pick(open) };
    }
    case "place": {
      if (!seat.bot) return { action: "pass" };
      const terrain = gardenTerrain(game.features, game.placements);
      let moves = legalMoves(seat.tile, terrain);
      if (!moves.length && seat.stance === "defend" && level !== "easy") {
        moves = tileFootprint(seat.tile, 0).filter(({ index }) => validGardenTrim(seat.tile, [index]))
          .flatMap(({ index }) => legalMoves(seat.tile, terrain, [index]));
      }
      if (!moves.length) return { action: "pass" };
      if (level === "easy") return random.pick(moves);
      const best = Math.max(...moves.map(move => move.bonus));
      return random.pick(moves.filter(move => move.bonus === best));
    }
    case "share": {
      const pair = game.shares[Math.floor(game.index / 2)];
      return game.index % 2 === 0 ? { action: "share-offer", points: Math.ceil(pair.points / 2) } : { action: "share-even" };
    }
  }
}

export function advanceGarden(game, now) {
  while (game.dueAt !== null && now >= game.dueAt) {
    const seat = gardenActor(game);
    if (seat.left) nextGardenTurn(game, game.dueAt);
    else playGarden(game, automaticMove(game, seat), game.dueAt, !seat.bot);
  }
}

export function leaveGarden(game, id, now) {
  const seat = game.seats.find(player => player.id === id);
  if (!seat) return;
  seat.left = true;
  if (gardenActor(game) === seat) game.dueAt = now;
  advanceGarden(game, now);
}

export function gardenView(game, selfId) {
  const { phase, seats, order, turn, features, placements, dueAt, events } = game;
  const active = gardenActor(game);
  const share = phase === "share" && game.shares[Math.floor(game.index / 2)];
  const feature = phase === "install" ? game.install[game.index].kind : undefined;
  return {
    phase, turn, order: [...new Set(order.map(seat => seat.id))], activeId: active?.id ?? null, features, placements, dueAt, events,
    seats: seats.map(({ stance, alliance, equipment, informed, ...seat }) => ({
      ...seat, ...(seat.id === selfId && { stance, informed }),
    })),
    ...(feature && { feature, featureName: GARDEN_FEATURE_NAMES[feature] }),
    ...(share && { share: { points: share.points, offer: share.offer, recipient: share.second.id, proposer: share.first.id } }),
  };
}

export const gardenCredit = points => Math.max(0, Math.min(1, points / 64));
