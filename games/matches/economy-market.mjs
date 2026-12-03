import { botLevel } from "../bot-level.mjs";
import { range, sum } from "../toolkit.mjs";
import { advanceGroup, board, cell, control, finish, int, makeGame, stage } from "./economy-shared.mjs";

const stocks = [
  { label: "동백물류", sector: "물류", hint: "새 매수가 몰리면 교통망이 혼잡해집니다.", rule: "순매수 1주당 −150원, 순매도 1주당 +150원." },
  { label: "파도전력", sector: "에너지", hint: "거래가 주기적으로 활발해집니다.", rule: "3장마다 +1,500원, 그 밖의 장에는 −300원." },
  { label: "유리정밀", sector: "소재", hint: "에너지 가격에 영향을 받습니다.", rule: "파도전력이 상승하면 +10%, 하락하면 −600원." },
  { label: "새벽기획", sector: "미디어", hint: "기밀 공시가 새벽기획의 뉴스가 됩니다.", rule: "새로 가려지는 종목이 있으면 +12%, 없으면 −350원." },
  { label: "해솔금융", sector: "금융", hint: "분산 투자가 늘면 손님이 많아집니다.", rule: "순매수를 기록한 종목이 4개 이상이면 +16%, 아니면 −400원." },
  { label: "모래전자", sector: "제조", hint: "보유 집계에 따라 가격이 변합니다.", rule: "시장의 보유주가 6~20주 사이면 +1,000원, 아니면 −650원." },
  { label: "타래연구", sector: "연구", hint: "소재와 금융의 수요를 비교합니다.", rule: "유리정밀 순매수가 해솔금융보다 많으면 +1,300원, 아니면 −500원." },
];

const cash = value => value.toLocaleString("ko-KR") + "원";
const indicators = [
  ["매도 주문도 운송량에 영향을 줍니다.", "순매수 일 때 하락하고 순매도일 때 상승합니다."],
  ["고정된 간격으로 시세가 오릅니다.", "3의 배수 장에서만 시세가 오릅니다."],
  ["다른 한 종목의 시세를 봅니다.", "파도전력과 같은 방향으로 움직입니다."],
  ["공시의 발생 시점에 반응합니다.", "새로 시크릿이 적용되는 장에서 오릅니다."],
  ["매수 주문이 들어간 종목 수를 봅니다.", "순매수 종목이 4개부터 상승합니다."],
  ["보유량이 지나치게 적어도 많아도 불리합니다.", "보유량 6~20주일 때 상승합니다."],
  ["두 종목의 순매수를 비교합니다.", "유리정밀 순매수가 해솔금융을 넘으면 오릅니다."],
];
const disclosureLevel = round => [5, 10, 15, 20].filter(threshold => round >= threshold).length;

function create(options) {
  const game = makeGame(options);
  game.limit = 24;
  game.quotes = stocks.map(() => 10000);
  game.prevQuotes = [...game.quotes];
  game.volume = stocks.map(() => 0);
  game.history = [];
  game.sealedUntil = stocks.map(() => 0);
  game.pendingSeals = new Set();
  for (const player of game.players) Object.assign(player, {
    balance: 100000, holdings: stocks.map(() => 0), ready: false, seal: true, research: new Map(), pieces: 2, trades: [], selected: 0, order: null,
  });
  stage(game, "trade", options.now, 55000);
  return game;
}

const visible = (game, index) => game.phase === "finished" || game.round > game.sealedUntil[index];

function valueOf(game, player) {
  return player.balance + sum(player.holdings.map((count, index) => count * game.quotes[index]));
}

