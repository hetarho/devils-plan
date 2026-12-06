import { atMost, botLevel, levelTable } from "../bot-level.mjs";
import { sum } from "../toolkit.mjs";
import { advanceGroup, board, cell, control, int, makeGame, stage } from "./economy-shared.mjs";

const shapes = ["원", "삼각", "별"];
const glyphs = ["●", "▲", "✦"];
const tones = ["mint", "blue", "gold"];
const bank = [1, 1, 1, 2, 2, 2, 3, 3, 5, 10];
const layout = [0, 0, 0, 0, 1, 1, 1, 2, 2];
const bingoLines = [7, 56, 448, 73, 146, 292, 273, 84];
const tagTime = 15 * 60000;
const bidTime = 20 * 60000;
const fullBoardPieces = 4;
const money = player => sum(player.coins.map(coin => coin.value));
const active = game => game.players.filter(row => !row.dropped);
const spare = (game, player) => Math.max(0, Math.floor(Number(game.pieces?.available(player.id)) || 0));

function create(options) {
  const game = makeGame(options);
  game.limit = 7;
  game.record = [];
  game.card = game.random.shuffle(layout);
  game.pieces = options.pieces;
  game.departures = 0;
  for (const player of game.players) Object.assign(player, {
    coins: bank.map((value, index) => ({ value, id: index })), minted: 0, stock: [0, 0, 0], guess: [0, 0, 0],
    shape: null, bid: null, tray: new Set(), dropped: 0, left: 0, bids: [],
  });
  stage(game, "tag", options.now, tagTime);
  return game;
}

function evaluate(card, stock) {
  let best = { mask: 0, lines: 0, cells: 0 };
  for (let mask = 1; mask < 512; mask += 1) {
    const used = [0, 0, 0];
    let cells = 0;
    for (const [index, shape] of card.entries()) {
      if (mask & (1 << index)) {
        used[shape] += 1;
        cells += 1;
      }
    }
    if (used.some((count, shape) => count > stock[shape])) continue;
    const lines = bingoLines.filter(line => (mask & line) === line).length;
    if (lines > best.lines || (lines === best.lines && cells > best.cells)) best = { mask, lines, cells };
  }
  return best;
}

function conclude(game, now) {
  const tier = row => row.left ? 2 : row.dropped ? 1 : 0;
  const order = (a, b) => tier(a) - tier(b) || (tier(a) === 2 ? b.left - a.left :
    tier(a) ? 0 : b.lines - a.lines || b.cells - a.cells || b.coins - a.coins);
  const rows = game.players.map((player, seat) => {
    player.final = evaluate(game.card, player.stock);
    return { id: player.id, seat, ...player.final, coins: money(player), dropped: player.dropped, left: player.left };
  }).sort((a, b) => order(a, b) || a.seat - b.seat);
  const last = Math.max(1, rows.length - 1);
  const scores = {};
  const messages = {};
  const pieces = {};
  for (const [index, row] of rows.entries()) {
    row.place = index && !order(rows[index - 1], row) ? rows[index - 1].place : index;
    scores[row.id] = tier(row) ? 0 : (last - row.place) / last;
    messages[row.id] = row.left ? "중간에 나가 최하위가 됐어요." : row.dropped ? row.dropped + "라운드에 1원도 내지 못해 최하위가 됐어요." :
      (row.place + 1) + "위 · " + row.lines + "줄 빙고 · " + row.cells + "칸 채움 · 동전 " + row.coins + "원";
    if (!row.left && row.cells === game.card.length) pieces[row.id] = fullBoardPieces;
    Object.assign(game.players[row.seat].final, { place: row.place + 1 });
  }
  stage(game, "finished", now, 0);
  game.result = { scores, messages, ranking: rows.map(row => row.id), pieces };
}

