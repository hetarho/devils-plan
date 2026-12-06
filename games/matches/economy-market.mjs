import { atLeast, atMost, botLevel, levelTable } from "../bot-level.mjs";
import { range, sum } from "../toolkit.mjs";
import { advanceGroup, board, cell, control, int, makeGame, stage } from "./economy-shared.mjs";

const labels = ["동백물류", "파도전력", "유리정밀", "새벽기획", "해솔금융", "모래전자", "타래연구"];
const START_PRICE = 10000;
const FLOOR = 100;
const START_CASH = 100000;
const ROUNDS = 24;
const ROUND_TIME = 300000;
const REVEALS = [5, 10, 15, 20];
const PIECE_ROUNDS = 20;
const PIECE_CASH = 10000;
const MAX_ORDER = 10000000;
const REWARDS = [[6000000, 3], [3000000, 2], [1500000, 1]];
// The broadcast adds a prize token when any player ends with ten million won or more.
const PRIZE_ASSETS = 10000000;
// Fixed price paths for the stock that ignores trading. Each list repeats.
const waves = [[-700, -1100, 600, 1200], [900, -600, -1200, 700], [-400, -800, -1300, 2400],
  [1000, 800, -1500, -400], [-1300, 400, 1500, -700]];
// The public disclosure stage from which a bot works from a company's rule. Beginner, easy and normal never reach
// one and trade on the quote board alone (GAMES-20, T104: normal read rules from stage 3 and ranked 92% against the
// reference). Expert waits for the same stage as hard: no level reads a rule earlier than hard.
const insight = levelTable({ beginner: REVEALS.length + 1, easy: REVEALS.length + 1, normal: REVEALS.length + 1, hard: 2, expert: 2 });
const stake = levelTable({ beginner: .15, easy: .3, normal: .6, hard: .9, expert: .9 });
// The chance a bot sells a holding it expects to fall. A beginner holds on to falling shares; easy mostly does too, so
// that it stays below normal, and normal now and then misses a sale (T104).
const sellShare = levelTable({ beginner: 0, easy: .1, normal: .95, hard: 1, expert: 1 });
// Only a level that sometimes holds draws from the match's random source.
const sells = (game, tier) => sellShare[tier] >= 1 || (sellShare[tier] > 0 && game.random.int(0, 99) < sellShare[tier] * 100);

const won = value => value.toLocaleString("ko-KR") + "원";
const manwon = value => (value / 10000).toLocaleString("ko-KR") + "만 원";
// The short figure of the fact line on a short phone: 150만, 1천만.
const man = value => value % 10000000 ? (value / 10000).toLocaleString("ko-KR") + "만" : (value / 10000000).toLocaleString("ko-KR") + "천만";
const signed = value => (value < 0 ? "−" : "+") + Math.abs(value);
const disclosureLevel = round => REVEALS.filter(threshold => round >= threshold).length;
const seatOf = (game, id) => game.players.find(row => row.id === id);
const purse = (game, id) => game.pieces?.available(id) ?? 0;
const holdings = game => labels.map((_, index) => sum(game.players.map(player => player.holdings[index])));
const hiddenAt = (game, index, round) => game.sealedUntil[index] >= round;
const visible = (game, index) => game.phase === "finished" || !hiddenAt(game, index, game.round);
// As on the broadcast, whoever holds, buys or sells a secret stock cannot check their cash or assets while it is sealed.
const blinded = (game, player) => game.phase !== "finished" &&
  (player.blind.size > 0 || labels.some((_, index) => player.holdings[index] > 0 && !visible(game, index)));
const valueOf = (game, player) => player.balance + sum(player.holdings.map((count, index) => count * game.quotes[index]));