function settle(game, now) {
  game.history.push({ round: game.round, quotes: [...game.quotes], volume: [...game.volume] });
  game.prevQuotes = [...game.quotes];
  const change = game.volume;
  const movement = game.round % 3 === 0 ? 1500 : -300;
  const quotes = game.quotes;
  const supply = sum(game.players.map(player => player.holdings[5]));
  const delta = [
    -150 * change[0], movement, movement > 0 ? quotes[2] * .10 : -600,
    game.pendingSeals.size ? quotes[3] * .12 : -350,
    change.filter(count => count > 0).length >= 4 ? quotes[4] * .16 : -400,
    supply >= 6 && supply <= 20 ? 1000 : -650, change[2] > change[4] ? 1300 : -500,
  ];
  game.quotes = game.quotes.map((price, index) => Math.max(100, Math.round(price + delta[index])));
  if (game.round >= game.limit) {
    const ranking = game.players.map(player => ({ ...player, value: valueOf(game, player) })).sort((a, b) => b.value - a.value);
    finish(game, ranking, player => "마감 평가액 " + cash(player.value), now);
    return;
  }
  game.round += 1;
  for (const index of game.pendingSeals) game.sealedUntil[index] = game.round + 1;
  game.pendingSeals.clear();
  game.volume = stocks.map(() => 0);
  for (const player of game.players) player.ready = false;
  stage(game, "trade", now, 55000);
}

function act(game, id, move, now) {
  const player = game.players.find(row => row.id === id);
  if (game.phase !== "trade" || !player || player.ready || !move) return false;
  if (move.type === "ready") {
    player.ready = true;
    if (game.players.every(row => row.ready)) settle(game, now);
    return true;
  }
  if (move.type === "exchange" && player.pieces > 0 && game.round <= 20) {
    player.pieces -= 1;
    player.balance += 10000;
    return true;
  }
  const { stock } = move;
  if (!int(stock, 0, stocks.length - 1)) return false;
  if (move.type === "focus") {
    player.selected = stock;
    player.order = null;
    return true;
  }
  if (move.type === "order" && visible(game, stock) && (move.side === "buy" || move.side === "sell")) {
    player.selected = stock;
    player.order = move.side;
    return true;
  }
  const disclosed = disclosureLevel(game.round);
  if (move.type === "research" && player.pieces > 0 && disclosed < 4 && (player.research.get(stock) ?? 0) <= disclosed) {
    player.pieces -= 1;
    player.research.set(stock, disclosed + 1);
    return true;
  }
  if (move.type === "seal" && player.seal && game.round < game.limit) {
    player.seal = false;
    game.pendingSeals.add(stock);
    return true;
  }
  const { count } = move;
  if (!int(count, 1, 100) || !visible(game, stock)) return false;
  const proceeds = game.quotes[stock] * count;
  if (move.type === "buy" && player.balance >= proceeds) {
    player.balance -= proceeds;
    player.holdings[stock] += count;
    game.volume[stock] += count;
  } else if (move.type === "sell" && player.holdings[stock] >= count) {
    player.balance += proceeds;
    player.holdings[stock] -= count;
    game.volume[stock] -= count;
  } else return false;
  player.trades.push(move.type === "buy" ? "매수 " + stocks[stock].label + " " + count + "주" : "매도 " + stocks[stock].label + " " + count + "주");
  player.order = null;
  if (player.trades.length > 4) player.trades.shift();
  return true;
}

function botTrade(game, player, now) {
  const choices = range(stocks.length).filter(index => visible(game, index));
  if (choices.length) {
    const stock = botLevel(player, game.botDifficulty) === "easy" ? game.random.pick(choices) : choices.sort((a, b) =>
      (game.quotes[b] - game.prevQuotes[b]) / game.prevQuotes[b] - (game.quotes[a] - game.prevQuotes[a]) / game.prevQuotes[a])[0];
    for (const index of choices) {
      if (index !== stock && player.holdings[index] && game.quotes[index] < game.prevQuotes[index]) {
        act(game, player.id, { type: "sell", stock: index, count: Math.min(100, player.holdings[index]) }, now);
      }
    }
    const count = Math.min(botLevel(player, game.botDifficulty) === "hard" ? 5 : 3, Math.floor(player.balance / game.quotes[stock]));
    if (count) act(game, player.id, { type: "buy", stock, count }, now);
  }
}

function advance(game, now) {
  for (let index = 0; index < 25 && game.phase === "trade"; index += 1) {
    const turn = game.turn;
    advanceGroup(game, now, player => !player.ready, (match, player, at, bot) => {
      if (bot) botTrade(match, player, at);
      act(match, player.id, { type: "ready" }, at);
    });
    if (game.turn === turn) break;
  }
}

