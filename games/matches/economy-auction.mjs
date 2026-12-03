import { botLevel } from "../bot-level.mjs";
import { sum } from "../toolkit.mjs";
import { advanceGroup, board, cell, control, finish, int, makeGame, stage } from "./economy-shared.mjs";

const shapes = ["원", "삼각", "별"];
const glyphs = ["●", "▲", "✦"];
const tones = ["mint", "blue", "gold"];
const bank = [1, 1, 1, 2, 2, 2, 3, 3, 5, 10];
const bingoLines = [7, 56, 448, 73, 146, 292, 273, 84];

function create(options) {
  const game = makeGame(options);
  game.limit = 7;
  game.record = [];
  for (const player of game.players) Object.assign(player, {
    card: game.random.shuffle([0, 0, 0, 0, 1, 1, 1, 2, 2]),
    coins: bank.map((value, index) => ({ value, id: index })), reserve: 1, stock: [0, 0, 0], shape: null,
    bid: null, tray: new Set(), dropped: false,
  });
  stage(game, "tag", options.now, 40000);
  return game;
}

function evaluate(player) {
  let best = { mask: 0, lines: 0, cells: 0 };
  for (let mask = 1; mask < 512; mask += 1) {
    const used = [0, 0, 0];
    let cells = 0;
    for (const [index, shape] of player.card.entries()) {
      if (mask & (1 << index)) {
        used[shape] += 1;
        cells += 1;
      }
    }
    if (used.some((count, shape) => count > player.stock[shape])) continue;
    const lines = bingoLines.filter(line => (mask & line) === line).length;
    if (lines > best.lines || (lines === best.lines && cells > best.cells)) best = { mask, lines, cells };
  }
  return best;
}

function settleRound(game, now) {
  const report = shapes.map((shape, index) => {
    const bidders = game.players.filter(row => row.shape === index && !row.dropped);
    if (!bidders.length) return { shape, cost: null, count: 0 };
    const best = Math.max(...bidders.map(row => row.bid));
    const winners = bidders.filter(row => row.bid === best);
    const award = Math.floor(bidders.length / winners.length);
    for (const row of winners) row.stock[index] += award;
    return { shape, cost: best, count: bidders.length };
  });
  const maximum = Math.max(...report.map(row => row.cost ?? 0));
  game.record.push(report.map(row => ({ ...row, private: row.cost === maximum })));
  if (game.round >= game.limit || game.players.every(row => row.dropped)) {
    const ranked = game.players.map(player => {
      player.final = evaluate(player);
      const coins = sum(player.coins.map(coin => coin.value));
      const { lines, cells } = player.final;
      const value = player.dropped ? -1 : lines * 1000 + cells * 40 + coins;
      return { id: player.id, value, lines, cells, coins };
    }).sort((a, b) => b.value - a.value);
    finish(game, ranked, row => row.value < 0 ? "입찰 동전을 소진했습니다." :
      row.lines + "줄 빙고 · " + row.cells + "칸 채움 · 동전 " + row.coins + "원", now);
  } else {
    stage(game, "announce", now, 6500);
  }
}

function startAuction(game, now) {
  for (const player of game.players) player.tray.clear();
  stage(game, "auction", now, 45000);
}

function act(game, id, move, now) {
  const player = game.players.find(row => row.id === id);
  if (!move || !player || player.dropped) return false;
  if (game.phase === "tag" && player.shape === null && move.type === "tag" && int(move.shape, 0, 2)) {
    player.shape = move.shape;
    if (game.players.every(row => row.dropped || row.shape !== null)) startAuction(game, now);
    return true;
  }
  if (game.phase !== "auction" || player.bid !== null) return false;
  if (move.type === "redeem" && player.reserve > 0) {
    player.reserve -= 1;
    player.coins.push({ value: 1, id: bank.length });
    return true;
  }
  if ((move.type === "coin" || move.type === "load") && player.coins.some(coin => coin.id === move.coin)) {
    if (move.type === "coin" && player.tray.has(move.coin)) player.tray.delete(move.coin);
    else player.tray.add(move.coin);
    return true;
  }
  if (move.type === "bid" && player.tray.size) {
    player.bid = sum(player.coins.filter(coin => player.tray.has(coin.id)).map(coin => coin.value));
    player.coins = player.coins.filter(coin => !player.tray.has(coin.id));
    player.tray.clear();
  } else if (move.type === "pass" && !player.coins.length && !player.reserve) {
    player.dropped = true;
  } else return false;
  if (game.players.every(row => row.dropped || row.bid !== null)) settleRound(game, now);
  return true;
}

