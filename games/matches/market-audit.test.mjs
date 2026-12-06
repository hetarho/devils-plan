import test from "node:test";
import assert from "node:assert/strict";
import { market } from "./economy-market.mjs";
import { gemsMarket } from "./economy-gems.mjs";

const seats = (count, bot = false) => Array.from({ length: count }, (_, index) => ({ id: "p" + index, name: "참가 " + (index + 1), bot }));
const wallet = start => {
  const bank = new Map(Object.entries(start));
  return { bank, available: id => bank.get(id) ?? 0, spend(id) { bank.set(id, (bank.get(id) ?? 0) - 1); } };
};
const open = (rules, count, extra = {}) => rules.create({ players: seats(count), seed: 4242, difficulty: "normal", botDifficulty: "normal", now: 0, ...extra });
const boardOf = (view, start) => view.boards.find(board => board.label.includes(start));
const rule = (kind, values = {}) => ({ kind, parts: [[0, kind]], ...values });
const idle = other => ({ kind: "wave", wave: [0], parts: [[0, "wave"]], other });

function closeRound(game, now = 1) {
  for (const player of game.players) if (!player.ready) assert.equal(market.act(game, player.id, { type: "ready" }, now), true);
}

function botsOnly(rules, count, extra = {}) {
  const game = rules.create({ players: seats(count, true), seed: 97 + count, difficulty: "normal", botDifficulty: "normal", now: 0, ...extra });
  for (let now = 1000; !game.result && now < 40000000; now += 1000) {
    rules.advance(game, now);
    rules.view(game, "p0", now);
    rules.view(game, "watcher", now);
  }
  return game;
}

// A stock tile's counts as the screen shows them: total held, last round's buys and sells.
const counts = cell => [cell.caption, cell.symbol, cell.sold];

test("market opens with seven 10,000 stocks, 100,000 cash, 24 five-minute rounds and one rule of each kind", () => {
  const game = open(market, 3);
  assert.deepEqual(game.quotes, Array(7).fill(10000));
  assert.ok(game.players.every(player => player.balance === 100000 && player.seal));
  assert.equal(game.limit, 24);
  assert.equal(game.dueAt, 300000);
  assert.deepEqual(game.rules.map(row => row.kind).sort(), ["follow", "hold", "range", "secret", "tide", "volume", "wave"]);
  const other = market.create({ players: seats(3), seed: 9, difficulty: "normal", now: 0 });
  assert.notDeepEqual(other.rules.map(row => [row.kind, row.other, row.up]), game.rules.map(row => [row.kind, row.other, row.up]));
  const easy = market.create({ players: seats(3), seed: 4242, difficulty: "easy", now: 0 });
  assert.deepEqual(easy.rules, game.rules);
});

test("market rule sentences open in stages at rounds 5, 10, 15 and 20 and mark the next part", () => {
  const game = open(market, 2);
  const full = game.rules.map(row => row.parts.reduce((text, [, part, glued]) => text + (glued || !text ? "" : " ") + part, ""));
  const shown = () => boardOf(market.view(game, "p0"), "주가 변동 규칙").cells.map(cell => cell.detail);
  const hiddenCount = () => shown().join("").replace(/[^■□]/g, "").length;
  const start = shown();
  start.forEach((text, index) => {
    assert.equal(text.length, full[index].length);
    assert.deepEqual([...text].map(char => char === " "), [...full[index]].map(char => char === " "));
    assert.ok(text.includes("■") && text.includes("□"));
  });
  let last = hiddenCount();
  const next = shown().join("|");
  while (game.round < 20) {
    closeRound(game);
    if ([5, 10, 15, 20].includes(game.round)) {
      assert.ok(hiddenCount() < last, "round " + game.round);
      last = hiddenCount();
    } else assert.equal(hiddenCount(), last);
    if (game.round === 5) {
      // Everything marked ■ at the start is readable from round 5, and nothing else is.
      [...next].forEach((char, index) => {
        const now = shown().join("|")[index];
        if (char === "■") assert.notEqual(now, "■");
        if (char === "□") assert.ok(now === "■" || now === "□");
      });
    }
  }
  assert.deepEqual(shown(), full);
});

test("market prices follow each rule kind, keep the 100 floor and truncate percentages", () => {
  const game = open(market, 2);
  game.rules = [
    rule("hold", { step: 200 }), rule("follow", { other: 0, up: 10, down: 10 }), rule("wave", { wave: [-400, 900] }),
    rule("secret", { other: 2, up: 13, down: 1000 }), rule("volume", { other: 5, up: 1400, down: 700 }),
    rule("range", { lo: 2, hi: 3, up: 1500, down: 1000 }), rule("tide", { up: 20, down: 10 }),
  ];
  // Round 1: five shares of stock 0 are bought, one sold again; stock 4 trades more than stock 5; stock 5 ends with 2 held.
  assert.equal(market.act(game, "p0", { type: "buy", stock: 0, count: 5 }, 1), true);
  assert.equal(market.act(game, "p0", { type: "sell", stock: 0, count: 1 }, 1), true);
  assert.equal(market.act(game, "p1", { type: "buy", stock: 4, count: 3 }, 1), true);
  assert.equal(market.act(game, "p1", { type: "sell", stock: 4, count: 3 }, 1), true);
  assert.equal(market.act(game, "p1", { type: "buy", stock: 5, count: 2 }, 1), true);
  closeRound(game);
  // hold −200×4, follow (stock 0 fell) −10%, wave −400, secret absent −1000, volume 3 > 2 +1400, range 2 in 2..3 +1500, tide waits a round
  assert.deepEqual(game.quotes, [9200, 9000, 9600, 9000, 11400, 11500, 10000]);
  // Round 2: selling the four shares lifts stock 0; a secret is placed on stock 2; three stocks rose and three fell last time.
  assert.equal(market.act(game, "p0", { type: "sell", stock: 0, count: 4 }, 1), true);
  assert.equal(market.act(game, "p0", { type: "seal", stock: 2 }, 1), true);
  closeRound(game);
  // hold +200×4, follow +10%, wave +900, secret on stock 2 +13% (10170), volume 0 > 0 fails −700, range still 2, tide 3 up vs 3 down −10%
  assert.deepEqual(game.quotes, [10000, 9900, 10500, 10170, 10700, 13000, 9000]);
  closeRound(game);
  // secret still covers stock 2 next round: 10170 × 1.13 = 11492.1 → 11492; four stocks rose in round 2 so tide gains 20%
  assert.equal(game.quotes[3], 11492);
  assert.equal(game.quotes[6], 10800);
  game.quotes = [150, 105, 300, 900, 600, 900, 101];
  game.rules[2] = rule("wave", { wave: [-400] });
  market.act(game, "p0", { type: "buy", stock: 0, count: 3 }, 1);
  closeRound(game);
  assert.ok(game.quotes.every(price => price >= 100));
  assert.deepEqual([game.quotes[0], game.quotes[1], game.quotes[2], game.quotes[3]], [100, 100, 100, 100]);
});

