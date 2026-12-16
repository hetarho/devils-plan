// Hidden Word (히든 워드, GAMES-1, GAMES-16): every seat hides a noun from an envelope, the others read the
// similarity of the presenter's hints and write the hidden word. Ported from games/matches/hidden-word.mjs (ARCH-13).
// State is plain data, the RNG state included: the legacy Maps and Sets (guesses, drafts, wanting a second answer,
// seats that spent a piece) are records and lists keyed by seat id. The word similarity table is data, not state: it is
// handed in once with `setWordData` (the engine reads no file), and the state holds only the words it chose.

import { botDueAt, botLevel, levelTable } from '../bots.ts';
import { int as drawInt, pick, shuffle } from '../rng.ts';
import type { GameEngine, Millis, Seat, SeatInfo, Step, Viewer } from '../types.ts';
import { cloneState, nextAfter, resultBySeat, seatId, UNAVAILABLE } from './shared/match.ts';
import { botDelay, engineGame, settle, step } from './shared/private.ts';
import { required } from './shared/required.ts';
import {
  activeSeats,
  canSpend,
  has,
  HINT_LIMIT,
  openEnvelopes,
  seatFor,
  wordChoices,
  type WordCompassAction,
  type WordCompassOptions,
  type WordCompassState,
  type WordCompassView,
  type WordSeat,
} from './word-compass/model.ts';
import { view } from './word-compass/view.ts';
import {
  LEGACY_WORD_EDITION,
  data,
  dealableWords,
  editionOf,
  hintForm,
  scoreGap,
  similarity,
  stepsOf,
  THRESHOLD,
  WORD_LENGTH,
} from './word-compass/words.ts';

export {
  CURRENT_WORD_EDITION,
  LEGACY_WORD_EDITION,
  dealableAnswers,
  editionOf,
  hasWordEdition,
  setWordData,
  wordDataFrom,
} from './word-compass/words.ts';
export type { WordData, WordTable } from './word-compass/words.ts';

// 2: the view names the objects the screen draws (role on my word, the last answer and the entry holding my first
// answer; state on the seat setting now and the seats that have set).
// 3: the entry holding my first answer carries that answer as its own `word`, which the screen lays on a word slip
// beside the label; the label text, the field's accessible name, stays whole.
// 4: the association data scores each hint by one similarity and one monotone curve (GAMES-16), so the same seed and
// inputs give other hints, scores and bot choices.
// 5: new games deal from the 2,012-answer edition with directional scores (GAMES-16, GAMES-22), and only its answers
// with five or more other words at 95%: other hints, scores, envelopes and bot choices for the same seed. A game
// without an edition field is still a version-4 game and plays on the original 500-answer table.
// 6: new games deal from `expanded-2012-v2`, whose display scale rises evenly above 94% instead of in one wide step, so
// more close words reach 95% (972 dealable answers instead of 691): other scores, envelopes and bot choices.
// 7: a shared practice precedes the envelope pick and replaces the private envelope probe (GAMES-29).
// 8: new games deal from `expanded-2012-v2-tenths`, which scores in steps of 0.1, and only its answers with ten or more
// hints above 95.0 that do not contain them (435 instead of 972): other scores, envelopes and bot choices for the same
// seed. A computer presenter and the automatic clue never give a word that contains the hidden word, and the automatic
// clue takes an everyday word that starts guessing before a rarer one with a higher score (GAMES-30). The original table
// keeps its earlier choices.
// 9: new games deal from `expanded-2112-v2-tenths`, with 100 more answers and 68,234 more hint words, each also typed
// with the spaces its dictionary lists (540 dealable answers instead of 435). Earlier pairs keep their scores, but the
// same seed gives other envelopes and bot choices.
export const ENGINE_VERSION = 9;

export type {
  WordCompassAction,
  WordCompassOptions,
  WordCompassState,
  WordCompassView,
  WordResult,
  WordSeat,
} from './word-compass/model.ts';

