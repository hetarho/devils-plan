import { atLeast, atMost, botLevel, botDueAt, levelTable } from "../bot-level.mjs";
import { range, sum } from "../toolkit.mjs";
import { advanceGroup, board, cell, control, int, makeGame, stage } from "./economy-shared.mjs";

const deck = [-1, -1, -1, -1, -1, -1, -1, ...range(7).flatMap(index => Array(7 - index).fill(index + 1))];
const alive = game => game.order.filter(player => !player.folded);
const sign = value => value === -1 ? "−1" : String(value);
const currentTotal = player => sum(player.hand) + sum(player.extra);
// Nobody may stake more than the shortest stack still in the hand can match, so there are never side pots.
const ceiling = game => Math.min(...alive(game).map(row => row.balance + row.bet));

function create(options) {
  const game = makeGame(options);
  game.last = [];
  game.log = [];
  game.departures = 0;
  for (const player of game.players) {
    // Every piece a player holds is turned into one chip before the first hand.
    const pieces = Math.max(0, Math.floor(Number(options.pieces?.available(player.id)) || 0));
    for (let count = 0; count < pieces; count += 1) options.pieces.spend(player.id);
    Object.assign(player, { balance: 30 + pieces, eliminated: 0, left: 0 });
  }
  game.dealer = game.random.pick(game.players).id;
  deal(game, options.now);
  return game;
}

function ring(game, offset) {
  const start = game.players.findIndex(row => row.id === game.dealer) + offset;
  return [...game.players.slice(start), ...game.players.slice(0, start)].filter(row => row.balance > 0);
}

function deal(game, now) {
  game.order = ring(game, 0);
  game.dealer = game.order[0].id;
  game.deck = game.random.shuffle(deck);
  game.stake = 1 + Math.floor((game.round - 1) / 10);
  game.bound = game.random.int(5, 12);
  game.pot = 0;
  game.active = null;
  // The settlement of the previous hand is only shown while that hand is settling.
  game.last = [];
  for (const row of game.players) {
    const ante = game.order.includes(row) ? Math.min(row.balance, game.stake) : 0;
    row.balance -= ante;
    game.pot += ante;
    Object.assign(row, { hand: ante ? game.deck.splice(-3) : [], up: null, extra: [], folded: !ante, stayed: false, bet: 0 });
  }
  game.log = [];
  stage(game, "reveal-card", now, 40000);
}

function append(game, text) {
  game.log.push(text);
  if (game.log.length > 24) game.log.shift();
}

function setActor(game, player, now) {
  game.active = player?.id ?? null;
  stage(game, game.phase, now, 40000);
}

function beginBids(game, phase, now) {
  game.phase = phase;
  game.wager = 0;
  for (const row of alive(game)) row.bet = 0;
  game.pending = new Set(alive(game).map(row => row.id));
  if (ceiling(game) < 1) closeBids(game, now);
  else setActor(game, alive(game)[0], now);
}

function nextInOrder(game, id, canPlay) {
  const index = game.order.findIndex(row => row.id === id);
  const seats = [...game.order.slice(index + 1), ...game.order.slice(0, index + 1)];
  return seats.find(canPlay);
}

function showdown(game, now) {
  const eligible = alive(game);
  let winners = eligible;
  const contested = eligible.length > 1;
  if (contested) {
    const legal = eligible.filter(row => currentTotal(row) <= game.bound);
    if (legal.length) {
      const top = Math.max(...legal.map(currentTotal));
      const closest = legal.filter(row => currentTotal(row) === top);
      const most = Math.max(...closest.map(row => row.extra.length));
      winners = closest.filter(row => row.extra.length === most);
    }
  }
  const share = Math.floor(game.pot / winners.length);
  const spare = game.pot - share * winners.length;
  const settlement = [];
  for (const [index, row] of winners.entries()) {
    // As in the broadcast, chips that cannot be split evenly are handed out one at a time, starting with the first player.
    const prize = share + Number(index < spare);
    row.balance += prize;
    settlement.push({ name: row.name, award: prize, id: row.id });
    append(game, row.name + " · 팟에서 " + prize + "칩" + (winners.length > 1 ? " · 무승부" : ""));
  }
  for (const row of game.order) if (!row.balance && !row.eliminated) row.eliminated = game.round;
  game.last = settlement;
  game.showHands = contested;
  game.pot = 0;
  game.active = null;
  stage(game, "settle", now, 8000);
}

