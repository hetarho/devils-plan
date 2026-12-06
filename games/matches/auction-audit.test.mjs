import test from "node:test";
import assert from "node:assert/strict";
import { auction } from "./economy-auction.mjs";
import { hit } from "./economy-hit.mjs";

const minute = 60000;
const seats = (count, bot = false) => Array.from({ length: count }, (_, index) => ({ id: "s" + index, name: "참가 " + (index + 1), bot }));
const open = (rules, count, extra = {}) => rules.create({ players: seats(count), seed: 60214, difficulty: "normal", botDifficulty: "normal", now: 0, ...extra });
const play = (rules, game, id, type, move = {}, now = 5) => assert.equal(rules.act(game, id, { type, ...move }, now), true, type + " by " + id);
const refuse = (rules, game, id, type, move = {}, now = 5) => assert.equal(rules.act(game, id, { type, ...move }, now), false, type + " by " + id);
const find = (view, label) => view.boards.find(board => board.label.startsWith(label));
const seat = (game, id) => game.players.find(row => row.id === id);

function ledger(start = {}) {
  const held = { ...start };
  const spent = [];
  return { held, spent, hook: { available: id => held[id] ?? 0, spend(id) { held[id] -= 1; spent.push(id); } } };
}

function checkResult(game, count) {
  const { ranking, scores } = game.result;
  assert.deepEqual([...ranking].sort(), game.players.map(row => row.id).sort());
  assert.equal(ranking.length, count);
  assert.equal(scores[ranking[0]], 1);
  for (let index = 1; index < count; index += 1) assert.ok(scores[ranking[index]] <= scores[ranking[index - 1]]);
  assert.ok(Object.values(scores).every(value => value >= 0 && value <= 1));
}

function botRun(rules, count, seed, watch) {
  let now = 0;
  const game = rules.create({ players: seats(count, true), seed, difficulty: "normal", botDifficulty: "normal", now });
  for (let step = 0; step < 60000 && !game.result; step += 1) {
    now += 1500;
    rules.advance(game, now);
    watch?.(game, now);
  }
  assert.ok(game.result, "bot game must reach a result");
  checkResult(game, count);
  return game;
}

// ───────────────────────── 경매 빙고 ─────────────────────────

function bidAll(game, bids, now = 5) {
  for (const [id, shape] of Object.entries(bids.shapes)) play(auction, game, id, "tag", { shape }, now);
  for (const [id, coins] of Object.entries(bids.coins)) {
    for (const coin of coins) play(auction, game, id, "load", { coin }, now);
    play(auction, game, id, "bid", {}, now);
  }
}

test("auction bingo deals one shared 4/3/2 board, the broadcast purse and the 15 and 20 minute limits", () => {
  const game = open(auction, 8);
  const boards = game.players.map(row => auction.view(game, row.id).boards[0].cells.map(cell => cell.text).join(""));
  assert.equal(new Set(boards).size, 1);
  assert.deepEqual([0, 1, 2].map(shape => game.card.filter(value => value === shape).length), [4, 3, 2]);
  for (const row of game.players) assert.deepEqual(row.coins.map(coin => coin.value), [1, 1, 1, 2, 2, 2, 3, 3, 5, 10]);
  assert.equal(game.limit, 7);
  assert.equal(game.dueAt, 15 * minute);
  for (const row of game.players) play(auction, game, row.id, "tag", { shape: 0 }, 9000);
  assert.equal(game.phase, "auction");
  assert.equal(game.dueAt, 9000 + 20 * minute);
});

test("auction bingo gives the top bidder one shape per name tag, splits ties evenly and keeps every coin that was bid", () => {
  const game = open(auction, 5);
  bidAll(game, {
    shapes: { s0: 0, s1: 0, s2: 0, s3: 0, s4: 0 },
    coins: { s0: [8], s1: [3, 6], s2: [0], s3: [0], s4: [0, 3] },
  });
  assert.deepEqual(game.players.map(row => row.stock[0]), [2, 2, 0, 0, 0]);
  assert.deepEqual(game.players.map(row => row.coins.length), [9, 8, 9, 9, 8]);
  assert.equal(game.phase, "announce");
  auction.advance(game, 5 + minute);
  assert.equal(game.round, 2);
  bidAll(game, { shapes: { s0: 1, s1: 1, s2: 1, s3: 2, s4: 2 }, coins: { s0: [9], s1: [0], s2: [1], s3: [8], s4: [1] } }, 70000);
  assert.deepEqual(game.players.map(row => row.stock), [[2, 3, 0], [2, 0, 0], [0, 0, 0], [0, 0, 2], [0, 0, 0]]);
});

test("auction bingo posts prices only, hides the highest one and never tells anyone what they won", () => {
  const game = open(auction, 4);
  bidAll(game, { shapes: { s0: 0, s1: 0, s2: 1, s3: 2 }, coins: { s0: [8, 0], s1: [3], s2: [6], s3: [0] } });
  for (const id of ["s0", "s1", "ghost"]) {
    const view = auction.view(game, id, 5);
    const posted = find(view, "경매 공시").cells;
    assert.match(posted[1].detail, /낙찰가 비공개/);
    assert.match(posted[2].detail, /낙찰가 3원/);
    assert.match(posted[3].detail, /낙찰가 1원/);
    assert.equal(posted[0].detail, id === "s0" ? "내 입찰 ● 6원" : id === "s1" ? "내 입찰 ● 2원" : null);
    assert.equal(JSON.stringify(view).includes("채움"), false);
    assert.ok(find(view, "참가석").cells.every(cell => !/[●▲✦]\d/.test(cell.detail)));
  }
  auction.advance(game, 5 + minute);
  bidAll(game, { shapes: { s0: 0, s1: 1, s2: 2, s3: 2 }, coins: { s0: [3], s1: [4], s2: [0], s3: [1] } }, 70000);
  const second = find(auction.view(game, "s3", 70000), "경매 공시").cells.slice(4);
  assert.match(second[1].detail, /낙찰가 비공개/);
  assert.match(second[2].detail, /낙찰가 비공개/);
  assert.match(second[3].detail, /낙찰가 1원/);
});

