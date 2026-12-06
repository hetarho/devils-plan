import { atLeast, atMost, botLevel, levelTable } from "./bot-level.mjs";
import {
  GARDEN_CHOICES, GARDEN_FEATURE_NAMES, GARDEN_TILES, PARK_HEIGHT, PARK_WIDTH, gardenFeatureAllowed,
  gardenPlacement, gardenRivalLimit, gardenTerrain, tileContact, tileFootprint, validGardenTrim,
} from "../public/garden-rules.js";
import { randomSource } from "./toolkit.mjs";

const humanTime = { choose: 90000, stance: 60000, alliance: 60000, pairing: 60000, equipment: 60000, install: 90000, place: 150000, share: 45000 };
const botTime = levelTable({ beginner: 1500, easy: 1100, normal: 850, hard: 650, expert: 450 });
// Tiles a bot drafts from, by level (null: any tile). No level reads another seat's stance.
// A beginner reaches for the biggest numbers, which place last and rarely find room. Hard keeps the mid tiles.
// Expert reads the public draft and takes the least drafted of the tiles that attack for the most and still find room.
const tilePool = levelTable({ beginner: [9, 11, 13], easy: null, normal: null, hard: [4, 6, 7, 9], expert: [7, 6, 4] });
// A four-seat park has more space per player. GAMES-20 calibrates its draft pool and the largest tile each level attacks with.
const fourSeatTilePool = levelTable({ beginner: null, easy: null, normal: [9, 11, 13], hard: [11, 13], expert: [13] });
const fourSeatAttackUpTo = levelTable({ beginner: 7, easy: 9, normal: 13, hard: 13, expert: 13 });

// Drafted tiles are public (`gardenView` keeps `seat.tile`), so this reads nothing private.
function leastDrafted(game, pool) {
  const taken = tile => game.seats.filter(seat => seat.tile === tile).length;
  return pool.reduce((best, tile) => taken(tile) < taken(best) ? tile : best);
}
// Choices 6-8 are sealed by everyone at once; the other steps go seat by seat.
const together = new Set(["stance", "alliance", "pairing", "equipment"]);
const fallback = { stance: "defend", alliance: "rival", equipment: "tree" };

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
    seats, random, botDifficulty, features: [], placements: [], pairs: [], rivalLimit: gardenRivalLimit(seats.length),
    phase: "choose", order: draftOrder, draftOrder, turn: 1, index: 0, events: [],
  };
  schedule(game, now);
  return game;
}

const occupied = game => game.draftOrder.filter(seat => !seat.left);
const tileOrder = game => occupied(game).sort((a, b) => a.tile - b.tile || a.priority - b.priority);
const wait = (game, seat) => botTime[botLevel(seat, game.botDifficulty)];

export function gardenActor(game) {
  return together.has(game.phase) ? undefined : game.order[game.index];
}

export function gardenPending(game) {
  if (!together.has(game.phase)) return [gardenActor(game)].filter(Boolean);
  if (game.phase !== "pairing") return occupied(game).filter(seat => seat[game.phase] === undefined);
  const single = occupied(game).filter(seat => seat.alliance === "pair" && !seat.partner);
  return single.length > 1 ? single : [];
}

function schedule(game, now) {
  game.startAt = now;
  const seat = gardenActor(game);
  game.dueAt = together.has(game.phase) ? now + humanTime[game.phase] :
    seat ? now + (seat.left ? 0 : seat.bot ? wait(game, seat) : humanTime[game.phase]) : null;
}

function enter(game, name, order) {
  game.phase = name;
  game.order = order;
  game.index = 0;
}

function joinPair(game, first, second) {
  [first, second] = [first, second].sort((a, b) => a.priority - b.priority);
  first.partner = second.id;
  second.partner = first.id;
  game.pairs.push({ first, second, points: 0, offer: null });
  for (const seat of game.seats) if ([first.id, second.id].includes(seat.proposal)) seat.proposal = undefined;
}

// Two partners left over have nobody else to ask, so they are paired on the spot.
function lastPair(game) {
  const single = occupied(game).filter(seat => seat.alliance === "pair" && !seat.partner);
  if (single.length === 2) joinPair(game, ...single);
}

