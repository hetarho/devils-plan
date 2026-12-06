import { atLeast, atMost, botLevel, botDueAt, levelTable } from "../bot-level.mjs";
import { range, sum } from "../toolkit.mjs";
import { advanceGroup, board, cell, control, int, makeGame, stage } from "./economy-shared.mjs";

const names = ["다이아", "금", "은", "동"];
const tones = ["paper", "gold", "mint", "purple"];
const places = [1, 2, 3].map(number => "구매자 " + number).concat("휴지통");
const BUYERS = 3;
const ROUNDS = 3;
const BID_TIME = 60000;
const TURN_TIME = 180000;
const REVIEW_TIME = 20000;
const BOMB_BONUS = 3;
// Nine traders use every card: 다이아 5·6, 금 4·5, 은 2·3·3, 동 1·1·2·2 and the two bombs.
// Fewer traders take two gems fewer per missing seat (both traps stay) and no kind is left with a single card.
const faces = [[5, 6, 5], [4, 5, 4, 5], [2, 3, 3, 2, 3], [1, 2, 2, 1, 1, 2]];
const gemCounts = { 2: [2, 0, 2, 0], 3: [2, 0, 3, 0], 4: [2, 0, 2, 2], 5: [2, 0, 3, 2], 6: [2, 2, 2, 2], 7: [2, 2, 2, 3], 8: [2, 2, 3, 3], 9: [2, 2, 3, 4] };
const bidCap = levelTable({ beginner: 0, easy: 0, normal: 1, hard: 2, expert: 2 });

const title = card => card.kind === 4 ? "폭탄 " + card.value : names[card.kind] + " " + card.value;
const face = (card, detail = "") => card ? cell(title(card), detail, card.kind === 4 ? "red" : tones[card.kind]) : cell("뒷면", detail, "dark");
const seatOf = (game, id) => game.players.find(row => row.id === id);
const nameOf = (game, id) => seatOf(game, id)?.name ?? "";
const purse = (game, player) => (game.pieces?.available(player.id) ?? 0) + player.earned;
const active = game => game.phase === "trade" ? game.order[game.tradeAt] : null;

function deckFor(size) {
  const counts = [...(gemCounts[Math.min(size, 9)] ?? gemCounts[2])];
  for (let extra = 0; extra < size - 9; extra += 1) counts[3 - extra % 4] += 1;
  return counts.flatMap((count, kind) => faces[kind].slice(0, count).map(value => ({ kind, value })))
    .concat([{ kind: 4, value: -6 }, { kind: 4, value: -4 }]);
}

// Pieces won with 다이아 during the game are spent before the ones the player brought.
function pay(game, player) {
  if (player.earned > 0) player.earned -= 1;
  else game.pieces.spend(player.id);
}

function jot(player, text) {
  player.notes.push(text);
}

// What a player saw with their own eyes, beside the notebook line: the place (a market position or a seat), the card
// and the exchange it was seen at. It records the sighting only; where that card is now is never worked out here.
function sight(player, place, card, step, how) {
  player.seen.push({ ...place, kind: card.kind, value: card.value, step, how });
}

function create(options) {
  const game = makeGame(options);
  game.pieces = options.pieces;
  game.seatOrder = game.random.shuffle(game.players);
  game.limit = ROUNDS;
  game.history = [];
  game.auction = 0;
  game.departures = 0;
  const ring = game.random.shuffle(game.players);
  for (const [index, player] of ring.entries()) {
    Object.assign(player, { buddy: ring[(index + 1) % ring.length].id, points: 0, gain: 0, bid: null, card: null, peeked: false, earned: 0,
      notes: [], seen: [], memory: new Set(), confirmed: false });
  }
  if (game.players.some(player => purse(game, player) > 0)) openAuction(game, game.players, options.now);
  else {
    game.first = game.random.pick(game.seatOrder).id;
    game.auctionNote = "낼 피스가 아무에게도 없어 추첨으로 " + nameOf(game, game.first) + " 님이 1라운드 선이 됐어요.";
    deal(game, options.now);
  }
  return game;
}

function openAuction(game, bidders, now) {
  game.bidders = bidders.map(player => player.id);
  game.auction += 1;
  for (const player of bidders) player.bid = player.left || purse(game, player) < 1 ? 0 : null;
  stage(game, "bid", now, BID_TIME);
}