test("market publishes gross buy and sell volume, shares held and assets only when the next round opens", () => {
  const game = open(market, 3);
  game.rules = game.rules.map((_, index) => idle(index));
  assert.equal(market.act(game, "p0", { type: "buy", stock: 1, count: 4 }, 1), true);
  assert.equal(market.act(game, "p0", { type: "sell", stock: 1, count: 3 }, 1), true);
  assert.equal(market.act(game, "p0", { type: "buy", stock: 1, count: 11 }, 1), false);
  const during = boardOf(market.view(game, "p1"), "시세판").cells[1];
  assert.equal(during.detail, "10,000원");
  // The tile shows the counts as figures (total held, buys, sells); its accessible name keeps them in words.
  assert.deepEqual(counts(during), ["0", "0", "0"]);
  assert.match(during.ariaLabel, / · 총 0주 · 매수 0주 \/ 매도 0주$/);
  // My holding is a badge on my own tile only: p1 holds none of stock 1, p0 holds the one share it kept.
  assert.equal(during.badge, undefined);
  assert.equal(boardOf(market.view(game, "p0"), "시세판").cells[1].badge, "내 1주");
  closeRound(game);
  const published = boardOf(market.view(game, "p1"), "시세판").cells[1];
  assert.equal(published.detail, "10,000원");
  assert.deepEqual(counts(published), ["1", "4", "3"]);
  assert.match(published.ariaLabel, / · 총 1주 · 매수 4주 \/ 매도 3주$/);
  assert.deepEqual(boardOf(market.view(game, "p1"), "자산 순위").cells.map(cell => cell.detail), ["100,000원", "100,000원", "100,000원"]);
  // Large orders are limited by cash and holdings only.
  game.quotes[2] = 100;
  assert.equal(market.act(game, "p1", { type: "buy", stock: 2, count: 1000 }, 1), true);
  assert.equal(game.players[1].balance, 0);
});

test("market secret hides a stock for the next two rounds, keeps it tradable and hides asset amounts", () => {
  const game = open(market, 3);
  game.rules = game.rules.map((_, index) => idle(index));
  assert.equal(market.act(game, "p0", { type: "buy", stock: 3, count: 2 }, 1), true);
  assert.equal(market.act(game, "p0", { type: "seal", stock: 3 }, 1), true);
  assert.equal(market.act(game, "p1", { type: "seal", stock: 3 }, 1), true);
  assert.equal(market.act(game, "p0", { type: "seal", stock: 4 }, 1), false, "one secret per player");
  const pending = boardOf(market.view(game, "p2"), "시세판").cells[3];
  assert.ok(![pending.detail, ...counts(pending)].join(" ").includes("???"), "takes effect next round");
  closeRound(game);
  assert.equal(game.players[0].seal || game.players[1].seal, false, "every secret used on the stock is spent");
  for (const round of [2, 3]) {
    assert.equal(game.round, round);
    const view = market.view(game, "p2");
    assert.equal(boardOf(view, "시세판").cells[3].detail, "???");
    assert.deepEqual(counts(boardOf(view, "시세판").cells[3]), ["???", "???", "???"]);
    assert.match(boardOf(view, "시세판").cells[3].ariaLabel, / · 총 \?\?\?주 · 매수 \?\?\?주 \/ 매도 \?\?\?주$/);
    assert.ok(boardOf(view, "자산 순위").cells.every(cell => cell.detail === "자산 ???"));
    assert.equal(boardOf(view, "자산 순위").cells.length, 3);
    if (round === 2) {
      // p0 holds the sealed stock, so the device already hides the cash. p2 holds none and still sees it.
      assert.equal(boardOf(market.view(game, "p0"), "내 계좌").cells[0].text, "현금 ???");
      assert.match(boardOf(market.view(game, "p0"), "내 계좌").cells[0].caption, /시크릿 종목/);
      assert.equal(boardOf(market.view(game, "p2"), "내 계좌").cells[0].text, "현금 100,000원");
      assert.equal(market.act(game, "p0", { type: "sell", stock: 3, count: 1 }, 1), true, "hidden stocks still trade");
      assert.equal(market.act(game, "p2", { type: "buy", stock: 3, count: 11 }, 1), false, "a buy fails when cash is short");
      assert.equal(boardOf(market.view(game, "p0"), "내 계좌").cells[0].text, "현금 ???");
      assert.ok(!JSON.stringify(market.view(game, "p0")).includes("90,000"));
    }
    closeRound(game);
  }
  const after = market.view(game, "p0");
  assert.equal(boardOf(after, "시세판").cells[3].detail, "10,000원");
  assert.deepEqual(counts(boardOf(after, "시세판").cells[3]), ["1", "0", "0"]);
  assert.equal(boardOf(after, "시세판").cells[3].ariaLabel, "새벽기획 · 10,000원 · 총 1주 · 매수 0주 / 매도 0주 · 내 1주");
  assert.equal(boardOf(after, "내 계좌").cells[0].text, "현금 90,000원");
  assert.ok(boardOf(after, "자산 순위").cells.every(cell => cell.detail === "100,000원"));
});

