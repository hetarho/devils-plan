import { range, sum } from "../toolkit.mjs";
import { advanceGroup, board, cell, control, finish, int, makeGame, stage } from "./economy-shared.mjs";

const deck = [-1, -1, -1, -1, -1, -1, -1, ...range(7).flatMap(index => Array(7 - index).fill(index + 1))];
const alive = game => game.order.filter(player => !player.folded);
const sign = value => value === -1 ? "−1" : String(value);

function create(options) {
  const game = makeGame(options);
  game.seats = game.random.shuffle(game.players);
  game.limit = { easy: 6, normal: 10, hard: 18 }[game.difficulty] ?? 10;
  game.last = [];
  game.log = [];
  for (const player of game.players) Object.assign(player, { balance: 30, eliminated: 0 });
  deal(game, options.now);
  return game;
}

function deal(game, now) {
  const seats = game.seats.filter(row => row.balance);
  const offset = (game.round - 1) % seats.length;
  game.order = [...seats.slice(offset), ...seats.slice(0, offset)];
  game.deck = game.random.shuffle(deck);
  game.bound = game.random.int(5, 12);
  game.pot = 0;
  for (const row of game.players) {
    const ante = seats.includes(row) ? Math.min(row.balance, 1 + Math.floor((game.round - 1) / 10)) : 0;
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
  game.cap = Math.min(...alive(game).map(row => row.balance));
  game.wager = 0;
  game.pending = new Set();
  for (const row of alive(game)) {
    row.bet = 0;
    game.pending.add(row.id);
  }
  setActor(game, alive(game)[0], now);
}

function nextInOrder(game, id, canPlay) {
  const index = game.order.findIndex(row => row.id === id);
  const seats = [...game.order.slice(index + 1), ...game.order.slice(0, index + 1)];
  return seats.find(canPlay);
}

function currentTotal(player) {
  return sum(player.hand) + sum(player.extra);
}

function showdown(game, now) {
  const eligible = alive(game);
  let winners = eligible;
  const contested = eligible.length > 1;
  if (contested) {
    const legal = eligible.filter(row => currentTotal(row) <= game.bound);
    legal.sort((a, b) => currentTotal(b) - currentTotal(a) || b.extra.length - a.extra.length);
    if (legal.length) winners = legal.filter(row => currentTotal(row) === currentTotal(legal[0]) && row.extra.length === legal[0].extra.length);
  }
  const stake = game.pot;
  const share = Math.floor(stake / winners.length);
  let spare = stake % winners.length;
  const settlement = [];
  for (const row of game.order) {
    if (!winners.includes(row)) continue;
    const prize = share + Number(spare > 0);
    spare = Math.max(0, spare - 1);
    row.balance += prize;
    settlement.push({ name: row.name, award: prize, id: row.id });
    append(game, row.name + " · 팟에서 " + prize + "칩");
  }
  for (const row of game.order) if (!row.balance) row.eliminated = game.round;
  game.last = settlement;
  game.showHands = contested;
  game.pot = 0;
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

function act(game, id, move, now) {
  const player = game.players.find(row => row.id === id);
  if (!player || !move || player.folded || game.phase === "finished") return false;
  if (game.phase === "reveal-card" && player.up === null && move.type === "reveal" && int(move.index, 0, 2)) {
    player.up = move.index;
    if (game.order.every(row => row.up !== null)) beginBids(game, "bid-before", now);
    return true;
  }
  if (id !== game.active) return false;
  if (game.phase === "bid-before" || game.phase === "bid-after") {
    if (move.type === "fold" && alive(game).length > 1) {
      player.folded = true;
      append(game, player.name + " · 폴드");
    } else if (move.type === "raise" && int(move.amount, game.wager + 1, game.cap) && alive(game).length > 1) {
      game.wager = move.amount;
      takeChips(game, player, game.wager);
      game.pending = new Set(alive(game).map(row => row.id));
      append(game, player.name + " · " + game.wager + "칩으로 레이즈");
    } else if (move.type === "call") {
      takeChips(game, player, game.wager);
      append(game, player.name + (game.wager ? " · 콜 " + game.wager : " · 체크"));
    } else return false;
    game.pending.delete(id);
    if (alive(game).length === 1 && game.order.length > 1) showdown(game, now);
    else if (!game.pending.size) closeBids(game, now);
    else setActor(game, nextInOrder(game, id, row => game.pending.has(row.id)), now);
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
  } else return false;
  const next = nextInOrder(game, id, row => !row.folded && !row.stayed);
  if (!next || !game.deck.length) beginBids(game, "bid-after", now);
  else setActor(game, next, now);
  return true;
}

function chooseAction(game, player, bot) {
  const near = currentTotal(player);
  if (game.phase === "reveal-card") {
    const index = game.botDifficulty === "hard" ? player.hand.indexOf(Math.min(...player.hand)) : game.random.int(0, 2);
    return { type: "reveal", index };
  }
  if (game.phase === "draw") return { type: bot && near <= game.bound - 3 && game.deck.length ? "hit" : "stay" };
  if (!bot || game.order.length === 1) return { type: "call" };
  if (game.phase === "bid-after" && near > game.bound && game.wager > 1 && game.random.int(0, 1)) return { type: "fold" };
  const gap = game.bound - near;
  if (game.wager < game.cap && gap >= 0 && gap <= (game.botDifficulty === "hard" ? 2 : 1) && game.random.int(0, 1)) {
    return { type: "raise", amount: Math.min(game.cap, game.wager + 2) };
  }
  return { type: "call" };
}

function advance(game, now) {
  for (let index = 0; index < 200 && game.phase !== "finished"; index += 1) {
    const turn = game.turn;
    if (game.phase === "reveal-card") {
      advanceGroup(game, now, row => !row.folded && row.up === null, (match, player, at, bot) =>
        act(match, player.id, chooseAction(match, player, bot), at));
    } else if (game.phase === "settle" && now >= game.dueAt) {
      if (game.round >= game.limit || (game.players.length > 1 && game.players.filter(row => row.balance).length <= 1)) {
        const ranked = game.players.map(row => ({ id: row.id, value: row.balance || row.eliminated / (game.limit + 1), balance: row.balance,
          eliminated: row.eliminated })).sort((a, b) => b.value - a.value);
        finish(game, ranked, row => row.balance + "칩" + (row.eliminated ? " · " + row.eliminated + "번째 패에서 탈락" : ""), game.dueAt);
      } else {
        game.round += 1;
        deal(game, game.dueAt);
      }
    } else if (game.phase !== "settle") {
      const player = game.players.find(row => row.id === game.active);
      const at = player.bot ? game.botAt : game.dueAt;
      if (now >= at) act(game, player.id, chooseAction(game, player, player.bot), at);
    }
    if (game.turn === turn) break;
  }
}

const names = { "reveal-card": "공개할 카드 선택", "bid-before": "첫 베팅", draw: "히트 또는 스테이", "bid-after": "마지막 베팅", settle: "팟 정산", finished: "최종 칩 결산" };

function view(game, id) {
  const player = game.players.find(row => row.id === id);
  const open = game.phase === "settle" || game.phase === "finished";
  const pendingReveal = game.phase === "reveal-card" && player.up === null && !player.folded;
  const boards = [
    { ...board("내 카드 · 합 " + currentTotal(player), 5, [...player.hand, ...player.extra].map((value, index) => ({ ...cell(sign(value),
      index === player.up || index >= 3 ? "공개" : "비공개", index === player.up || index >= 3 ? "paper" : "purple"),
      ...(pendingReveal && { drag: { type: "reveal", index } }) }))), style: "card-board" },
    ...(pendingReveal ? [{ ...board("딜러 앞 공개 자리", 1, [{
      ...cell("카드 한 장 공개", "내 카드 중 하나를 여기에 옮기기", "target"), drop: { type: "reveal" },
    }]), style: "card-board" }] : []),
    { ...board("테이블 · 제한 " + game.bound + " · 팟 " + game.pot + "칩", 3, game.players.map(row => {
      const shown = row.hand.map((value, index) => row.up === index || (open && game.showHands && !row.folded) ? sign(value) : "▧");
      shown.push(...row.extra.map(sign));
      const label = row.name + " · " + row.balance + "칩";
      const state = row.eliminated ? "탈락" : row.folded ? "폴드" :
        row.id === game.active && !open ? "진행 중" : row.stayed && !open ? "스테이" : "";
      return cell(label, shown.join(" ") + (state ? " · " + state : ""), row.id === game.active && !open ? "active" : "wood");
    })), style: "card-board" },
  ];
  if (game.log.length) boards.push(board("공개 진행 기록", 3, game.log.slice(-9).map(text => cell(text, null, "paper"))));
  const groups = [];
  let entry;
  if (game.active === id && !open) {
    if (game.phase === "draw") {
      groups.push({ label: "내 행동", controls: [
        control("히트 · 카드 한 장 받기", { type: "hit" }, game.deck.length + "장 남음", "gold"),
        control("스테이 · 그만 받기", { type: "stay" }, null, "mint"),
      ] });
    } else if (game.phase === "bid-before" || game.phase === "bid-after") {
      const controls = [control(game.wager ? (game.wager - player.bet) + "칩 콜" : "체크", { type: "call" })];
      if (alive(game).length > 1) controls.push(control("폴드 · 이번 패 포기", { type: "fold" }, null, "red"));
      groups.push({ label: "베팅 데스크", controls });
      if (game.cap > game.wager && alive(game).length > 1) {
        entry = { label: "이번 베팅의 총액", type: "number", min: game.wager + 1, max: game.cap, action: { type: "raise" }, field: "amount", submitLabel: "레이즈" };
      }
    }
  }
  return {
    title: "HIT, STAY · " + game.round + "번째 패 · " + names[game.phase], phase: game.phase, dueAt: game.dueAt, boards, groups, entry,
    help: pendingReveal ? "내 패에서 공개할 카드 1장을 선택하세요." :
      "카드 합이 제한 이하인 사람 중 가장 높은 합이 팟을 가져갑니다. 동점이면 더 많은 카드를 가진 사람이 앞섭니다.",
  };
}

export const hit = { minimumPlayers: 2, create, act, advance, view };