// Every game draws its own hidden rules: the seven trigger kinds are dealt to the seven companies and the numbers are
// drawn again. Each part of a sentence carries the disclosure stage (0 = from the start, 1-4 = rounds 5/10/15/20)
// and, optionally, a flag that glues it to the previous part.
function draftRules(random, seats) {
  const kinds = random.shuffle(["hold", "follow", "wave", "secret", "volume", "range", "tide"]);
  return kinds.map((kind, self) => {
    const other = random.pick(range(labels.length).filter(index => index !== self));
    const name = labels[self];
    const ref = labels[other];
    const comma = [0, ",", true];
    if (kind === "hold") {
      const step = random.pick([100, 150, 200, 250]);
      return { kind, step, parts: [[4, name + "의"], [1, "보유 총량이"], [3, "늘어난 만큼"], [2, "1주당"], [0, signed(-step) + "원"], comma,
        [3, "줄어든 만큼"], [2, "1주당"], [0, signed(step) + "원"]] };
    }
    if (kind === "follow") {
      const up = random.pick([8, 10, 12]);
      const down = random.pick([8, 10, 12]);
      return { kind, other, up, down, parts: [[4, ref + "의"], [0, "주가가"], [2, "올랐으면"], [3, signed(up) + "%"], comma,
        [1, "그렇지 않으면"], [2, signed(-down) + "%"]] };
    }
    if (kind === "wave") {
      const base = random.pick(waves);
      const turn = random.int(0, base.length - 1);
      const wave = [...base.slice(turn), ...base.slice(0, turn)];
      return { kind, wave, parts: [[1, name + "의"], [0, "주가는"], [3, "거래와 상관없이"],
        ...wave.flatMap((value, index) => [[4, signed(value) + "원"], ...(index < wave.length - 1 ? [comma] : [])]),
        [2, "순서를"], [0, "되풀이한다"]] };
    }
    if (kind === "secret") {
      const up = random.pick([11, 12, 14, 15]);
      const down = random.pick([700, 800, 900, 1100]);
      return { kind, other, up, down, parts: [[3, ref + "에"], [4, "시크릿이 걸려"], [0, "있으면"], [1, signed(up) + "%"], comma,
        [0, "그렇지"], [1, "않으면"], [2, signed(-down) + "원"]] };
    }
    if (kind === "volume") {
      const up = random.pick([1200, 1300, 1500, 1600]);
      const down = random.pick([500, 600, 800]);
      return { kind, other, up, down, parts: [[1, name + "의"], [3, "매수량이"], [4, ref + "의"], [0, "매수량"], [3, "보다", true], [0, "많으면"],
        [2, signed(up) + "원"], comma, [1, "그렇지 않으면"], [2, signed(-down) + "원"]] };
    }
    if (kind === "range") {
      // The broadcast band was sized for twelve traders; the band follows the number of seats.
      const lo = Math.max(1, Math.round(seats * random.pick([.6, .8, 1])));
      const hi = lo + Math.max(2, Math.round(seats * random.pick([1.2, 1.6, 2])));
      const up = random.pick([1200, 1400, 1600]);
      const down = random.pick([800, 900, 1100]);
      return { kind, lo, hi, up, down, parts: [[2, name + "의"], [3, "보유 총량이"], [4, lo + "주"], [1, "이상"], [4, hi + "주"], [1, "이하이면"],
        [0, signed(up) + "원"], comma, [1, "그렇지 않으면"], [3, signed(-down) + "원"]] };
    }
    const up = random.pick([15, 18, 22]);
    const down = random.pick([6, 8, 9]);
    return { kind, up, down, parts: [[3, "오른"], [1, "종목이"], [3, "내린"], [1, "종목보다"], [4, "많으면"], [0, "다음"], [2, "라운드"],
      [2, signed(up) + "%"], comma, [1, "그렇지 않으면"], [0, "다음"], [2, "라운드"], [2, signed(-down) + "%"]] };
  });
}

// Hidden letters keep their spacing and length. ■ marks what the next disclosure opens, □ what stays closed after it.
function sentence(rule, level) {
  return rule.parts.reduce((text, [step, part, glued]) => text + (glued || !text ? "" : " ") +
    (step <= level ? part : part.replace(/\S/g, step === level + 1 ? "■" : "□")), "");
}

// The same sentence with the parts a piece let this player see before everyone wrapped in 「」.
function marked(rule, level, own) {
  let open = false;
  const text = rule.parts.reduce((text, [step, part, glued]) => {
    const mine = step > level && step <= own;
    const mark = mine && !open ? "「" : !mine && open ? "」" : "";
    open = mine;
    const shown = step <= own ? part : part.replace(/\S/g, step === own + 1 ? "■" : "□");
    // A closing mark goes before the space, an opening one after it.
    const space = glued || !text ? "" : " ";
    return text + (mark === "」" ? mark + space : space + mark) + shown;
  }, "");
  return open ? text + "」" : text;
}