test("auction bingo makes a player who cannot bid one coin the automatic last place while the others play on", () => {
  const game = open(auction, 3);
  seat(game, "s2").coins = [];
  for (const id of ["s0", "s1", "s2"]) play(auction, game, id, "tag", { shape: 1 });
  assert.equal(seat(game, "s2").dropped, 1);
  refuse(auction, game, "s2", "bid");
  play(auction, game, "s0", "load", { coin: 3 });
  play(auction, game, "s0", "bid");
  play(auction, game, "s1", "load", { coin: 0 });
  play(auction, game, "s1", "bid");
  assert.equal(seat(game, "s0").stock[1], 3);
  assert.match(auction.view(game, "s2", 5).help, /최하위/);
  let now = 5;
  for (let round = 2; round <= 7; round += 1) {
    now += minute;
    auction.advance(game, now);
    assert.equal(game.phase, "tag");
    refuse(auction, game, "s2", "tag", { shape: 0 }, now);
    bidAll(game, { shapes: { s0: 0, s1: 2 }, coins: { s0: [[0, 1, 2, 4, 5, 6][round - 2]], s1: [round] } }, now);
  }
  assert.equal(game.phase, "finished");
  assert.equal(game.result.ranking.at(-1), "s2");
  assert.equal(game.result.scores.s2, 0);
  checkResult(game, 3);
});

test("auction bingo turns a piece into a 1-coin only through the pieces hook", () => {
  const plain = open(auction, 2);
  for (const id of ["s0", "s1"]) play(auction, plain, id, "tag", { shape: 0 });
  refuse(auction, plain, "s0", "redeem");
  assert.equal(auction.view(plain, "s0", 5).groups[0].controls.some(control => control.action.type === "redeem"), false);

  const bank = ledger({ s0: 2, s1: 0 });
  const game = open(auction, 2, { pieces: bank.hook });
  seat(game, "s0").coins = [];
  for (const id of ["s0", "s1"]) play(auction, game, id, "tag", { shape: 0 });
  assert.equal(seat(game, "s0").dropped, 0);
  const controls = auction.view(game, "s0", 5).groups[0].controls;
  assert.equal(controls.find(control => control.action.type === "bid").disabled, true);
  play(auction, game, "s0", "redeem");
  play(auction, game, "s0", "redeem");
  refuse(auction, game, "s0", "redeem");
  refuse(auction, game, "s1", "redeem");
  assert.deepEqual(bank.spent, ["s0", "s0"]);
  assert.deepEqual(seat(game, "s0").coins.map(coin => coin.value), [1, 1]);
  const purse = find(auction.view(game, "s0", 5), "내 동전 주머니").cells;
  play(auction, game, "s0", "load", { coin: purse[0].drag.coin });
  play(auction, game, "s0", "bid");
  assert.equal(seat(game, "s0").coins.length, 1);
  assert.equal(seat(game, "s0").bid, 1);

  const saver = ledger({ s0: 1 });
  const other = open(auction, 3, { pieces: saver.hook });
  seat(other, "s0").coins = [];
  for (const id of ["s0", "s1", "s2"]) play(auction, other, id, "tag", { shape: 2 });
  refuse(auction, other, "s1", "pass");
  assert.equal(auction.view(other, "s1", 5).groups[0].controls.some(control => control.action.type === "pass"), false);
  const giveUp = auction.view(other, "s0", 5).groups[0].controls.find(control => control.action.type === "pass");
  assert.equal(auction.act(other, "s0", giveUp.action, 5), true);
  assert.equal(seat(other, "s0").dropped, 1);
  assert.deepEqual(saver.spent, []);
});

test("auction bingo ranks by bingo lines, then filled cells, then coins left and pays 4 pieces for a full board", () => {
  const game = open(auction, 6);
  game.card = [0, 0, 0, 0, 1, 1, 1, 2, 2];
  game.round = 7;
  const rig = { s0: [[3, 3, 2], [2, 2]], s1: [[4, 1, 0], [1, 1]], s2: [[4, 1, 0], [1, 5]], s3: [[4, 1, 1], [1]], s4: [[4, 0, 2], [1, 10]], s5: [[4, 0, 2], [1, 10]] };
  for (const [id, [stock, coins]] of Object.entries(rig)) Object.assign(seat(game, id), { stock, coins: coins.map((value, index) => ({ value, id: index })) });
  for (const row of game.players) play(auction, game, row.id, "tag", { shape: 0 });
  for (const row of game.players) {
    play(auction, game, row.id, "load", { coin: 0 });
    play(auction, game, row.id, "bid");
  }
  assert.equal(game.phase, "finished");
  assert.deepEqual(seat(game, "s0").stock, [9, 3, 2]);
  assert.deepEqual(game.result.ranking, ["s0", "s3", "s2", "s1", "s4", "s5"]);
  assert.deepEqual(game.result.pieces, { s0: 4 });
  assert.deepEqual(game.players.map(row => [row.final.lines, row.final.cells]), [[8, 9], [2, 5], [2, 5], [2, 6], [1, 6], [1, 6]]);
  assert.equal(game.result.scores.s4, game.result.scores.s5);
  assert.ok(game.result.scores.s2 > game.result.scores.s1);
  checkResult(game, 6);
  const board = auction.view(game, "s0", 5).boards[0];
  assert.ok(board.cells.every(cell => cell.detail.includes("채움")));
  assert.match(find(auction.view(game, "ghost", 5), "참가석").cells[3].detail, /2위 · ●4 ▲1 ✦1 · 2줄 · 6칸/);
});