const STAGE_LIMIT = 3;
const HINT_TIME = 15 * 60000;
const GUESS_TIME = 5 * 60000;
const FIRST_PRIZE = 4;
const PRACTICE_TIME = 5 * 60000;
// Players have 30 minutes to choose their first hidden word.
const PREP_TIME = 30 * 60000;
// The rule card gives no limit for picking an envelope or the second word; the site caps both.
const SELECTION_TIME = 45000;
const REVEAL_TIME = 6500;
const PRACTICE_LIMIT = 60;
// Hard already points straight at the word from the first hint, so expert keeps that rule.
const OPENING_HINTS = levelTable({ beginner: 3, easy: 2, normal: 1, hard: 0, expert: 0 });
// Closest-fitting candidates a guessing bot picks among; hard already takes the best fit, so expert keeps it.
const GUESS_BREADTH = levelTable({ beginner: 14, easy: 9, normal: 2, hard: 1, expert: 1 });
// Share of guesses where the bot writes the best fit outright instead of picking within its breadth. Only normal uses it:
// its breadth of 2 and of 1 sit far on either side of an even guesser (GAMES-20 calibration).
const GUESS_FOCUS = levelTable({ beginner: 0, easy: 0, normal: 0.7, hard: 0, expert: 0 });
/** Percentage points between two scores that still look alike to a computer presenter. */
const CLUE_SCORE_WINDOW = 10;
const KOREAN_WORD = new RegExp(`^[가-힣]{1,${String(WORD_LENGTH)}}$`);

// ---- helpers ------------------------------------------------------------------------------------------------------

const ENVELOPES = 6;
const ENVELOPE_SIZE = 5;

const noun = (value: unknown): string =>
  typeof value === 'string' ? value.normalize('NFC').trim() : '';
/** A typed hint or practice 문제 as its hint word; text that is no single word is empty, which `hintWordError` refuses. */
const typedHint = (game: WordCompassState, value: unknown): string =>
  hintForm(game, noun(value)) ?? '';
const dueOf = (game: WordCompassState, seat: WordSeat): number => botDueAt(game, seat) ?? Infinity;

/** One element of a list; an empty list draws once and gives nothing, as the legacy source did. */
function draw<T>(game: WordCompassState, values: readonly T[]): T | undefined {
  if (values.length) return pick(game.rng, values);
  drawInt(game.rng, 0, -1);
  return undefined;
}

// ---- the match ----------------------------------------------------------------------------------------------------

const practiceComplete = (game: WordCompassState): boolean =>
  activeSeats(game).every((seat) => seat.bot || seat.practiced);

function startEnvelopes(game: WordCompassState, now: Millis): void {
  for (const seat of game.seats) {
    delete seat.practice;
    delete seat.practiced;
  }
  step(game, 'envelopes', now, SELECTION_TIME, botDelay(game));
}

function prepareRound(game: WordCompassState, round: number, now: Millis): void {
  game.round = round;
  game.speaker = null;
  game.orderIndex = 0;
  game.secret = null;
  game.showSecret = false;
  game.hints = [];
  game.history = [];
  for (const seat of activeSeats(game)) seat.word = null;
  step(game, 'choose', now, round === 1 ? PREP_TIME : SELECTION_TIME, botDelay(game));
}

function chooseEnvelope(
  game: WordCompassState,
  seat: WordSeat,
  index: unknown,
  now: Millis,
): boolean {
  if (seat.envelope !== undefined || !openEnvelopes(game).includes(index as number)) return false;
  seat.envelope = index as number;
  if (activeSeats(game).every((player) => player.envelope !== undefined))
    prepareRound(game, 1, now);
  return true;
}

function startHintStage(game: WordCompassState, now: Millis): void {
  game.guesses = {};
  game.wantExtra = [];
  game.drafts = {};
  step(game, 'hints', now, HINT_TIME, botDelay(game));
}

