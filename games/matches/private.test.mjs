import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import { matches } from "./private.mjs";

const duo = [{ id: "a", name: "다람쥐" }, { id: "b", name: "문어" }];
const setup = (name, options = {}) => {
  const engine = matches[name];
  const game = engine.create({ players: duo, seed: 37, now: 0, difficulty: "normal", botDifficulty: "normal", rounds: 3, ...options });
  return { engine, game };
};
const titles = (view, label) => view.boards.find(board => board.label.startsWith(label));
const act = (engine, game, id, type, props = {}) => engine.act(game, id, { type, ...props }, 100);
const expire = (engine, game) => engine.advance(game, game.dueAt + 1);

test("memory poker exposes the cards only during observation, conceals rival markers and advances the ladder", () => {
  const { engine, game } = setup("memory-hands", { initialLadder: ["a", "b"], ladderMode: "stairs" });
  assert.equal(engine.view(game, "a", 0).boards[1].cells.length, 16);
  assert.equal(game.duel[0], "b");
  expire(engine, game);
  assert.equal(game.phase, "mark");
  assert.equal(engine.view(game, "a", 30000).boards[1].cells[0].text, "A");
  assert.equal(act(engine, game, "a", "mark", { index: 0 }), true);
  assert.equal(act(engine, game, "a", "mark", { index: 3 }), true);
  assert.equal(act(engine, game, "a", "lock"), true);
  assert.equal(act(engine, game, "a", "mark", { index: 4 }), false);
  assert.equal(engine.view(game, "b", 30000).boards[1].cells[0].text, "A");
  for (const index of [6, 7]) assert.equal(act(engine, game, "b", "mark", { index }), true);
  assert.equal(act(engine, game, "b", "lock"), true);
  assert.equal(game.phase, "reveal");
  assert.equal(titles(engine.view(game, "a", 700), "다람쥐 승")?.cells.length ?? game.last.finalHands.length, 2);
  for (let step = 0; step < 100 && !game.result; step += 1) expire(engine, game);
  assert.ok(game.result, "the ladder eventually ends");
});

test("secret code requires the exclusive buzzer and the four ordered private markers", () => {
  const { engine, game } = setup("secret-code");
  const code = game.layout.solution;
  assert.equal(act(engine, game, "a", "lock"), false);
  for (const [index, card] of [...code].entries()) assert.equal(act(engine, game, "a", "place", { index, card }), true);
  assert.equal(titles(engine.view(game, "b", 0), "내 등록대").cells.every(cell => cell.text === "빈 슬롯"), true);
  assert.equal(act(engine, game, "a", "buzz"), true);
  assert.equal(act(engine, game, "b", "buzz"), false);
  assert.equal(act(engine, game, "a", "lock"), true);
  assert.equal(game.activity.correct, true);
  expire(engine, game);
  assert.equal(game.result.scores.a, 1);
  assert.equal(game.result.scores.b, 0);
});

test("piggy banks pass hidden totals and award only a successful live challenge", () => {
  const { engine, game } = setup("coin-trace");
  const sender = game.active;
  const recipient = duo.find(seat => seat.id !== sender).id;
  assert.equal(act(engine, game, recipient, "coin", { index: 0, delta: 1 }), false);
  assert.equal(act(engine, game, sender, "coin", { index: 0, delta: 1 }), true);
  assert.equal(act(engine, game, sender, "pass", { to: recipient }), true);
  const said = view => view.boards.find(board => board.style === "bank-notice").cells.find(cell => cell.role === "said");
  assert.equal(said(engine.view(game, sender, 100)).text, "검정 1 · 흰색 0");
  assert.equal(JSON.stringify(engine.view(game, recipient, 100)).includes("검정 2"), false);
  assert.equal(act(engine, game, recipient, "claim", { value: 3 }), true);
  assert.equal(act(engine, game, recipient, "challenge"), false);
  assert.equal(act(engine, game, sender, "challenge"), true);
  assert.equal(game.seats.find(seat => seat.id === sender).points, 1);
  assert.equal(game.seats.find(seat => seat.id === recipient).points, -1);
  assert.ok(engine.view(game, sender, 100).boards.find(board => board.style === "bank-notice").cells.find(cell => cell.role === "opened").text.includes("검정 2"));
  for (let step = 0; step < 150; step += 1) expire(engine, game);
  assert.ok(game.round > 36);
  assert.equal(game.result, undefined);
  while (game.phase !== "deposit") expire(engine, game);
  const depositor = game.active;
  const claimant = duo.find(seat => seat.id !== depositor).id;
  game.seats.find(seat => seat.id === depositor).points = 4;
  assert.equal(act(engine, game, depositor, "coin", { index: 0, delta: 1 }), true);
  assert.equal(act(engine, game, depositor, "pass", { to: claimant }), true);
  assert.equal(act(engine, game, claimant, "claim", { value: game.banks.find(row => row.id === game.passed).coins[game.color] + 1 }), true);
  assert.equal(act(engine, game, depositor, "challenge"), true);
  assert.equal(game.result.scores[depositor], 1);
});