test("auction bingo closes a phase as soon as everyone acted and plays the smallest coin for a player who ran out of time", () => {
  const game = open(auction, 2);
  auction.advance(game, 15 * minute - 1);
  assert.equal(game.phase, "tag");
  auction.advance(game, 15 * minute);
  assert.equal(game.phase, "auction");
  assert.equal(game.dueAt, 35 * minute);
  play(auction, game, "s0", "load", { coin: 9 }, 16 * minute);
  auction.advance(game, 35 * minute);
  assert.equal(game.phase, "announce");
  assert.deepEqual(game.players.map(row => row.bids[0].bid), [10, 1]);
  assert.ok(game.players.every(row => !row.dropped));
});

test("auction bingo keeps going when someone leaves, ranks the leaver last and survives a spectator in every phase", () => {
  const game = open(auction, 3);
  refuse(auction, game, "ghost", "tag", { shape: 0 });
  play(auction, game, "s0", "tag", { shape: 0 });
  play(auction, game, "s1", "tag", { shape: 1 });
  auction.leave(game, "s2", 6);
  assert.equal(game.phase, "auction");
  let now = 6;
  for (let step = 0; step < 400 && !game.result; step += 1) {
    now += 5 * minute;
    auction.advance(game, now);
    const view = auction.view(game, "ghost", now);
    assert.equal(view.groups.length, 0);
    assert.equal(find(view, "내 동전 주머니"), undefined);
  }
  assert.equal(game.round, 7);
  assert.equal(game.result.ranking.at(-1), "s2");
  checkResult(game, 3);

  const duel = open(auction, 2);
  auction.leave(duel, "s0", 3);
  assert.deepEqual(duel.result.ranking, ["s1", "s0"]);
  assert.equal(duel.phase, "finished");
});

test("auction bingo can be played from start to finish using only what the view offers", () => {
  const bank = ledger({ s0: 1, s1: 1 });
  const game = open(auction, 2, { pieces: bank.hook });
  let now = 0;
  for (let step = 0; step < 200 && !game.result; step += 1) {
    now += 9000;
    auction.advance(game, now);
    for (const id of ["s0", "s1"]) {
      const view = auction.view(game, id, now);
      if (view.phase === "tag" && view.groups.length) {
        assert.equal(view.groups[0].controls.length, 3);
        play(auction, game, id, "tag", { shape: view.groups[0].controls[step % 3].action.shape }, now);
      } else if (view.phase === "auction" && view.groups.length) {
        const redeem = view.groups[0].controls.find(control => control.action.type === "redeem");
        if (redeem) assert.equal(auction.act(game, id, redeem.action, now), true);
        const purse = find(auction.view(game, id, now), "내 동전 주머니").cells;
        const tray = find(view, "잠그기 전").cells;
        assert.equal(auction.act(game, id, { ...purse[0].drag, ...tray[0].drop }, now), true);
        const lock = auction.view(game, id, now).groups[0].controls.find(control => control.action.type === "bid");
        assert.equal(lock.disabled, false);
        assert.equal(auction.act(game, id, lock.action, now), true);
      }
    }
  }
  assert.equal(game.phase, "finished");
  assert.deepEqual(bank.spent.sort(), ["s0", "s1"]);
  assert.deepEqual(game.players.map(row => row.coins.length), [4, 4]);
  checkResult(game, 2);
});

test("auction bingo bots finish seven rounds at 2 and 8 seats without ever failing to bid", () => {
  for (const count of [2, 8]) {
    for (const seed of [11, 2027, 990001]) {
      const phases = new Set();
      const game = botRun(auction, count, seed, (match, now) => {
        phases.add(match.phase);
        auction.view(match, "s0", now);
        auction.view(match, "ghost", now);
      });
      assert.equal(game.round, 7);
      assert.equal(game.record.length, 7);
      assert.ok(game.players.every(row => !row.dropped && row.bids.length === 7 && row.bids.every(entry => entry.bid >= 1)));
      assert.ok(["tag", "auction", "announce", "finished"].every(phase => phases.has(phase)));
    }
  }
});

// ───────────────────────── HIT, STAY ─────────────────────────

function rigHand(game, hands, bound) {
  for (const [index, row] of game.order.entries()) row.hand = [...hands[index]];
  game.bound = bound;
  for (const row of game.order) play(hit, game, row.id, "reveal", { index: 0 });
}

function flatBets(game, skip = []) {
  const [first, ...rest] = alive(game);
  play(hit, game, first.id, "raise", { amount: 1 });
  for (const row of rest) play(hit, game, row.id, skip.includes(row.id) ? "fold" : "call");
}

const alive = game => game.order.filter(row => !row.folded);

function stayAll(game, extras = {}) {
  for (const row of alive(game)) row.extra = [...(extras[row.id] ?? [])];
  for (const row of alive(game)) play(hit, game, row.id, "stay");
}

