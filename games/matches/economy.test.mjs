import test from "node:test";
import assert from "node:assert/strict";
import { market } from "./economy-market.mjs";
import { gemsMarket } from "./economy-gems.mjs";
import { auction } from "./economy-auction.mjs";
import { hit } from "./economy-hit.mjs";
import { createGarden, gardenActor, playGarden } from "../garden.mjs";

const players = [{ id: "a", name: "참가 가" }, { id: "b", name: "참가 나" }];
const setup = { players, seed: 8815, difficulty: "normal", botDifficulty: "normal", rounds: 3, now: 0 };

function doMove(descriptor, game, id, type, move = {}, now = 4) {
  assert.equal(descriptor.act(game, id, { type, ...move }, now), true, type);
}

test("stock orders settle at posted quotes, keep positions private and apply a secret from the next round", () => {
  const game = market.create(setup);
  assert.equal(market.act(game, "a", { type: "buy", stock: 0, count: 11 }, 1), false);
  doMove(market, game, "a", "buy", { stock: 0, count: 5 });
  doMove(market, game, "a", "seal", { stock: 5 });
  assert.equal(market.act(game, "a", { type: "research", stock: 2 }, 1), false, "no pieces without the piece hook");
  assert.deepEqual(["b", "a"].map(seat => market.view(game, seat).boards[0].cells.map(cell => cell.badge ?? null)), [Array(7).fill(null), ["내 5주", ...Array(6).fill(null)]]);
  doMove(market, game, "a", "ready");
  assert.equal(market.act(game, "a", { type: "sell", stock: 0, count: 1 }, 10), false);
  doMove(market, game, "b", "ready");
  assert.equal(game.round, 2);
  assert.match(market.view(game, "b").boards[0].cells[5].detail, /^\?\?\?/);
  doMove(market, game, "b", "buy", { stock: 5, count: 1 }, 10);
  doMove(market, game, "a", "sell", { stock: 0, count: 5 });
  assert.equal(game.players[0].balance, 50000 + 5 * game.quotes[0]);
  market.advance(game, 24 * 300000);
  assert.equal(game.phase, "finished");
  assert.equal(game.result.scores[game.result.ranking[0]], 1);
});

test("gem exchanges are sequential, reverse on the way back and actually change both hands", () => {
  const game = gemsMarket.create(setup);
  assert.equal(game.phase, "trade", "nobody has a piece to bid, so the lead is drawn");
  const [lead, other] = game.order;
  assert.equal(gemsMarket.act(game, other.id, { type: "trade-seat", target: lead.id }, 8), false);
  const before = [lead.card, other.card];
  const seats = view => view.boards.find(board => board.label.startsWith("교환석"));
  assert.ok(seats(gemsMarket.view(game, other.id)).cells.every(cell => cell.text === "뒷면"));
  doMove(gemsMarket, game, lead.id, "trade-seat", { target: other.id });
  assert.deepEqual([lead.card, other.card], before.slice().reverse());
  doMove(gemsMarket, game, other.id, "trade-seat", { target: lead.id });
  assert.equal(game.order[game.tradeAt].id, other.id);
  doMove(gemsMarket, game, other.id, "trade-seat", { target: lead.id });
  doMove(gemsMarket, game, lead.id, "trade-seat", { target: other.id });
  assert.equal(game.phase, "round-end");
  assert.ok(seats(gemsMarket.view(game, other.id)).cells.every(cell => cell.text !== "뒷면"));
  gemsMarket.advance(game, 2000000);
  assert.equal(game.phase, "finished");
  assert.equal(Math.max(...Object.values(game.result.scores)), 1);
});

test("bingo reveals chosen boxes together, consumes denominations for everyone and conceals awards until settlement", () => {
  const game = auction.create(setup);
  doMove(auction, game, "a", "tag", { shape: 2 });
  assert.equal(auction.view(game, "b").boards.find(board => board.label === "참가석").cells[0].detail, "이름표 봉인");
  doMove(auction, game, "b", "tag", { shape: 2 });
  assert.equal(auction.view(game, "b").boards.find(board => board.label === "참가석").cells[0].detail, "별 · 입찰 대기");
  const purse = auction.view(game, "a").boards.find(board => board.label.startsWith("내 동전 주머니"));
  const tray = auction.view(game, "a").boards.find(board => board.label.startsWith("잠그기 전"));
  assert.match(purse.cells[8].text, /5원/);
  assert.equal(auction.act(game, "a", { ...purse.cells[8].drag, ...tray.cells[0].drop }, 4), true);
  doMove(auction, game, "a", "bid");
  doMove(auction, game, "b", "coin", { coin: 0 });
  doMove(auction, game, "b", "bid");
  assert.equal(game.players[0].stock[2], 2);
  assert.equal(game.players[1].stock[2], 0);
  assert.equal(game.players[0].coins.some(coin => coin.id === 8), false);
  assert.equal(game.players[1].coins.some(coin => coin.id === 0), false);
  assert.equal(auction.view(game, "a").boards[0].cells.some(cell => cell.detail.includes("채움")), false);
  assert.match(auction.view(game, "b").boards.find(board => board.label === "경매 공시").cells[3].detail, /낙찰가 비공개/);
  auction.advance(game, 60000);
  assert.equal(game.phase, "tag");
  for (let now = 60000; now <= 220 * 60000 && !game.result; now += 300000) auction.advance(game, now);
  assert.equal(game.phase, "finished");
  assert.equal(game.record.length, 7);
});

