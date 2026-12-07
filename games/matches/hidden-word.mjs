import { openSync, readFileSync, readSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { botDueAt, botLevel, levelTable, scheduleBots } from "../bot-level.mjs";
import {
  board, botDelay, control, engineGame, group, publicScores, seatFor, step, textEntry,
} from "./private-common.mjs";
import { settle } from "./private-duels.mjs";

const { words, answers } = JSON.parse(gunzipSync(readFileSync(new URL("./word-data/association.json.gz", import.meta.url))));
const wordIndex = new Map(words.map((word, index) => [word, index]));
const answerWords = Object.keys(answers);
const answerColumns = new Map(answerWords.map((word, column) => [word, column]));
const scoreFile = openSync(new URL("./word-data/scores.bin", import.meta.url), "r");
const scoreRows = Array.from({ length: 128 }, () => ({ index: -1, scores: Buffer.alloc(answerWords.length) }));
// Broadcast values: 95% ends the hints, 10 hints in 15 minutes, 5 minutes to answer, 3 stages, first place takes 4 pieces.
const threshold = 95;
const hintLimit = 10;
const hintTime = 15 * 60000;
const guessTime = 5 * 60000;
const stageLimit = 3;
const firstPrize = 4;
// Before round one the players had 30 minutes with a similarity terminal; that is the cap for choosing the first word.
const prepTime = 30 * 60000;
// The rule card gives no limit for picking an envelope or the second word; the site caps both.
const selectionTime = 45000;
const revealTime = 6500;
const probeLimit = 60;
// Hard already points straight at the word from the first hint, so expert keeps that rule.
const openingHintsByLevel = levelTable({ beginner: 3, easy: 2, normal: 1, hard: 0, expert: 0 });
// Closest-fitting candidates a guessing bot picks among; hard already takes the best fit, so expert keeps it.
const guessBreadth = levelTable({ beginner: 14, easy: 9, normal: 2, hard: 1, expert: 1 });
// Share of guesses where the bot writes the best fit outright instead of picking within its breadth. Only normal uses it:
// its breadth of 2 and of 1 sit far on either side of an even guesser (GAMES-20 calibration).
const guessFocus = levelTable({ beginner: 0, easy: 0, normal: .7, hard: 0, expert: 0 });
const clueScoreWindow = 10;
const activeSeats = game => game.seats.filter(seat => !seat.left);
const noun = value => typeof value === "string" ? value.normalize("NFC").trim() : "";
const koreanWord = /^[가-힣]{1,15}$/;
const percent = score => `${score.toFixed(1)}%`;

function similarity(secret, hint) {
  const index = wordIndex.get(hint);
  const row = scoreRows[index % scoreRows.length];
  if (row.index !== index) {
    const width = row.scores.length;
    if (readSync(scoreFile, row.scores, 0, width, index * width) !== width) {
      throw new Error("Incomplete Hidden Word score row");
    }
    row.index = index;
  }
  return row.scores[answerColumns.get(secret)] / 2;
}

function openEnvelopes(game) {
  return game.envelopes.map((_, index) => index).filter(index => !game.seats.some(seat => seat.envelope === index));
}

function wordChoices(game, seat) {
  return game.envelopes[seat.envelope].filter(word => word !== seat.firstWord);
}

function prepareRound(game, round, now) {
  game.round = round;
  game.speaker = null;
  game.orderIndex = 0;
  game.secret = null;
  game.showSecret = false;
  game.hints = [];
  game.history = [];
  for (const seat of activeSeats(game)) seat.word = null;
  step(game, "choose", now, round === 1 ? prepTime : selectionTime, botDelay(game));
}

function chooseEnvelope(game, seat, index, now) {
  if (seat.envelope !== undefined || !openEnvelopes(game).includes(index)) return false;
  seat.envelope = index;
  if (activeSeats(game).every(player => player.envelope !== undefined)) prepareRound(game, 1, now);
  return true;
}

function startHintStage(game, now) {
  game.guesses = new Map();
  game.wantExtra = new Set();
  game.drafts = new Map();
  step(game, "hints", now, hintTime, botDelay(game));
}

// Rank by points; the rule card names no tiebreak, so equal points keep seat order. First place takes the pieces.
function finishWords(game) {
  const order = activeSeats(game).filter(seat => !seat.house).sort((a, b) => b.points - a.points);
  const top = order[0]?.points ?? 0;
  const bottom = order.at(-1)?.points ?? 0;
  settle(game, order.map(seat => seat.id), id => top === bottom ? Number(top > 0) : (seatFor(game, id).points - bottom) / (top - bottom),
    Object.fromEntries(order.map((seat, place) => [seat.id, `${place + 1}위 · 최종 ${seat.points}점`])),
    order.length ? { [order[0].id]: firstPrize } : undefined);
}

function nextSpeaker(game, now) {
  const id = game.order.slice(game.orderIndex).find(id => seatFor(game, id));
  if (!id) {
    if (game.round === 1) prepareRound(game, 2, now);
    else finishWords(game);
    return;
  }
  game.orderIndex = game.order.indexOf(id) + 1;
  game.speaker = id;
  game.secret = seatFor(game, id).word;
  game.showSecret = false;
  game.stage = 1;
  game.hints = [];
  game.history = [];
  game.spent = new Set();
  startHintStage(game, now);
}

// The prep terminal: a private look at how close any noun is to each word in the seat's own envelope.
function probeWord(game, seat, word) {
  if (!koreanWord.test(word)) return false;
  const scores = wordIndex.has(word) ? game.envelopes[seat.envelope].map(own => similarity(own, word)) : null;
  seat.probes = [...(seat.probes ?? []).filter(row => row.word !== word), { word, scores }].slice(-probeLimit);
  return true;
}

// The last checks lie on the table where my word is chosen: my words once, then each checked word on its own line over
// its similarity to each of them, so a long checked word stays whole and the columns stay my words.
function recentProbeBoard(game, seat) {
  const own = game.envelopes[seat.envelope];
  return { ...board("최근 확인한 단어", own.length, [...own.map(word => ({ text: word, tone: "gold", role: "own" })),
    ...seat.probes.slice(-3).reverse().flatMap(row => [{ text: row.word, detail: row.scores ? undefined : "유사도 데이터 없음", role: "probe" },
      ...(row.scores ?? []).map(score => ({ text: percent(score), tone: score >= threshold ? "mint" : undefined, role: "score" }))])], "word-recent"), role: "table" };
}

// The whole record is consulted in the sheet or the side panel, one column per word of mine at every size.
function probeBoard(game, seat) {
  const own = game.envelopes[seat.envelope];
  return { ...board("내 유사도 확인 기록", own.length + 1, [{ text: "확인한 단어", tone: "muted" },
    ...own.map(word => ({ text: word, tone: "gold", detail: word === seat.firstWord ? "1라운드 사용" : undefined })),
    ...seat.probes.flatMap(row => [{ text: row.word, detail: row.scores ? undefined : "유사도 데이터 없음" },
      ...own.map((_, index) => row.scores ? { text: percent(row.scores[index]), tone: row.scores[index] >= threshold ? "mint" : undefined } : {})])], "word-probes"), role: "info" };
}

function chooseWord(game, seat, word, now) {
  if (seat.word || !wordChoices(game, seat).includes(word)) return false;
  seat.word = word;
  if (game.round === 1) seat.firstWord = word;
  if (activeSeats(game).every(player => player.word)) nextSpeaker(game, now);
  return true;
}

function unusedNeighbors(game) {
  const used = new Set(game.hints.map(hint => hint.word));
  return answers[game.secret].nearest.map(index => words[index]).filter(word => !used.has(word));
}

function pickBotHint(game, speaker) {
  const used = new Set(game.hints.map(hint => hint.word));
  const shortlist = answers[game.secret].botHints ?? answers[game.secret].nearest;
  const candidates = shortlist.map(index => words[index]).filter(word => !used.has(word));
  const level = botLevel(speaker, game.botDifficulty);
  const stageHints = game.hints.filter(hint => hint.stage === game.stage).length;
  const opening = stageHints < openingHintsByLevel[level] - (game.stage - 1);
  const preferred = candidates.filter(word => (similarity(game.secret, word) < threshold) === opening);
  const pool = preferred.length ? preferred : candidates;
  if (opening || !game.hints.length || pool.length < 2) return game.random.pick(pool.slice(0, 3));

  // Break close choices in favor of a clue that narrows the possibilities left by the visible scores.
  const contenders = answerWords.filter(answer => !used.has(answer) && game.hints.every(({ word, score }) =>
    Math.abs(similarity(answer, word) - score) <= clueScoreWindow));
  const ranked = pool.slice(0, 6).map((word, index) => {
    const score = similarity(game.secret, word);
    const remaining = contenders.filter(answer => answer !== word &&
      Math.abs(similarity(answer, word) - score) <= clueScoreWindow).length;
    return { word, cost: remaining + index * contenders.length / 15 };
  }).sort((a, b) => a.cost - b.cost);
  return game.random.pick(ranked.slice(0, 2)).word;
}

function addHint(game, word, automatic = false) {
  const score = similarity(game.secret, word);
  game.hints.push({ word, score, stage: game.stage, automatic });
  return score;
}

function startGuessing(game, now, revealClosest = false) {
  if (revealClosest) addHint(game, unusedNeighbors(game)[0], true);
  step(game, "guesses", now, guessTime, botDelay(game));
}

function hintError(game, word) {
  if (!koreanWord.test(word)) return "한글 단어 하나를 입력해 주세요.";
  if (word === game.secret) return "비밀 단어와 다른 단어를 입력해 주세요.";
  if (game.hints.some(hint => hint.word === word)) return "이미 공개한 힌트예요.";
  if (!wordIndex.has(word)) return "이 단어의 유사도 데이터가 없어요. 다른 단어를 입력해 주세요.";
}

function submitHint(game, word, now) {
  if (hintError(game, word)) return false;
  const score = addHint(game, word);
  if (score >= threshold) startGuessing(game, now);
  else if (game.hints.filter(hint => hint.stage === game.stage).length === hintLimit) startGuessing(game, now, true);
  else game.turn += 1;
  return true;
}

function guessers(game) {
  return activeSeats(game).filter(seat => seat.id !== game.speaker);
}

function scoreGuesses(game, now) {
  const revealed = guessers(game).map(seat => {
    const value = game.guesses.get(seat.id) ?? [game.drafts.get(seat.id)].filter(Boolean);
    if (value.length > 1) {
      game.pieces.spend(seat.id);
      game.spent.add(seat.id);
    }
    return { seat, value, correct: value.includes(game.secret) };
  });
  const hits = revealed.filter(entry => entry.correct);
  const presenterPoints = game.stage * game.round;
  if (hits.length) for (const { seat } of hits) seat.points += game.round;
  else seatFor(game, game.speaker).points += presenterPoints;
  // An answer row reads as the answer first and the seat under it; a right answer carries its points as a caption.
  game.history.push({ stage: game.stage, rows: revealed.map(({ seat, value, correct }) => ({
    text: value.length ? value.join(" / ") : "미제출", detail: seat.name,
    caption: correct ? `정답 +${game.round}점` : undefined, tone: correct ? "mint" : value.length ? undefined : "muted",
  })), gains: hits.length ? hits.map(({ seat }) => ({ name: seat.name, points: game.round })) :
    [{ name: seatFor(game, game.speaker).name, points: presenterPoints }], presenterPoints: hits.length ? 0 : presenterPoints });
  game.showSecret = Boolean(hits.length) || game.stage === stageLimit;
  step(game, "scored", now, revealTime);
}

function maybeScore(game, now) {
  if (guessers(game).every(seat => game.guesses.has(seat.id))) scoreGuesses(game, now);
}

function canSpend(game, id) {
  return !game.spent.has(id) && (game.pieces?.available(id) ?? 0) > 0;
}

function submitGuess(game, id, move, now, reject) {
  if (game.guesses.has(id)) return reject("이미 답을 제출했어요.");
  const draft = game.drafts.get(id);
  if (move.type === "use-piece" && canSpend(game, id) && !draft) {
    game.wantExtra.add(id);
    return true;
  }
  if (move.type === "single-guess" && game.wantExtra.has(id)) {
    game.wantExtra.delete(id);
    if (draft) game.guesses.set(id, [draft]);
    maybeScore(game, now);
    return true;
  }
  const value = noun(move.value).replace(/\s+/g, "");
  if (move.type === "use-piece" && !canSpend(game, id)) return reject("이 단어에 쓸 수 있는 피스가 없어요.");
  if (move.type === "extra-guess" && draft && value === draft) return reject("두 번째 답은 첫 번째 답과 다른 단어로 써 주세요.");
  if (!koreanWord.test(value)) return reject("답은 한글 단어 하나로 입력해 주세요.");
  if (move.type === "draft-guess" && game.wantExtra.has(id) && !draft) {
    game.drafts.set(id, value);
    return true;
  }
  if (move.type === "guess" && !game.wantExtra.has(id)) game.guesses.set(id, [value]);
  else if (move.type === "extra-guess" && draft && value !== draft && canSpend(game, id)) game.guesses.set(id, [draft, value]);
  else return false;
  maybeScore(game, now);
  return true;
}

function guessControls(game, id) {
  const draft = game.drafts.get(id);
  if (game.wantExtra.has(id)) return {
    groups: [{ ...group(undefined, [control(draft ? "첫 번째 답만 제출" : "한 단어만 제출하기", { type: "single-guess" })]), style: "word-guess" }],
    // The first answer stands in the entry's own label, where the second is written, instead of on a board of its own.
    entry: draft ? textEntry(`두 번째 답 · 첫 번째 답 ${draft}`, { type: "extra-guess" }, "피스 1개로 답 2개 제출") :
      textEntry("첫 번째 답", { type: "draft-guess" }, "두 번째 답 쓰기"),
  };
  return {
    groups: canSpend(game, id) ? [{ ...group(undefined, [control("피스 1개로 답 2개 쓰기", { type: "use-piece" }, "gold")]), style: "word-guess" }] : [],
    entry: textEntry("추리한 단어", { type: "guess" }, "답 제출"),
  };
}

function titleAndHelp(game, own) {
  const { round, stage, phase, speaker } = game;
  if (phase === "finished") return { title: "히든 워드 결과" };
  if (phase === "envelopes") return { title: "봉투 고르기", help: own?.envelope === undefined ?
    "명사 다섯 개가 든 봉투 여섯 개 중 하나를 골라요." : "다른 참가자가 봉투를 고르고 있어요." };
  if (phase === "choose") return { title: round === 1 ? "1라운드 준비 · 유사도 확인과 비밀 단어 고르기" : `${round}라운드 · 비밀 단어 고르기`,
    help: (own?.word ? "다른 참가자가 비밀 단어를 고르고 있어요." : round === 1 ? "내 봉투에서 1라운드에 숨길 단어 하나를 골라요." :
      "남은 네 단어 중 2라운드에 숨길 단어 하나를 골라요. 2라운드는 모든 승점이 2배예요.") +
      (round === 1 && own ? " 모두가 고르기 전까지 단어를 입력해 내 봉투 단어들과의 유사도를 미리 확인할 수 있어요." : "") };
  const presenter = seatFor(game, speaker);
  const period = `${round}라운드 · ${stage}차`;
  if (phase === "hints") {
    return { title: `${period} · ${presenter.name}의 힌트 제시`,
      help: own === presenter ? `한글 명사를 입력해요. 고유명사도 쓸 수 있어요. ${threshold}% 이상이면 바로 추리가 시작돼요. ` +
        `${hintLimit}개 안에 나오지 않거나 시간이 끝나면 가장 가까운 단어가 공개돼요.` :
        `출제자가 힌트를 입력하고 있어요. ${threshold}% 이상이 나오거나 힌트 ${hintLimit}개가 끝나면 추리가 시작돼요.` };
  }
  if (phase === "guesses") return { title: `${period} · ${presenter.name}의 단어 추리`,
    help: own === presenter ? "다른 참가자들이 답을 쓰고 있어요." : game.guesses.has(own?.id) ? "답을 제출했어요." :
      `힌트와 유사도를 보고 정답을 적어요. 답은 동시에 공개돼요. 맞히면 ${round}점, 아무도 못 맞히면 출제자가 ${stage * round}점을 얻어요.` };
  const last = game.history.at(-1);
  return { title: game.showSecret ? `${period} · 정답 ${game.secret}` : `${period} · 정답자 없음`,
    help: last.presenterPoints ? `${presenter.name} +${last.presenterPoints}점` : undefined };
}

// What the hint and the answer rest on, kept on the table: the hints of this stage against the limit and the threshold
// while hints are given, and the points at stake (scoreGuesses) while hints are given and answers written.
function gaugeBoard(game) {
  const { stage, round, phase } = game;
  const cells = phase === "hints" ? [
    { text: `${game.hints.filter(hint => hint.stage === stage).length}/${hintLimit}`, detail: "힌트", role: "count" },
    { text: `${threshold}% 이상이면 바로 추리`, role: "threshold" },
  ] : [];
  cells.push({ text: `맞히면 +${round}점`, role: "stake", tone: "mint" },
    { text: `아무도 못 맞히면 출제자 +${stage * round}점`, role: "stake" });
  return { ...board("판돈", cells.length, cells, "word-gauge"), role: "table", keep: true };
}

// The seats on the table in seat order, with their match points, mine marked, the seat setting now and the seats that
// have set this round. The order of the seats still to set is not shown: nobody has seen it yet. Neither the label nor
// the style reads as a roster to the shared fit, which would put the seats away first; on an upright phone the answers
// of earlier stages go before them.
function seatBoard(game, own) {
  const setting = ["hints", "guesses", "scored"].includes(game.phase) ? game.speaker : undefined;
  const done = new Set(setting ? game.order.slice(0, game.order.indexOf(setting)) : []);
  return { ...board("자리", game.seats.length, game.seats.map(seat => {
    const state = seat.id === setting ? "setting" : done.has(seat.id) ? "done" : undefined;
    const mark = { setting: "출제 중", done: "출제 완료" }[state];
    // `state` names the same mark for the picture beside it (match-art.js); the caption stays the words.
    return { text: seat.name, detail: seat.left ? "자리 비움" : `${seat.points}점`, tone: seat.left ? "empty" : undefined,
      role: seat === own ? "me" : "seat", caption: seat === own ? ["나", mark].filter(Boolean).join(" · ") : mark, ...(state && { state }) };
  }), "word-players"), role: "table" };
}

// Every hint of the word in play is one record, in the order given, each stage opened by its mark. It never leaves the table.
function hintBoard(game) {
  const cells = [];
  for (let n = 1; n <= game.stage; n += 1) {
    const hints = game.hints.filter(hint => hint.stage === n);
    if (!hints.length) continue;
    cells.push({ text: `${n}차`, tone: "muted", role: "stage" });
    for (const hint of hints) cells.push({ text: hint.word, detail: `${percent(hint.score)}${hint.automatic ? " · 자동 공개" : ""}`,
      tone: hint.score >= threshold ? "mint" : undefined, role: "hint" });
  }
  return { ...board("공개 힌트", 4, cells, "word-hints"), keep: true };
}

// The answers revealed so far, stage by stage: the answer as the main text and the seat under it.
function answerBoard(game) {
  return board("공개 답안", 4, game.history.flatMap(result => [{ text: `${result.stage}차`, tone: "muted", role: "stage" },
    ...result.rows.map(row => ({ ...row, role: "answer" }))]), "word-answers");
}

// The outcome of the stage just revealed: the correct word or that nobody had it, then who gained how many points.
function resultBoard(game) {
  const last = game.history.at(-1);
  return { ...board("이번 공개", 1, [{ text: game.showSecret ? `정답 ${game.secret}` : "정답자 없음", tone: "gold", role: "result" },
    ...last.gains.map(gain => ({ text: gain.name, detail: `+${gain.points}점`, role: "gain" }))], "word-result"), keep: true };
}

function playBotGuess(game, seat, now) {
  const level = botLevel(seat, game.botDifficulty);
  const ruledOut = new Set([...game.hints.map(hint => hint.word), seat.word, seat.firstWord]);
  const candidates = answerWords.filter(word => !ruledOut.has(word)).map(word => ({ word,
    error: game.hints.reduce((total, hint) => total + Math.abs(similarity(word, hint.word) - hint.score), 0),
  })).sort((a, b) => a.error - b.error);
  const focused = guessFocus[level] > 0 && game.random.int(1, 1000) <= guessFocus[level] * 1000;
  const choice = focused ? candidates[0] : game.random.pick(candidates.slice(0, guessBreadth[level]));
  game.guesses.set(seat.id, [choice.word]);
  maybeScore(game, now);
}

export const hiddenWord = {
  minimumPlayers: 2,
  hintError(game, value) {
    return hintError(game, noun(value));
  },
  // Shown similarity of a hint for a hidden word, or undefined when the data has no such pair.
  similarity(secret, value) {
    return Object.hasOwn(answers, secret) && wordIndex.has(noun(value)) ? similarity(secret, noun(value)) : undefined;
  },
  create(options) {
    const game = engineGame(options, true);
    const pool = game.random.shuffle(answerWords);
    game.envelopes = Array.from({ length: 6 }, (_, index) => pool.slice(index * 5, index * 5 + 5));
    game.order = game.random.shuffle(game.seats).map(seat => seat.id);
    game.round = 1;
    game.hints = [];
    game.history = [];
    game.pieces = options.pieces;
    step(game, "envelopes", options.now, selectionTime, botDelay(game));
    return game;
  },
  view(game, id) {
    const own = seatFor(game, id);
    const { phase, stage, speaker } = game;
    const isPresenter = id === speaker;
    const boards = [];
    const view = { ...titleAndHelp(game, own), phase, dueAt: phase === "finished" ? undefined : game.dueAt, boards, layout: "word" };
    if (phase === "hints" || phase === "guesses") boards.push(gaugeBoard(game));
    if (phase === "scored") boards.push(resultBoard(game));
    // The seats stand first on screen (match.css) but after the gauge or the reveal here, so that the shared fit takes
    // the answers and my word away before them.
    boards.push(phase === "finished" ? publicScores(game) : seatBoard(game, own));
    // My own word comes first so that it can stand in the header line of the hints (match.css).
    if (own?.word) boards.push(board("내 비밀 단어", 1, [{ text: own.word, tone: "gold", role: "secret" }], "word-secret"));
    if (game.hints.length) boards.push(hintBoard(game));
    if (game.history.length) boards.push(answerBoard(game));
    if (phase === "finished" && game.showSecret) boards.push(board("마지막 정답", 1, [{ text: game.secret, tone: "gold", role: "last-answer" }]));
    if (!own) return view;
    if (phase === "envelopes" && own.envelope === undefined) view.groups = [group("봉투", openEnvelopes(game)
      .map(index => control(`${index + 1}번 봉투`, { type: "envelope", index }, "gold")))];
    if (phase === "choose" && !own.word) view.groups = [group("내 봉투", wordChoices(game, own)
      .map(word => control(word, { type: "choose", value: word }, "gold")))];
    if (phase === "choose" && game.round === 1) view.entry = textEntry("유사도를 확인할 단어", { type: "probe" }, "유사도 확인", 15);
    if (own.probes?.length && phase === "choose") boards.push(recentProbeBoard(game, own));
    if (own.probes?.length && (phase === "choose" || phase === "hints" && isPresenter)) boards.push(probeBoard(game, own));
    if (phase === "hints" && isPresenter) view.entry = textEntry("힌트 단어", { type: "hint" }, "유사도 공개", 15);
    if (phase === "guesses" && !isPresenter && !game.guesses.has(id)) {
      Object.assign(view, guessControls(game, id));
    }
    return view;
  },
  act(game, id, move, now, reject = () => false) {
    const own = seatFor(game, id);
    if (!own || !move || now >= game.dueAt) return false;
    if (game.phase === "envelopes" && move.type === "envelope") {
      return chooseEnvelope(game, own, move.index, now) || reject("아직 아무도 가져가지 않은 봉투를 골라 주세요.");
    }
    if (game.phase === "choose" && move.type === "choose") {
      return chooseWord(game, own, noun(move.value), now) || reject("이번 라운드에 쓸 수 있는 단어를 내 봉투에서 골라 주세요.");
    }
    if (game.phase === "choose" && game.round === 1 && move.type === "probe") {
      return probeWord(game, own, noun(move.value)) || reject("유사도를 확인할 한글 단어를 하나 입력해 주세요.");
    }
    if (game.phase === "hints" && id === game.speaker && move.type === "hint") {
      const word = noun(move.value);
      return submitHint(game, word, now) || reject(hintError(game, word));
    }
    if (game.phase === "guesses" && id !== game.speaker) return submitGuess(game, id, move, now, reject);
    return false;
  },
  advance(game, now) {
    const phase = game.phase;
    if (phase === "finished") return;
    const expired = now >= game.dueAt;
    const ready = seat => expired || (seat.bot && now >= botDueAt(game, seat));
    if (phase === "envelopes" || phase === "choose") {
      for (const seat of activeSeats(game)) {
        if (game.phase !== phase) break;
        if (!ready(seat)) continue;
        if (phase === "envelopes" && seat.envelope === undefined) chooseEnvelope(game, seat, game.random.pick(openEnvelopes(game)), now);
        if (phase === "choose" && !seat.word) chooseWord(game, seat, game.random.pick(wordChoices(game, seat)), now);
      }
    } else if (phase === "hints") {
      const speaker = seatFor(game, game.speaker);
      if (expired) startGuessing(game, now, true);
      else if (ready(speaker)) {
        const hint = pickBotHint(game, speaker);
        if (hint) submitHint(game, hint, now);
        if (game.phase === phase) scheduleBots(game, now, botDelay(game));
      }
    } else if (phase === "guesses") {
      if (expired) scoreGuesses(game, now);
      else for (const seat of guessers(game)) {
        if (game.phase !== phase) break;
        if (ready(seat) && !game.guesses.has(seat.id)) playBotGuess(game, seat, now);
      }
    } else if (phase === "scored" && expired) {
      if (game.showSecret) nextSpeaker(game, now);
      else {
        game.stage += 1;
        startHintStage(game, now);
      }
    }
  },
  leave(game, id, now) {
    const seat = seatFor(game, id);
    if (!seat || game.phase === "finished") return;
    seat.left = true;
    seat.leftAt = game.exits = (game.exits ?? 0) + 1;
    const remaining = activeSeats(game);
    if (remaining.length <= 1) settle(game, remaining.map(seat => seat.id), () => 1);
    else if (id === game.speaker) nextSpeaker(game, now);
    else if (game.phase === "envelopes" && remaining.every(seat => seat.envelope !== undefined)) prepareRound(game, 1, now);
    else if (game.phase === "choose" && remaining.every(seat => seat.word)) nextSpeaker(game, now);
    else if (game.phase === "guesses") maybeScore(game, now);
  },
};