const associations = JSON.parse(gunzipSync(readFileSync(new URL("./word-data/association.json.gz", import.meta.url))));

test("hidden word draws 30 distinct words into six envelopes from 500 answers", () => {
  const { game } = setup("word-compass");
  assert.equal(Object.keys(associations.answers).length, 500);
  assert.deepEqual(game.envelopes.map(words => words.length), [5, 5, 5, 5, 5, 5]);
  assert.equal(new Set(game.envelopes.flat()).size, 30);
});

function hiddenWordTable(options) {
  const { engine, game } = setup("word-compass", options);
  game.seats.forEach((seat, index) => {
    assert.equal(engine.view(game, seat.id, 0).groups[0].controls.length, 6 - index);
    assert.equal(act(engine, game, seat.id, "envelope", { index }), true);
  });
  for (const seat of game.seats) {
    const view = engine.view(game, seat.id, 0);
    const choices = view.groups[0].controls;
    assert.equal(choices.length, 5);
    assert.ok(choices.every(choice => game.envelopes[seat.envelope].includes(choice.label)));
    assert.equal(act(engine, game, seat.id, "choose", { value: choices[0].label }), true);
  }
  return { engine, game };
}

function hintAt(secret, filter) {
  return associations.words.filter(word => word !== secret && filter(matches["word-compass"].similarity(secret, word)));
}

test("hidden word keeps envelopes private and opens guessing only when a hint reaches the threshold", () => {
  const { engine, game } = hiddenWordTable();
  const first = game.speaker;
  const guesser = duo.find(seat => seat.id !== first).id;
  const secret = game.secret;
  const [low] = hintAt(secret, score => score === 94.5);
  const [high] = hintAt(secret, score => score === 95);
  assert.equal(JSON.stringify(engine.view(game, guesser, 0)).includes(secret), false);
  assert.equal(act(engine, game, first, "hint", { value: secret }), false);
  assert.equal(act(engine, game, guesser, "hint", { value: high }), false);
  assert.equal(act(engine, game, first, "hint", { value: low }), true);
  assert.equal(act(engine, game, first, "open"), false);
  const hintView = engine.view(game, first, 100);
  assert.equal(hintView.phase, "hints");
  assert.equal(hintView.groups, undefined);
  assert.equal(hintView.entry.action.type, "hint");
  const hints = titles(engine.view(game, guesser, 100), "공개 힌트");
  assert.equal(hints.keep, true);
  assert.deepEqual([hints.cells[0].text, hints.cells[1].text, hints.cells[1].detail], ["1차", low, "94.5%"]);
  assert.equal(act(engine, game, first, "hint", { value: high }), true);
  assert.equal(game.phase, "guesses");
  assert.equal(act(engine, game, first, "guess", { value: secret }), false);
  assert.equal(act(engine, game, guesser, "guess", { value: secret }), true);
  assert.equal(game.phase, "scored");
  assert.equal(game.seats.find(seat => seat.id === guesser).points, 1);
  assert.ok(engine.view(game, guesser, 0).title.includes(secret));
  const reveal = titles(engine.view(game, guesser, 0), "이번 공개");
  assert.equal(reveal.keep, true);
  assert.deepEqual(reveal.cells.map(cell => [cell.text, cell.detail]), [[`정답 ${secret}`, undefined], [game.seats.find(seat => seat.id === guesser).name, "+1점"]]);
  for (let step = 0; step < 95 && !game.result; step += 1) expire(engine, game);
  assert.ok(game.result);
});

