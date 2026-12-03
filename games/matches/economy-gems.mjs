import { botLevel, botDueAt } from "../bot-level.mjs";
import { range } from "../toolkit.mjs";
import { advanceGroup, board, cell, control, finish, int, makeGame, stage } from "./economy-shared.mjs";

const names = ["수정", "황옥", "비취", "자수정"];
const tones = ["paper", "gold", "mint", "purple"];
const places = [1, 2, 3].map(number => "매입 슬롯 " + number).concat("폐기함");
const gems = [
  { kind: 0, value: 5 }, { kind: 0, value: 3 }, { kind: 0, value: 2 },
  { kind: 1, value: 4 }, { kind: 1, value: 3 }, { kind: 1, value: 1 },
  { kind: 2, value: 4 }, { kind: 2, value: 3 }, { kind: 2, value: 2 },
  { kind: 3, value: 3 }, { kind: 3, value: 2 },
];
const hazards = [{ kind: 4, value: -6 }, { kind: 4, value: -4 }];

function face(card, suffix = "") {
  if (!card) return cell("뒷면", suffix, "dark");
  return card.kind === 4 ? cell("함정 " + card.value, suffix, "red") : cell(names[card.kind] + " " + card.value, suffix, tones[card.kind]);
}

function create(options) {
  const game = makeGame(options);
  game.seatOrder = game.random.shuffle(game.players);
  game.first = game.seatOrder[0].id;
  game.limit = 3;
  game.passes = 0;
  game.history = [];
  const network = game.random.shuffle(game.players);
  for (const [index, player] of network.entries()) {
    Object.assign(player, { tokens: 3, buddy: network[(index + 1) % network.length].id, totals: 0, bid: null, card: null, seen: new Map() });
  }
  stage(game, "bid", options.now, 45000);
  return game;
}

function deal(game, now) {
  const count = game.players.length;
  const visible = game.random.shuffle(gems).slice(0, count + 2);
  const pack = game.random.shuffle([...visible, ...hazards]);
  for (const [index, player] of game.players.entries()) {
    player.card = pack[index];
    player.delta = 0;
    player.seen.clear();
  }
  game.market = pack.slice(count);
  game.passes = 0;
  game.tradeAt = 0;
  game.publicCards = false;
  const firstSeat = game.seatOrder.findIndex(player => player.id === game.first);
  game.order = [...game.seatOrder.slice(firstSeat), ...game.seatOrder.slice(0, firstSeat)];
  stage(game, "trade", now, 40000);
}

function active(game) {
  return game.phase === "trade" ? game.order[game.tradeAt] : null;
}

function settleRound(game, now) {
  const merchantCards = game.market.slice(0, 3);
  for (const player of game.players) {
    const { kind, value } = player.card;
    const earn = kind === 4 ? value : value * merchantCards.filter(card => card.kind === kind).length;
    player.delta += earn;
    player.totals += player.delta;
    if (kind === 0 && earn) player.tokens += 1;
  }
  const next = game.players.find(player => player.card.value === -6) ?? game.players.find(player => player.card.value === -4);
  if (next) game.first = next.id;
  game.publicCards = true;
  stage(game, "round-end", now, 6500);
}

function finishTrade(game, now) {
  game.tradeAt += 1;
  if (game.tradeAt < game.order.length) {
    stage(game, "trade", now, 40000);
    return;
  }
  if (!game.passes) {
    game.passes = 1;
    game.order.reverse();
    game.tradeAt = 0;
    stage(game, "trade", now, 40000);
    return;
  }
  settleRound(game, now);
}

function settleMatch(game, now) {
  const rows = game.players.map(player => {
    const ally = game.players.find(other => other.buddy === player.id);
    const product = player.totals * ally.totals;
    return { ...player, ally, product };
  });
  rows.sort((a, b) => b.product - a.product || b.totals - a.totals || game.seatOrder.findIndex(row => row.id === a.id) - game.seatOrder.findIndex(row => row.id === b.id));
  const ranked = rows.map((player, index) => ({ ...player, value: rows.length - index }));
  finish(game, ranked, player => player.totals + " × " + player.ally.totals + " = " + player.product, now);
}

function act(game, id, move, now) {
  const player = game.players.find(other => other.id === id);
  if (!player || !move || game.phase === "finished") return false;
  if (game.phase === "bid" && move.type === "bid" && player.bid === null && int(move.amount, 0, player.tokens)) {
    player.bid = move.amount;
    if (game.players.every(row => row.bid !== null)) {
      const chosen = game.seatOrder.reduce((first, row) => row.bid > first.bid ? row : first);
      chosen.tokens -= chosen.bid;
      game.first = chosen.id;
      deal(game, now);
    }
    return true;
  }
  if (game.phase !== "trade" || active(game)?.id !== id) return false;
  const canMarket = player.card.kind !== 4 || game.players.length === 1;
  if (move.type === "inspect" && canMarket && player.tokens > 0 && int(move.position, 0, places.length - 1) &&
    player.seen.get(move.position) !== game.market[move.position]) {
    player.tokens -= 1;
    player.seen.set(move.position, game.market[move.position]);
    return true;
  }
  if (move.type === "trade-seat") {
    const other = game.players.find(row => row.id === move.target);
    if (!other || other.id === id) return false;
    const picked = other.card;
    if (picked.kind === 4) other.delta += 3;
    [player.card, other.card] = [other.card, player.card];
    game.history.push(player.name + " ↔ " + other.name);
  } else if (move.type === "trade-market" && canMarket && int(move.position, 0, places.length - 1)) {
    [player.card, game.market[move.position]] = [game.market[move.position], player.card];
    player.seen.set(move.position, game.market[move.position]);
    game.history.push(player.name + " ↔ " + places[move.position]);
  } else return false;
  if (game.history.length > 12) game.history.shift();
  finishTrade(game, now);
  return true;
}