// Rank by points; the rule card names no tiebreak, so equal points keep seat order. First place takes the pieces.
function finishWords(game: WordCompassState): void {
  const order = activeSeats(game)
    .filter((seat) => !seat.house)
    .sort((a, b) => b.points - a.points);
  const top = order[0]?.points ?? 0;
  const bottom = order.at(-1)?.points ?? 0;
  const first = order[0];
  settle(
    game,
    order.map((seat) => seat.id),
    (id) =>
      top === bottom
        ? Number(top > 0)
        : (required(seatFor(game, id), 'seat').points - bottom) / (top - bottom),
    Object.fromEntries(
      order.map((seat, place) => [
        seat.id,
        `${String(place + 1)}위 · 최종 ${String(seat.points)}점`,
      ]),
    ),
    first ? { [first.id]: FIRST_PRIZE } : undefined,
  );
}

function nextSpeaker(game: WordCompassState, now: Millis): void {
  const id = game.order.slice(game.orderIndex).find((candidate) => seatFor(game, candidate));
  if (!id) {
    if (game.round === 1) prepareRound(game, 2, now);
    else finishWords(game);
    return;
  }
  game.orderIndex = game.order.indexOf(id) + 1;
  game.speaker = id;
  game.secret = required(seatFor(game, id), 'speaker').word ?? null;
  game.showSecret = false;
  game.stage = 1;
  game.hints = [];
  game.history = [];
  game.spent = [];
  startHintStage(game, now);
}

function chooseWord(game: WordCompassState, seat: WordSeat, word: string, now: Millis): boolean {
  if (seat.word || !wordChoices(game, seat).includes(word)) return false;
  seat.word = word;
  if (game.round === 1) seat.firstWord = word;
  if (activeSeats(game).every((player) => player.word)) nextSpeaker(game, now);
  return true;
}

/**
 * The unused words among `hints` that a computer presenter or the automatic clue may give for the hidden word, in order:
 * none that contains it, except on the original table, whose stored games replay as they were played.
 */
function givable(game: WordCompassState, hints: readonly number[]): string[] {
  const secret = required(game.secret, 'secret');
  const { words } = data(game).data;
  const legacy = editionOf(game) === LEGACY_WORD_EDITION;
  const used = new Set(game.hints.map((hint) => hint.word));
  return hints
    .map((index) => required(words[index], 'word'))
    .filter((word) => !used.has(word) && (legacy || !word.includes(secret)));
}

/**
 * The clue shown when a stage's hints end below THRESHOLD. The presenter shortlist runs from everyday words to rarer ones
 * among those that start guessing (word-data/presenter_hints.py), so its first such word is taken, then its
 * highest-scoring word, then the closest word of all. The original table always shows the closest word.
 */
function automaticClue(game: WordCompassState): string {
  const secret = required(game.secret, 'secret');
  const { nearest, botHints = [] } = required(data(game).data.answers[secret], 'answer');
  if (editionOf(game) !== LEGACY_WORD_EDITION) {
    const listed = givable(game, botHints).map((word) => ({
      word,
      score: similarity(game, secret, word),
    }));
    const clue =
      listed.find(({ score }) => score >= THRESHOLD) ??
      listed.sort((a, b) => b.score - a.score).at(0);
    if (clue) return clue.word;
  }
  return required(givable(game, nearest)[0], 'closest word');
}