test("HIT, STAY uses the 35-card deck, 30 chips plus one chip per piece and a limit die from 5 to 12", () => {
  const game = open(hit, 5);
  const cards = [...game.deck, ...game.players.flatMap(row => row.hand)];
  assert.equal(cards.length, 35);
  assert.deepEqual([-1, 1, 2, 3, 4, 5, 6, 7].map(value => cards.filter(card => card === value).length), [7, 7, 6, 5, 4, 3, 2, 1]);
  assert.ok(game.players.every(row => row.balance === 29 && row.hand.length === 3));
  assert.equal(game.pot, 5);
  const limits = new Set();
  for (let seed = 1; seed <= 300; seed += 1) limits.add(open(hit, 2, { seed }).bound);
  assert.deepEqual([...limits].sort((a, b) => a - b), [5, 6, 7, 8, 9, 10, 11, 12]);

  const bank = ledger({ s0: 8, s1: 0, s2: 5 });
  const rich = open(hit, 3, { pieces: bank.hook });
  assert.deepEqual(rich.players.map(row => row.balance), [37, 29, 34]);
  assert.deepEqual(bank.held, { s0: 0, s1: 0, s2: 0 });
  assert.equal(bank.spent.length, 13);
});

test("HIT, STAY passes the first turn to the next surviving seat and raises the base bet after every 10 rounds", () => {
  const game = open(hit, 4);
  const ids = game.players.map(row => row.id);
  const start = ids.indexOf(game.dealer);
  assert.equal(game.order[0].id, game.dealer);
  assert.deepEqual(game.order.map(row => row.id), [...ids.slice(start), ...ids.slice(0, start)]);
  let now = 0;
  const firsts = [game.dealer];
  const stakes = [game.stake];
  for (let round = 2; round <= 22; round += 1) {
    for (const row of game.order) play(hit, game, row.id, "reveal", { index: 0 }, now);
    for (const row of game.order.slice(0, -1)) play(hit, game, row.id, "fold", {}, now);
    assert.equal(game.phase, "settle");
    for (const row of game.players) if (row.balance) row.balance = 40;
    if (round === 4) seat(game, ids[(start + 3) % 4]).balance = 0;
    now += 8000;
    hit.advance(game, now);
    assert.equal(game.round, round);
    firsts.push(game.order[0].id);
    stakes.push(game.stake);
  }
  const turn = offset => ids[(start + offset) % 4];
  assert.deepEqual(firsts.slice(0, 7), [turn(0), turn(1), turn(2), turn(0), turn(1), turn(2), turn(0)]);
  assert.deepEqual(stakes, [...Array(10).fill(1), ...Array(10).fill(2), 3, 3]);
  assert.equal(game.pot, 9);
  assert.match(find(hit.view(game, "ghost", now), "테이블").label, /기본 베팅 3칩/);
});

test("HIT, STAY has no check: the opener bets at least one chip or folds, and the last player left takes the pot unseen", () => {
  const game = open(hit, 3);
  const [a, b, c] = game.order;
  play(hit, game, a.id, "reveal", { index: 1 });
  for (const id of [b.id, "ghost"]) {
    const waiting = find(hit.view(game, id, 5), "테이블").cells.find(cell => cell.text.startsWith(a.name));
    assert.ok(waiting.detail.startsWith("▧ ▧ ▧"));
    assert.match(waiting.detail, /선택 완료/);
  }
  a.up = null;
  rigHand(game, [[4, 2, 1], [3, 3, -1], [5, 5, 5]], 8);
  refuse(hit, game, b.id, "raise", { amount: 1 });
  refuse(hit, game, a.id, "call");
  refuse(hit, game, a.id, "raise", { amount: 0 });
  const desk = hit.view(game, a.id, 5);
  assert.deepEqual(desk.groups[0].controls.map(control => control.action), [{ type: "raise", amount: 1 }, { type: "raise", amount: 29 }, { type: "fold" }]);
  assert.deepEqual([desk.entry.min, desk.entry.max, desk.entry.action.type, desk.entry.field], [1, 29, "raise", "amount"]);
  play(hit, game, a.id, "fold");
  assert.equal(game.active, b.id);
  refuse(hit, game, b.id, "call");
  play(hit, game, b.id, "fold");
  assert.equal(game.phase, "settle");
  assert.deepEqual(game.last.map(row => [row.id, row.award]), [[c.id, 3]]);
  assert.equal(c.balance, 32);
  const table = find(hit.view(game, a.id, 5), "테이블").cells.find(cell => cell.text.startsWith(c.name));
  assert.ok(table.detail.startsWith("5 ▧ ▧"));
});

test("HIT, STAY caps every bet at the shortest stack still in the hand and ends betting once all bets match", () => {
  const game = open(hit, 3);
  const [a, b, c] = game.order;
  b.balance = 10;
  rigHand(game, [[4, 2, 1], [3, 3, -1], [5, 1, 1]], 8);
  assert.equal(hit.view(game, a.id, 5).entry.max, 10);
  refuse(hit, game, a.id, "raise", { amount: 11 });
  play(hit, game, a.id, "raise", { amount: 5 });
  play(hit, game, b.id, "fold");
  assert.equal(hit.view(game, c.id, 5).entry.max, 29);
  assert.equal(hit.view(game, c.id, 5).groups[0].controls[0].label, "5칩 콜");
  refuse(hit, game, c.id, "raise", { amount: 30 });
  refuse(hit, game, c.id, "raise", { amount: 5 });
  play(hit, game, c.id, "raise", { amount: 12 });
  assert.equal(game.phase, "bid-before");
  assert.equal(game.active, a.id);
  play(hit, game, a.id, "call");
  assert.equal(game.phase, "draw");
  assert.deepEqual([a.balance, c.balance, game.pot], [17, 17, 27]);
});