function closeAuction(game, now) {
  const rows = game.players.filter(player => game.bidders.includes(player.id));
  const top = Math.max(...rows.map(player => player.bid));
  const tied = rows.filter(player => player.bid === top);
  // The tied bidders bid again among themselves. A draw settles ties that another auction cannot.
  const stuck = top === 0 || game.auction >= 3 || tied.every(player => player.bid >= purse(game, player));
  if (tied.length > 1 && !stuck) return openAuction(game, tied, now);
  const winner = tied.length === 1 ? tied[0] : game.random.pick(tied);
  for (let count = 0; count < winner.bid; count += 1) pay(game, winner);
  game.first = winner.id;
  game.auctionNote = winner.name + " 님이 " + (tied.length > 1 ? "같은 최고 입찰 가운데 추첨으로 " : "") +
    (winner.bid ? "피스 " + winner.bid + "개를 내고 " : "") + "1라운드 선이 됐어요.";
  deal(game, now);
}

function deal(game, now) {
  const size = game.players.length;
  game.deck = deckFor(size);
  const pack = game.random.shuffle(game.deck);
  const start = game.seatOrder.findIndex(player => player.id === game.first);
  game.order = [...game.seatOrder.slice(start), ...game.seatOrder.slice(0, start)];
  for (const [index, player] of game.order.entries()) {
    Object.assign(player, { card: pack[index], gain: 0, notes: ["받은 카드: " + title(pack[index])], seen: [], memory: new Set([pack[index]]), confirmed: false });
    sight(player, { seat: player.id }, pack[index], 0, "dealt");
  }
  game.market = pack.slice(size);
  game.lead = game.first;
  game.passes = 0;
  game.tradeAt = 0;
  game.step = 0;
  game.history = [];
  game.summary = null;
  game.publicCards = false;
  openTurn(game, now);
}

function openTurn(game, now) {
  const player = game.order[game.tradeAt];
  game.step += 1;
  if (game.step > 1) {
    jot(player, game.step + "번째 교환 차례에 확인한 내 카드: " + title(player.card));
    sight(player, { seat: player.id }, player.card, game.step, "turn");
  }
  player.memory.add(player.card);
  stage(game, "trade", now, TURN_TIME);
  if (player.left) autoExchange(game, player, now);
}

function settleRound(game, now) {
  const buyers = game.market.slice(0, BUYERS);
  game.summary = game.seatOrder.map(player => {
    const { kind, value } = player.card;
    const earn = kind === 4 ? value : value * buyers.filter(card => card.kind === kind).length;
    const piece = kind === 0 && earn > 0;
    player.points += earn + player.gain;
    if (piece) player.earned += 1;
    return { id: player.id, earn, bonus: player.gain, piece };
  });
  const next = game.players.find(player => player.card.value === -6) ?? game.players.find(player => player.card.value === -4);
  if (next) game.first = next.id;
  game.publicCards = true;
  for (const player of game.players) player.confirmed = Boolean(player.bot || player.left);
  stage(game, "round-end", now, REVIEW_TIME);
}

function finishTrade(game, now) {
  game.tradeAt += 1;
  if (game.tradeAt < game.order.length) return openTurn(game, now);
  if (!game.passes) {
    game.passes = 1;
    game.order.reverse();
    game.tradeAt = 0;
    return openTurn(game, now);
  }
  settleRound(game, now);
}

function settleMatch(game, now) {
  const turns = game.order ?? game.seatOrder;
  const turn = player => turns.findIndex(row => row.id === player.id);
  const rows = game.players.map(player => {
    const source = game.players.find(other => other.buddy === player.id);
    return { player, source, total: player.points * source.points };
  }).sort((a, b) => Boolean(a.player.left) - Boolean(b.player.left) || (b.player.left ?? 0) - (a.player.left ?? 0) ||
    b.total - a.total || b.player.points - a.player.points || turn(a.player) - turn(b.player));
  const span = Math.max(1, rows.length - 1);
  const pieces = Object.fromEntries(rows.map(({ player, total }) =>
    [player.id, player.earned + (player.left ? 0 : total >= 10 ? 2 : total >= 1 ? 1 : 0)]));
  game.finals = rows.map(({ player, source, total }) => ({ id: player.id, source: source.id, total }));
  game.publicCards = Boolean(game.market);
  stage(game, "finished", now, 0);
  game.result = {
    ranking: rows.map(({ player }) => player.id),
    scores: Object.fromEntries(rows.map(({ player }, index) => [player.id, player.left ? 0 : (span - index) / span])),
    messages: Object.fromEntries(rows.map(({ player, source, total }, index) => [player.id, player.left ? "중간에 자리를 떠나 최하위로 기록됐어요." :
      (index + 1) + "위 · 내 승점 " + player.points + " × 마니또 " + source.name + " " + source.points + " = " + total + "점" +
      (pieces[player.id] ? " · 피스 " + pieces[player.id] + "개 획득" : "")])),
    pieces,
  };
}