test("market tiles carry only my own holdings and no view carries another player's cash", () => {
  const game = open(market, 3);
  game.rules = game.rules.map((_, index) => idle(index));
  assert.equal(market.act(game, "p0", { type: "buy", stock: 1, count: 4 }, 1), true);
  assert.equal(market.act(game, "p1", { type: "buy", stock: 2, count: 5 }, 1), true);
  assert.equal(market.act(game, "p1", { type: "buy", stock: 1, count: 2 }, 1), true);
  const badges = id => boardOf(market.view(game, id), "시세판").cells.map(cell => cell.badge);
  const names = id => boardOf(market.view(game, id), "시세판").cells.map(cell => cell.ariaLabel);
  for (const phase of ["during", "after"]) {
    assert.deepEqual(badges("p0"), [undefined, "내 4주", undefined, undefined, undefined, undefined, undefined], phase);
    assert.deepEqual(badges("p1"), [undefined, "내 2주", "내 5주", undefined, undefined, undefined, undefined], phase);
    assert.deepEqual(badges("p2"), Array(7).fill(undefined), phase);
    assert.ok(!names("p0")[2].includes("내 "), phase);
    assert.equal(boardOf(market.view(game, "p0"), "내 계좌").cells.length, 1);
    assert.equal(boardOf(market.view(game, "p0"), "내 계좌").cells[0].text, "현금 60,000원");
    assert.equal(boardOf(market.view(game, "p1"), "내 계좌").cells[0].text, "현금 30,000원");
    assert.ok(!JSON.stringify(market.view(game, "p0")).includes("30,000원"), phase);
    assert.ok(!JSON.stringify(market.view(game, "p1")).includes("60,000원"), phase);
    assert.ok(!JSON.stringify(market.view(game, "watcher")).includes("내 "), phase);
    if (phase === "during") closeRound(game);
  }
});

test("market pieces buy a private preview or 10,000 cash until round 20 and nobody has pieces without the hook", () => {
  const bare = open(market, 2);
  assert.equal(market.act(bare, "p0", { type: "research", stock: 0 }, 1), false);
  assert.equal(market.act(bare, "p0", { type: "exchange" }, 1), false);
  const pieces = wallet({ p0: 3 });
  const game = open(market, 2, { pieces });
  const rules = id => boardOf(market.view(game, id), "주가 변동 규칙").cells.map(cell => cell.detail);
  const before = rules("p0");
  assert.equal(market.act(game, "p1", { type: "research", stock: 2 }, 1), false);
  assert.equal(market.act(game, "p0", { type: "research", stock: 2 }, 1), true);
  assert.equal(market.act(game, "p0", { type: "research", stock: 2 }, 1), false, "only the next disclosure can be bought");
  assert.equal(pieces.bank.get("p0"), 2);
  assert.notEqual(rules("p0")[2], before[2]);
  assert.ok(!rules("p0")[2].includes("■") || rules("p0")[2].replace(/[^■□]/g, "").length < before[2].replace(/[^■□]/g, "").length);
  assert.deepEqual(rules("p1"), before);
  assert.equal(market.act(game, "p0", { type: "exchange" }, 1), true);
  assert.equal(game.players[0].balance, 110000);
  assert.equal(pieces.bank.get("p0"), 1);
  while (game.round < 5) closeRound(game);
  assert.equal(rules("p1")[2], rules("p0")[2], "the preview equals the round 5 disclosure");
  while (game.round < 20) closeRound(game);
  assert.equal(market.act(game, "p0", { type: "exchange" }, 1), true, "round 20 is still allowed");
  closeRound(game);
  assert.equal(market.act(game, "p0", { type: "exchange" }, 1), false);
  assert.ok(!JSON.stringify(market.view(game, "p0").groups).includes("피스"));
});

test("market table rule shows the selected stock's sentence and marks a preview for its buyer alone", () => {
  const game = open(market, 2, { pieces: wallet({ p0: 1, p1: 1 }) });
  const table = id => market.view(game, id).boards.find(board => board.style === "market-rule");
  const cells = id => Object.fromEntries(table(id).cells.map(cell => [cell.role, cell]));
  const listed = id => boardOf(market.view(game, id), "주가 변동 규칙").cells[2].detail;
  for (const id of ["p0", "p1"]) assert.equal(market.act(game, id, { type: "focus", stock: 2 }, 1), true);
  const before = cells("p1").rule.text;
  assert.equal(before, listed("p1"), "the table rule is the disclosed sentence of the selected stock");
  assert.match(table("p1").label, / 규칙 · ■ 5R 공개 · □ 그다음 공개$/, "the legend says when the ■ parts open");
  assert.equal(table("p1").role, "table");
  assert.equal(table("p1").keep, true);
  assert.equal(market.act(game, "p0", { type: "research", stock: 2 }, 1), true);
  // Seat A sees its preview marked with 「」 in gold and named as its own; seat B's table rule has not changed.
  assert.match(table("p0").label, /「」 나만 본 부분/);
  // Seat A's ■ marks the stage after its preview, so its legend names that stage's round.
  const own = game.players[0].research.get(2);
  assert.ok(table("p0").label.includes(own < 4 ? " · ■ " + [5, 10, 15, 20][own] + "R 공개" : " 규칙 · 「」"), table("p0").label);
  assert.equal(cells("p0").rule.tone, "gold");
  assert.match(cells("p0").rule.text, /「[^」]+」/);
  assert.equal(cells("p0").rule.text.replace(/[「」]/g, ""), listed("p0"));
  assert.equal(cells("p1").rule.text, before);
  assert.notEqual(cells("p1").rule.tone, "gold");
  assert.doesNotMatch(table("p1").label, /나만 본/);
  assert.ok(!JSON.stringify(market.view(game, "p1")).includes("「"), "nothing of seat A's preview reaches seat B");
  // Once round 5 discloses the same part to everyone, nobody has a part of their own left.
  while (game.round < 5) closeRound(game);
  assert.equal(cells("p0").rule.text, cells("p1").rule.text);
  assert.doesNotMatch(table("p0").label, /나만 본/);
  assert.match(table("p1").label, / 규칙 · ■ 10R 공개 · □ 그다음 공개$/);
  while (game.round < 15) closeRound(game);
  assert.match(table("p1").label, / 규칙 · ■ 20R 공개$/, "nothing closed after the last opening");
  // A preview of the last stage leaves nothing closed for its buyer: the legend says when that part opens to everyone.
  assert.equal(market.act(game, "p1", { type: "research", stock: 2 }, 1), true);
  assert.match(table("p1").label, / 규칙 · 「」 20R 공개 · 「」 나만 본 부분$/);
  while (game.round < 20) closeRound(game);
  assert.match(table("p1").label, / 규칙 · 모두 공개$/);
  // A spectator has no selected stock: the facts alone, under a plain name.
  assert.deepEqual(market.view(game, "watcher").boards.find(board => board.style === "market-rule").cells.map(cell => cell.role), ["facts"]);
});