function settleRound(game, now) {
  const report = shapes.map((shape, index) => {
    const pickers = game.players.filter(row => row.shape === index);
    const bidders = pickers.filter(row => row.bid > 0);
    const cost = bidders.length ? Math.max(...bidders.map(row => row.bid)) : null;
    const winners = bidders.filter(row => row.bid === cost);
    for (const row of winners) row.stock[index] += Math.floor(pickers.length / winners.length);
    return { shape, cost, count: pickers.length, names: pickers.map(row => row.name) };
  });
  const maximum = Math.max(...report.map(row => row.cost ?? 0));
  for (const row of report) row.private = row.cost !== null && row.cost === maximum;
  const shown = Math.max(0, ...report.filter(row => !row.private).map(row => row.cost ?? 0));
  for (const player of game.players) {
    if (player.shape === null) continue;
    const lot = report[player.shape];
    player.bids[game.round - 1] = { shape: player.shape, bid: player.bid ?? 0 };
    // Nobody is told who won, so a bot only keeps the estimate a player could make from the posted prices.
    const chance = !player.bid ? 0 : !lot.private ? Number(player.bid === lot.cost) : lot.count === 1 ? 1 : player.bid > shown ? .5 : 0;
    player.guess[player.shape] += chance * lot.count;
  }
  game.record.push(report);
  if (game.round >= game.limit || !active(game).length) conclude(game, now);
  else stage(game, "announce", now, 8000);
}

function startAuction(game, now) {
  for (const player of active(game)) {
    player.tray.clear();
    if (!player.coins.length && !spare(game, player)) player.dropped = game.round;
  }
  stage(game, "auction", now, bidTime);
  if (active(game).every(row => row.bid !== null)) settleRound(game, now);
}

function act(game, id, move, now, reject = () => false) {
  const player = game.players.find(row => row.id === id);
  if (!move || !player || player.dropped || game.phase === "finished") return false;
  if (game.phase === "tag") {
    if (move.type !== "tag" || player.shape !== null || !int(move.shape, 0, 2)) return false;
    player.shape = move.shape;
    if (active(game).every(row => row.shape !== null)) startAuction(game, now);
    return true;
  }
  if (player.bid !== null) return reject("이번 경매에 이미 입찰했어요.");
  if (game.phase !== "auction") return reject("경매가 열리면 입찰할 수 있어요.");
  if (move.type === "redeem") {
    if (!spare(game, player)) return reject("1점 토큰으로 바꿀 피스가 없거나 교환 한도에 도달했어요.");
    game.pieces.spend(id);
    player.coins.push({ value: 1, id: bank.length + player.minted });
    player.minted += 1;
    return true;
  }
  if (move.type === "coin" || move.type === "load") {
    if (!player.coins.some(coin => coin.id === move.coin)) return reject("아직 쓰지 않은 내 토큰을 골라 주세요.");
    if (move.type === "coin" && player.tray.has(move.coin)) player.tray.delete(move.coin);
    else player.tray.add(move.coin);
    return true;
  }
  if (move.type === "bid" && player.tray.size) {
    player.bid = sum(player.coins.filter(coin => player.tray.has(coin.id)).map(coin => coin.value));
    player.coins = player.coins.filter(coin => !player.tray.has(coin.id));
    player.tray.clear();
  } else if (move.type === "pass" && !player.coins.length) {
    player.dropped = game.round;
  } else return reject(move.type === "pass" ? "토큰을 모두 쓴 뒤에 입찰을 포기할 수 있어요." : "입찰함에 토큰을 하나 이상 담아 주세요.");
  if (active(game).every(row => row.bid !== null)) settleRound(game, now);
  return true;
}

function leave(game, id, now) {
  const player = game.players.find(row => row.id === id);
  if (!player || player.left || game.phase === "finished") return;
  game.departures += 1;
  Object.assign(player, { left: game.departures, dropped: player.dropped || game.round });
  if (game.players.filter(row => !row.left).length < 2) conclude(game, now);
  else if (game.phase === "tag" && active(game).every(row => row.shape !== null)) startAuction(game, now);
  else if (game.phase === "auction" && active(game).every(row => row.bid !== null)) settleRound(game, now);
}

function wanted(game, player) {
  return shapes.map((_, shape) => Math.max(0, game.card.filter(target => target === shape).length - Math.round(player.guess[shape])));
}

const push = levelTable({ beginner: .4, easy: .6, normal: .4, hard: 1.3, expert: 1.3 });

// `wanted` reads the public card and the seat's own tally of shapes it won.
function chooseShape(game, player, bot) {
  const needs = wanted(game, player);
  const level = botLevel(player, game.botDifficulty);
  if (!bot || atMost(level, "easy") || !sum(needs)) return game.random.int(0, 2);
  // Expert names the shape its board needs most instead of drawing one in proportion to need.
  if (level === "expert") return needs.indexOf(Math.max(...needs));
  let roll = game.random.int(1, sum(needs));
  return needs.findIndex(need => (roll -= need) <= 0);
}