test("HIT, STAY accepts the betting lines that were played on the show", () => {
  // Five players, uneven stacks: two short stacks fold, then the bet climbs to the 44 chips of the shorter remaining stack.
  const first = open(hit, 5);
  for (const [index, chips] of [44, 39, 43, 43, 47].entries()) first.order[index].balance = chips;
  rigHand(first, [[-1, 3, 1], [7, 1, 2], [1, 4, -1], [4, 2, -1], [5, 4, -1]], 8);
  const [v, w, x, y, z] = first.order;
  play(hit, first, v.id, "raise", { amount: 3 });
  play(hit, first, w.id, "fold");
  play(hit, first, x.id, "fold");
  play(hit, first, y.id, "call");
  play(hit, first, z.id, "raise", { amount: 10 });
  play(hit, first, v.id, "raise", { amount: 40 });
  play(hit, first, y.id, "fold");
  refuse(hit, first, z.id, "raise", { amount: 45 });
  play(hit, first, z.id, "raise", { amount: 44 });
  play(hit, first, v.id, "call");
  assert.equal(first.pot, 96);
  assert.equal(first.phase, "draw");
  stayAll(first, { [v.id]: [6, 2, 3, 5] });
  assert.equal(first.phase, "settle");
  assert.deepEqual(first.order.map(row => row.balance), [0, 39, 43, 40, 99]);

  // Four players: the 16-chip stack folds, so a later all-in of 29 is legal and gets called.
  const tenth = open(hit, 4);
  for (const [index, chips] of [35, 60, 16, 106].entries()) tenth.order[index].balance = chips;
  rigHand(tenth, [[3, 1, 2], [-1, 6, 5], [1, 1, 1], [4, 5, 5]], 12);
  const [h, j, k, l] = tenth.order;
  play(hit, tenth, h.id, "raise", { amount: 1 });
  play(hit, tenth, j.id, "call");
  play(hit, tenth, k.id, "fold");
  play(hit, tenth, l.id, "raise", { amount: 6 });
  play(hit, tenth, h.id, "call");
  play(hit, tenth, j.id, "call");
  assert.equal(tenth.pot, 22);
  stayAll(tenth, { [h.id]: [2, 2], [j.id]: [2] });
  assert.equal(tenth.phase, "bid-after");
  assert.equal(hit.view(tenth, h.id, 5).entry.max, 29);
  play(hit, tenth, h.id, "raise", { amount: 29 });
  play(hit, tenth, j.id, "call");
  play(hit, tenth, l.id, "fold");
  assert.equal(tenth.phase, "settle");
  assert.deepEqual(tenth.order.map(row => row.balance), [0, 105, 16, 100]);

  // Two players finish level on sum and card count and share the pot.
  const fifth = open(hit, 4);
  for (const [index, chips] of [111, 32, 30, 44].entries()) fifth.order[index].balance = chips;
  rigHand(fifth, [[2, -1, -1], [-1, 5, 1], [1, 2, -1], [3, 1, -1]], 9);
  flatBets(fifth);
  stayAll(fifth, Object.fromEntries(fifth.order.map((row, index) => [row.id, [[4, 5, 6, 1], [2, 6], [6], [5]][index]])));
  const [m, n, o, q] = fifth.order;
  play(hit, fifth, m.id, "fold");
  play(hit, fifth, n.id, "fold");
  play(hit, fifth, o.id, "raise", { amount: 1 });
  play(hit, fifth, q.id, "raise", { amount: 10 });
  play(hit, fifth, o.id, "call");
  assert.equal(fifth.last.length, 2);
  assert.equal(fifth.pot, 0);
  assert.deepEqual(fifth.last.map(row => row.award), [14, 14]);
  assert.deepEqual(fifth.order.map(row => row.balance), [110, 31, 33, 47]);
});

test("HIT, STAY deals public extra cards in turn until everyone stays or the deck runs out", () => {
  const game = open(hit, 3);
  const [a, b, c] = game.order;
  rigHand(game, [[1, 1, 1], [2, 1, -1], [5, 5, 5]], 9);
  flatBets(game, [c.id]);
  assert.equal(game.phase, "draw");
  game.deck = [7, -1, 2, 3];
  assert.equal(game.active, a.id);
  refuse(hit, game, b.id, "hit");
  play(hit, game, a.id, "hit");
  assert.deepEqual(a.extra, [3]);
  assert.ok(find(hit.view(game, "ghost", 5), "테이블").cells.find(cell => cell.text.startsWith(a.name)).detail.startsWith("1 ▧ ▧ 3"));
  assert.equal(game.active, b.id);
  play(hit, game, b.id, "stay");
  assert.equal(game.active, a.id);
  play(hit, game, a.id, "hit");
  assert.equal(game.active, a.id);
  play(hit, game, a.id, "stay");
  assert.equal(game.phase, "bid-after");
  assert.equal(game.active, a.id);

  const dry = open(hit, 2);
  rigHand(dry, [[1, 1, 1], [2, 1, -1]], 12);
  flatBets(dry);
  dry.deck = [4];
  play(hit, dry, dry.order[0].id, "hit");
  assert.equal(dry.phase, "bid-after");
});