test("hidden word scores rare common nouns and proper nouns as hints", () => {
  for (const word of ["차렵", "모포", "테슬라", "아이폰"]) {
    const { engine, game } = hiddenWordTable();
    const speaker = game.speaker;
    assert.match(engine.hintError(game, "힣힣힣휅"), /유사도 데이터/);
    assert.match(engine.hintError(game, game.secret), /비밀 단어와 다른/);
    assert.equal(act(engine, game, speaker, "hint", { value: "힣힣힣휅" }), false);
    assert.equal(game.hints.length, 0);
    assert.equal(act(engine, game, speaker, "hint", { value: word }), true, word);
    assert.equal(game.hints[0].word, word);
    assert.ok(Number.isInteger(game.hints[0].score * 2));
    assert.match(engine.hintError(game, word), /이미 공개한/);
  }
});

test("hidden word gives a kind of tofu a stronger clue than a food that shares its context", () => {
  const { similarity } = matches["word-compass"];
  assert.ok(similarity("두부", "순두부") >= 95);
  assert.ok(similarity("두부", "소면") < 95);
});

test("hidden word opens guessing for broadcast clues with playable answers", () => {
  const { similarity } = matches["word-compass"];
  for (const [answer, hint] of [["자동차", "바퀴"], ["나침반", "북"], ["서점", "책"], ["서점", "소설"]]) {
    assert.ok(similarity(answer, hint) >= 95, `${answer} / ${hint}`);
  }
});

test("hidden word keeps weak contextual clues below stronger everyday clues", () => {
  const { similarity } = matches["word-compass"];
  for (const [answer, weak, strong] of [
    ["여치", ["관고", "여상"], "곤충"],
    ["빙하", ["염분", "바지선"], "만년설"],
    ["매미", ["숨", "취객"], "곤충"],
    ["햄버거", ["찐빵", "스키야키"], "빵"],
  ]) {
    assert.ok(similarity(answer, strong) >= 95, `${answer} / ${strong}`);
    for (const hint of weak) assert.ok(similarity(answer, hint) < 95, `${answer} / ${hint}`);
  }
});

test("a normal Hidden Word bot gives an ordinary clue before a decisive clue", () => {
  for (const [answer, ordinary, decisive] of [
    ["여치", ["더듬이", "수컷", "울음소리", "뒷다리"], ["곤충", "메뚜기", "귀뚜라미", "사마귀", "베짱이"]],
    ["형광펜", ["필기", "잉크", "표시"], ["밑줄", "형광", "펜"]],
  ]) {
    const { engine, game } = setup("word-compass", { players: [{ ...duo[0], bot: true }, duo[1]] });
    game.order = ["a", "b"];
    game.envelopes[0] = [answer, "사과", "북", "도마", "포도"];
    game.envelopes[1] = ["연필", "차", "인형", "베개", "시계"];
    assert.ok(act(engine, game, "a", "envelope", { index: 0 }));
    assert.ok(act(engine, game, "b", "envelope", { index: 1 }));
    assert.ok(act(engine, game, "a", "choose", { value: answer }));
    assert.ok(act(engine, game, "b", "choose", { value: "연필" }));
    engine.advance(game, game.botAt);
    assert.equal(game.phase, "hints");
    assert.ok(ordinary.includes(game.hints[0].word), game.hints[0].word);
    engine.advance(game, game.botAt);
    assert.equal(game.phase, "guesses");
    assert.ok(decisive.includes(game.hints[1].word), game.hints[1].word);
  }
});

test("hidden word reveals the closest noun on the hint cap or deadline and scores missed stages in order", () => {
  const { engine, game } = hiddenWordTable();
  const speaker = game.speaker;
  const guesser = duo.find(seat => seat.id !== speaker).id;
  const word = game.secret;
  const closest = associations.words[associations.answers[word].nearest[0]];
  const weak = hintAt(word, score => score < 95).slice(0, 10);
  for (const [index, value] of weak.entries()) {
    assert.equal(act(engine, game, speaker, "hint", { value }), true);
    assert.equal(game.phase, index === 9 ? "guesses" : "hints");
  }
  assert.deepEqual(game.hints.at(-1), { word: closest, score: 99.5, stage: 1, automatic: true });
  assert.equal(act(engine, game, guesser, "guess", { value: weak[0] }), true);
  assert.equal(game.seats.find(seat => seat.id === speaker).points, 1);
  expire(engine, game);
  assert.equal(game.stage, 2);
  assert.equal(act(engine, game, speaker, "hint", { value: weak[0] }), false);
  expire(engine, game);
  assert.equal(game.phase, "guesses");
  assert.equal(game.hints.at(-1).automatic, true);
  assert.equal(game.hints.at(-1).word, associations.words[associations.answers[word].nearest[1]]);
  expire(engine, game);
  assert.equal(game.seats.find(seat => seat.id === speaker).points, 3);
  expire(engine, game);
  assert.equal(game.stage, 3);
  expire(engine, game);
  expire(engine, game);
  assert.equal(game.seats.find(seat => seat.id === speaker).points, 6);
  expire(engine, game);
  assert.equal(game.speaker, guesser);
});