function closeBids(game, now) {
  if (game.phase === "bid-after") showdown(game, now);
  else {
    game.phase = "draw";
    setActor(game, alive(game)[0], now);
  }
}

function takeChips(game, player, target) {
  const payment = target - player.bet;
  game.pot += payment;
  player.balance -= payment;
  player.bet = target;
}

function afterWager(game, id, now) {
  game.pending.delete(id);
  if (alive(game).length === 1) showdown(game, now);
  else if (!game.pending.size) closeBids(game, now);
  else if (game.active === id) setActor(game, nextInOrder(game, id, row => game.pending.has(row.id)), now);
}

function afterDraw(game, id, now) {
  const next = nextInOrder(game, id, row => !row.folded && !row.stayed);
  if (!next || !game.deck.length) beginBids(game, "bid-after", now);
  else setActor(game, next, now);
}

function act(game, id, move, now, reject = () => false) {
  const player = game.players.find(row => row.id === id);
  if (!player || !move || player.folded || game.phase === "finished" || game.phase === "settle") return false;
  if (game.phase === "reveal-card") {
    if (player.up !== null) return reject("이미 공개할 카드를 골랐어요.");
    if (move.type !== "reveal" || !int(move.index, 0, 2)) return reject("내 카드 세 장 중 공개할 한 장을 골라 주세요.");
    player.up = move.index;
    if (alive(game).every(row => row.up !== null)) beginBids(game, "bid-before", now);
    return true;
  }
  if (id !== game.active) return reject("내 차례가 되면 베팅하거나 카드를 받을 수 있어요.");
  if (game.phase === "bid-before" || game.phase === "bid-after") {
    if (move.type === "fold") {
      player.folded = true;
      append(game, player.name + " · 폴드");
    } else if (move.type === "raise" && int(move.amount, game.wager + 1, ceiling(game))) {
      const opening = !game.wager;
      game.wager = move.amount;
      takeChips(game, player, game.wager);
      game.pending = new Set(alive(game).map(row => row.id));
      append(game, player.name + " · " + game.wager + (opening ? "칩 베팅" : "칩으로 레이즈"));
    } else if (move.type === "call" && game.wager) {
      // There is no free check: the first bet of a betting round is at least one chip.
      takeChips(game, player, game.wager);
      append(game, player.name + " · 콜 " + game.wager);
    } else if (move.type === "raise") {
      return reject(ceiling(game) > game.wager ? `베팅은 ${game.wager + 1}~${ceiling(game)}칩 사이에서 올려 주세요.` : "지금은 베팅을 더 올릴 수 없어요.");
    } else return reject("현재 베팅에 맞는 선택을 골라 주세요.");
    afterWager(game, id, now);
    return true;
  }
  if (game.phase !== "draw" || player.stayed) return false;
  if (move.type === "hit" && game.deck.length) {
    const card = game.deck.pop();
    player.extra.push(card);
    append(game, player.name + " · 히트 " + sign(card));
  } else if (move.type === "stay") {
    player.stayed = true;
    append(game, player.name + " · 스테이");
  } else return reject(move.type === "hit" ? "추가로 받을 카드가 없어요. 스테이를 골라 주세요." :
    "카드를 받거나 스테이를 골라 주세요.");
  afterDraw(game, id, now);
  return true;
}