test("market tile I trade keeps the tone of its last move and is marked apart", () => {
  const game = open(market, 2);
  while (game.round < 3) closeRound(game);
  const tiles = id => boardOf(market.view(game, id), "시세판").cells;
  const tone = index => game.board.quotes[index] > game.board.prev[index] ? "red" : game.board.quotes[index] < game.board.prev[index] ? "blue" : "muted";
  const moved = game.board.quotes.findIndex((quote, index) => quote !== game.board.prev[index]);
  assert.ok(moved >= 0, "some stock moved");
  assert.equal(market.act(game, "p0", { type: "focus", stock: moved }, 1), true);
  tiles("p0").forEach((tile, index) => {
    assert.equal(tile.tone, tone(index));
    assert.equal(tile.appearance, index === moved ? "market-picked" : undefined);
  });
  assert.ok(tiles("watcher").every(tile => tile.appearance === undefined));
});

test("market facts line carries the disclosure rounds, the last piece round, the piece rewards and the prize token", () => {
  const game = open(market, 2);
  const cellOf = () => market.view(game, "p0").boards.find(board => board.style === "market-rule").cells.find(cell => cell.role === "facts");
  const facts = () => cellOf().text;
  const amounts = "피스 사용 20라운드까지 · 최종 자산 150만 원 이상 피스 1개 · 300만 원 이상 2개 · 600만 원 이상 3개 · 누구든 1,000만 원 이상이면 상금의 징표";
  assert.equal(facts(), "다음 규칙 공개 5라운드 · " + amounts);
  // The same figures as one row of short terms, for a short phone.
  const short = "피스 20R까지 · 자산 150/300/600만→피스 1/2/3 · 1천만 징표";
  // The round of the next opening is not in it: a short phone shows it in the rule's legend.
  assert.equal(cellOf().detail, short);
  const seen = new Map([[1, facts()]]);
  while (game.round < 21) {
    closeRound(game);
    seen.set(game.round, facts());
  }
  for (const [round, next] of [[4, 5], [5, 10], [9, 10], [10, 15], [14, 15], [15, 20], [19, 20]]) assert.equal(seen.get(round), "다음 규칙 공개 " + next + "라운드 · " + amounts);
  assert.equal(seen.get(20), "규칙 모두 공개 · " + amounts);
  assert.equal(seen.get(21), "규칙 모두 공개 · " + amounts);
  assert.equal(cellOf().detail, short);
  // The line is plain figures: nothing about my own assets or standing against them.
  assert.doesNotMatch(facts(), /현금|내 |남았|부족/);
  while (!game.result) closeRound(game);
  assert.equal(market.view(game, "p0").boards.find(board => board.style === "market-rule"), undefined);
});

test("market ranks by final assets after the 24th repricing, breaks ties by the lowest in-game assets and pays pieces", () => {
  const game = open(market, 4);
  game.rules = game.rules.map((_, index) => idle(index));
  // p1 dips to 40,000 in total assets for one published round and recovers to tie with p2.
  game.rules[0] = rule("wave", { wave: [-9000, 9000, 0] });
  assert.equal(market.act(game, "p1", { type: "buy", stock: 0, count: 6 }, 1), true);
  assert.equal(market.act(game, "p1", { type: "buy", stock: 1, count: 1 }, 1), true);
  closeRound(game);
  assert.equal(game.board.ranks.at(-1).id, "p1");
  assert.equal(game.board.ranks.at(-1).value, 46000);
  closeRound(game);
  assert.equal(market.act(game, "p1", { type: "sell", stock: 0, count: 6 }, 1), true);
  assert.equal(market.act(game, "p1", { type: "sell", stock: 1, count: 1 }, 1), true);
  while (game.round < 24) closeRound(game);
  game.players[0].balance = 6000000;
  game.players[3].balance = 1500000;
  game.rules[1] = rule("wave", { wave: Array(24).fill(0).fill(5000, 23) });
  assert.equal(market.act(game, "p3", { type: "buy", stock: 1, count: 100 }, 1), true);
  closeRound(game);
  assert.equal(game.phase, "finished");
  assert.equal(game.quotes[1], 15000);
  assert.deepEqual(game.result.ranking, ["p0", "p3", "p2", "p1"]);
  assert.deepEqual(game.result.pieces, { p0: 3, p3: 1, p2: 0, p1: 0 });
  assert.deepEqual(game.result.scores, { p0: 1, p3: 2 / 3, p2: 1 / 3, p1: 0 });
  assert.match(game.result.messages.p3, /2,000,000원/);
  assert.equal(game.result.prizeToken, false, "nobody reached ten million won");
  assert.doesNotThrow(() => market.view(game, "p0"));
});