test("HIT, STAY skips the second betting round after an all-in and settles the showdown by the broadcast order", () => {
  const allIn = open(hit, 2);
  const [x, y] = allIn.order;
  rigHand(allIn, [[4, 3, 1], [4, 4, 4]], 8);
  play(hit, allIn, x.id, "raise", { amount: 29 });
  play(hit, allIn, y.id, "call");
  stayAll(allIn);
  assert.equal(allIn.phase, "settle");
  assert.deepEqual(allIn.last.map(row => [row.id, row.award]), [[x.id, 60]]);
  assert.equal(y.eliminated, 1);
  assert.match(find(hit.view(allIn, "ghost", 5), "테이블").cells.find(cell => cell.text.startsWith(y.name)).detail, /4 4 4 · 합 12/);

  const showdown = (hands, bound, extras, fold = []) => {
    const game = open(hit, hands.length);
    rigHand(game, hands, bound);
    flatBets(game);
    stayAll(game, Object.fromEntries(game.order.map((row, index) => [row.id, extras[index] ?? []])));
    flatBets(game, fold.map(index => game.order[index].id));
    assert.equal(game.phase, "settle");
    return game.order.map(row => game.last.find(entry => entry.id === row.id)?.award ?? 0);
  };
  assert.deepEqual(showdown([[5, 2, 1], [3, 3, 1], [7, 1, 1]], 8, []), [9, 0, 0]);
  assert.deepEqual(showdown([[5, 2, 1], [4, 4, 1], [3, 3, 1]], 8, []), [9, 0, 0]);
  assert.deepEqual(showdown([[5, 2, 1], [3, 3, -1], [7, 6, 6]], 8, [[], [1, 2]]), [0, 9, 0]);
  assert.deepEqual(showdown([[7, 6, 6], [5, 2, 1], [3, 3, 2]], 8, []), [0, 5, 4]);
  assert.deepEqual(showdown([[7, 6, 5], [7, 6, 6], [6, 6, 5]], 8, []), [3, 3, 3]);
  // Two chips are left over from a three-way tie: one each to the first two tied players, in order from the first player.
  assert.deepEqual(showdown([[5, 2, 1], [4, 3, 1], [3, 3, 2], [1, 1, 1]], 8, [], [3]), [4, 4, 3, 0]);
});

test("HIT, STAY removes players at zero chips, plays to one survivor and ranks by elimination order", () => {
  const game = open(hit, 3);
  const [x, y, z] = game.order;
  rigHand(game, [[5, 2, 1], [3, 3, 1], [1, 1, 1]], 8);
  play(hit, game, x.id, "raise", { amount: 29 });
  play(hit, game, y.id, "call");
  play(hit, game, z.id, "fold");
  stayAll(game);
  assert.equal(game.phase, "settle");
  assert.deepEqual([x.balance, y.balance, z.balance], [61, 0, 29]);
  hit.advance(game, 9000);
  assert.equal(game.round, 2);
  assert.deepEqual(game.order.map(row => row.id).sort(), [x.id, z.id].sort());
  assert.equal(y.hand.length, 0);
  refuse(hit, game, y.id, "reveal", { index: 0 }, 9000);
  assert.match(find(hit.view(game, y.id, 9000), "테이블").cells.find(cell => cell.text.startsWith(y.name)).detail, /탈락/);
  const [first, second] = game.order;
  rigHand(game, first === x ? [[5, 2, 1], [3, 3, 1]] : [[3, 3, 1], [5, 2, 1]], 8);
  play(hit, game, first.id, "raise", { amount: 28 }, 9000);
  play(hit, game, second.id, "call", {}, 9000);
  stayAll(game);
  assert.equal(z.balance, 0);
  hit.advance(game, 30000);
  assert.equal(game.phase, "finished");
  assert.deepEqual(game.result.ranking, [x.id, z.id, y.id]);
  assert.deepEqual([x.id, z.id, y.id].map(id => game.result.scores[id]), [1, .5, 0]);
  assert.match(find(hit.view(game, "ghost", 30000), "테이블").cells.find(cell => cell.text.startsWith(x.name)).detail, /1위/);

  const double = open(hit, 3);
  const [p, q, r] = double.order;
  rigHand(double, [[5, 2, 1], [3, 3, 1], [1, 1, 1]], 8);
  play(hit, double, p.id, "raise", { amount: 29 });
  play(hit, double, q.id, "call");
  play(hit, double, r.id, "call");
  stayAll(double);
  hit.advance(double, 9000);
  assert.equal(double.phase, "finished");
  assert.equal(double.result.ranking[0], p.id);
  assert.deepEqual(double.result.ranking.slice(1), double.players.filter(row => row !== p).map(row => row.id));
  assert.equal(double.result.scores[q.id], double.result.scores[r.id]);
});

test("HIT, STAY acts for a player who runs out of time without paying to follow a bet", () => {
  const game = open(hit, 2);
  hit.advance(game, 40000);
  assert.equal(game.phase, "bid-before");
  assert.ok(game.order.every(row => row.up !== null));
  hit.advance(game, 80000);
  assert.equal(game.wager, 1);
  hit.advance(game, 120000);
  assert.equal(game.phase, "settle");
  assert.deepEqual(game.order.map(row => row.balance), [31, 29]);

  const draw = open(hit, 2);
  rigHand(draw, [[1, 1, 1], [1, 1, -1]], 12);
  flatBets(draw);
  hit.advance(draw, 5 + 40000);
  hit.advance(draw, 5 + 80000);
  assert.equal(draw.phase, "bid-after");
  assert.ok(draw.order.every(row => row.stayed && !row.extra.length));
});

test("HIT, STAY ranks a leaver last, keeps the hand moving and hides private cards from spectators", () => {
  const game = open(hit, 3);
  const [a, b, c] = game.order;
  refuse(hit, game, "ghost", "reveal", { index: 0 });
  rigHand(game, [[5, 2, 1], [3, 3, 1], [1, 1, 1]], 8);
  play(hit, game, a.id, "raise", { amount: 3 });
  hit.leave(game, b.id, 6);
  assert.equal(game.active, c.id);
  assert.equal(b.balance, 0);
  play(hit, game, c.id, "call");
  assert.equal(game.phase, "draw");
  const watch = hit.view(game, "ghost", 6);
  assert.equal(find(watch, "내 카드"), undefined);
  assert.equal(watch.groups.length, 0);
  assert.equal(watch.entry, undefined);
  assert.ok(find(watch, "테이블").cells.every(cell => !cell.detail.includes("합 ")));
  hit.leave(game, c.id, 7);
  assert.equal(game.phase, "finished");
  assert.deepEqual(game.result.ranking, [a.id, c.id, b.id]);
  assert.equal(a.balance, 29 - 3 + 9);
  checkResult(game, 3);
});