function conclude(game, now) {
  const tier = row => row.left ? 2 : row.balance > 0 ? 0 : 1;
  const order = (a, b) => tier(a) - tier(b) || (tier(a) === 2 ? b.left - a.left : tier(a) ? b.eliminated - a.eliminated : b.balance - a.balance);
  const seats = [...game.players].sort((a, b) => order(a, b) || game.players.indexOf(a) - game.players.indexOf(b));
  const last = Math.max(1, seats.length - 1);
  const scores = {};
  const messages = {};
  for (const [index, row] of seats.entries()) {
    row.place = index && !order(seats[index - 1], row) ? seats[index - 1].place : index + 1;
    scores[row.id] = (last + 1 - row.place) / last;
    messages[row.id] = row.place + "위 · " + (row.left ? "중간에 나갔어요." : row.balance ? "끝까지 남아 " + row.balance + "칩을 지켰어요." :
      row.eliminated + "번째 패에서 칩을 모두 잃었어요.");
  }
  game.active = null;
  stage(game, "finished", now, 0);
  game.result = { scores, messages, ranking: seats.map(row => row.id) };
}

function leave(game, id, now) {
  const player = game.players.find(row => row.id === id);
  if (!player || player.left || player.eliminated || game.phase === "finished") return;
  const playing = !player.folded;
  game.departures += 1;
  Object.assign(player, { left: game.departures, balance: 0, folded: true, eliminated: game.round });
  append(game, player.name + " · 퇴장");
  const contenders = game.players.filter(row => row.balance > 0 || !row.folded);
  if (contenders.length < 2) {
    for (const row of contenders) row.balance += game.pot;
    game.pot = 0;
    conclude(game, now);
  } else if (!playing || game.phase === "settle") return;
  else if (alive(game).length === 1) showdown(game, now);
  else if (game.phase === "reveal-card") {
    if (alive(game).every(row => row.up !== null)) beginBids(game, "bid-before", now);
  } else if (game.phase === "draw") {
    if (game.active === id) afterDraw(game, id, now);
  } else afterWager(game, id, now);
}

function unseen(game, player) {
  const rest = [...deck];
  const seen = [...player.hand, ...player.extra];
  for (const row of game.players) {
    if (row === player || !row.hand.length) continue;
    if (row.up !== null) seen.push(row.hand[row.up]);
    seen.push(...row.extra);
  }
  for (const card of seen) rest.splice(rest.indexOf(card), 1);
  return rest;
}

function potential(game, player) {
  const gap = game.bound - currentTotal(player);
  return gap < -1 ? .1 : gap < 0 ? .3 : gap === 0 ? .9 : gap <= 3 ? .65 : gap <= 5 ? .5 : .4;
}

// After the draw only two cards per rival stay hidden, so a bot weighs every pair it has not seen.
function equity(game, player) {
  const mine = currentTotal(player);
  const rest = unseen(game, player);
  let chance = 1;
  for (const rival of alive(game)) {
    if (rival === player) continue;
    const shown = rival.hand[rival.up] + sum(rival.extra);
    let wins = 0;
    let cases = 0;
    for (let first = 0; first < rest.length; first += 1) {
      for (let second = first + 1; second < rest.length; second += 1) {
        const total = shown + rest[first] + rest[second];
        cases += 1;
        if (total > game.bound) wins += mine > game.bound ? .5 : 1;
        else if (mine <= game.bound) {
          wins += total < mine || (total === mine && rival.extra.length < player.extra.length) ? 1 :
            total === mine && rival.extra.length === player.extra.length ? .5 : 0;
        }
      }
    }
    chance *= wins / cases;
  }
  return chance;
}

// Bluffs are noise against a table that reads only pot odds, so expert drops them as well.
const bluffs = levelTable({ beginner: 0, easy: 0, normal: 6, hard: 12, expert: 0 });
// A roll at or above this opens with a pot-sized bet whatever the hand.
const rashFrom = levelTable({ beginner: 60, easy: 80, normal: 100, hard: 100, expert: 100 });
const callMargin = levelTable({ beginner: -.2, easy: -.1, normal: .12, hard: .12, expert: .12 });
const hitShare = levelTable({ beginner: null, easy: null, normal: .65, hard: .5, expert: .5 });