test("market gives the prize token when someone ends with ten million won or more", () => {
  const game = open(market, 2);
  game.rules = game.rules.map((_, index) => idle(index));
  while (game.round < 24) closeRound(game);
  game.players[1].balance = 10000000;
  closeRound(game);
  assert.equal(game.phase, "finished");
  assert.equal(game.result.prizeToken, true);
  assert.match(game.result.messages.p0, /상금의 징표 획득/);
  assert.match(market.view(game, "p0").help, /상금의 징표/);
});

test("market keeps running when a trader leaves, ranks the leaver last and serves spectators", () => {
  const game = open(market, 3);
  const watch = market.view(game, "watcher", 1);
  assert.equal(watch.groups.length, 0);
  assert.equal(watch.entry, undefined);
  assert.ok(!boardOf(watch, "내 계좌"));
  assert.equal(market.act(game, "watcher", { type: "ready" }, 1), false);
  assert.equal(market.act(game, "p0", { type: "ready" }, 1), true);
  market.leave(game, "p1", 2);
  assert.equal(game.result, undefined);
  assert.equal(market.act(game, "p2", { type: "ready" }, 3), true);
  assert.equal(game.round, 2);
  market.leave(game, "p0", 4);
  assert.deepEqual(game.result.ranking, ["p2", "p0", "p1"]);
  assert.deepEqual(game.result.scores, { p2: 1, p0: 0, p1: 0 });
});

test("market ends a round as soon as everyone is done and otherwise at five minutes", () => {
  const game = market.create({ players: [{ id: "h", name: "사람" }, { id: "b", name: "봇", bot: true }], seed: 1, difficulty: "normal", botDifficulty: "normal", now: 0 });
  market.advance(game, 10000);
  assert.equal(game.round, 1, "waits for the person");
  assert.equal(market.act(game, "h", { type: "ready" }, 11000), true);
  assert.equal(game.round, 2);
  market.advance(game, 11000 + 299999);
  assert.equal(game.round, 2);
  market.advance(game, 11000 + 300000);
  assert.equal(game.round, 3);
});

test("market bots finish a whole game alone at the smallest and largest tables", () => {
  for (const count of [1, 12]) {
    const game = botsOnly(market, count);
    assert.equal(game.phase, "finished");
    assert.equal(game.round, 24);
    assert.deepEqual([...game.result.ranking].sort(), seats(count).map(seat => seat.id).sort());
  }
});

const deckText = game => game.deck.map(card => card.kind + ":" + card.value).sort().join(" ");

test("gem deck is the 13 broadcast cards for nine traders and shrinks by two gems per missing seat", () => {
  const nine = open(gemsMarket, 9);
  assert.equal(deckText(nine), "0:5 0:6 1:4 1:5 2:2 2:3 2:3 3:1 3:1 3:2 3:2 4:-4 4:-6");
  for (let count = 2; count <= 9; count += 1) {
    const game = open(gemsMarket, count);
    assert.equal(game.deck.length, count + 4);
    assert.equal(game.market.length, 4);
    assert.equal(game.deck.filter(card => card.kind === 4).map(card => card.value).sort().join(), "-4,-6");
    for (const kind of [0, 1, 2, 3]) assert.notEqual(game.deck.filter(card => card.kind === kind).length, 1);
    assert.equal(new Set([...game.players.map(player => player.card), ...game.market]).size, count + 4);
    assert.equal(game.limit, 3);
    assert.equal(game.dueAt, 180000);
  }
});

test("gem turn order starts at the first player, follows the drawn base order and reverses for the second exchange", () => {
  const game = open(gemsMarket, 5);
  const base = game.seatOrder.map(player => player.id);
  const start = base.indexOf(game.first);
  const forward = [...base.slice(start), ...base.slice(0, start)];
  const played = [];
  for (let step = 0; step < 10; step += 1) {
    const actor = game.order[game.tradeAt];
    played.push(actor.id);
    const other = forward.find(id => id !== actor.id);
    assert.equal(gemsMarket.act(game, other, { type: "trade-seat", target: actor.id }, 1), false, "only the player in turn exchanges");
    assert.equal(gemsMarket.act(game, actor.id, actor.card.kind === 4 ? { type: "trade-seat", target: other } :
      { type: "trade-market", position: 3 }, 1), true);
  }
  assert.deepEqual(played, [...forward, ...forward.slice().reverse()]);
  assert.equal(game.phase, "round-end");
});

test("gem auction is sealed, charges only the winner and sends tied top bidders to another auction", () => {
  const pieces = wallet({ p0: 3, p1: 3, p2: 1, p3: 0 });
  const game = open(gemsMarket, 4, { pieces });
  assert.equal(game.phase, "bid");
  assert.equal(game.players[3].bid, 0, "no pieces, nothing to bid");
  assert.equal(gemsMarket.act(game, "p0", { type: "bid", amount: 4 }, 1), false);
  assert.equal(gemsMarket.act(game, "p0", { type: "bid", amount: 2 }, 1), true);
  assert.ok(!JSON.stringify(gemsMarket.view(game, "p1")).includes("2개를"));
  assert.equal(gemsMarket.act(game, "p1", { type: "bid", amount: 2 }, 1), true);
  assert.equal(gemsMarket.act(game, "p2", { type: "bid", amount: 1 }, 1), true);
  assert.equal(game.phase, "bid");
  assert.deepEqual(game.bidders, ["p0", "p1"]);
  assert.equal(gemsMarket.act(game, "p2", { type: "bid", amount: 1 }, 2), false);
  assert.equal(gemsMarket.view(game, "p2").groups.length, 0);
  assert.equal(gemsMarket.act(game, "p0", { type: "bid", amount: 1 }, 2), true);
  assert.equal(gemsMarket.act(game, "p1", { type: "bid", amount: 3 }, 2), true);
  assert.equal(game.first, "p1");
  assert.deepEqual([...pieces.bank], [["p0", 3], ["p1", 0], ["p2", 1], ["p3", 0]]);
  assert.equal(game.order[0].id, "p1");
  const bare = open(gemsMarket, 4);
  assert.equal(bare.phase, "trade", "without pieces the first player is drawn");
  assert.ok(bare.first);
});