test("hidden word keeps the hint count, the threshold and the stake on a kept gauge that follows the rules", () => {
  const { engine, game } = hiddenWordTable();
  const speaker = game.speaker;
  const guesser = duo.find(seat => seat.id !== speaker).id;
  const gauge = (id, at = 100) => titles(engine.view(game, id, at), "판돈");
  const texts = board => board.cells.map(cell => cell.text);
  for (const id of [speaker, guesser]) {
    assert.deepEqual([gauge(id).style, gauge(id).role, gauge(id).keep], ["word-gauge", "table", true]);
    assert.deepEqual(texts(gauge(id)), ["0/10", "95% 이상이면 바로 추리", "맞히면 +1점", "아무도 못 맞히면 출제자 +1점"]);
  }
  assert.doesNotMatch(engine.view(game, speaker, 100).help, /\d+\/10/);
  // The count and the threshold are the ones the rules play with: the tenth weak hint and a 95% hint open the guessing.
  const weak = hintAt(game.secret, score => score < 95).slice(0, 10);
  for (const [index, value] of weak.slice(0, 9).entries()) {
    assert.equal(act(engine, game, speaker, "hint", { value }), true);
    assert.equal(gauge(guesser).cells[0].text, `${index + 1}/10`);
  }
  assert.equal(game.phase, "hints");
  assert.equal(act(engine, game, speaker, "hint", { value: weak[9] }), true);
  assert.equal(game.phase, "guesses");
  assert.deepEqual(texts(gauge(guesser)), ["맞히면 +1점", "아무도 못 맞히면 출제자 +1점"]);
  // Stage 3 of round 2: a right answer earns 2, a missed stage gives the setter 3 × 2.
  game.round = 2;
  game.stage = 3;
  assert.deepEqual(texts(gauge(guesser)), ["맞히면 +2점", "아무도 못 맞히면 출제자 +6점"]);
  const before = game.seats.find(seat => seat.id === speaker).points;
  expire(engine, game);
  assert.equal(game.seats.find(seat => seat.id === speaker).points - before, 6);
  assert.equal(titles(engine.view(game, guesser, 0), "판돈"), undefined, "the reveal has its own result");
});

test("hidden word seals both guesses, spends one piece per word, and keeps the same envelopes in round two", () => {
  const third = { id: "c", name: "고래" };
  const balances = new Map([...duo, third].map(seat => [seat.id, 2]));
  const { engine, game } = hiddenWordTable({ players: [...duo, third], pieces: {
    available: id => balances.get(id), spend: id => balances.set(id, balances.get(id) - 1),
  } });
  const at = (id, type, value) => engine.act(game, id, { type, value }, game.dueAt - 1);
  const [first, second] = game.seats.filter(seat => seat.id !== game.speaker);
  const originalWords = new Map(game.seats.map(seat => [seat.id, seat.word]));
  expire(engine, game);
  assert.equal(at(first.id, "use-piece"), true);
  assert.equal(at(first.id, "draft-guess", "갑각류"), true);
  assert.equal(at(first.id, "extra-guess", "건물"), true);
  assert.equal(at(first.id, "extra-guess", game.secret), false);
  assert.equal(JSON.stringify(engine.view(game, second.id, 0)).includes("갑각류"), false);
  assert.equal(balances.get(first.id), 2);
  assert.equal(at(second.id, "guess", "병아리"), true);
  assert.equal(balances.get(first.id), 1);
  const answers = titles(engine.view(game, second.id, 0), "공개 답안");
  assert.equal(answers.cells[0].text, "1차");
  assert.match(answers.cells[1].text, /갑각류 \/ 건물/);
  assert.equal(answers.cells[1].detail, first.name);
  expire(engine, game);
  expire(engine, game);
  assert.equal(at(first.id, "use-piece"), false);
  assert.equal(at(first.id, "guess", game.secret), true);
  assert.equal(at(second.id, "guess", game.secret), true);
  while (game.round === 1) expire(engine, game);
  assert.equal(game.phase, "choose");
  for (const seat of game.seats) {
    const choices = engine.view(game, seat.id, 0).groups[0].controls;
    assert.deepEqual(choices.map(choice => choice.label), game.envelopes[seat.envelope].filter(word => word !== originalWords.get(seat.id)));
    assert.equal(at(seat.id, "choose", originalWords.get(seat.id)), false);
    assert.equal(at(seat.id, "choose", choices[0].label), true);
  }
  const roundTwoGuessers = game.seats.filter(seat => seat.id !== game.speaker);
  const before = roundTwoGuessers.map(seat => seat.points);
  expire(engine, game);
  for (const seat of roundTwoGuessers) assert.equal(at(seat.id, "guess", game.secret), true);
  assert.deepEqual(roundTwoGuessers.map(seat => seat.points), before.map(points => points + 2));
});