function proceed(game, now) {
  if (game.round >= game.limit) return settleMatch(game, now);
  game.round += 1;
  deal(game, now);
}

function act(game, id, move, now, reject = () => false) {
  const player = seatOf(game, id);
  if (!player || player.left || !move || game.phase === "finished") return false;
  if (game.phase === "bid") {
    if (!game.bidders.includes(id)) return reject("이번 경매에 참가할 수 있는 자리가 아니에요.");
    if (player.bid !== null) return reject("이번 경매에 이미 입찰했어요.");
    if (move.type !== "bid" || !int(move.amount, 0, purse(game, player))) return reject(`입찰할 피스는 0~${purse(game, player)}개 사이에서 골라 주세요.`);
    player.bid = move.amount;
    if (game.bidders.every(other => seatOf(game, other).bid !== null)) closeAuction(game, now);
    return true;
  }
  if (game.phase === "round-end") {
    if (move.type !== "confirm" || player.confirmed) return false;
    player.confirmed = true;
    if (game.players.every(row => row.confirmed)) proceed(game, now);
    return true;
  }
  if (game.phase !== "trade") return false;
  if (move.type === "inspect") {
    if (player.peeked) return reject("이번 차례에는 이미 카드 한 장을 확인했어요.");
    if (purse(game, player) < 1) return reject("카드를 확인하려면 피스 1개가 필요해요.");
    if (!int(move.position, 0, places.length - 1)) return reject("시장에 놓인 카드 중 하나를 골라 주세요.");
    pay(game, player);
    player.peeked = true;
    player.memory.add(game.market[move.position]);
    jot(player, "피스로 확인한 " + places[move.position] + ": " + title(game.market[move.position]) + " (" + (game.step) + "번째 교환 전)");
    sight(player, { position: move.position }, game.market[move.position], game.step, "peek");
    return true;
  }
  if (active(game) !== player) return reject("내 차례가 되면 카드를 교환할 수 있어요.");
  return swap(game, player, move, now) || reject("교환할 수 있는 다른 참가자나 시장 카드를 골라 주세요.");
}

// One mandatory exchange by the player whose turn it is. Who traded with whom is public, so the record names both ends.
function swap(game, player, move, now) {
  const given = player.card;
  if (move.type === "trade-seat") {
    const other = seatOf(game, move.target);
    if (!other || other === player) return false;
    if (other.card.kind === 4) other.gain += BOMB_BONUS;
    [player.card, other.card] = [other.card, player.card];
    game.history.push({ text: player.name + " ↔ " + other.name, pass: game.passes, actor: player.id, target: other.id });
    jot(player, game.step + "번째 교환 · " + other.name + " 님 카드와 교환: " + title(given) + " 주고 " + title(player.card) + " 받음");
    sight(player, { seat: other.id }, given, game.step, "gave");
  } else if (move.type === "trade-market" && given.kind !== 4 && int(move.position, 0, places.length - 1)) {
    [player.card, game.market[move.position]] = [game.market[move.position], player.card];
    game.history.push({ text: player.name + " ↔ " + places[move.position], pass: game.passes, actor: player.id, position: move.position });
    jot(player, game.step + "번째 교환 · " + places[move.position] + "과 교환: " + title(given) + " 놓고 " + title(player.card) + " 받음");
    sight(player, { position: move.position }, given, game.step, "placed");
  } else return false;
  player.memory.add(player.card);
  sight(player, { seat: player.id }, player.card, game.step, "received");
  finishTrade(game, now);
  return true;
}