test("HIT, STAY enforces betting turn order and pays the shared pot for the best legal hand", () => {
  const game = hit.create(setup);
  assert.equal(game.deck.length + 6, 35);
  const [a, b] = game.order;
  a.hand = [5, 2, 1];
  b.hand = [3, 3, -1];
  game.bound = 8;
  game.deck.push(1, 2);
  doMove(hit, game, a.id, "reveal", { index: 0 });
  doMove(hit, game, b.id, "reveal", { index: 0 });
  assert.ok(hit.view(game, b.id).boards[1].cells.find(cell => cell.text.startsWith(a.name)).detail.includes("5 ▧ ▧"));
  assert.equal(hit.act(game, b.id, { type: "call" }, 6), false);
  doMove(hit, game, a.id, "raise", { amount: 5 });
  doMove(hit, game, b.id, "call");
  assert.equal(game.pot, 12);
  doMove(hit, game, a.id, "stay");
  doMove(hit, game, b.id, "hit");
  doMove(hit, game, b.id, "hit");
  doMove(hit, game, b.id, "stay");
  doMove(hit, game, a.id, "raise", { amount: 24 });
  doMove(hit, game, b.id, "call");
  assert.deepEqual(game.last.map(row => [row.id, row.award]), [[b.id, 60]]);
  assert.equal(a.balance, 0);
  assert.equal(b.balance, 60);
  hit.advance(game, 9000);
  assert.equal(game.result.scores[b.id], 1);
});

test("HIT, STAY shows the legal bet range in the entry field for the seat to act and for nobody else", () => {
  const game = hit.create(setup);
  const [a, b] = game.order;
  doMove(hit, game, a.id, "reveal", { index: 0 });
  doMove(hit, game, b.id, "reveal", { index: 0 });
  const first = hit.view(game, game.active).entry;
  assert.equal(first.placeholder, "1–" + first.max);
  assert.equal(first.min, 1);
  const other = game.order.find(row => row.id !== game.active).id;
  assert.equal(hit.view(game, other).entry, undefined);
  doMove(hit, game, game.active, "raise", { amount: 2 });
  const second = hit.view(game, game.active).entry;
  assert.equal(second.placeholder, second.min === second.max ? String(second.max) : second.min + "–" + second.max);
  assert.equal(second.min, 3);
});

test("Either Or carries real actions from reserve ballots through the final card match", async () => {
  const { either } = await import("./economy-either.mjs");
  const game = either.create({ ...setup, players: players.map(row => ({ ...row, bot: true })) });
  doMove(either, game, "a", "vote", { choice: 0 });
  assert.equal(either.view(game, "b").boards[0].cells[0].detail.includes("선택 완료"), true);
  doMove(either, game, "b", "vote", { choice: 1 });
  assert.equal(game.phase, "cubes");
  doMove(either, game, "a", "count", { value: game.cubes.answer });
  // The cube stage stops once all but one seat has answered; the seat still counting takes the last priority.
  assert.deepEqual(game.rank, ["a", "b"]);
  assert.equal(game.phase, "vote");
  doMove(either, game, "a", "vote", { choice: 1 });
  doMove(either, game, "b", "vote", { choice: 1 });
  assert.equal(game.phase, "rectangles");
  let now = 4;
  const phases = new Set();
  for (let step = 0; step < 2400 && game.phase !== "finished"; step += 1) {
    phases.add(game.phase);
    now += 2500;
    either.advance(game, now);
    either.view(game, "a", now);
  }
  assert.equal(game.phase, "finished");
  assert.ok(phases.has("garden"));
  assert.ok(phases.has("poker"));
  const gardenPhases = [...new Set(game.garden.events.map(event => event.phase))];
  assert.deepEqual(gardenPhases, ["choose", "stance", "alliance", "equipment", "install", "place"]);
  assert.ok(game.garden.features.length >= 2);
  assert.deepEqual(game.garden.seats.map(seat => seat.priority), [1, 2]);
  assert.ok(game.players.every(row => row.choices.length === 10));
  assert.deepEqual([...game.result.ranking].sort(), ["a", "b"]);
});

test("Garden doubles the tile rather than the manhole and distributes one shared pool", () => {
  const game = createGarden(players.map((seat, index) => ({ ...seat, priority: index + 1 })), 42, "normal", 0);
  const act = (id, move) => assert.equal(playGarden(game, id, move, 1), true, JSON.stringify(move));
  act("a", { action: "choose", tile: 3 });
  act("b", { action: "choose", tile: 3 });
  // Choices 6 to 8 are sealed by both seats at once, in any order.
  act("b", { action: "decide", value: "defend" });
  act("a", { action: "decide", value: "attack" });
  act("a", { action: "decide", value: "pair" });
  act("b", { action: "decide", value: "pair" });
  act("b", { action: "decide", value: "tree" });
  act("a", { action: "decide", value: "manholes" });
  act("a", { action: "install", x: 1, y: 1 });
  act("a", { action: "install", x: 5, y: 5 });
  act("b", { action: "install", x: 6, y: 6 });
  act("a", { action: "place", x: 1, y: 1, rotation: 0 });
  act("b", { action: "place", x: 3, y: 1, rotation: 0 });
  assert.equal(game.phase, "share");
  assert.equal(gardenActor(game).id, "a");
  assert.equal(game.shares[0].points, 1);
  assert.deepEqual(game.seats.map(seat => seat.points), [7, 3]);
  assert.equal(playGarden(game, "a", { action: "share-offer", points: 2 }, 1), false);
  act("a", { action: "share-offer", points: 1 });
  act("b", { action: "share-accept" });
  assert.equal(game.phase, "finished");
  assert.deepEqual(game.seats.map(seat => seat.points), [7, 4]);
});