test("gradation compares cups in turn after privately enforcing inventory, total and order", () => {
  const { engine, game } = setup("gradation");
  for (const value of [0, 1, 1, 3, 4, 6, 9]) assert.equal(act(engine, game, "a", "add", { value }), true);
  for (const value of [1, 2, 2, 3, 4, 5, 8]) assert.equal(act(engine, game, "b", "add", { value }), true);
  assert.equal(act(engine, game, "a", "add", { value: 9 }), false);
  assert.deepEqual(titles(engine.view(game, "b", 100), "내 가림막").cells.map(cell => cell.text), [1, 2, 2, 3, 4, 5, 8]);
  assert.equal(act(engine, game, "a", "lock"), true);
  assert.equal(act(engine, game, "b", "lock"), true);
  const moving = game.actor;
  const following = duo.find(seat => seat.id !== moving).id;
  assert.equal(act(engine, game, following, "cup", { index: 6 }), false);
  assert.equal(act(engine, game, moving, "cup", { index: 6 }), true);
  assert.equal(titles(engine.view(game, following, 100), "공개 대결 받침").cells[0].text, "먹빛");
  assert.equal(act(engine, game, following, "cup", { index: 6 }), true);
  assert.equal(titles(engine.view(game, following, 100), "공개 대결 받침").cells.length, 2);
  for (let step = 0; step < 150 && !game.result; step += 1) expire(engine, game);
  assert.ok(game.result);
});

test("equation traffic lights validate authored secrets and count repeated characters one time per copy", () => {
  const { engine, game } = setup("equation-code");
  assert.equal(act(engine, game, "a", "lock", { value: "12+3*4=25" }), false);
  assert.equal(act(engine, game, "a", "lock", { value: "12+3×4=24" }), true);
  assert.equal(titles(engine.view(game, "b", 100), "내 봉인 수식"), undefined);
  assert.equal(act(engine, game, "b", "lock", { value: "10+9×2=28" }), true);
  assert.equal(act(engine, game, "a", "lock", { value: "20+4×2=28" }), true);
  assert.equal(game.history.length, 0);
  assert.equal(act(engine, game, "b", "lock", { value: "14+2×3=20" }), true);
  assert.equal(game.history[0].marks[0], "red");
  assert.equal(act(engine, game, "a", "lock", { value: "10+9×2=28" }), true);
  assert.equal(act(engine, game, "b", "lock", { value: "13+2×4=21" }), true);
  assert.deepEqual(game.result.scores, { a: 1, b: 0 });
});

test("all six tables can reach settlement without a browser client taking actions", () => {
  const players = duo.map(player => ({ ...player, bot: true }));
  for (const key of Object.keys(matches)) {
    const { engine, game } = setup(key, { players, seed: 1199 });
    for (let step = 0; step < 180 && !game.result; step += 1) expire(engine, game);
    assert.ok(game.result, key + " should finish through automatic deadlines");
    assert.ok(Object.values(game.result.scores).every(score => Number.isFinite(score) && score >= 0 && score <= 1), key);
  }
});