function standings(game) {
  const seat = id => game.players.findIndex(player => player.id === id);
  return game.players.map(player => ({ id: player.id, name: player.name, left: player.left ?? 0, low: player.low, value: valueOf(game, player) }))
    .sort((a, b) => Boolean(a.left) - Boolean(b.left) || b.left - a.left || b.value - a.value || b.low - a.low || seat(a.id) - seat(b.id));
}

// The sheet that opens with a round: new quotes, last round's buy and sell volume, shares held and everyone's assets.
function publish(game) {
  for (const player of game.players) player.low = Math.min(player.low ?? Infinity, valueOf(game, player));
  game.board = { quotes: [...game.quotes], prev: [...game.prev], buys: [...game.buys], sells: [...game.sells],
    held: holdings(game), ranks: standings(game) };
}

function create(options) {
  const game = makeGame(options);
  game.pieces = options.pieces;
  game.limit = ROUNDS;
  game.rules = draftRules(game.random, game.players.length);
  game.quotes = labels.map(() => START_PRICE);
  game.prev = [...game.quotes];
  game.buys = labels.map(() => 0);
  game.sells = labels.map(() => 0);
  game.moves = null;
  game.sealedUntil = labels.map(() => 0);
  game.pendingSeals = new Set();
  game.departures = 0;
  for (const player of game.players) Object.assign(player, {
    balance: START_CASH, holdings: labels.map(() => 0), ready: false, seal: true, research: new Map(), blind: new Set(),
    trades: [], selected: 0, order: null, nerve: game.random.int(5, 10) / 10,
  });
  publish(game);
  stage(game, "trade", options.now, ROUND_TIME);
  return game;
}

// Prices for the next round. A stock that follows another stock is priced last.
function reprice(game) {
  const { round, quotes, buys, sells, rules } = game;
  const held = holdings(game);
  const next = [...quotes];
  const percent = (price, rate) => price * (100 + rate) / 100;
  const price = index => {
    const rule = rules[index];
    const now = quotes[index];
    if (rule.kind === "hold") return now - rule.step * (buys[index] - sells[index]);
    if (rule.kind === "wave") return now + rule.wave[(round - 1) % rule.wave.length];
    if (rule.kind === "secret") return hiddenAt(game, rule.other, round + 1) ? percent(now, rule.up) : now - rule.down;
    if (rule.kind === "volume") return now + (buys[index] > buys[rule.other] ? rule.up : -rule.down);
    if (rule.kind === "range") return now + (held[index] >= rule.lo && held[index] <= rule.hi ? rule.up : -rule.down);
    if (rule.kind === "follow") return percent(now, next[rule.other] > quotes[rule.other] ? rule.up : -rule.down);
    if (!game.moves) return now;
    const rising = game.moves.filter(move => move > 0).length;
    const falling = game.moves.filter(move => move < 0).length;
    return percent(now, rising > falling ? rule.up : -rule.down);
  };
  const order = range(labels.length).sort((a, b) => (rules[a].kind === "follow") - (rules[b].kind === "follow"));
  for (const index of order) next[index] = Math.max(FLOOR, Math.floor(price(index)));
  return next;
}

function conclude(game, now) {
  const rows = standings(game);
  const span = Math.max(1, rows.length - 1);
  const pieces = Object.fromEntries(rows.map(row => [row.id, row.left ? 0 : REWARDS.find(([floor]) => row.value >= floor)?.[1] ?? 0]));
  const prizeToken = rows.some(row => !row.left && row.value >= PRIZE_ASSETS);
  game.board.ranks = rows;
  stage(game, "finished", now, 0);
  game.result = {
    ranking: rows.map(row => row.id),
    scores: Object.fromEntries(rows.map((row, index) => [row.id, row.left ? 0 : rows.length === 1 ? 1 : (span - index) / span])),
    messages: Object.fromEntries(rows.map((row, index) => [row.id, row.left ? "중간에 자리를 떠나 최하위로 기록됐어요." :
      (index + 1) + "위 · 최종 자산 " + won(row.value) + (pieces[row.id] ? " · 피스 " + pieces[row.id] + "개 획득" : "") + (prizeToken ? " · 상금의 징표 획득" : "")])),
    pieces, prizeToken,
  };
}