function chooseCoins(game, player, bot) {
  const coins = [...player.coins].sort((a, b) => a.value - b.value);
  const later = game.limit - game.round;
  const rivals = game.players.filter(row => row.shape === player.shape && !row.dropped).length;
  const need = wanted(game, player)[player.shape];
  if (!bot || rivals < 2 || !need) return [coins[0]];
  // Every later round still needs one coin, and a coin cannot be broken into change. Bots keep their pieces for emergencies.
  const usable = Math.max(1, coins.length - later);
  const level = botLevel(player, game.botDifficulty);
  // Expert bids the mean of the random spread lower levels draw.
  const spread = level === "expert" ? 1 : game.random.int(0, 2);
  const target = later ? Math.max(1, Math.round(money(player) / (later + 1) * push[level] * (Math.min(rivals, need) + spread) / 2)) :
    money(player);
  let best;
  for (let mask = 1; mask < 1 << coins.length; mask += 1) {
    const picked = coins.filter((_, index) => mask & (1 << index));
    if (picked.length > usable) continue;
    const total = sum(picked.map(coin => coin.value));
    const score = Number(total < target) * 10000 + Math.abs(total - target) * 100 + picked.length;
    if (!best || score < best.score) best = { picked, score };
  }
  return best.picked;
}

function autoPlay(game, player, at, bot) {
  if (game.phase === "tag") return act(game, player.id, { type: "tag", shape: chooseShape(game, player, bot) }, at);
  if (!player.coins.length && spare(game, player)) act(game, player.id, { type: "redeem" }, at);
  if (!player.coins.length) return act(game, player.id, { type: "pass" }, at);
  if (!player.tray.size) for (const coin of chooseCoins(game, player, bot)) act(game, player.id, { type: "load", coin: coin.id }, at);
  return act(game, player.id, { type: "bid" }, at);
}

function advance(game, now) {
  for (let index = 0; index < 22 && game.phase !== "finished"; index += 1) {
    const turn = game.turn;
    if (game.phase === "announce" && now >= game.dueAt) {
      game.round += 1;
      for (const player of game.players) Object.assign(player, { shape: null, bid: null });
      stage(game, "tag", game.dueAt, tagTime);
    } else if (game.phase === "tag" || game.phase === "auction") {
      const key = game.phase === "tag" ? "shape" : "bid";
      advanceGroup(game, now, player => !player.dropped && player[key] === null, autoPlay);
    }
    if (turn === game.turn) break;
  }
}

function seatNote(game, other, own) {
  if (other.left) return "퇴장 · 최하위";
  if (game.phase === "finished") {
    const { lines, cells, place } = other.final;
    const haul = glyphs.map((glyph, shape) => glyph + other.stock[shape]).join(" ");
    return (other.dropped ? "입찰 실패 · 최하위" : place + "위") + " · " + haul + " · " + lines + "줄 · " + cells + "칸 · 동전 " + money(other) + "원";
  }
  if (other.dropped) return "입찰 실패 · 최하위";
  if (game.phase === "tag") return other.shape === null ? "이름표 대기" : "이름표 봉인" + (own ? " · " + shapes[other.shape] : "");
  return shapes[other.shape] + (game.phase === "auction" ? other.bid === null ? " · 입찰 대기" : " · 입찰 봉인" : "");
}