function pickBotHint(game: WordCompassState, speaker: WordSeat): string | undefined {
  const secret = required(game.secret, 'secret');
  const { data: source, answerWords } = data(game);
  const used = new Set(game.hints.map((hint) => hint.word));
  const entry = required(source.answers[secret], 'answer');
  const candidates = givable(game, entry.botHints ?? entry.nearest);
  const level = botLevel(speaker, game.botDifficulty);
  const stageHints = game.hints.filter((hint) => hint.stage === game.stage).length;
  const opening = stageHints < OPENING_HINTS[level] - (game.stage - 1);
  const preferred = candidates.filter(
    (word) => similarity(game, secret, word) < THRESHOLD === opening,
  );
  const pool = preferred.length ? preferred : candidates;
  if (opening || !game.hints.length || pool.length < 2) return draw(game, pool.slice(0, 3));

  // Break close choices in favor of a clue that narrows the possibilities left by the visible scores.
  const scoreWindow = CLUE_SCORE_WINDOW * stepsOf(source);
  const contenders = answerWords.filter(
    (answer) =>
      !used.has(answer) &&
      game.hints.every(({ word, score }) => scoreGap(game, answer, word, score) <= scoreWindow),
  );
  const ranked = pool
    .slice(0, 6)
    .map((word, index) => {
      const score = similarity(game, secret, word);
      const remaining = contenders.filter(
        (answer) => answer !== word && scoreGap(game, answer, word, score) <= scoreWindow,
      ).length;
      return { word, cost: remaining + (index * contenders.length) / 15 };
    })
    .sort((a, b) => a.cost - b.cost);
  return draw(game, ranked.slice(0, 2))?.word;
}

function addHint(game: WordCompassState, word: string, automatic = false): number {
  const score = similarity(game, required(game.secret, 'secret'), word);
  game.hints.push({ word, score, stage: game.stage, automatic });
  return score;
}

function startGuessing(game: WordCompassState, now: Millis, automatic = false): void {
  if (automatic) addHint(game, automaticClue(game), true);
  step(game, 'guesses', now, GUESS_TIME, botDelay(game));
}

function hintWordError(
  game: WordCompassState,
  word: string,
  secret: string | null,
): string | undefined {
  if (!KOREAN_WORD.test(word)) return '한글 단어 하나를 입력해 주세요.';
  if (word === secret) return '비밀 단어와 다른 단어를 입력해 주세요.';
  if (!data(game).wordIndex.has(word))
    return '이 단어의 유사도 데이터가 없어요. 다른 단어를 입력해 주세요.';
  return undefined;
}

function hintError(game: WordCompassState, word: string): string | undefined {
  return (
    hintWordError(game, word, game.secret) ??
    (game.hints.some((hint) => hint.word === word) ? '이미 공개한 힌트예요.' : undefined)
  );
}

function practiceScore(
  game: WordCompassState,
  seat: WordSeat,
  answer: string,
  hint: string,
): true | string {
  if (!data(game).answerColumns.has(answer))
    return '이 게임의 정답 목록에 있는 단어를 테스트할 정답으로 입력해 주세요.';
  const reason = hintWordError(game, hint, answer);
  if (reason) return reason;
  const earlier = (seat.practice ?? []).filter((row) => row.answer !== answer || row.hint !== hint);
  const score = similarity(game, answer, hint);
  seat.practice = [...earlier, { answer, hint, score }].slice(-PRACTICE_LIMIT);
  return true;
}

function submitHint(game: WordCompassState, word: string, now: Millis): boolean {
  if (hintError(game, word)) return false;
  const score = addHint(game, word);
  if (score >= THRESHOLD) startGuessing(game, now);
  else if (game.hints.filter((hint) => hint.stage === game.stage).length === HINT_LIMIT) {
    startGuessing(game, now, true);
  } else game.turn += 1;
  return true;
}

const guessers = (game: WordCompassState): WordSeat[] =>
  activeSeats(game).filter((seat) => seat.id !== game.speaker);