// Expected round points for holding `card` when the buyer slots hold `buyers`, from what `memory` has seen.
function worth(card, buyers, memory, pool) {
  if (card.kind === 4) return card.value;
  const share = pool.length ? pool.filter(other => other.kind === card.kind && other !== card).length / pool.length : 0;
  return card.value * sum(buyers.map(slot => memory.has(slot) ? Number(slot.kind === card.kind) : share));
}

function options(game, player) {
  const seats = game.players.filter(other => other !== player).map(other => ({ move: { type: "trade-seat", target: other.id }, card: other.card }));
  if (player.card.kind === 4) return seats;
  return seats.concat(places.map((_, position) => ({ move: { type: "trade-market", position }, card: game.market[position], position })));
}

// Used when the time runs out or the seat is empty: the exchange itself may not be skipped.
function autoExchange(game, player, now) {
  return swap(game, player, game.random.pick(options(game, player)).move, now);
}

function botExchange(game, player, now) {
  const tier = botLevel(player, game.botDifficulty);
  const choices = options(game, player);
  const { memory } = player;
  const hiddenSlot = range(BUYERS).filter(position => !memory.has(game.market[position]));
  if (atMost(tier, "easy") || tier === "normal" && !game.random.int(0, 3)) {
    // A beginner pays for a peek and then moves without using it.
    if (tier === "beginner" && !player.peeked && purse(game, player) > 0 && hiddenSlot.length) {
      act(game, player.id, { type: "inspect", position: game.random.pick(hiddenSlot) }, now);
    }
    return act(game, player.id, game.random.pick(choices).move, now);
  }
  if (!player.peeked && purse(game, player) > 0 && hiddenSlot.length && (atLeast(tier, "hard") || !game.random.int(0, 2))) {
    act(game, player.id, { type: "inspect", position: game.random.pick(hiddenSlot) }, now);
  }
  // `memory` holds only the seat's own cards and the slots it paid to peek, so a hidden slot counts at the pool's odds.
  const pool = game.deck.filter(card => !memory.has(card));
  const buyers = game.market.slice(0, BUYERS);
  const rated = choices.map(choice => {
    const slots = choice.position < BUYERS ? buyers.map((card, position) => position === choice.position ? player.card : card) : buyers;
    const value = memory.has(choice.card) ? worth(choice.card, slots, memory, pool) :
      pool.length ? sum(pool.map(card => worth(card, slots, memory, pool))) / pool.length : 0;
    return { choice, value };
  });
  const best = Math.max(...rated.map(row => row.value));
  return act(game, player.id, game.random.pick(rated.filter(row => row.value === best)).choice.move, now);
}

// Expert bids its whole cap for the first seat instead of a random amount up to it.
function botBid(game, player) {
  const tier = botLevel(player, game.botDifficulty);
  const cap = Math.min(purse(game, player), bidCap[tier]);
  return tier === "expert" ? cap : game.random.int(0, cap);
}

function advance(game, now) {
  for (let index = 0; index < 90 && game.phase !== "finished"; index += 1) {
    const turn = game.turn;
    if (game.phase === "bid") {
      advanceGroup(game, now, player => game.bidders.includes(player.id) && player.bid === null, (match, player, at, bot) =>
        act(match, player.id, { type: "bid", amount: bot ? botBid(match, player) : 0 }, at));
    } else if (game.phase === "trade") {
      const player = active(game);
      const at = player.bot ? botDueAt(game, player) : game.dueAt;
      if (now >= at) {
        if (player.bot) botExchange(game, player, at);
        else autoExchange(game, player, at);
      }
    } else if (now >= game.dueAt) proceed(game, game.dueAt);
    if (game.turn === turn) break;
  }
}

function leave(game, id, now) {
  const player = seatOf(game, id);
  if (!player || player.left || game.phase === "finished") return;
  const turn = active(game) === player;
  game.departures += 1;
  player.left = game.departures;
  player.confirmed = true;
  if (game.players.filter(row => !row.left).length < 2) return settleMatch(game, now);
  if (turn) autoExchange(game, player, now);
  else if (game.phase === "bid" && game.bidders.includes(id) && player.bid === null) {
    player.bid = 0;
    if (game.bidders.every(other => seatOf(game, other).bid !== null)) closeAuction(game, now);
  } else if (game.phase === "round-end" && game.players.every(row => row.confirmed)) proceed(game, now);
}