function view(game, id) {
  const player = game.players.find(row => row.id === id);
  const finished = game.phase === "finished";
  const actionable = !finished && !player.ready;
  const showValues = finished || game.sealedUntil.every(until => until < game.round);
  const ranking = [...game.players].sort((a, b) => valueOf(game, b) - valueOf(game, a));
  const selected = player.selected;
  const controls = [];
  let entry;
  if (actionable && visible(game, selected)) {
    const holdings = player.holdings[selected];
    const affordable = Math.floor(player.balance / game.quotes[selected]);
    controls.push({ ...control("매수 주문", { type: "order", stock: selected, side: "buy" }, "최대 " + affordable + "주", "mint"),
      disabled: !affordable });
    controls.push({ ...control("매도 주문", { type: "order", stock: selected, side: "sell" }, "보유 " + holdings + "주", "amber"),
      disabled: !holdings });
    const max = Math.min(100, player.order === "buy" ? affordable : holdings);
    if (player.order && max) {
      entry = { label: stocks[selected].label + " · 주문 주수", type: "number", min: 1, max, value: 1,
        action: { type: player.order, stock: selected }, field: "count", submitLabel: player.order === "buy" ? "매수 주문 실행" : "매도 주문 실행" };
    }
  }
  if (actionable && player.seal && game.round < game.limit) controls.push(control("시크릿 걸기", { type: "seal", stock: selected }));
  const disclosed = disclosureLevel(game.round);
  if (actionable && player.pieces > 0 && disclosed < 4 && (player.research.get(selected) ?? 0) <= disclosed) {
    controls.push(control("피스로 정보 확인", { type: "research", stock: selected }));
  }
  const groups = actionable && controls.length ? [{ label: stocks[selected].label + " 주문·공시 데스크", controls }] : [];
  if (actionable) {
    const controls = [control("이번 장 거래 마치기", { type: "ready" })];
    if (player.pieces && game.round <= 20) controls.push(control("피스 1개 환전", { type: "exchange" }, "+10,000원"));
    groups.push({ label: "거래 데스크", controls });
  }
  const boards = [
    { ...board("시세판 · 종목을 눌러 주문서 열기", 3, stocks.map((stock, index) => cell(stock.label,
      visible(game, index) ?
        cash(game.quotes[index]) + " · " + (game.quotes[index] >= game.prevQuotes[index] ? "+" : "") +
          (game.quotes[index] - game.prevQuotes[index]).toLocaleString("ko-KR") + "원 · 순매수 " + game.volume[index] + "주" : "시크릿 거래 정지",
      selected === index ? "selected" : visible(game, index) ? "mint" : "dark",
      actionable ? { type: "focus", stock: index } : undefined))), style: "market" },
    board("내 증권 계좌 · 현금 " + cash(player.balance), 4, stocks.map((stock, index) => cell(stock.label, player.holdings[index] + "주", "mint"))),
    board("공시·딜러룸", 3, stocks.map((stock, index) => {
      const level = finished ? 4 : Math.max(disclosed, player.research.get(index) ?? 0);
      return cell(stock.label, [stock.sector, stock.hint, ...indicators[index], stock.rule][level], "paper");
    })),
    board("시장 순위", 3, ranking.map((other, index) => cell((index + 1) + "위 " + other.name,
      showValues ? cash(valueOf(game, other)) : "평가액 비공개", "gold"))),
  ];
  if (player.trades.length) boards.push(board("내 주문 기록", 2, player.trades.map(entry => cell(entry, null, "paper"))));
  return {
    title: finished ? "마감 결산" : "미스터리 거래소 · " + game.round + "/" + game.limit + "장",
    phase: game.phase, dueAt: game.dueAt, boards, groups, entry,
    help: player.ready && !finished ? "다른 참가자의 거래가 마감되면 새 시세가 열립니다." :
      "공개 시세에서 매수·매도하세요. 현금과 보유주는 다음 장으로 넘어갑니다. 수요와 공시에 따라 시세가 달라집니다.",
  };
}

export const market = { create, act, advance, view };