function scoreGuesses(game: WordCompassState, now: Millis): void {
  const secret = required(game.secret, 'secret');
  const revealed = guessers(game).map((seat) => {
    const value = has(game.guesses, seat.id)
      ? required(game.guesses[seat.id], 'answers')
      : [game.drafts[seat.id]].filter((draft): draft is string => Boolean(draft));
    if (value.length > 1) {
      game.pieces[seat.id] = (game.pieces[seat.id] ?? 0) - 1;
      game.spent.push(seat.id);
    }
    return { seat, value, correct: value.includes(secret) };
  });
  const hits = revealed.filter((entry) => entry.correct);
  const presenter = required(seatFor(game, game.speaker), 'presenter');
  const presenterPoints = game.stage * game.round;
  if (hits.length) for (const { seat } of hits) seat.points += game.round;
  else presenter.points += presenterPoints;
  // An answer row reads as the answer first and the seat under it; a right answer carries its points as a caption.
  game.history.push({
    stage: game.stage,
    rows: revealed.map(({ seat, value, correct }) => ({
      text: value.length ? value.join(' / ') : '미제출',
      detail: seat.name,
      caption: correct ? `정답 +${String(game.round)}점` : undefined,
      tone: correct ? 'mint' : value.length ? undefined : 'muted',
    })),
    gains: hits.length
      ? hits.map(({ seat }) => ({ name: seat.name, points: game.round }))
      : [{ name: presenter.name, points: presenterPoints }],
    presenterPoints: hits.length ? 0 : presenterPoints,
  });
  game.showSecret = Boolean(hits.length) || game.stage === STAGE_LIMIT;
  step(game, 'scored', now, REVEAL_TIME);
}

function maybeScore(game: WordCompassState, now: Millis): void {
  if (guessers(game).every((seat) => has(game.guesses, seat.id))) scoreGuesses(game, now);
}

function submitGuess(
  game: WordCompassState,
  id: string,
  move: WordCompassAction,
  now: Millis,
): true | string | false {
  if (has(game.guesses, id)) return '이미 답을 제출했어요.';
  const draft = game.drafts[id];
  if (move.type === 'use-piece' && canSpend(game, id) && !draft) {
    game.wantExtra.push(id);
    return true;
  }
  if (move.type === 'single-guess' && game.wantExtra.includes(id)) {
    game.wantExtra = game.wantExtra.filter((seat) => seat !== id);
    if (draft) game.guesses[id] = [draft];
    maybeScore(game, now);
    return true;
  }
  const value = noun(move.value).replace(/\s+/g, '');
  if (move.type === 'use-piece' && !canSpend(game, id))
    return '이 단어에 쓸 수 있는 피스가 없어요.';
  if (move.type === 'extra-guess' && draft && value === draft) {
    return '두 번째 답은 첫 번째 답과 다른 단어로 써 주세요.';
  }
  if (!KOREAN_WORD.test(value)) return '답은 한글 단어 하나로 입력해 주세요.';
  if (move.type === 'draft-guess' && game.wantExtra.includes(id) && !draft) {
    game.drafts[id] = value;
    return true;
  }
  if (move.type === 'guess' && !game.wantExtra.includes(id)) game.guesses[id] = [value];
  else if (move.type === 'extra-guess' && draft && value !== draft && canSpend(game, id)) {
    game.guesses[id] = [draft, value];
  } else return false;
  maybeScore(game, now);
  return true;
}

function playBotGuess(game: WordCompassState, seat: WordSeat, now: Millis): void {
  const level = botLevel(seat, game.botDifficulty);
  const ruledOut = new Set<string | null | undefined>([
    ...game.hints.map((hint) => hint.word),
    seat.word,
    seat.firstWord,
  ]);
  const candidates = data(game)
    .answerWords.filter((word) => !ruledOut.has(word))
    .map((word) => ({
      word,
      error: game.hints.reduce(
        (total, hint) => total + scoreGap(game, word, hint.word, hint.score),
        0,
      ),
    }))
    .sort((a, b) => a.error - b.error);
  const focused = GUESS_FOCUS[level] > 0 && drawInt(game.rng, 1, 1000) <= GUESS_FOCUS[level] * 1000;
  const choice = required(
    focused ? candidates[0] : draw(game, candidates.slice(0, GUESS_BREADTH[level])),
    'guess',
  );
  game.guesses[seat.id] = [choice.word];
  maybeScore(game, now);
}

// ---- engine -------------------------------------------------------------------------------------------------------