function view(game, id) {
  const player = game.players.find(row => row.id === id);
  const finished = game.phase === "finished";
  const hidden = game.phase === "tag";
  const live = Boolean(player) && !player.dropped && !finished;
  const bidding = live && game.phase === "auction" && player.bid === null;
  const groups = [];
  const desk = [];
  if (live && hidden && player.shape === null) {
    groups.push({ label: "이름표를 넣을 상자", controls: shapes.map((shape, index) => control(glyphs[index] + " " + shape, { type: "tag", shape: index }, null, tones[index])) });
  }
  if (live) {
    const amount = sum(player.coins.filter(coin => player.tray.has(coin.id)).map(coin => coin.value));
    const available = player.coins.filter(coin => !player.tray.has(coin.id)).map(coin => ({
      ...cell(coin.value + "원", bidding ? "입찰함에 옮기기" : null, "gold"), ...(bidding && { drag: { type: "coin", coin: coin.id } }),
    }));
    desk.push(board("내 동전 주머니 · " + (money(player) - amount) + "원", 5, available));
    if (bidding) {
      const placed = player.coins.filter(coin => player.tray.has(coin.id)).map(coin =>
        cell(coin.value + "원", "눌러서 주머니로", "selected", { type: "coin", coin: coin.id }));
      desk.push(board("잠그기 전 · 입찰함 " + amount + "원", 5, [
        { ...cell("빈 자리", "동전을 이곳으로", "target"), drop: { type: "load" } }, ...placed,
      ]));
      const locks = [{ ...control("입찰함 봉인", { type: "bid" }), disabled: !amount }];
      const reserve = spare(game, player);
      if (reserve) locks.push(control("피스 1개를 1원 동전으로", { type: "redeem" }, "남은 피스 " + reserve + "개"));
      if (!player.coins.length) locks.push(control("입찰 포기", { type: "pass" }, "바로 최하위가 돼요", "red"));
      groups.push({ label: "비공개 입찰", controls: locks });
    }
  }
  const mask = finished && player ? player.final.mask : 0;
  const boards = [
    { ...board(player ? "내 빙고판" : "빙고판", 3, game.card.map((shape, index) => cell(glyphs[shape], shapes[shape] +
      (mask & (1 << index) ? " 채움" : ""), mask & (1 << index) ? tones[shape] : "paper"))), style: "mosaic" },
    ...desk,
    board("참가석", 4, game.players.map(other => cell(other.name, seatNote(game, other, other.id === id), other.id === id ? "selected" : "paper"))),
  ];
  if (game.record.length) {
    boards.push(board("경매 공시", 4, game.record.flatMap((report, index) => {
      const mine = player?.bids[index];
      return [cell((index + 1) + "라운드", mine ? "내 입찰 " + glyphs[mine.shape] + " " + mine.bid + "원" : null, "paper"),
        ...report.map((row, shape) => cell(glyphs[shape] + " " + row.shape + " · " + row.count + "명", !row.count ? "이름표 없음" :
          (row.cost === null ? "입찰 없음" : row.private ? "낙찰가 비공개" : "낙찰가 " + row.cost + "원") + " · " + row.names.join(", "), "wood"))];
    })));
  }
  // The picture table shown by the dedicated auction screen. It carries the same information as the boards above.
  const table = {
    round: game.round, limit: game.limit, card: game.card,
    me: player ? {
      shape: player.shape, bid: player.bid, dropped: Boolean(player.dropped), canTag: live && hidden && player.shape === null, bidding,
      coins: player.coins.map(coin => ({ id: coin.id, value: coin.value, loaded: player.tray.has(coin.id) })),
      pieces: bidding ? spare(game, player) : 0,
    } : null,
    seats: game.players.map(other => ({
      id: other.id, name: other.name, shape: hidden && other.id !== id ? null : other.shape, tagged: other.shape !== null,
      sealed: other.bid !== null, dropped: Boolean(other.dropped), left: Boolean(other.left),
      final: finished ? { ...other.final, stock: other.stock, coins: money(other) } : null,
    })),
    record: game.record.map((report, index) => ({
      mine: player?.bids[index] ?? null,
      lots: report.map(row => ({ count: row.count, names: row.names, cost: row.private ? null : row.cost, secret: row.private })),
    })),
  };
  return {
    title: "경매 빙고 · " + game.round + "/" + game.limit, phase: game.phase, dueAt: game.dueAt, boards, groups, table,
    help: finished ? "모은 도형을 공개하고 빙고 줄이 가장 많아지도록 놓았어요. 빙고 줄, 채운 칸, 남은 동전 순서로 순위를 정해요." :
      player?.dropped ? "1원도 내지 못해 최하위가 됐어요. 남은 경매는 지켜보기만 해요." :
      hidden ? "이름표를 넣을 도형을 고르세요. 모두 넣으면 누가 어느 도형을 골랐는지 함께 공개돼요." :
      game.phase === "auction" ? "같은 도형을 고른 사람끼리 겨뤄요. 가장 많이 낸 사람이 그 도형을 고른 사람 수만큼 가져가고, 같은 금액이면 똑같이 나눠요. " +
        "낸 동전은 돌려받지 못하고, 매 라운드 1원 이상 내지 못하면 바로 최하위예요." :
      "도형별 낙찰가만 공개돼요. 가장 비싼 낙찰가는 비밀이고, 누가 낙찰받았는지는 끝날 때까지 본인도 몰라요.",
  };
}

export const auction = { minimumPlayers: 2, create, act, advance, leave, view };