test("gem auction draws lots when nobody bids or the tied bidders are all in", () => {
  const silent = open(gemsMarket, 3, { pieces: wallet({ p0: 2, p1: 2, p2: 2 }) });
  assert.equal(silent.dueAt, 60000);
  gemsMarket.advance(silent, 59999);
  assert.equal(silent.phase, "bid");
  gemsMarket.advance(silent, 60000);
  assert.equal(silent.phase, "trade", "unanswered bids count as zero and the lead is drawn");
  assert.ok(silent.players.some(player => player.id === silent.first));
  const pieces = wallet({ p0: 2, p1: 2, p2: 1 });
  const allIn = open(gemsMarket, 3, { pieces });
  for (const id of ["p0", "p1", "p2"]) assert.equal(gemsMarket.act(allIn, id, { type: "bid", amount: pieces.bank.get(id) }, 1), true);
  assert.equal(allIn.phase, "trade");
  assert.ok(["p0", "p1"].includes(allIn.first));
  assert.equal(pieces.bank.get(allIn.first), 0, "the drawn winner pays the bid");
  assert.equal(pieces.bank.get(allIn.first === "p0" ? "p1" : "p0"), 2);
  assert.equal(pieces.bank.get("p2"), 1);
});

function table(count, extra) {
  const game = open(gemsMarket, count, extra);
  const card = (kind, value) => ({ kind, value });
  return { game, card, turn: () => game.order[game.tradeAt] };
}

test("gem trap holders must trade with a player and a trap taken on someone else's turn pays three points", () => {
  const { game, card, turn } = table(4);
  const [first, second, third] = game.order;
  first.card = card(4, -6);
  second.card = card(2, 3);
  third.card = card(4, -4);
  assert.equal(gemsMarket.act(game, first.id, { type: "trade-market", position: 0 }, 1), false);
  assert.ok(!JSON.stringify(gemsMarket.view(game, first.id).groups).includes("trade-market"));
  assert.equal(gemsMarket.act(game, first.id, { type: "trade-seat", target: first.id }, 1), false);
  assert.equal(gemsMarket.act(game, first.id, { type: "trade-seat", target: second.id }, 1), true);
  assert.deepEqual([first.gain, second.gain], [0, 0], "handing a trap over on your own turn scores nothing");
  assert.equal(turn(), second);
  assert.equal(gemsMarket.act(game, second.id, { type: "trade-seat", target: third.id }, 1), true);
  assert.equal(third.gain, 3);
  assert.equal(second.card.value, -4);
  assert.equal(third.card.value, -6);
  assert.equal(gemsMarket.view(game, third.id).boards.some(board => JSON.stringify(board).includes("+3")), false, "kept until the round is scored");
});

test("gem cards stay face down: a player sees the own card on the own turn and what an exchange brings", () => {
  const { game, turn } = table(3);
  const actor = turn();
  const waiting = game.players.find(player => player !== actor);
  const faces = id => JSON.stringify(gemsMarket.view(game, id).boards.filter(board => !board.label.includes("수첩") && !board.label.includes("카드 ")));
  assert.ok(boardOf(gemsMarket.view(game, actor.id), "내 보석 카드"));
  assert.equal(boardOf(gemsMarket.view(game, waiting.id), "내 보석 카드"), undefined);
  assert.ok(boardOf(gemsMarket.view(game, waiting.id), "교환석").cells.every(cell => cell.text === "뒷면"));
  assert.ok(boardOf(gemsMarket.view(game, waiting.id), "진열대").cells.every(cell => cell.text === "뒷면"));
  assert.equal(boardOf(gemsMarket.view(game, waiting.id), "수첩").cells.length, 1, "the dealt card was checked once");
  const taken = game.market[0];
  const move = actor.card.kind === 4 ? { type: "trade-seat", target: waiting.id } : { type: "trade-market", position: 0 };
  assert.equal(gemsMarket.act(game, actor.id, move, 1), true);
  if (move.type === "trade-market") assert.equal(actor.card, taken);
  assert.match(boardOf(gemsMarket.view(game, actor.id), "수첩").cells.at(-1).text, /받음$/);
  assert.ok(!faces("watcher").includes("받음"));
  assert.equal(boardOf(gemsMarket.view(game, "watcher"), "수첩"), undefined);
  assert.equal(boardOf(gemsMarket.view(game, "watcher"), "교환 기록").cells.length, 1);
});

test("gem peek costs one piece, works once per game at any moment and stays private", () => {
  const pieces = wallet({ p0: 2, p1: 0, p2: 0 });
  const { game } = table(3, { pieces });
  gemsMarket.act(game, "p0", { type: "bid", amount: 0 }, 1);
  assert.equal(game.phase, "trade");
  const peeker = game.players[0];
  assert.equal(gemsMarket.act(game, "p1", { type: "inspect", position: 0 }, 1), false);
  assert.equal(gemsMarket.act(game, "p0", { type: "inspect", position: 4 }, 1), false);
  assert.equal(gemsMarket.act(game, "p0", { type: "inspect", position: 3 }, 1), true, "also outside the own turn");
  assert.equal(pieces.bank.get("p0"), 1);
  assert.equal(gemsMarket.act(game, "p0", { type: "inspect", position: 1 }, 1), false);
  assert.ok(!JSON.stringify(gemsMarket.view(game, "p0").groups).includes("inspect"));
  assert.match(peeker.notes.at(-1), /휴지통/);
  assert.ok(!JSON.stringify(gemsMarket.view(game, "p1")).includes("피스로 확인한"));
  assert.ok(boardOf(gemsMarket.view(game, "p0"), "진열대").cells.every(cell => cell.text === "뒷면"));
});