function setupInstall(game) {
  const ordered = tileOrder(game);
  game.install = [
    ...ordered.filter(seat => seat.equipment === "manholes").flatMap(seat => [{ seat, kind: "plus" }, { seat, kind: "minus" }]),
    ...ordered.filter(seat => seat.equipment === "tree").map(seat => ({ seat, kind: "tree" })),
  ];
  if (game.install.length) enter(game, "install", game.install.map(item => item.seat));
  else enter(game, "place", ordered);
}

const piece = (game, seat) => game.placements.find(placed => placed.id === seat.id);

function settlePlanting(game) {
  const placed = game.seats.filter(seat => seat.status === "placed");
  game.rivalBonus = placed.length <= game.rivalLimit;
  if (game.rivalBonus) for (const seat of placed) if (seat.alliance === "rival") seat.points += 5;
  for (const pair of game.pairs) pair.points = tileContact(piece(game, pair.first), piece(game, pair.second));
  game.shares = game.pairs.filter(pair => pair.points > 0);
  if (game.shares.length) enter(game, "share", game.shares.flatMap(({ first, second }) => [first, second]));
  else enter(game, "finished", []);
}

function splitShare(pair, second = Math.ceil(pair.points / 2)) {
  if (pair.settled) return;
  pair.settled = true;
  pair.first.points += pair.points - second;
  pair.second.points += second;
}

// Runs once the current step has nobody left to wait for.
function closeStep(game, now) {
  const seats = occupied(game);
  switch (game.phase) {
    case "choose": enter(game, "stance", seats); break;
    case "stance": enter(game, "alliance", seats); break;
    case "alliance": enter(game, "pairing", seats); lastPair(game); break;
    case "pairing": {
      const single = tileOrder(game).filter(seat => seat.alliance === "pair" && !seat.partner);
      for (let index = 0; index + 1 < single.length; index += 2) joinPair(game, single[index], single[index + 1]);
      enter(game, "equipment", seats);
      break;
    }
    case "equipment": setupInstall(game); break;
    case "install": enter(game, "place", tileOrder(game)); break;
    case "place": settlePlanting(game); break;
    case "share": enter(game, "finished", []); break;
  }
  if (game.phase === "pairing" && !gardenPending(game).length) return closeStep(game, now);
  if (!game.order.length && game.phase !== "finished") enter(game, "finished", []);
  game.turn += 1;
  schedule(game, now);
}

function nextSeat(game, now) {
  game.index += 1;
  if (game.index >= game.order.length) return closeStep(game, now);
  game.turn += 1;
  schedule(game, now);
}

export function playGarden(game, id, move, now, timedOut = false, reject = () => false) {
  const seat = game.seats.find(other => other.id === id && !other.left);
  if (!seat || !move || typeof move !== "object" || game.phase === "finished") return false;
  const action = move.action;
  const record = () => game.events.push({ turn: game.turn, phase: game.phase, id: seat.id, action, tile: seat.tile, points: seat.points, timedOut });
  if (together.has(game.phase)) {
    if (!gardenPending(game).includes(seat)) return false;
    if (game.phase === "pairing") {
      const target = gardenPending(game).find(other => other.id === move.target && other !== seat);
      if (action !== "propose" || !target) return reject("아직 짝이 정해지지 않은 다른 참가자를 골라 주세요.");
      seat.proposal = target.id;
      if (target.proposal === seat.id) { joinPair(game, seat, target); lastPair(game); }
    } else {
      if (action !== "decide" || !GARDEN_CHOICES[game.phase].options.some(({ value }) => value === move.value)) return false;
      seat[game.phase] = move.value;
    }
    record();
    if (!gardenPending(game).length) closeStep(game, now);
    return true;
  }
  if (gardenActor(game) !== seat) return reject("내 차례가 되면 공원에 놓을 수 있어요.");
  switch (game.phase) {
    case "choose":
      if (action !== "choose" || !GARDEN_TILES.some(tile => tile.value === move.tile)) return false;
      seat.tile = move.tile;
      break;
    case "install": {
      if (action === "skip-install" && timedOut) break;
      if (action !== "install" || !gardenFeatureAllowed(move.x, move.y, gardenTerrain(game.features, game.placements))) return reject("시설물을 설치할 수 있는 빈 칸을 골라 주세요.");
      game.features.push({ x: move.x, y: move.y, kind: game.install[game.index].kind, id: seat.id });
      break;
    }
    case "place": {
      if (action === "pass") {
        seat.status = "passed";
        seat.points = seat.stance === "attack" ? -4 : 0;
        break;
      }
      const { x, y, rotation, trim = [] } = move;
      if (action !== "place" || ![x, y, rotation].every(Number.isInteger) || rotation < 0 || rotation > 3 ||
          x < -5 || y < -5 || x >= PARK_WIDTH || y >= PARK_HEIGHT || !validGardenTrim(seat.tile, trim) ||
          (trim.length && seat.stance !== "defend")) return false;
      const placement = gardenPlacement(seat.tile, rotation, x, y, gardenTerrain(game.features, game.placements), trim);
      if (!placement.valid) return reject("잔디가 판 밖으로 나가거나 다른 잔디 또는 시설물과 겹치지 않는 위치에 놓아 주세요.");
      seat.points = seat.tile * (seat.stance === "attack" ? 2 : 1) + placement.bonus;
      seat.status = "placed";
      game.placements.push({ id: seat.id, tile: seat.tile, rotation, x, y, trim, color: seat.color });
      break;
    }
    case "share": {
      const pair = game.shares[Math.floor(game.index / 2)];
      if (game.index % 2 === 0) {
        if (action !== "share-offer" || !Number.isInteger(move.points) || move.points < 0 || move.points > pair.points) return reject(`나눌 점수는 0~${pair.points}점 사이의 정수로 입력해 주세요.`);
        pair.offer = move.points;
      } else {
        if (action !== "share-accept" && action !== "share-even") return false;
        splitShare(pair, action === "share-accept" && pair.offer !== null ? pair.offer : undefined);
      }
      break;
    }
    default: return false;
  }
  record();
  nextSeat(game, now);
  return true;
}