test("HIT, STAY can be played using only what the view offers", () => {
  const game = open(hit, 2);
  let now = 0;
  const used = new Set();
  for (let step = 0; step < 4000 && !game.result; step += 1) {
    now += 500;
    hit.advance(game, now);
    for (const id of ["s0", "s1"]) {
      const view = hit.view(game, id, now);
      const target = find(view, "딜러 앞 공개 자리");
      if (target) {
        const card = find(view, "내 카드").cells[step % 3];
        assert.equal(hit.act(game, id, { ...card.drag, ...target.cells[0].drop }, now), true);
        used.add("reveal");
      } else if (view.groups.length) {
        const options = view.groups[0].controls;
        const pick = view.phase === "draw" ? options[step % 5 ? 1 : 0] : view.entry && step % 4 === 0 ? null : options[step % 7 === 3 ? options.length - 1 : 0];
        const action = pick ? pick.action : { ...view.entry.action, [view.entry.field]: view.entry.max };
        assert.equal(hit.act(game, id, action, now), true, JSON.stringify(action));
        used.add(action.type);
      }
    }
  }
  assert.equal(game.phase, "finished");
  assert.deepEqual([...used].sort(), ["call", "fold", "hit", "raise", "reveal", "stay"]);
  checkResult(game, 2);
});

test("HIT, STAY bots play every phase to a single survivor at 2 and 5 seats", () => {
  for (const count of [2, 5]) {
    for (const seed of [7, 4099, 771177]) {
      const phases = new Set();
      const game = botRun(hit, count, seed, (match, now) => {
        phases.add(match.phase);
        hit.view(match, "s0", now);
        assert.equal(find(hit.view(match, "ghost", now), "내 카드"), undefined);
        assert.ok(match.players.every(row => row.balance >= 0));
        assert.equal(match.pot + match.players.reduce((total, row) => total + row.balance, 0), 30 * count);
      });
      assert.equal(game.players.filter(row => row.balance > 0).length, 1);
      assert.equal(game.result.ranking[0], game.players.find(row => row.balance > 0).id);
      const out = game.result.ranking.slice(1).map(id => seat(game, id).eliminated);
      assert.deepEqual(out, [...out].sort((a, b) => b - a));
      assert.ok(["reveal-card", "bid-before", "draw", "bid-after", "settle", "finished"].every(phase => phases.has(phase)));
    }
  }
});

test("HIT, STAY sends a gauge of the limit, my sum, the pot and the deck after the table", () => {
  const game = open(hit, 3);
  const [a, b, c] = game.order;
  rigHand(game, [[4, 2, 1], [3, 3, -1], [5, 5, 5]], 8);
  const mine = hit.view(game, a.id, 5);
  assert.equal(mine.layout, "hit");
  const labels = mine.boards.map(row => row.label);
  const gauge = find(mine, "이번 패");
  assert.equal(labels.indexOf(gauge.label), labels.findIndex(label => label.startsWith("테이블")) + 1);
  assert.deepEqual([gauge.style, gauge.keep], ["hit-gauge", true]);
  assert.equal(find(mine, "테이블").style, "hit-table");
  // Rivals' open cards, folds, stays and bets and my own cards are what a bet or a hit rests on: never put away either.
  assert.equal(find(mine, "테이블").keep, true);
  assert.equal(mine.boards.find(row => row.label.startsWith("내 카드")).keep, true);
  assert.deepEqual(gauge.cells.map(row => row.role), ["limit", "sum", "pot", "deck"]);
  assert.deepEqual(gauge.cells.map(row => [row.text, row.detail]), [["8", "제한"], ["7", "1 남음"], ["3칩", "기본 1칩 · 11번째 패부터 2칩"],
    [String(game.deck.length), "장 남음"]]);
  assert.deepEqual(gauge.cells.slice(0, 2).map(row => row.tone), ["gold", "under"]);
  assert.ok(gauge.cells.every(row => typeof row.text === "string" && typeof row.detail === "string" && row.tone));
  const sum = id => find(hit.view(game, id, 5), "이번 패").cells.find(row => row.role === "sum");
  assert.deepEqual([sum(b.id).text, sum(b.id).detail, sum(b.id).tone], ["5", "3 남음", "under"]);
  assert.deepEqual([sum(c.id).text, sum(c.id).detail, sum(c.id).tone], ["15", "7 넘음", "over"]);
  a.extra = [1];
  assert.deepEqual([sum(a.id).text, sum(a.id).detail, sum(a.id).tone], ["8", "딱 맞음", "exact"]);
  a.extra = [];
  b.hand = [-1, -1, -1];
  assert.deepEqual([sum(b.id).text, sum(b.id).detail], ["−3", "11 남음"]);
  assert.equal(sum("ghost"), undefined);
  assert.deepEqual(find(hit.view(game, "ghost", 5), "이번 패").cells.map(row => row.role), ["limit", "pot", "deck"]);
  game.round = 14;
  game.stake = 2;
  assert.equal(find(hit.view(game, "ghost", 5), "이번 패").cells.find(row => row.role === "pot").detail, "기본 2칩 · 21번째 패부터 3칩");
});