function settle(game, now) {
  for (const index of game.pendingSeals) game.sealedUntil[index] = Math.max(game.sealedUntil[index], game.round + 2);
  game.pendingSeals.clear();
  const next = reprice(game);
  game.moves = next.map((price, index) => Math.sign(price - game.quotes[index]));
  game.prev = game.quotes;
  game.quotes = next;
  const last = game.round >= game.limit;
  if (!last) game.round += 1;
  publish(game);
  game.buys = labels.map(() => 0);
  game.sells = labels.map(() => 0);
  if (last) return conclude(game, now);
  for (const player of game.players) {
    player.ready = Boolean(player.left);
    player.order = null;
    for (const index of [...player.blind]) if (!hiddenAt(game, index, game.round)) player.blind.delete(index);
  }
  stage(game, "trade", now, ROUND_TIME);
}

function record(game, player, text) {
  player.trades.push(game.round + "라운드 · " + text);
  if (player.trades.length > 6) player.trades.shift();
}

function act(game, id, move, now, reject = () => false) {
  const player = seatOf(game, id);
  if (!player || player.left || !move) return false;
  if (player.ready) return reject("이번 라운드의 거래를 이미 마쳤어요.");
  if (game.phase !== "trade") return reject("거래가 열리면 주문을 낼 수 있어요.");
  if (move.type === "ready") {
    player.ready = true;
    player.order = null;
    if (game.players.every(row => row.ready)) settle(game, now);
    return true;
  }
  if (move.type === "exchange") {
    if (game.round > PIECE_ROUNDS) return reject("지금은 피스를 현금으로 교환할 수 없어요.");
    if (purse(game, id) < 1) return reject("교환할 피스가 없어요.");
    game.pieces.spend(id);
    player.balance += PIECE_CASH;
    record(game, player, "피스 1개를 " + won(PIECE_CASH) + "으로 교환");
    return true;
  }
  const { stock } = move;
  if (!int(stock, 0, labels.length - 1)) return reject("거래할 종목을 먼저 골라 주세요.");
  if (move.type === "focus") {
    player.selected = stock;
    player.order = null;
    return true;
  }
  if (move.type === "order" && (move.side === "buy" || move.side === "sell")) {
    player.selected = stock;
    player.order = move.side;
    return true;
  }
  if (move.type === "research") {
    const level = disclosureLevel(game.round);
    if (purse(game, id) < 1) return reject("다음 정보를 확인하려면 피스 1개가 필요해요.");
    if (game.round > PIECE_ROUNDS || level >= REVEALS.length || (player.research.get(stock) ?? 0) > level) return reject("지금은 이 종목의 정보를 더 확인할 수 없어요.");
    game.pieces.spend(id);
    player.research.set(stock, level + 1);
    record(game, player, "피스 1개로 " + labels[stock] + " 다음 공개 정보 확인");
    return true;
  }
  if (move.type === "seal") {
    if (!player.seal || game.round >= game.limit) return reject("이미 시크릿을 썼거나 사용할 수 있는 라운드가 끝났어요.");
    player.seal = false;
    game.pendingSeals.add(stock);
    record(game, player, labels[stock] + "에 시크릿 사용");
    return true;
  }
  const { count } = move;
  if (!int(count, 1, MAX_ORDER)) return reject(`주문 수량은 1~${MAX_ORDER}주 사이의 정수로 입력해 주세요.`);
  const amount = game.quotes[stock] * count;
  if (move.type === "buy" && player.balance >= amount) {
    player.balance -= amount;
    player.holdings[stock] += count;
    game.buys[stock] += count;
  } else if (move.type === "sell" && player.holdings[stock] >= count) {
    player.balance += amount;
    player.holdings[stock] -= count;
    game.sells[stock] += count;
  } else if (move.type === "sell") {
    return reject("보유한 주식보다 많이 팔 수 없어요.");
  } else if (move.type === "buy") {
    return reject(visible(game, stock) ? "주문 금액이 보유 현금보다 많아요. 수량을 줄여 주세요." : "이 수량으로 매수할 수 없어요. 수량을 줄여 다시 시도해 주세요.");
  } else return reject("매수 또는 매도를 골라 주세요.");
  // A fill at a hidden quote would give the quote away through the cash balance, so the balance closes with it.
  if (!visible(game, stock)) player.blind.add(stock);
  record(game, player, (move.type === "buy" ? "매수 " : "매도 ") + labels[stock] + " " + count.toLocaleString("ko-KR") + "주" +
    (visible(game, stock) ? " · " + won(amount) : ""));
  player.order = null;
  return true;
}