// Lays out the cards as they should lie when the round is scored and plays the last exchange of the second pass.
// `game.order` stands for the order of that second pass. The trash card must not be a trap.
function scoreRound(game, cards, market) {
  game.order.forEach((player, index) => { player.card = cards[index]; });
  game.market = market;
  game.tradeAt = game.order.length - 1;
  game.passes = 1;
  const last = game.order.at(-1);
  [last.card, game.market[3]] = [game.market[3], last.card];
  assert.equal(gemsMarket.act(game, last.id, { type: "trade-market", position: 3 }, 1), true);
  assert.deepEqual(game.order.map(player => player.card), cards);
}

test("gem round scoring multiplies by matching buyer cards, pays a piece for scoring 수정 and moves the lead with the traps", () => {
  const { game, card } = table(5);
  const [a, b, c, d, e] = game.order;
  // Buyers want 자수정 twice and 수정 once; the 황옥 in the trash does not count.
  scoreRound(game, [card(3, 2), card(0, 6), card(1, 5), card(4, -4), card(2, 3)], [card(3, 1), card(3, 1), card(0, 5), card(1, 4)]);
  assert.equal(game.phase, "round-end");
  assert.deepEqual([a.points, b.points, c.points, d.points, e.points], [4, 6, 0, -4, 0]);
  assert.deepEqual([a.earned, b.earned, c.earned], [0, 1, 0]);
  assert.equal(game.first, d.id, "nobody holds the −6, so the −4 holder leads");
  assert.ok(boardOf(gemsMarket.view(game, "watcher"), "교환석").cells.every(cell => cell.text !== "뒷면"));
  assert.match(boardOf(gemsMarket.view(game, "watcher"), "교환석").cells.find(cell => cell.detail.includes(b.name)).detail, /누적 6점/);
  for (const player of game.players) assert.equal(gemsMarket.act(game, player.id, { type: "confirm" }, 2), true);
  assert.equal(game.round, 2);
  assert.equal(game.order[0], d);
  assert.equal(b.peeked, false);
  assert.equal(gemsMarket.act(game, b.id, { type: "inspect", position: 0 }, 3), true, "a piece won in the game can pay for the peek");
  assert.equal(b.earned, 0);
  const lead = game.order;
  scoreRound(game, [card(2, 2), card(2, 3), card(4, -4), card(4, -6), card(3, 1)], [card(2, 3), card(1, 4), card(1, 5), card(0, 5)]);
  assert.equal(game.first, lead[3].id, "−6 outranks −4");
  for (const player of game.players) gemsMarket.act(game, player.id, { type: "confirm" }, 4);
  const third = game.order;
  scoreRound(game, [card(2, 2), card(2, 3), card(3, 1), card(3, 2), card(0, 6)], [card(4, -6), card(1, 4), card(4, -4), card(0, 5)]);
  assert.equal(game.first, third[0].id, "nobody holds a trap, the lead stays");
});

test("gem final score multiplies by the manito, breaks ties by own points then by the last exchange order and pays pieces", () => {
  const { game, card } = table(4);
  game.round = 3;
  const [a, b, c, d] = game.order;
  // Manito ring a → b → c → d → a: each player's points multiply the next player's final score.
  [a.buddy, b.buddy, c.buddy, d.buddy] = [b.id, c.id, d.id, a.id];
  [a.points, b.points, c.points, d.points] = [2, 3, 2, 3];
  scoreRound(game, [card(2, 2), card(2, 2), card(2, 2), card(2, 2)], [card(3, 1), card(3, 1), card(3, 1), card(2, 2)]);
  for (const player of game.players) gemsMarket.act(game, player.id, { type: "confirm" }, 2);
  assert.equal(game.phase, "finished");
  // Everyone has 6 (a: 2×3, b: 3×2, c: 2×3, d: 3×2). Own points put b and d first; the second exchange order a, b, c, d decides the rest.
  assert.deepEqual(game.result.ranking, [b.id, d.id, a.id, c.id]);
  assert.deepEqual(Object.values(game.result.pieces), [1, 1, 1, 1]);
  assert.equal(game.result.scores[b.id], 1);
  assert.equal(game.result.scores[c.id], 0);
  assert.match(game.result.messages[a.id], /2 × .* 3 = 6점/);
  assert.ok(boardOf(gemsMarket.view(game, "watcher"), "최종 승점"));

  const second = table(3).game;
  second.round = 3;
  const [x, y, z] = second.order;
  [x.buddy, y.buddy, z.buddy] = [y.id, z.id, x.id];
  [x.points, y.points, z.points] = [-4, 5, -3];
  x.earned = 1;
  scoreRound(second, [card(2, 2), card(2, 2), card(2, 2)], [card(3, 1), card(3, 1), card(3, 1), card(2, 2)]);
  for (const player of second.players) gemsMarket.act(second, player.id, { type: "confirm" }, 2);
  // x: −4 × −3 = 12, y: 5 × −4 = −20, z: −3 × 5 = −15
  assert.deepEqual(second.result.ranking, [x.id, z.id, y.id]);
  assert.deepEqual(second.result.pieces, { [x.id]: 3, [z.id]: 0, [y.id]: 0 });
});

test("gem turns cap at three minutes with a forced exchange, and a leaver is played out and ranked last", () => {
  const game = open(gemsMarket, 3);
  gemsMarket.advance(game, 179999);
  assert.equal(game.history.length, 0);
  gemsMarket.advance(game, 180000);
  assert.equal(game.history.length, 1);
  assert.equal(game.dueAt, 360000);
  const next = game.order[game.tradeAt];
  gemsMarket.leave(game, next.id, 180001);
  assert.equal(game.history.length, 2, "the leaver's exchange is made at once");
  assert.equal(game.result, undefined);
  assert.equal(gemsMarket.act(game, next.id, { type: "inspect", position: 0 }, 180002), false);
  for (let now = 181000; !game.result && now < 9000000; now += 60000) gemsMarket.advance(game, now);
  assert.equal(game.result.ranking.at(-1), next.id);
  assert.equal(game.result.scores[next.id], 0);
  assert.equal(game.result.ranking.length, 3);
  const pair = open(gemsMarket, 2);
  gemsMarket.leave(pair, "p0", 5);
  assert.equal(pair.phase, "finished");
  assert.deepEqual(pair.result.ranking, ["p1", "p0"]);
  assert.doesNotThrow(() => gemsMarket.view(pair, "watcher"));
});

