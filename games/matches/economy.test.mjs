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

test("stock orders settle at posted quotes, keep positions private and apply a seal on the next session", () => {
  const game = market.create(setup);
  assert.equal(market.act(game, "a", { type: "buy", stock: 0, count: 11 }, 1), false);
  doMove(market, game, "a", "buy", { stock: 0, count: 5 });
  doMove(market, game, "a", "seal", { stock: 5 });
  doMove(market, game, "a", "research", { stock: 2 });
  assert.deepEqual(market.view(game, "b").boards[1].cells.map(cell => cell.detail), Array(7).fill("0주"));
  assert.notEqual(market.view(game, "a").boards[2].cells[2].detail, market.view(game, "b").boards[2].cells[2].detail);
  doMove(market, game, "a", "ready");
  assert.equal(market.act(game, "a", { type: "sell", stock: 0, count: 1 }, 10), false);
  doMove(market, game, "b", "ready");
  assert.equal(game.round, 2);
  assert.equal(game.quotes[0], 9250);
  assert.equal(market.view(game, "b").boards[0].cells[5].detail, "시크릿 거래 정지");
  assert.equal(market.act(game, "b", { type: "buy", stock: 5, count: 1 }, 10), false);
  doMove(market, game, "a", "sell", { stock: 0, count: 5 });
  assert.equal(game.players[0].balance, 96250);
  market.advance(game, 1300000);
  assert.equal(game.phase, "finished");
  assert.equal(game.result.scores.b, 1);
});

test("gem exchanges are sequential, reverse on the way back and actually change both hands", () => {
  const game = gemsMarket.create(setup);
  doMove(gemsMarket, game, "a", "bid", { amount: 2 });
  doMove(gemsMarket, game, "b", "bid", { amount: 1 });
  assert.equal(game.first, "a");
  assert.equal(game.players[0].tokens, 1);
  assert.equal(gemsMarket.act(game, "b", { type: "trade-seat", target: "a" }, 8), false);
  const before = game.players.map(row => row.card);
  const other = gemsMarket.view(game, "b").boards.find(board => board.label === "교환석");
  assert.ok(other.cells.every(cell => cell.text === "뒷면"));
  doMove(gemsMarket, game, "a", "trade-seat", { target: "b" });
  assert.deepEqual(game.players.map(row => row.card), before.slice().reverse());
  doMove(gemsMarket, game, "b", "trade-seat", { target: "a" });
  assert.equal(game.order[game.tradeAt].id, "b");
  doMove(gemsMarket, game, "b", "trade-seat", { target: "a" });
  doMove(gemsMarket, game, "a", "trade-seat", { target: "b" });
  assert.equal(game.phase, "round-end");
  assert.ok(gemsMarket.view(game, "b").boards.find(board => board.label === "교환석").cells.every(cell => cell.text !== "뒷면"));
  gemsMarket.advance(game, 1200000);
  assert.equal(game.phase, "finished");
  assert.equal(Math.max(...Object.values(game.result.scores)), 1);
});

test("bingo reveals chosen boxes together, consumes denominations for everyone and conceals awards until settlement", () => {
  const game = auction.create(setup);
  doMove(auction, game, "a", "tag", { shape: 2 });
  assert.equal(auction.view(game, "b").boards.find(board => board.label === "참가석").cells[0].detail, "이름표 봉인");
  doMove(auction, game, "b", "tag", { shape: 2 });
  assert.equal(auction.view(game, "b").boards.find(board => board.label === "참가석").cells[0].detail, "별 · 입찰 대기");
  const purse = auction.view(game, "a").boards.find(board => board.label === "내 동전 주머니");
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
  assert.match(auction.view(game, "b").boards[2].cells[2].detail, /낙찰가 비공개/);
  auction.advance(game, 1200000);
  assert.equal(game.phase, "finished");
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

test("Either Or carries real actions from reserve ballots through the final card match", async () => {
  const { either } = await import("./economy-either.mjs");
  const game = either.create({ ...setup, players: players.map(row => ({ ...row, bot: true })) });
  doMove(either, game, "a", "vote", { choice: 0 });
  assert.equal(either.view(game, "b").boards[0].cells[0].detail.includes("선택 봉인"), true);
  doMove(either, game, "b", "vote", { choice: 1 });
  assert.equal(game.phase, "cubes");
  doMove(either, game, "a", "count", { value: game.cubes.answer });
  assert.deepEqual(game.rank, ["a"]);
  doMove(either, game, "b", "count", { value: game.cubes.answer });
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
});

test("Garden doubles the tile rather than the manhole and distributes one shared pool", () => {
  const game = createGarden(players.map((seat, index) => ({ ...seat, priority: index + 1 })), 42, "normal", 0);
  const act = move => assert.equal(playGarden(game, move, 1), true, JSON.stringify(move));
  act({ action: "choose", tile: 3 });
  act({ action: "choose", tile: 3 });
  act({ action: "decide", value: "attack" });
  act({ action: "decide", value: "defend" });
  act({ action: "decide", value: "b" });
  act({ action: "decide", value: "a" });
  act({ action: "decide", value: "manholes" });
  act({ action: "decide", value: "tree" });
  act({ action: "install", x: 1, y: 1 });
  act({ action: "install", x: 5, y: 5 });
  act({ action: "install", x: 6, y: 6 });
  act({ action: "place", x: 1, y: 1, rotation: 0 });
  act({ action: "place", x: 3, y: 1, rotation: 0 });
  assert.equal(game.phase, "share");
  assert.equal(gardenActor(game).id, "a");
  assert.equal(game.shares[0].points, 1);
  assert.deepEqual(game.seats.map(seat => seat.points), [7, 3]);
  assert.equal(playGarden(game, { action: "share-offer", points: 2 }, 1), false);
  act({ action: "share-offer", points: 1 });
  act({ action: "share-accept" });
  assert.equal(game.phase, "finished");
  assert.deepEqual(game.seats.map(seat => seat.points), [7, 4]);
});