function exchange(game, player, now) {
  const canMarket = player.card.kind !== 4 || game.players.length === 1;
  const seat = game.random.pick(game.players.filter(other => other.id !== player.id));
  if (canMarket && (game.players.length === 1 || game.random.int(0, 1))) {
    let position = game.random.int(0, 3);
    if (player.bot && botLevel(player, game.botDifficulty) === "hard" && player.tokens) {
      act(game, player.id, { type: "inspect", position }, now);
      if (player.seen.get(position)?.kind === 4 && seat) return act(game, player.id, { type: "trade-seat", target: seat.id }, now);
    }
    return act(game, player.id, { type: "trade-market", position }, now);
  }
  return act(game, player.id, { type: "trade-seat", target: seat.id }, now);
}

function advance(game, now) {
  for (let index = 0; index < 65 && game.phase !== "finished"; index += 1) {
    const turn = game.turn;
    if (game.phase === "bid") {
      advanceGroup(game, now, player => player.bid === null, (match, player, at, bot) =>
        act(match, player.id, { type: "bid", amount: bot ? match.random.int(0, player.tokens) : 0 }, at));
    } else if (game.phase === "trade") {
      const player = active(game);
      const at = player.bot ? botDueAt(game, player) : game.dueAt;
      if (now >= at) exchange(game, player, at);
    } else if (now >= game.dueAt) {
      if (game.round === game.limit) settleMatch(game, game.dueAt);
      else {
        game.round += 1;
        deal(game, game.dueAt);
      }
    }
    if (game.turn === turn) break;
  }
}

function view(game, id) {
  const player = game.players.find(row => row.id === id);
  const isTurn = active(game)?.id === id;
  const finished = game.phase === "finished";
  const buddy = game.players.find(row => row.id === player.buddy);
  const boards = [];
  const groups = [];
  if (game.phase === "bid" && player.bid === null) {
    groups.push({ label: "시작 순서 비밀 입찰 · 내 피스 " + player.tokens, controls: range(player.tokens + 1).map(amount => control(amount + "개 걸기", { type: "bid", amount })) });
  }
  if (game.market) {
    const canMarket = isTurn && (player.card.kind !== 4 || game.players.length === 1);
    if (isTurn) {
      boards.push({ ...board("내 보석 카드", 1, [{ ...face(player.card, "교환할 곳으로 카드 옮기기"), drag: { type: "swap" } }]), style: "card-board" });
    }
    boards.push({ ...board("딜러 진열대", 4, game.market.map((card, index) => ({
      ...face(game.publicCards ? card : isTurn && player.seen.get(index) === card ? card : null, places[index]),
      ...(canMarket && { drop: { type: "trade-market", position: index } }),
    }))), style: "card-board" });
    boards.push({ ...board("교환석", 3, game.seatOrder.map(other => {
      const reveal = game.publicCards || (isTurn && other.id === id);
      return { ...face(reveal ? other.card : null, other.name + " · 누적 " + other.totals + "점" +
        (game.publicCards && !finished ? " · 이번 " + other.delta + "점" : "") + (isTurn && other.id === id ? " · 교환 차례" : "")),
        ...(isTurn && other.id !== id && { drop: { type: "trade-seat", target: other.id } }),
      };
    })), style: "card-board" });
  } else {
    boards.push(board("입찰석", 4, game.seatOrder.map(other => cell(other.name, other.bid === null ? "입찰 대기" : "입찰 봉인", "paper"))));
  }
  if (isTurn) {
    const controls = game.players.filter(other => other.id !== id).map(other => control(other.name + " 카드와 교환", { type: "trade-seat", target: other.id }));
    const canMarket = player.card.kind !== 4 || game.players.length === 1;
    if (canMarket) controls.push(...places.map((place, position) => control(place + "과 교환", { type: "trade-market", position })));
    groups.push({ label: "내 차례 · 교환 대상", controls });
    if (player.tokens && canMarket) {
      groups.push({ label: "피스 1개로 혼자 확인", controls: places.flatMap((place, position) =>
        player.seen.get(position) === game.market[position] ? [] : [control(place, { type: "inspect", position })]) });
    }
  }
  if (game.history.length) boards.push(board("공개 거래 기록", 3, game.history.slice(-6).map(text => cell(text, null, "paper"))));
  if (finished) {
    boards.push(board("버디 관계 공개", 3, game.players.map(row =>
      cell(row.name, "협력 대상 " + game.players.find(other => other.id === row.buddy).name, "gold"))));
  }
  return {
    title: game.phase === "bid" ? "보석 암시장 · 선 거래 순서" : "보석 암시장 · " + game.round + "/3",
    phase: game.phase, dueAt: game.dueAt, boards, groups,
    help: "내가 돕는 대상은 " + buddy.name + "입니다. 피스 " + player.tokens + "개 보유. " +
      (game.phase === "trade" ? active(game).name + "의 " + (game.passes ? "역순" : "정순") + " 교환 차례입니다." :
        game.phase === "round-end" ? "구매자 슬롯의 같은 보석만큼 득점했습니다." : ""),
  };
}

export const gemsMarket = { minimumPlayers: 2, create, act, advance, view };