export function leaveGarden(game, id, now) {
  const seat = game.seats.find(other => other.id === id && !other.left);
  if (!seat || game.phase === "finished") return;
  const acting = gardenActor(game) === seat;
  seat.left = true;
  if (together.has(game.phase)) {
    if (game.phase === "pairing") lastPair(game);
    if (!gardenPending(game).length) closeStep(game, now);
  } else if (acting) {
    if (game.phase === "share") splitShare(game.shares[Math.floor(game.index / 2)]);
    nextSeat(game, now);
  }
}

function legalMoves(tile, terrain, trim = []) {
  const moves = [];
  for (let rotation = 0; rotation < 4; rotation += 1) {
    for (let y = -2; y < PARK_HEIGHT; y += 1) {
      for (let x = -2; x < PARK_WIDTH; x += 1) {
        const result = gardenPlacement(tile, rotation, x, y, terrain, trim);
        if (result.valid) moves.push({ action: "place", x, y, rotation, trim, ...result });
      }
    }
  }
  return moves;
}

function trims(tile) {
  const cells = tileFootprint(tile, 0);
  const one = cells.map(cell => [cell.index]);
  const two = cells.flatMap(a => cells.filter(b => b.index > a.index).map(b => [a.index, b.index]));
  return [one, two].map(list => list.filter(trim => validGardenTrim(tile, trim)));
}