test("gem bots finish a whole game alone at the smallest and largest tables, with and without pieces", () => {
  for (const count of [2, 9]) for (const pieces of [undefined, wallet(Object.fromEntries(seats(count).map(seat => [seat.id, 2])))]) {
    const game = botsOnly(gemsMarket, count, { pieces });
    assert.equal(game.phase, "finished");
    assert.equal(game.round, 3);
    assert.deepEqual([...game.result.ranking].sort(), seats(count).map(seat => seat.id).sort());
    assert.ok(Object.values(game.result.pieces).every(count => Number.isInteger(count) && count >= 0));
  }
});

test("gem view sends only my own sightings with their place, card and exchange step, never where a card went later", () => {
  const pieces = wallet({ p0: 1, p1: 1, p2: 1, p3: 1 });
  const { game, card } = table(4, { pieces });
  for (const id of ["p0", "p1", "p2", "p3"]) gemsMarket.act(game, id, { type: "bid", amount: 0 }, 1);
  assert.equal(game.phase, "trade");
  const [first, second, third] = game.order;
  first.card = card(2, 3);
  second.card = card(3, 1);
  game.market[1] = card(0, 6);
  game.market[2] = card(3, 2);
  const seenBy = id => gemsMarket.view(game, id).table.me.seen;
  assert.deepEqual(seenBy(first.id).map(row => row.how), ["dealt"]);
  assert.equal(gemsMarket.act(game, first.id, { type: "inspect", position: 1 }, 1), true);
  assert.deepEqual(seenBy(first.id).at(-1), { position: 1, kind: 0, value: 6, step: 1, how: "peek" });
  assert.equal(gemsMarket.act(game, first.id, { type: "trade-seat", target: second.id }, 1), true);
  assert.deepEqual(seenBy(first.id).slice(-2), [
    { seat: second.id, kind: 2, value: 3, step: 1, how: "gave" },
    { seat: first.id, kind: 3, value: 1, step: 1, how: "received" },
  ]);
  // The second trader moves the card I gave into buyer 3. My record still says where and when I saw it.
  assert.equal(gemsMarket.act(game, second.id, { type: "trade-market", position: 2 }, 2), true);
  assert.deepEqual(seenBy(second.id).filter(row => row.position === 2), [{ position: 2, kind: 2, value: 3, step: 2, how: "placed" }]);
  assert.deepEqual(seenBy(first.id).find(row => row.seat === second.id), { seat: second.id, kind: 2, value: 3, step: 1, how: "gave" });
  assert.ok(!seenBy(first.id).some(row => row.position === 2), "the card is not followed to where it went");
  // Nobody else holds my peek or my trade; the receiver learns nothing until the own turn; a spectator holds nothing.
  assert.ok(!seenBy(third.id).some(row => row.position === 1 || row.seat === second.id || row.seat === first.id));
  assert.ok(seenBy(second.id).every(row => row.how !== "peek"));
  assert.equal(seenBy(second.id).filter(row => row.how === "received").length, 1);
  assert.deepEqual(seenBy(third.id).at(-1), { seat: third.id, kind: third.card.kind, value: third.card.value, step: 3, how: "turn" });
  assert.equal(gemsMarket.view(game, "watcher").table.me, null);
  for (const player of game.players) {
    assert.ok(seenBy(player.id).every(row => (row.seat === undefined) !== (row.position === undefined)), "one place per sighting");
  }
});

test("gem sightings start again with each round's deal", () => {
  const { game } = table(3);
  for (let step = 0; step < 6; step += 1) {
    const actor = game.order[game.tradeAt];
    const other = game.order.find(player => player !== actor);
    assert.equal(gemsMarket.act(game, actor.id, { type: "trade-seat", target: other.id }, 1), true);
  }
  assert.equal(game.phase, "round-end");
  assert.ok(gemsMarket.view(game, "p0").table.me.seen.length > 1);
  for (const player of game.players) gemsMarket.act(game, player.id, { type: "confirm" }, 2);
  assert.equal(game.round, 2);
  for (const player of game.players) {
    assert.deepEqual(gemsMarket.view(game, player.id).table.me.seen.map(row => row.how), ["dealt"]);
  }
});

test("market order button closes its own number entry without ordering", () => {
  const game = open(market, 2);
  const view = () => market.view(game, "p0");
  const orderRow = () => view().groups.find(group => group.style === "market-order").controls.slice(0, 2).map(item => [item.label, item.action]);
  assert.equal(market.act(game, "p0", { type: "buy", stock: 0, count: 1 }, 1), true);
  const opened = [["매수 주문", { type: "order", stock: 0, side: "buy" }], ["매도 주문", { type: "order", stock: 0, side: "sell" }]];
  assert.deepEqual(orderRow(), opened);
  const before = { balance: game.players[0].balance, holdings: [...game.players[0].holdings] };
  for (const [side, close] of [["buy", "매수 입력 닫기"], ["sell", "매도 입력 닫기"]]) {
    assert.equal(market.act(game, "p0", { type: "order", stock: 0, side }, 1), true);
    assert.equal(view().entry.action.type, side);
    const [toggle] = orderRow().filter(([label]) => label === close);
    assert.deepEqual(toggle[1], { type: "focus", stock: 0 });
    assert.equal(market.act(game, "p0", toggle[1], 1), true);
    assert.equal(view().entry, undefined);
    assert.deepEqual({ balance: game.players[0].balance, holdings: game.players[0].holdings }, before, "closing orders nothing");
    assert.deepEqual(orderRow(), opened);
  }
});