function chooseWager(game, player, bot) {
  const due = game.wager - player.bet;
  // An absent player puts in the smallest opening bet but never pays to follow somebody else's bet.
  if (!bot) return game.wager ? { type: "fold" } : { type: "raise", amount: 1 };
  const level = botLevel(player, game.botDifficulty);
  const limit = ceiling(game);
  // Both reads use only the seat's own hand and the cards shown on the table (`unseen`).
  // Expert already weighs the shown cards before the draw, half and half with its own gap.
  const read = atLeast(level, "normal") && game.phase === "bid-after" ? equity(game, player) :
    level === "expert" ? (potential(game, player) + equity(game, player)) / 2 : potential(game, player);
  const power = due * 2 > game.pot ? read * .85 : read;
  const roll = game.random.int(0, 99);
  const bluff = bluffs[level];
  const sized = share => ({ type: "raise", amount: Math.max(game.wager + 1, Math.min(limit, game.wager + Math.max(1, Math.round(game.pot * share)))) });
  if (!game.wager) {
    if (power >= .8) return sized(roll < 50 ? .5 : 1);
    if (power >= .55 && roll < 50) return sized(.34);
    if (power < .2) return roll < bluff * 2 ? sized(.75) : { type: "fold" };
    return roll >= rashFrom[level] ? sized(1) : { type: "raise", amount: 1 };
  }
  if (game.wager < limit) {
    if (power >= .85 && roll < 70) return sized(1);
    if (power >= .7 && roll < 25) return sized(.5);
    if (power < .2 && roll < bluff) return sized(1);
  }
  const price = due / (game.pot + due);
  if (power >= price + callMargin[level] || (due <= game.stake && power >= .25)) return { type: "call" };
  return { type: "fold" };
}

function chooseAction(game, player, bot) {
  const level = botLevel(player, game.botDifficulty);
  if (game.phase === "reveal-card") {
    return { type: "reveal", index: bot && atLeast(level, "hard") ? player.hand.indexOf(Math.min(...player.hand)) : game.random.int(0, 2) };
  }
  if (game.phase !== "draw") return chooseWager(game, player, bot);
  const gap = game.bound - currentTotal(player);
  if (!bot || !game.deck.length || !gap) return { type: "stay" };
  // A busted hand loses nothing by drawing again, and a −1 can bring it back under the limit.
  if (gap < 0) return { type: atLeast(level, "normal") && gap >= -2 ? "hit" : "stay" };
  if (atMost(level, "easy")) {
    const hit = gap >= 3;
    // A beginner gets the simple rule backwards one time in three.
    return { type: hit !== (level === "beginner" && !game.random.int(0, 2)) ? "hit" : "stay" };
  }
  const rest = unseen(game, player);
  return { type: rest.filter(card => card <= gap).length / rest.length >= hitShare[level] ? "hit" : "stay" };
}

function advance(game, now) {
  for (let index = 0; index < 200 && game.phase !== "finished"; index += 1) {
    const turn = game.turn;
    if (game.phase === "reveal-card") {
      advanceGroup(game, now, row => !row.folded && row.up === null, (match, player, at, bot) =>
        act(match, player.id, chooseAction(match, player, bot), at));
    } else if (game.phase === "settle") {
      if (now < game.dueAt) break;
      if (game.players.filter(row => row.balance > 0).length < 2) conclude(game, game.dueAt);
      else {
        game.dealer = ring(game, 1)[0].id;
        game.round += 1;
        deal(game, game.dueAt);
      }
    } else {
      const player = game.players.find(row => row.id === game.active);
      const at = player?.bot ? botDueAt(game, player) : game.dueAt;
      if (player && now >= at && !act(game, player.id, chooseAction(game, player, player.bot), at)) {
        act(game, player.id, { type: game.phase === "draw" ? "stay" : "fold" }, at);
      }
    }
    if (game.turn === turn) break;
  }
}