function auctionBot(game, player, at, bot) {
  if (game.phase === "tag") {
    const remaining = shapes.map((_, shape) => player.card.filter(target => target === shape).length - player.stock[shape]);
    const choice = bot && botLevel(player, game.botDifficulty) !== "easy"
      ? remaining.indexOf(Math.max(...remaining))
      : game.random.int(0, 2);
    act(game, player.id, { type: "tag", shape: choice }, at);
  } else {
    if (!player.coins.length && player.reserve) act(game, player.id, { type: "redeem" }, at);
    if (!player.coins.length) return act(game, player.id, { type: "pass" }, at);
    if (!player.tray.size) {
      const count = game.players.filter(other => !other.dropped && other.shape === player.shape).length;
      const money = sum(player.coins.map(coin => coin.value));
      const floor = Math.min(money, game.limit - game.round);
      const target = Math.min(Math.max(1, money - floor), bot && count > 1 ? count + (botLevel(player, game.botDifficulty) === "hard" ? 2 : 0) : 1);
      const choices = [...player.coins].sort((a, b) => a.value - b.value);
      for (const coin of choices) {
        const used = sum(choices.filter(row => player.tray.has(row.id)).map(row => row.value));
        if (used >= target || (used && used + coin.value > money - floor)) break;
        act(game, player.id, { type: "coin", coin: coin.id }, at);
      }
      if (!player.tray.size) act(game, player.id, { type: "coin", coin: choices[0].id }, at);
    }
    act(game, player.id, { type: "bid" }, at);
  }
}

function advance(game, now) {
  for (let index = 0; index < 22 && game.phase !== "finished"; index += 1) {
    const turn = game.turn;
    if (game.phase === "announce" && now >= game.dueAt) {
      game.round += 1;
      for (const player of game.players) Object.assign(player, { shape: null, bid: null });
      stage(game, "tag", game.dueAt, 40000);
    } else if (game.phase === "tag" || game.phase === "auction") {
      const key = game.phase === "tag" ? "shape" : "bid";
      advanceGroup(game, now, player => !player.dropped && player[key] === null, auctionBot);
    }
    if (turn === game.turn) break;
  }
}

function view(game, id) {
  const player = game.players.find(row => row.id === id);
  const finished = game.phase === "finished";
  const hidden = game.phase === "tag";
  const groups = [];
  const desk = [];
  if (!player.dropped && hidden && player.shape === null) {
    groups.push({ label: "이름표를 넣을 상자", controls: shapes.map((shape, index) => control(glyphs[index] + " " + shape, { type: "tag", shape: index }, null, tones[index])) });
  }
  if (!player.dropped && game.phase === "auction" && player.bid === null) {
    const amount = sum(player.coins.filter(coin => player.tray.has(coin.id)).map(coin => coin.value));
    const available = player.coins.filter(coin => !player.tray.has(coin.id)).map(coin => ({
      ...cell(coin.value + "원", "입찰함에 옮기기", "gold"), drag: { type: "coin", coin: coin.id },
    }));
    const placed = player.coins.filter(coin => player.tray.has(coin.id)).map(coin =>
      cell(coin.value + "원", "눌러서 주머니로", "selected", { type: "coin", coin: coin.id }));
    desk.push(board("내 동전 주머니", 5, available),
      board("잠그기 전 · 입찰함 " + amount + "원", 5, [
        { ...cell("빈 자리", "동전을 이곳으로", "target"), drop: { type: "load" } }, ...placed,
      ]));
    const locks = [{ ...control("입찰함 봉인", { type: "bid" }), disabled: !amount }];
    if (player.reserve) locks.push(control("피스 1개를 1원 동전으로", { type: "redeem" }));
    if (!player.reserve && !player.coins.length) locks.push(control("입찰 종료", { type: "pass" }));
    groups.push({ label: "비공개 입찰", controls: locks });
  }
  const mask = finished ? player.final.mask : 0;
  const boards = [
    { ...board("내 빙고판", 3, player.card.map((shape, index) => cell(glyphs[shape], shapes[shape] +
      (mask & (1 << index) ? " 채움" : ""), mask & (1 << index) ? tones[shape] : "paper"))), style: "mosaic" },
    ...desk,
    board("참가석", 4, game.players.map(other => cell(other.name, other.dropped ? "동전 소진" :
      hidden ? (other.shape === null ? "이름표 대기" : "이름표 봉인") :
      finished ? other.final.lines + "줄 · " + other.final.cells + "칸" :
      shapes[other.shape] + (game.phase === "auction" ? other.bid === null ? " · 입찰 대기" : " · 입찰 봉인" : ""), "paper"))),
  ];
  const previous = game.record.at(-1);
  if (previous) {
    boards.push(board("직전 경매 공시", 3, previous.map(row => cell(row.shape, row.count ? row.count + "명 · " +
      (row.private ? "낙찰가 비공개" : row.cost + "원") : "입찰 없음", "wood"))));
  }
  return {
    title: "경매 빙고 · " + game.round + "/7", phase: game.phase, dueAt: game.dueAt, boards, groups,
    help: hidden ? "이름표를 놓을 도형을 고르세요. 모든 이름표가 놓이면 함께 공개됩니다." :
      game.phase === "auction" ? "같은 도형에 입찰한 사람끼리 경쟁합니다. 사용한 동전은 낙찰과 관계없이 소모되며 낙찰자는 마지막에 공개합니다." :
      finished ? "획득 도형으로 가장 많은 줄을 채우도록 배치했습니다." : "낙찰가 공시가 끝나면 다음 이름표를 놓습니다.",
  };
}

export const auction = { minimumPlayers: 2, create, act, advance, view };