function automaticMove(game, seat) {
  const { random } = game;
  const level = botLevel(seat, game.botDifficulty);
  const fourSeats = game.seats.length === 4;
  switch (game.phase) {
    case "choose": {
      if (!seat.bot) return { action: "choose", tile: 3 };
      const smallDraft = fourSeats && fourSeatTilePool[level];
      if (smallDraft) return { action: "choose", tile: random.pick(smallDraft) };
      return { action: "choose", tile: level === "expert" ? leastDrafted(game, tilePool.expert) :
        random.pick(tilePool[level] ?? GARDEN_TILES.map(tile => tile.value)) };
    }
    case "stance": return { action: "decide",
      value: seat.bot && seat.tile <= (fourSeats ? fourSeatAttackUpTo[level] : 7) ? "attack" : fallback.stance };
    case "alliance": return { action: "decide", value: seat.bot && random.int(0, 1) ? "pair" : fallback.alliance };
    case "equipment": return { action: "decide", value: seat.bot && random.int(0, 2) ? "manholes" : fallback.equipment };
    case "pairing": {
      if (!seat.bot) return undefined;
      const single = gardenPending(game).filter(other => other !== seat);
      const asked = single.filter(other => other.proposal === seat.id).sort((a, b) => Number(a.bot) - Number(b.bot))[0];
      if (asked) return { action: "propose", target: asked.id };
      if (single.some(other => other.id === seat.proposal)) return undefined;
      const order = tileOrder(game);
      const place = order.indexOf(seat);
      const free = single.filter(other => !single.some(third => third.id === other.proposal && third !== seat));
      const near = (free.length ? free : single).sort((a, b) => Math.abs(order.indexOf(a) - place) - Math.abs(order.indexOf(b) - place))[0];
      return near && { action: "propose", target: near.id };
    }
    case "install": {
      if (!seat.bot) return { action: "skip-install" };
      const terrain = gardenTerrain(game.features, game.placements);
      const open = Array.from({ length: PARK_WIDTH * PARK_HEIGHT }, (_, index) => ({ x: index % PARK_WIDTH, y: Math.floor(index / PARK_WIDTH) }))
        .filter(({ x, y }) => gardenFeatureAllowed(x, y, terrain));
      return open.length ? { action: "install", ...random.pick(open) } : { action: "skip-install" };
    }
    case "place": {
      if (!seat.bot) return { action: "pass" };
      const terrain = gardenTerrain(game.features, game.placements);
      let moves = legalMoves(seat.tile, terrain);
      if (seat.stance === "defend" && atLeast(level, "normal")) {
        for (const list of trims(seat.tile)) {
          if (!moves.length) moves = list.flatMap(trim => legalMoves(seat.tile, terrain, trim));
        }
      }
      if (!moves.length) return { action: "pass" };
      if (atMost(level, "easy")) return random.pick(moves);
      const partner = seat.partner && piece(game, game.seats.find(other => other.id === seat.partner));
      const worth = move => move.bonus + tileContact({ tile: seat.tile, ...move }, partner);
      const best = Math.max(...moves.map(worth));
      return random.pick(moves.filter(move => worth(move) === best));
    }
    case "share": {
      const pair = game.shares[Math.floor(game.index / 2)];
      return game.index % 2 === 0 ? { action: "share-offer", points: Math.ceil(pair.points / 2) } : { action: "share-even" };
    }
  }
}

export function advanceGarden(game, now) {
  for (let guard = 0; guard < 600 && game.phase !== "finished"; guard += 1) {
    const turn = game.turn;
    if (together.has(game.phase)) {
      for (const seat of gardenPending(game)) {
        const at = seat.bot ? game.startAt + wait(game, seat) : game.dueAt;
        if (now < at || game.turn !== turn) continue;
        const move = automaticMove(game, seat);
        if (move) playGarden(game, seat.id, move, at, !seat.bot);
      }
      if (game.turn === turn && now >= game.dueAt) closeStep(game, game.dueAt);
    } else if (game.dueAt !== null && now >= game.dueAt) {
      const seat = gardenActor(game);
      if (seat.left) {
        if (game.phase === "share") splitShare(game.shares[Math.floor(game.index / 2)]);
        nextSeat(game, game.dueAt);
      } else if (!playGarden(game, seat.id, automaticMove(game, seat), game.dueAt, !seat.bot)) nextSeat(game, game.dueAt);
    }
    if (game.turn === turn) break;
  }
}

export function gardenView(game, selfId) {
  const { phase, seats, order, turn, features, placements, dueAt, rivalLimit } = game;
  const active = gardenActor(game);
  const pending = gardenPending(game).map(seat => seat.id);
  const share = phase === "share" && game.shares[Math.floor(game.index / 2)];
  const feature = phase === "install" ? game.install[game.index].kind : undefined;
  return {
    phase, turn, order: [...new Set(order.map(seat => seat.id))], pending, features, placements, dueAt, rivalLimit,
    activeId: active?.id ?? (pending.includes(selfId) ? selfId : null), events: game.events.slice(-12),
    seats: seats.map(({ stance, alliance, equipment, informed, proposal, partner, ...seat }) => ({
      ...seat, ...(partner && { partner }), ...(phase === "pairing" && alliance === "pair" && { pairing: true }),
      ...(seat.id === selfId && { stance, alliance, equipment, informed, proposal }),
      ...(phase === "pairing" && proposal === selfId && { asksMe: true }),
    })),
    ...(game.rivalBonus !== undefined && { rivalBonus: game.rivalBonus }),
    ...(feature && { feature, featureName: GARDEN_FEATURE_NAMES[feature] }),
    ...(share && { share: { points: share.points, offer: share.offer, recipient: share.second.id, proposer: share.first.id } }),
  };
}
