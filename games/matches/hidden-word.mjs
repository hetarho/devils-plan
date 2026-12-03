import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { botDueAt, botLevel, scheduleBots } from "../bot-level.mjs";
import {
  board, botDelay, control, engineGame, finish, finishByPoints, group, publicScores, seatFor, step, textEntry,
} from "./private-common.mjs";

const { words, answers } = JSON.parse(gunzipSync(readFileSync(new URL("./word-data/association.json.gz", import.meta.url))));
const wordIndex = new Map(words.map((word, index) => [word, index]));
const answerWords = Object.keys(answers);
const threshold = 95;
const hintLimit = 10;
const selectionTime = 45000;
const hintTime = 15 * 60000;
const guessTime = 5 * 60000;
const revealTime = 6500;
const activeSeats = game => game.seats.filter(seat => !seat.left);
const noun = value => typeof value === "string" ? value.normalize("NFC").trim() : "";
const koreanWord = /^[가-힣]{1,15}$/;
const similarity = (secret, hint) => answers[secret].scores.charCodeAt(wordIndex.get(hint)) - 32;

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
  step(game, "choose", now, selectionTime, botDelay(game));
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

function nextSpeaker(game, now) {
  const id = game.order.slice(game.orderIndex).find(id => seatFor(game, id));
  if (!id) {
    if (game.round === 1) prepareRound(game, 2, now);
    else finishByPoints(game);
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
  game.history.push({ stage: game.stage, rows: revealed.map(({ seat, value, correct }) => ({
    text: seat.name, detail: value.length ? `${value.join(" / ")}${correct ? ` · 정답 +${game.round}점` : ""}` : "미제출",
    tone: correct ? "mint" : undefined,
  })), presenterPoints: hits.length ? 0 : presenterPoints });
  game.showSecret = Boolean(hits.length) || game.stage === 3;
  step(game, "scored", now, revealTime);
}

function maybeScore(game, now) {
  if (guessers(game).every(seat => game.guesses.has(seat.id))) scoreGuesses(game, now);
}

function canSpend(game, id) {
  return !game.spent.has(id) && (game.pieces?.available(id) ?? 0) > 0;
}

function submitGuess(game, id, move, now) {
  if (game.guesses.has(id)) return false;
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
  if (!koreanWord.test(value)) return false;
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
    groups: [group(undefined, [control(draft ? "첫 번째 답만 제출" : "한 단어만 제출하기", { type: "single-guess" })])],
    entry: draft ? textEntry("두 번째 답", { type: "extra-guess" }, "피스 1개로 답 2개 제출") :
      textEntry("첫 번째 답", { type: "draft-guess" }, "두 번째 답 쓰기"),
  };
  return {
    groups: canSpend(game, id) ? [group(undefined, [control("피스 1개로 답 2개 쓰기", { type: "use-piece" }, "gold")])] : [],
    entry: textEntry("추리한 단어", { type: "guess" }, "답 제출"),
  };
}

function titleAndHelp(game, own) {
  const { round, stage, phase, speaker } = game;
  if (phase === "finished") return { title: "히든 워드 결과" };
  if (phase === "envelopes") return { title: "봉투 고르기", help: own?.envelope === undefined ?
    "단어 다섯 개가 든 봉투 하나를 고르세요." : "다른 참가자가 봉투를 고르고 있습니다." };
  if (phase === "choose") return { title: `${round}라운드 · 비밀 단어 고르기`,
    help: own?.word ? "다른 참가자가 비밀 단어를 고르고 있습니다." : "내 봉투에서 이번 라운드에 숨길 단어 하나를 고르세요." };
  const presenter = seatFor(game, speaker);
  const period = `${round}라운드 · ${stage}차`;
  if (phase === "hints") {
    const used = game.hints.filter(hint => hint.stage === stage).length;
    return { title: `${period} · ${presenter.name}의 힌트 제시`,
      help: own === presenter ? `한글 명사를 입력하세요. 고유명사도 쓸 수 있습니다. ${threshold}% 이상이면 추리가 시작됩니다. 이번 차수 힌트 ${used}/${hintLimit}` :
        `출제자가 힌트를 입력하고 있습니다. ${threshold}% 이상이 나오면 추리가 시작됩니다.` };
  }
  if (phase === "guesses") return { title: `${period} · ${presenter.name}의 단어 추리`,
    help: own === presenter ? "다른 참가자들이 답을 쓰고 있습니다." : game.guesses.has(own?.id) ? "답을 제출했습니다." :
      "힌트와 유사도를 보고 정답을 적으세요. 답은 동시에 공개됩니다." };
  const last = game.history.at(-1);
  return { title: game.showSecret ? `${period} · 정답 ${game.secret}` : `${period} · 정답자 없음`,
    help: last.presenterPoints ? `${presenter.name} +${last.presenterPoints}점` : undefined };
}