test("HIT, STAY seat cards and seat facts show no more than the seat text", () => {
  const glyphs = row => row.cards.map(card => card.face ?? "▧").join(" ");
  const check = (game, viewer) => {
    const view = hit.view(game, viewer, 5);
    const table = find(view, "테이블");
    assert.equal(table.cells.length, game.players.length);
    for (const [index, row] of table.cells.entries()) {
      const player = game.players[index];
      assert.equal(typeof row.detail, "string");
      assert.ok(Array.isArray(row.cards));
      if (player.left || (player.eliminated && player.eliminated < game.round)) assert.deepEqual(row.cards, []);
      else assert.ok(row.detail.startsWith(glyphs(row)), row.detail + " / " + glyphs(row));
      assert.ok(row.cards.every(card => card.face === null || typeof card.face === "string"));
      assert.deepEqual(row.cards.map(card => card.drawn), row.cards.map((_, at) => at >= 3));
      assert.equal(row.seat.name, player.name);
      assert.equal(row.seat.chips, player.balance);
      assert.equal(row.seat.me, player.id === viewer);
      assert.equal("sum" in row.seat, row.detail.includes("합 "));
      if ("sum" in row.seat) assert.match(row.detail, new RegExp("합 " + row.seat.sum + "( |$)"));
      assert.equal(row.seat.dealer, / · 선( · |$)/.test(row.detail));
      assert.equal("place" in row.seat, view.phase === "finished");
      if (row.seat.bet) assert.match(row.detail, new RegExp("건 칩 " + row.seat.bet));
      assert.ok(["choosing", "chosen", "stayed", "folded", "out", "left", ""].includes(row.seat.state));
      const word = { choosing: "고르는 중", chosen: "선택 완료", stayed: "스테이", folded: "폴드", out: "탈락", left: "퇴장" }[row.seat.state];
      if (word) assert.ok(row.detail.endsWith(word), row.detail);
      assert.equal(row.seat.turn, row.detail.endsWith("진행 중"));
    }
  };
  const game = open(hit, 3);
  const [a, b] = game.order;
  play(hit, game, a.id, "reveal", { index: 1 });
  for (const id of [a.id, b.id, "ghost"]) check(game, id);
  const sealed = id => find(hit.view(game, id, 5), "테이블").cells[game.players.indexOf(a)].cards;
  assert.deepEqual(sealed(b.id).map(card => card.face), [null, null, null]);
  assert.deepEqual(sealed("ghost").map(card => card.face), [null, null, null]);
  assert.deepEqual(sealed(a.id).map(card => card.face), [null, String(a.hand[1]).replace("-1", "−1"), null]);
  assert.equal(find(hit.view(game, b.id, 5), "테이블").cells[game.players.indexOf(a)].seat.state, "chosen");

  // Two bot tables per size, because one table can end in its first hand without a fold.
  for (const count of [2, 5]) {
    const states = new Set();
    for (const seed of [4099, 4100]) {
      let now = 0;
      const run = hit.create({ players: seats(count, true), seed, difficulty: "normal", botDifficulty: "normal", now });
      for (let step = 0; step < 60000 && !run.result; step += 1) {
        now += 1500;
        hit.advance(run, now);
        for (const id of ["s0", "s1", "ghost"]) check(run, id);
        for (const row of find(hit.view(run, "ghost", now), "테이블").cells) states.add(row.seat.state);
      }
      check(run, "s0");
    }
    assert.ok(["choosing", "stayed", "folded", "out"].every(state => states.has(state)), [...states].join());
  }
});

test("HIT, STAY names the winners and awards of a settled hand only while it settles and after the finish", () => {
  const game = open(hit, 3);
  const [a, b, c] = game.order;
  rigHand(game, [[4, 2, 1], [3, 3, -1], [5, 5, 5]], 8);
  assert.equal(game.phase, "bid-before");
  assert.equal(hit.view(game, a.id, 5).outcome, undefined);
  play(hit, game, a.id, "fold");
  play(hit, game, b.id, "fold");
  assert.equal(game.phase, "settle");
  const folded = hit.view(game, "ghost", 5);
  assert.deepEqual(folded.outcome, { contested: false, bound: 8, split: false, winners: [{ seat: game.players.indexOf(c), name: c.name, award: 3 }] });
  assert.ok(folded.boards.find(row => row.label === "공개 진행 기록").cells.some(row => row.text === c.name + " · 팟에서 3칩"));
  const seated = find(folded, "테이블").cells;
  assert.equal(seated[game.players.indexOf(c)].seat.award, 3);
  assert.ok(seated.filter((_, index) => index !== game.players.indexOf(c)).every(row => !("award" in row.seat)));
  hit.advance(game, 9000);
  assert.equal(game.phase, "reveal-card");
  assert.equal(hit.view(game, a.id, 9000).outcome, undefined);
  assert.ok(find(hit.view(game, a.id, 9000), "테이블").cells.every(row => !("award" in row.seat)));

  const tie = open(hit, 3);
  rigHand(tie, [[7, 6, 5], [7, 6, 6], [6, 6, 5]], 8);
  flatBets(tie);
  stayAll(tie);
  flatBets(tie);
  const split = hit.view(tie, tie.order[0].id, 5).outcome;
  assert.equal(split.contested, true);
  assert.equal(split.split, true);
  assert.deepEqual(split.winners.map(row => [tie.players[row.seat].id, row.name, row.award]), tie.last.map(row => [row.id, row.name, row.award]));

  const end = open(hit, 2);
  const [x, y] = end.order;
  rigHand(end, [[4, 3, 1], [4, 4, 4]], 8);
  play(hit, end, x.id, "raise", { amount: 29 });
  play(hit, end, y.id, "call");
  stayAll(end);
  hit.advance(end, 9000);
  assert.equal(end.phase, "finished");
  const final = hit.view(end, "ghost", 9000);
  assert.deepEqual(final.outcome.winners, [{ seat: end.players.indexOf(x), name: x.name, award: 60 }]);
  assert.ok(find(final, "테이블").cells.every(row => !("award" in row.seat)));
  assert.deepEqual(find(final, "테이블").cells.map(row => row.seat.place), end.players.map(row => row.place));
});