function view(game, id) {
  const player = seatOf(game, id);
  const seated = Boolean(player) && !player.left;
  const finished = game.phase === "finished";
  const turnOf = active(game);
  const isTurn = seated && turnOf === player;
  const boards = [];
  const groups = [];
  if (game.phase === "bid") {
    boards.push(board("기본 순서 · 선 플레이어 비공개 경매" + (game.auction > 1 ? " · 재경매 " + (game.auction - 1) + "회차" : ""), 3,
      game.seatOrder.map((other, index) => cell((index + 1) + "번 " + other.name, !game.bidders.includes(other.id) ? "재경매 대상 아님" :
        other.bid === null ? "입찰 대기" : "입찰 봉인", other.id === id ? "selected" : "paper"))));
    if (seated && game.bidders.includes(id) && player.bid === null) {
      groups.push({ label: "1라운드 선 플레이어 경매 · 내 피스 " + purse(game, player) + "개 · 낙찰자만 피스를 내요",
        controls: range(purse(game, player) + 1).map(amount => control(amount + "개 걸기", { type: "bid", amount })) });
    }
  } else if (game.market) {
    const canMarket = isTurn && player.card.kind !== 4;
    if (isTurn) boards.push({ ...board("내 보석 카드", 1, [{ ...face(player.card, "교환할 곳으로 옮기거나 아래 버튼을 눌러요"), drag: { type: "swap" } }]), style: "card-board" });
    boards.push({ ...board("딜러 진열대 · 구매자 칸 3장만 점수에 반영", 4, game.market.map((card, index) => ({
      ...face(game.publicCards ? card : null, places[index]), ...(canMarket && { drop: { type: "trade-market", position: index } }),
    }))), style: "card-board" });
    boards.push({ ...board("교환석 · 기본 순서", 3, game.seatOrder.map((other, index) => {
      const row = game.summary?.find(entry => entry.id === other.id);
      const marks = [(index + 1) + "번 " + other.name, "누적 " + other.points + "점", "피스 " + purse(game, other) + "개"];
      if (other.id === game.lead) marks.push("선");
      if (other.left) marks.push("자리 비움");
      if (turnOf === other) marks.push("교환 차례");
      if (row && game.publicCards) marks.push("이번 라운드 " + (row.earn + row.bonus) + "점" + (row.bonus ? " (내 폭탄을 남이 가져가 +" + row.bonus + ")" : "") + (row.piece ? " · 피스 +1" : ""));
      return { ...face(game.publicCards ? other.card : null, marks.join(" · ")),
        ...(isTurn && other !== player && { drop: { type: "trade-seat", target: other.id } }) };
    })), style: "card-board" });
    if (isTurn) {
      const controls = game.players.filter(other => other !== player).map(other => control(other.name + " 카드와 교환", { type: "trade-seat", target: other.id }));
      if (canMarket) controls.push(...places.map((place, position) => control(place + "과 교환", { type: "trade-market", position })));
      groups.push({ label: "내 차례 · 반드시 한 장과 교환" + (canMarket ? "" : " · 폭탄은 다른 참가자와만 교환"), controls });
    }
    if (seated && game.phase === "trade" && !player.peeked && purse(game, player) > 0) {
      groups.push({ label: "피스 1개로 몰래 확인 · 게임 중 한 번", controls: places.map((place, position) => control(place, { type: "inspect", position })) });
    }
    if (seated && game.phase === "round-end" && !player.confirmed) {
      groups.push({ label: "라운드 정산", controls: [control(game.round >= game.limit ? "최종 결과 보기" : "다음 라운드로", { type: "confirm" })] });
    }
    if (player?.notes.length) boards.push(board("내 수첩 · 내가 직접 본 카드", 1, player.notes.map(text => cell(text, null, "paper"))));
    if (game.history.length) {
      boards.push(board("이번 라운드 교환 기록", 3, game.history.map((entry, index) =>
        cell((index + 1) + ". " + entry.text, entry.pass ? "2차 · 역순" : "1차 · 정순", "paper"))));
    }
    const counts = names.map((name, kind) => game.deck.filter(card => card.kind === kind).map(card => card.value).sort((a, b) => a - b));
    boards.push(board("이번 판 카드 " + game.deck.length + "장", 5, names.flatMap((name, kind) => counts[kind].length ?
      [cell(name, counts[kind].join(" · ") + (kind === 0 ? " · 점수 내면 피스 +1" : ""), tones[kind])] : []).concat(cell("폭탄", "-6 · -4", "red"))));
  }
  if (finished && game.finals) {
    boards.push(board("최종 승점 · 내 승점 × 마니또 승점", 3, game.finals.map((row, index) => {
      const other = seatOf(game, row.id);
      return cell((index + 1) + "위 " + other.name, other.left ? "자리 비움" : other.points + " × " + nameOf(game, row.source) + " " +
        seatOf(game, row.source).points + " = " + row.total + "점", row.id === id ? "selected" : "gold");
    })));
  }
  const owes = player && nameOf(game, player.buddy);
  const lines = [];
  if (game.auctionNote && game.round === 1 && !finished) lines.push(game.auctionNote);
  if (seated && !finished) lines.push("내 승점은 " + owes + " 님의 최종 승점에 곱해져요. 내 승점에 곱해질 마니또는 끝날 때 공개돼요.");
  if (!player && !finished) lines.push("관전 중이에요. 공개된 정보만 볼 수 있어요.");
  if (game.phase === "bid") lines.push("피스를 가장 많이 건 사람이 1라운드 선이 돼요. 최고 입찰이 여럿이면 그 사람들끼리 다시 입찰해요.");
  else if (game.phase === "trade") lines.push(turnOf.name + " 님의 " + (game.passes ? "2차(역순)" : "1차(정순)") + " 교환 차례예요. 3분 안에 고르지 않으면 무작위로 교환돼요.");
  else if (game.phase === "round-end") lines.push("모든 카드를 공개했어요. 구매자 칸에 같은 종류가 있는 만큼 카드 숫자를 곱해 득점하고, 폭탄은 적힌 만큼 잃어요. " +
    (game.round < game.limit ? "다음 라운드 선은 " + nameOf(game, game.first) + " 님이에요." : ""));
  else lines.push("최종 승점은 내 승점에 마니또의 승점을 곱한 값이에요.");
  // The picture table shown by the dedicated gem market screen. It carries the same information as the boards above.
  const table = {
    round: game.round, limit: game.limit, pass: game.passes ?? 0, auction: game.auction, turnOf: turnOf?.id ?? null,
    me: player && !player.left ? {
      pieces: purse(game, player), canBid: game.phase === "bid" && game.bidders.includes(id) && player.bid === null,
      card: game.market && (isTurn || game.publicCards) ? player.card : null, isTurn, canMarket: isTurn && player.card.kind !== 4,
      canInspect: game.phase === "trade" && !player.peeked && purse(game, player) > 0, confirmed: player.confirmed,
      buddy: finished ? null : owes, notes: game.market ? player.notes : [], seen: game.market ? player.seen : [],
    } : null,
    market: (game.market ?? []).map(card => ({ card: game.publicCards ? card : null })),
    seats: game.seatOrder.map((other, index) => {
      const row = game.publicCards ? game.summary?.find(entry => entry.id === other.id) : null;
      return { id: other.id, name: other.name, order: index + 1, points: other.points, pieces: purse(game, other),
        lead: game.market ? other.id === game.lead : false, left: Boolean(other.left),
        bidder: game.phase === "bid" && game.bidders.includes(other.id), sealed: other.bid !== null,
        card: game.market && game.publicCards ? other.card : null, earn: row?.earn ?? null, bonus: row?.bonus ?? 0, piece: Boolean(row?.piece) };
    }),
    history: game.market ? game.history : [],
    deck: game.deck ? [0, 1, 2, 3, 4].map(kind => game.deck.filter(card => card.kind === kind).map(card => card.value).sort((a, b) => a - b)) : null,
    finals: finished && game.finals ? game.finals.map(row => ({ ...row, left: Boolean(seatOf(game, row.id).left),
      points: seatOf(game, row.id).points, sourcePoints: seatOf(game, row.source).points })) : null,
  };
  return {
    table,
    title: game.phase === "bid" ? "보석 암시장 · 선 플레이어 경매" : finished ? "보석 암시장 · 최종 결과" :
      "보석 암시장 · " + game.round + "/" + game.limit + "라운드",
    phase: game.phase, dueAt: game.dueAt, boards, groups, help: lines.join("\n"),
  };
}

export const gemsMarket = { minimumPlayers: 2, create, act, advance, view, leave };