function playBotGuess(game, seat, now) {
  const level = botLevel(seat, game.botDifficulty);
  const ruledOut = new Set([...game.hints.map(hint => hint.word), seat.word, seat.firstWord]);
  const candidates = answerWords.filter(word => !ruledOut.has(word)).map(word => ({ word,
    error: game.hints.reduce((total, hint) => total + Math.abs(similarity(word, hint.word) - hint.score), 0),
  })).sort((a, b) => a.error - b.error);
  const breadth = { easy: 9, normal: 4, hard: 1 }[level];
  const choice = game.random.pick(candidates.slice(0, breadth));
  game.guesses.set(seat.id, [choice.word]);
  maybeScore(game, now);
}

export const hiddenWord = {
  minimumPlayers: 2,
  hintError(game, value) {
    return hintError(game, noun(value));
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
    const boards = [publicScores(game)];
    const view = { ...titleAndHelp(game, own), phase, dueAt: phase === "finished" ? undefined : game.dueAt, boards };
    if (own?.word) boards.push(board("내 비밀 단어", 1, [{ text: own.word, tone: "gold" }]));
    for (let n = 1; n <= stage; n += 1) {
      const hints = game.hints.filter(hint => hint.stage === n);
      if (hints.length) boards.push(board(`${n}차 공개 힌트`, 3, hints.map(hint => ({ text: hint.word,
        detail: `${hint.score}%${hint.automatic ? " · 자동 공개" : ""}`, tone: hint.score >= threshold ? "mint" : undefined,
      }))));
    }
    for (const result of game.history) boards.push(board(`${result.stage}차 공개 답안`, 3, result.rows));
    if (phase === "finished" && game.showSecret) boards.push(board("마지막 정답", 1, [{ text: game.secret, tone: "gold" }]));
    if (!own) return view;
    if (phase === "envelopes" && own.envelope === undefined) view.groups = [group("봉투", openEnvelopes(game)
      .map(index => control(`${index + 1}번 봉투`, { type: "envelope", index }, "gold")))];
    if (phase === "choose" && !own.word) view.groups = [group("내 봉투", wordChoices(game, own)
      .map(word => control(word, { type: "choose", value: word }, "gold")))];
    if (phase === "hints" && isPresenter) view.entry = textEntry("힌트 단어", { type: "hint" }, "유사도 공개", 15);
    if (phase === "guesses" && !isPresenter && !game.guesses.has(id)) {
      if (game.drafts.has(id)) boards.push(board("내 첫 번째 답", 1, [{ text: game.drafts.get(id), tone: "gold" }]));
      Object.assign(view, guessControls(game, id));
    }
    return view;
  },
  act(game, id, move, now) {
    const own = seatFor(game, id);
    if (!own || !move || now >= game.dueAt) return false;
    if (game.phase === "envelopes" && move.type === "envelope") return chooseEnvelope(game, own, move.index, now);
    if (game.phase === "choose" && move.type === "choose") return chooseWord(game, own, noun(move.value), now);
    if (game.phase === "hints" && id === game.speaker && move.type === "hint") return submitHint(game, noun(move.value), now);
    if (game.phase === "guesses" && id !== game.speaker) return submitGuess(game, id, move, now);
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
        const candidates = unusedNeighbors(game);
        const level = botLevel(speaker, game.botDifficulty);
        const step = game.hints.filter(hint => hint.stage === game.stage).length;
        const weaker = level === "easy" && step < 2 || level === "normal" && step === 0;
        const pool = weaker ? candidates.filter(word => similarity(game.secret, word) < threshold) :
          candidates.filter(word => similarity(game.secret, word) === threshold);
        submitHint(game, game.random.pick(pool.length ? pool : candidates.slice(0, 4)), now);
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
    const remaining = activeSeats(game);
    if (remaining.length <= 1) finish(game, Object.fromEntries(remaining.map(seat => [seat.id, 1])));
    else if (id === game.speaker) nextSpeaker(game, now);
    else if (game.phase === "envelopes" && remaining.every(seat => seat.envelope !== undefined)) prepareRound(game, 1, now);
    else if (game.phase === "choose" && remaining.every(seat => seat.word)) nextSpeaker(game, now);
    else if (game.phase === "guesses") maybeScore(game, now);
  },
};