function create(
  options: WordCompassOptions,
  seed: number,
  infos: readonly SeatInfo[],
  now: Millis,
): WordCompassState {
  const base = engineGame(
    {
      players: infos.map((info, index) => ({
        id: seatId(index),
        name: info.name,
        bot: info.bot,
        botDifficulty: info.botDifficulty,
      })),
      seed,
      difficulty: options.difficulty ?? 'normal',
      botDifficulty: options.botDifficulty,
      rounds: options.rounds,
    },
    true,
  );
  const game: WordCompassState = {
    seats: base.seats,
    rng: base.rng,
    difficulty: base.difficulty,
    botDifficulty: base.botDifficulty,
    limit: base.limit,
    phase: base.phase,
    round: 1,
    turn: base.turn,
    edition: options.edition ?? LEGACY_WORD_EDITION,
    envelopes: [],
    order: [],
    speaker: null,
    orderIndex: 0,
    secret: null,
    showSecret: false,
    stage: 0,
    hints: [],
    history: [],
    guesses: {},
    wantExtra: [],
    drafts: {},
    spent: [],
    pieces: Object.fromEntries(
      base.seats.map((seat, index) => [seat.id, options.pieces?.[index] ?? 0]),
    ),
  };
  const barred = new Set(options.exclude);
  const eligible = dealableWords(editionOf(game), data(game)).filter((word) => !barred.has(word));
  if (eligible.length < ENVELOPES * ENVELOPE_SIZE) {
    throw new RangeError('not enough unused words for six envelopes');
  }
  const pool = shuffle(game.rng, eligible);
  game.envelopes = Array.from({ length: ENVELOPES }, (_, index) =>
    pool.slice(index * ENVELOPE_SIZE, (index + 1) * ENVELOPE_SIZE),
  );
  game.order = shuffle(
    game.rng,
    game.seats.map((seat) => seat.id),
  );
  if (practiceComplete(game)) startEnvelopes(game, now);
  else step(game, 'practice', now, PRACTICE_TIME);
  return game;
}

function act(
  game: WordCompassState,
  id: string,
  move: WordCompassAction | undefined,
  now: Millis,
): true | string | false {
  const own = seatFor(game, id);
  if (!own || !move || now >= (game.dueAt ?? Infinity)) return false;
  if (game.phase === 'practice') {
    if (own.bot || own.practiced) return false;
    if (move.type === 'practice')
      return practiceScore(game, own, noun(move.answer), typedHint(game, move.hint));
    if (move.type !== 'practice-done') return false;
    own.practiced = true;
    if (practiceComplete(game)) startEnvelopes(game, now);
    return true;
  }
  if (game.phase === 'envelopes' && move.type === 'envelope') {
    return (
      chooseEnvelope(game, own, move.index, now) || '아직 아무도 가져가지 않은 봉투를 골라 주세요.'
    );
  }
  if (game.phase === 'choose' && move.type === 'choose') {
    return (
      chooseWord(game, own, noun(move.value), now) ||
      '이번 라운드에 쓸 수 있는 단어를 내 봉투에서 골라 주세요.'
    );
  }
  if (game.phase === 'hints' && id === game.speaker && move.type === 'hint') {
    const word = typedHint(game, move.value);
    return submitHint(game, word, now) || (hintError(game, word) ?? false);
  }
  if (game.phase === 'guesses' && id !== game.speaker) return submitGuess(game, id, move, now);
  return false;
}

function advance(game: WordCompassState, now: Millis): void {
  const { phase } = game;
  if (phase === 'finished') return;
  const expired = now >= (game.dueAt ?? Infinity);
  const ready = (seat: WordSeat): boolean => expired || (seat.bot && now >= dueOf(game, seat));
  if (phase === 'practice') {
    if (expired) startEnvelopes(game, now);
  } else if (phase === 'envelopes' || phase === 'choose') {
    for (const seat of activeSeats(game)) {
      if (game.phase !== phase) break;
      if (!ready(seat)) continue;
      if (phase === 'envelopes' && seat.envelope === undefined) {
        chooseEnvelope(game, seat, draw(game, openEnvelopes(game)), now);
      }
      if (phase === 'choose' && !seat.word) {
        chooseWord(game, seat, required(draw(game, wordChoices(game, seat)), 'word'), now);
      }
    }
  } else if (phase === 'hints') {
    const speaker = required(seatFor(game, game.speaker), 'presenter');
    if (expired) startGuessing(game, now, true);
    else if (ready(speaker)) {
      const hint = pickBotHint(game, speaker);
      if (hint) submitHint(game, hint, now);
      if (game.phase === phase) {
        game.botStart = now;
        game.botAt = now + botDelay(game);
      }
    }
  } else if (phase === 'guesses') {
    if (expired) scoreGuesses(game, now);
    else {
      for (const seat of guessers(game)) {
        if (game.phase !== phase) break;
        if (ready(seat) && !has(game.guesses, seat.id)) playBotGuess(game, seat, now);
      }
    }
  } else if (expired) {
    if (game.showSecret) nextSpeaker(game, now);
    else {
      game.stage += 1;
      startHintStage(game, now);
    }
  }
}