// What a bot expects of the coming move, from the public sheet only. Returns null when it cannot tell.
function outlook(game, tier, index, lead = true) {
  const { rules, board: sheet, round } = game;
  const rule = rules[index];
  const open = visible(game, index);
  const price = sheet.quotes[index];
  const rate = delta => open ? delta / price : Math.sign(delta) / 100;
  if (disclosureLevel(round) < insight[tier]) return open && round > 1 ? (price - sheet.prev[index]) / sheet.prev[index] / 2 : null;
  if (rule.kind === "wave") return rate(rule.wave[(round - 1) % rule.wave.length]);
  if (rule.kind === "secret") return hiddenAt(game, rule.other, round + 1) ? rule.up / 100 : rate(-rule.down);
  if (rule.kind === "tide") {
    if (round === 1) return 0;
    const shown = range(labels.length).filter(other => visible(game, other)).map(other => Math.sign(sheet.quotes[other] - sheet.prev[other]));
    return (shown.filter(move => move > 0).length > shown.filter(move => move < 0).length ? rule.up : -rule.down) / 100;
  }
  if (rule.kind === "follow") {
    const leader = lead ? outlook(game, tier, rule.other, false) : null;
    return leader === null ? null : (leader > 0 ? rule.up : -rule.down) / 100;
  }
  if (!open) return null;
  if (rule.kind === "range") return rate(sheet.held[index] >= rule.lo && sheet.held[index] <= rule.hi ? rule.up : -rule.down);
  if (rule.kind === "volume") return visible(game, rule.other) ? rate(sheet.buys[index] > sheet.buys[rule.other] ? rule.up : -rule.down) : null;
  return 0;
}

function botTrade(game, player, now) {
  const tier = botLevel(player, game.botDifficulty);
  const open = range(labels.length).filter(index => visible(game, index));
  const informed = disclosureLevel(game.round) >= insight[tier];
  if (atMost(tier, "easy") && !informed) {
    if (!open.length) return;
    const stock = game.random.pick(open);
    for (const index of open) {
      if (index !== stock && player.holdings[index] && game.quotes[index] < game.prev[index] && sells(game, tier)) {
        act(game, player.id, { type: "sell", stock: index, count: Math.min(MAX_ORDER, player.holdings[index]) }, now);
      }
    }
    const count = Math.min(3, Math.floor(player.balance / game.quotes[stock]));
    if (count) act(game, player.id, { type: "buy", stock, count }, now);
    return;
  }
  const views = labels.map((_, index) => outlook(game, tier, index));
  if (informed) {
    const secret = game.rules.findIndex(rule => rule.kind === "secret");
    const target = game.rules[secret].other;
    if (player.seal && game.round < game.limit && open.includes(secret) && !hiddenAt(game, target, game.round + 1) &&
      (tier === "expert" || !game.random.int(0, 2)) && act(game, player.id, { type: "seal", stock: target }, now)) views[secret] = game.rules[secret].up / 100;
    const volume = game.rules.findIndex(rule => rule.kind === "volume");
    const rival = game.rules[volume].other;
    if (atLeast(tier, "hard") && open.includes(volume) && visible(game, rival)) {
      // Buying and selling the same shares still counts as buy volume.
      const count = Math.min(Math.floor(player.balance / game.quotes[volume]), game.board.buys[rival] + 5);
      if (count && act(game, player.id, { type: "buy", stock: volume, count }, now)) {
        act(game, player.id, { type: "sell", stock: volume, count }, now);
        views[volume] = game.rules[volume].up / game.quotes[volume];
      }
    }
  }
  const band = informed ? game.rules.findIndex(rule => rule.kind === "range") : -1;
  if (open.includes(band)) {
    // Enough bots holding a few shares each keep the total inside the band; nobody piles in.
    const { lo, hi } = game.rules[band];
    const quota = game.board.held[band] > hi ? 0 : Math.max(1, Math.round((lo + hi) / 2 / game.players.length));
    const gap = quota - player.holdings[band];
    if (gap) act(game, player.id, { type: gap > 0 ? "buy" : "sell", stock: band, count: Math.abs(gap) }, now);
    views[band] = null;
  }
  for (const index of range(labels.length)) {
    if (player.holdings[index] && views[index] !== null && views[index] < 0 && sells(game, tier)) {
      act(game, player.id, { type: "sell", stock: index, count: Math.min(MAX_ORDER, player.holdings[index]) }, now);
    }
  }
  const picks = open.filter(index => views[index] > 0).sort((a, b) => views[b] - views[a]);
  if (!picks.length) return;
  // Expert keeps no nervous streak: it always buys the best pick with its full stake.
  const nerve = tier === "expert" ? 1 : player.nerve;
  const best = picks[picks.length > 1 && nerve < .7 ? 1 : 0];
  const count = Math.min(MAX_ORDER, Math.floor(player.balance * stake[tier] * nerve / game.quotes[best]));
  if (count) act(game, player.id, { type: "buy", stock: best, count }, now);
}