const names = { "reveal-card": "공개할 카드 선택", "bid-before": "첫 베팅", draw: "히트 또는 스테이", "bid-after": "마지막 베팅", settle: "팟 정산", finished: "최종 순위" };

function view(game, id) {
  const player = game.players.find(row => row.id === id);
  const finished = game.phase === "finished";
  const open = game.phase === "settle" || finished;
  const betting = game.phase === "bid-before" || game.phase === "bid-after";
  const sealed = game.phase === "reveal-card";
  const pendingReveal = Boolean(player) && sealed && player.up === null && !player.folded;
  const boards = [];
  if (player?.hand.length) {
    boards.push({ ...board("내 카드 · 합 " + currentTotal(player), 5, [...player.hand, ...player.extra].map((value, index) => ({ ...cell(sign(value),
      index === player.up || index >= 3 ? "공개" : "비공개", index === player.up || index >= 3 ? "paper" : "purple"),
      ...(pendingReveal && { drag: { type: "reveal", index } }) }))), style: "card-board", keep: true });
  }
  if (pendingReveal) {
    boards.push({ ...board("딜러 앞 공개 자리", 1, [{
      ...cell("카드 한 장 공개", "내 카드 중 하나를 여기에 옮기기", "target"), drop: { type: "reveal" },
    }]), style: "card-board" });
  }
  const settled = open ? game.last : [];
  boards.push({ ...board("테이블 · 제한 " + game.bound + " · 팟 " + game.pot + "칩 · 기본 베팅 " + game.stake + "칩", 3, game.players.map(row => {
    const bare = open && game.showHands && !row.folded;
    // Face-up cards are turned over together once everybody has chosen one.
    const visible = index => bare || (row.up === index && (!sealed || row.id === id));
    const shown = row.hand.map((value, index) => visible(index) ? sign(value) : "▧");
    shown.push(...row.extra.map(sign));
    const notes = [shown.join(" ")];
    if (bare) notes.push("합 " + currentTotal(row));
    if (row.id === game.dealer && !finished) notes.push("선");
    if (betting && !row.folded && row.bet) notes.push("건 칩 " + row.bet);
    if (finished) notes.push(row.place + "위");
    notes.push(row.left ? "퇴장" : row.eliminated ? "탈락" : row.folded && row.hand.length ? "폴드" :
      sealed && row.hand.length ? row.up === null ? "고르는 중" : "선택 완료" :
      row.id === game.active && !open ? "진행 중" : row.stayed && !open ? "스테이" : "");
    const state = row.left ? "left" : row.eliminated ? "out" : row.folded && row.hand.length ? "folded" :
      sealed && row.hand.length ? row.up === null ? "choosing" : "chosen" :
      row.id === game.active && !open ? "" : row.stayed && !open ? "stayed" : "";
    // A seat that went out in an earlier hand holds no cards; the hand that knocked it out is still shown while it settles.
    const gone = row.left || (row.eliminated && row.eliminated < game.round);
    const cards = gone ? [] : [...row.hand.map((value, index) => ({ face: visible(index) ? sign(value) : null, drawn: false })),
      ...row.extra.map(value => ({ face: sign(value), drawn: true }))];
    const award = settled.find(entry => entry.id === row.id)?.award;
    const seat = { name: row.name, chips: row.balance, me: row.id === id, dealer: row.id === game.dealer && !finished,
      turn: row.id === game.active && !open, state, bet: betting && !row.folded ? row.bet : 0,
      ...(bare && { sum: currentTotal(row) }), ...(finished && { place: row.place }), ...(game.phase === "settle" && award !== undefined && { award }) };
    return { ...cell(row.name + " · " + row.balance + "칩", notes.filter(Boolean).join(" · "), row.id === game.active && !open ? "active" : "wood"), cards, seat };
  })), style: "hit-table", keep: true });
  const gauge = [{ ...cell(String(game.bound), "제한", "gold"), role: "limit" }];
  if (player?.hand.length) {
    const gap = game.bound - currentTotal(player);
    const fit = gap > 0 ? "under" : gap ? "over" : "exact";
    gauge.push({ ...cell(String(currentTotal(player)).replace("-", "−"), gap > 0 ? gap + " 남음" : gap ? -gap + " 넘음" : "딱 맞음", fit), role: "sum" });
  }
  // The base bet rises by one chip every ten hands.
  gauge.push({ ...cell(game.pot + "칩", "기본 " + game.stake + "칩 · " + (game.stake * 10 + 1) + "번째 패부터 " + (game.stake + 1) + "칩", "wood"), role: "pot" });
  gauge.push({ ...cell(String(game.deck.length), "장 남음", "paper"), role: "deck" });
  boards.push({ ...board("이번 패", gauge.length, gauge), style: "hit-gauge", keep: true });
  if (game.log.length) boards.push(board("공개 진행 기록", 3, game.log.slice(-9).map(text => cell(text, null, "paper"))));
  const groups = [];
  let entry;
  if (player && game.active === id && !open) {
    if (game.phase === "draw") {
      groups.push({ label: "내 행동", controls: [
        control("히트 · 카드 한 장 받기", { type: "hit" }, game.deck.length + "장 남음", "gold"),
        control("스테이 · 그만 받기", { type: "stay" }, null, "mint"),
      ] });
    } else if (betting) {
      const limit = ceiling(game);
      const controls = [game.wager ? control((game.wager - player.bet) + "칩 콜", { type: "call" }) :
        control("1칩 베팅", { type: "raise", amount: 1 }, "가장 적게 걸기")];
      if (limit > Math.max(1, game.wager)) controls.push(control("최대 " + limit + "칩", { type: "raise", amount: limit }, "칩이 가장 적은 사람 기준", "gold"));
      controls.push(control("폴드 · 이번 패 포기", { type: "fold" }, null, "red"));
      groups.push({ label: "베팅 데스크", controls });
      if (limit > game.wager) {
        // The legal range stands in the empty field, so the amount and its limit read together where the bet is typed.
        const low = game.wager + 1;
        entry = { label: game.wager ? "레이즈할 총액" : "이번에 걸 칩", type: "number", min: low, max: limit, action: { type: "raise" },
          field: "amount", placeholder: low === limit ? String(limit) : low + "–" + limit, submitLabel: game.wager ? "레이즈" : "베팅" };
      }
    }
  }
  const outcome = open && settled.length ? { contested: Boolean(game.showHands), bound: game.bound, split: settled.length > 1,
    winners: settled.map(entry => ({ seat: game.players.findIndex(row => row.id === entry.id), name: entry.name, award: entry.award })) } : undefined;
  return {
    title: "HIT, STAY · " + game.round + "번째 패 · " + names[game.phase], phase: game.phase, dueAt: game.dueAt, boards, groups, entry,
    layout: "hit", ...(outcome && { outcome }),
    help: pendingReveal ? "내 패에서 공개할 카드 1장을 선택하세요. 모두 고르면 함께 뒤집어요." :
      finished ? "칩을 늦게 잃을수록 순위가 높아요. 끝까지 남은 한 명이 1위예요." :
      betting ? "선부터 차례로 콜, 레이즈, 폴드 가운데 하나를 골라요. 체크는 없어서 처음 거는 사람도 1칩 이상 걸어야 하고, " +
        "남은 사람 가운데 칩이 가장 적은 사람의 칩 수까지만 걸 수 있어요." :
      "카드 합이 제한 이하인 사람 중 제한에 가장 가까운 사람이 팟을 가져가요. 합이 같으면 카드가 더 많은 사람이 이기고, 그것도 같으면 팟을 똑같이 나누고, 남는 칩은 선부터 차례로 한 개씩 받아요.",
  };
}

export const hit = { minimumPlayers: 2, create, act, advance, leave, view };