function leave(game: WordCompassState, id: string, now: Millis): void {
  const seat = seatFor(game, id);
  if (!seat || game.phase === 'finished') return;
  seat.left = true;
  delete seat.practice;
  game.exits = (game.exits ?? 0) + 1;
  seat.leftAt = game.exits;
  const remaining = activeSeats(game);
  if (remaining.length <= 1) {
    settle(
      game,
      remaining.map((player) => player.id),
      () => 1,
    );
  } else if (game.phase === 'practice') {
    if (practiceComplete(game)) startEnvelopes(game, now);
  } else if (id === game.speaker) nextSpeaker(game, now);
  else if (
    game.phase === 'envelopes' &&
    remaining.every((player) => player.envelope !== undefined)
  ) {
    prepareRound(game, 1, now);
  } else if (game.phase === 'choose' && remaining.every((player) => player.word)) {
    nextSpeaker(game, now);
  } else if (game.phase === 'guesses') maybeScore(game, now);
}

/** When `advance` must run next: the phase's deadline or a computer seat's wake. */
function stepOf(game: WordCompassState, now: Millis): Step<WordCompassState> {
  if (game.phase === 'finished') return { state: game, deadline: null };
  if (game.phase === 'practice') return { state: game, deadline: game.dueAt ?? null };
  const wakes = activeSeats(game)
    .filter((seat) => seat.bot)
    .map((seat) => botDueAt(game, seat));
  return { state: game, deadline: nextAfter(now, [game.dueAt, ...wakes]) };
}

export interface WordCompassRoomResult {
  scores: number[];
  messages: (string | null)[];
  pieces: number[];
}

const engine: GameEngine<
  WordCompassState,
  WordCompassAction,
  WordCompassView,
  WordCompassOptions
> & {
  result(state: WordCompassState): WordCompassRoomResult | null;
  points(state: WordCompassState): number[];
} = {
  id: 'word-compass',
  version: ENGINE_VERSION,
  create: (options, seed, seats, now) => stepOf(create(options, seed, seats, now), now),
  act(state, seat: Seat, action, now) {
    const game = cloneState(state);
    const outcome = act(game, seatId(seat), action, now);
    if (outcome !== true) return { reason: outcome || UNAVAILABLE };
    return stepOf(game, now);
  },
  advance(state, now) {
    const game = cloneState(state);
    advance(game, now);
    return stepOf(game, now);
  },
  leave(state, seat, now) {
    const game = cloneState(state);
    leave(game, seatId(seat), now);
    return stepOf(game, now);
  },
  view: (state, viewer: Viewer) => view(state, viewer === 'spectator' ? undefined : seatId(viewer)),
  /** Each seat's match points so far, by seat index: what the seats on the table show (PLAY-10). */
  points: (state) => state.seats.map((seat) => seat.points),
  /** The room's result by seat index: the final standing's scores and messages, and the pieces first place won. */
  result(state) {
    const room = resultBySeat(state.result, state.seats.length);
    if (!room) return null;
    const won = state.result?.pieces ?? {};
    return {
      ...room,
      pieces: state.seats.map((seat) => won[seat.id] ?? 0),
    };
  },
};

export default engine;