function advance(game, now) {
  for (let index = 0; index < 30 && game.phase === "trade"; index += 1) {
    const turn = game.turn;
    advanceGroup(game, now, player => !player.ready, (match, player, at, bot) => {
      if (bot) botTrade(match, player, at);
      act(match, player.id, { type: "ready" }, at);
    });
    if (game.turn === turn) break;
  }
}

function leave(game, id, now) {
  const player = seatOf(game, id);
  if (!player || player.left || game.phase === "finished") return;
  game.departures += 1;
  player.left = game.departures;
  player.ready = true;
  const rest = game.players.filter(row => !row.left);
  if (rest.length < 2) conclude(game, now);
  else if (rest.every(row => row.ready)) settle(game, now);
}

function view(game, id) {
  const player = seatOf(game, id);
  const finished = game.phase === "finished";
  const sheet = game.board;
  const level = finished ? REVEALS.length : disclosureLevel(game.round);
  const secret = !finished && labels.some((_, index) => hiddenAt(game, index, game.round));
  const actionable = Boolean(player) && !finished && !player.left && !player.ready;
  const selected = player?.selected;
  const count = value => value.toLocaleString("ko-KR") + "주";
  const figure = value => value.toLocaleString("ko-KR");
  // A stock tile: the price with last round's move as its own line, the published counts under it and my own holding
  // as a badge. The counts are bare figures in the order the board's label names them (total held, last round's buys,
  // sells), each in its own place so the screen can tint them apart: the total as the caption, the buys as the symbol,
  // the sells as `sold` (drawn on the plaque, match-art.js). The accessible name keeps them in full words, with my
  // holding.
  const boards = [
    { ...board((finished ? "최종 시세" : game.round + "라운드 시세판") + " · 주가 · 보유 총량 · 지난 라운드 매수/매도", 2, labels.map((label, index) => {
      const open = visible(game, index);
      const move = Math.sign(sheet.quotes[index] - sheet.prev[index]);
      const price = open ? (move > 0 ? "▲ " : move < 0 ? "▼ " : "") + won(sheet.quotes[index]) : "???";
      const totals = open ? "총 " + count(sheet.held[index]) + " · 매수 " + count(sheet.buys[index]) + " / 매도 " + count(sheet.sells[index]) :
        "총 ???주 · 매수 ???주 / 매도 ???주";
      const held = player?.holdings[index] ?? 0;
      // The tone is always the move (or the seal); the stock I am trading is marked apart, so its move still shows.
      return { ...cell(label, price, !open ? "dark" : move > 0 ? "red" : move < 0 ? "blue" : "muted",
        actionable ? { type: "focus", stock: index } : undefined),
      ...(selected === index && actionable ? { appearance: "market-picked" } : {}),
      caption: open ? figure(sheet.held[index]) : "???", symbol: open ? figure(sheet.buys[index]) : "???", sold: open ? figure(sheet.sells[index]) : "???",
      ...(held ? { badge: "내 " + count(held) } : {}),
      ariaLabel: [label, price, totals, ...(held ? ["내 " + count(held)] : [])].join(" · ") };
    })), style: "market", keep: true },
  ];
  const groups = [];
  let entry;
  if (player) {
    const masked = blinded(game, player);
    // My cash and pieces: one readout that stays on the table. Under the blackout the amount is "???" and the caption
    // says why.
    boards.push({ ...board("내 계좌", 1, [{ ...cell("현금 " + (masked ? "???" : won(player.balance)), "피스 " + purse(game, id) + "개", "ivory"),
      ...(masked ? { caption: "시크릿 종목을 갖고 있거나 거래해 가려졌어요" } : {}) }]), style: "market-account", keep: true, role: "table" });
    if (actionable) {
      const open = visible(game, selected);
      const held = player.holdings[selected];
      const affordable = Math.floor(player.balance / game.quotes[selected]);
      const hint = open && !masked;
      const controls = [
        // While the number entry of an order is open, its button closes the entry again without ordering.
        player.order === "buy" ? control("매수 입력 닫기", { type: "focus", stock: selected }, undefined, "mint") :
          { ...control("매수 주문", { type: "order", stock: selected, side: "buy" }, hint ? "최대 " + affordable.toLocaleString("ko-KR") + "주" : "현금이 모자라면 실패", "mint"),
            disabled: hint && !affordable },
        player.order === "sell" ? control("매도 입력 닫기", { type: "focus", stock: selected }, undefined, "amber") :
          { ...control("매도 주문", { type: "order", stock: selected, side: "sell" }, "보유 " + held.toLocaleString("ko-KR") + "주", "amber"), disabled: !held },
      ];
      if (hint && affordable) controls.push(control("살 수 있는 만큼 매수", { type: "buy", stock: selected, count: Math.min(MAX_ORDER, affordable) },
        Math.min(MAX_ORDER, affordable).toLocaleString("ko-KR") + "주", "mint"));
      if (held) controls.push(control("전량 매도", { type: "sell", stock: selected, count: Math.min(MAX_ORDER, held) }, held.toLocaleString("ko-KR") + "주", "amber"));
      if (player.seal && game.round < game.limit) {
        controls.push(control("시크릿 걸기", { type: "seal", stock: selected }, "게임 중 한 번 · 다음 라운드부터 2라운드", "purple"));
      }
      if (game.round <= PIECE_ROUNDS && level < REVEALS.length && (player.research.get(selected) ?? 0) <= level && purse(game, id) > 0) {
        controls.push(control("피스 1개로 다음 공개 정보 미리 보기", { type: "research", stock: selected }, "나만 확인", "gold"));
      }
      groups.push({ label: labels[selected] + " 주문 창구" + (open ? "" : " · 시크릿 중이라 가격을 모른 채 거래해요"), style: "market-order", controls });
      const max = player.order === "buy" ? (hint ? Math.min(MAX_ORDER, affordable) : MAX_ORDER) : Math.min(MAX_ORDER, held);
      if (player.order && max) {
        entry = { label: labels[selected] + (player.order === "buy" ? " 매수" : " 매도") + " 주수", type: "number", min: 1, max, value: 1,
          action: { type: player.order, stock: selected }, field: "count", submitLabel: player.order === "buy" ? "매수 주문 실행" : "매도 주문 실행" };
      }
      const desk = [control("이번 라운드 거래 마치기", { type: "ready" })];
      if (game.round <= PIECE_ROUNDS && purse(game, id) > 0) desk.push(control("피스 1개를 현금으로", { type: "exchange" }, "+" + won(PIECE_CASH), "gold"));
      groups.push({ label: "거래 데스크", style: "market-desk", controls: desk });
    }
  }
  // The rule of the stock I am about to trade, beside my order window, with what a piece let me alone see of it, and
  // under it the rule facts that decide when to spend a piece, as plain figures. A spectator gets the facts alone.
  // It is kept on the table, never folded behind a chip.
  if (!finished) {
    const next = REVEALS.find(threshold => threshold > game.round);
    const rewards = [...REWARDS].reverse().map(([floor, count], index) => manwon(floor) + " 이상 " + (index ? "" : "피스 ") + count + "개").join(" · ");
    const facts = { ...cell((next ? "다음 규칙 공개 " + next + "라운드" : "규칙 모두 공개") + " · 피스 사용 " + PIECE_ROUNDS + "라운드까지 · 최종 자산 " +
      rewards + " · 누구든 " + manwon(PRIZE_ASSETS) + " 이상이면 상금의 징표",
    // The same facts as one row of short terms, which a short phone shows instead (match.css); there the round of the
    // next opening stands in the rule's legend.
    "피스 " + PIECE_ROUNDS + "R까지 · 자산 " + [...REWARDS].reverse().map(([floor]) => man(floor).replace(/만$/, "")).join("/") + "만→피스 " +
      [...REWARDS].reverse().map(([, count]) => count).join("/") + " · " + man(PRIZE_ASSETS) + " 징표", "muted"), role: "facts" };
    const own = player ? Math.max(level, player.research.get(selected) ?? 0) : level;
    // The legend says when the ■ parts open (the stage after what I can see), when what a piece showed me alone opens
    // to everyone if nothing is left closed for me, or that every part is open.
    const legend = own < REVEALS.length ? " · ■ " + REVEALS[own] + "R 공개" + (own + 1 < REVEALS.length ? " · □ 그다음 공개" : "") :
      own > level ? " · 「」 " + REVEALS[level] + "R 공개" : " · 모두 공개";
    boards.push({ ...board(player ? labels[selected] + " 규칙" + legend + (own > level ? " · 「」 나만 본 부분" : "") : "거래소 안내", 1,
      player ? [{ ...cell(marked(game.rules[selected], level, own), null, own > level ? "gold" : "paper"), role: "rule" }, facts] : [facts]),
    style: "market-rule", keep: true, role: "table" });
  }
  boards.push(board("주가 변동 규칙 · ■ 다음에 공개될 부분 · □ 그 뒤에 공개될 부분", 1, game.rules.map((rule, index) => {
    const own = finished ? level : Math.max(level, player?.research.get(index) ?? 0);
    return cell(labels[index], sentence(rule, own), own > level ? "gold" : "paper");
  })));
  boards.push(board((finished ? "최종 자산 순위" : game.round + "라운드 자산 순위") + (secret ? " · 시크릿 중에는 순위만 공개" : ""), 3,
    sheet.ranks.map((row, index) => cell((index + 1) + "위 " + row.name, row.left ? "자리 비움" : secret ? "자산 ???" : won(row.value),
      row.id === id ? "selected" : "gold"))));
  if (player?.trades.length) boards.push(board("내 주문 기록", 2, player.trades.map(text => cell(text, null, "paper"))));
  const next = REVEALS.find(threshold => threshold > game.round);
  return {
    title: finished ? "미스터리 거래소 · 최종 결산" : "미스터리 거래소 · " + game.round + "/" + game.limit + "라운드",
    layout: "market", phase: game.phase, dueAt: game.dueAt, boards, groups, entry,
    help: finished ? "24라운드가 끝나 마지막 주가로 자산을 계산했어요. 모든 규칙을 공개해요." +
        (game.result.prizeToken ? " 최종 자산 " + won(PRIZE_ASSETS) + " 이상인 사람이 나와 상금의 징표를 얻었어요." : "") :
      !player ? "관전 중이에요. 공개된 시세와 순위만 볼 수 있어요." :
      player.ready ? "모두 거래를 마치거나 5분이 지나면 다음 라운드가 열려요." :
      blinded(game, player) ?
        "시크릿 종목을 갖고 있거나 거래해서 내 현금이 가려졌어요. 그 종목의 시크릿이 풀리면 다시 보여요. 현금이 모자란 매수 주문은 실패해요." :
      "종목을 눌러 사고팔아요. 주가는 라운드가 끝날 때 숨은 규칙대로 바뀌고, 다음 라운드가 열리면 매수·매도량과 보유 총량, 자산 순위가 공개돼요. " +
      (next ? next + "라운드에 규칙이 더 열려요. " : "모든 규칙이 공개됐어요. ") +
      (game.round <= PIECE_ROUNDS ? "피스는 " + PIECE_ROUNDS + "라운드까지만 쓸 수 있어요." : "피스는 더 쓸 수 없어요.") +
      " 누구든 최종 자산이 " + won(PRIZE_ASSETS) + " 이상이면 상금의 징표를 얻어요.",
  };
}

export const market = { create, act, advance, view, leave };
