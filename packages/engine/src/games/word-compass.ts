// Hidden Word (히든 워드, GAMES-1, GAMES-16): every seat hides a noun from an envelope, the others read the
// similarity of the presenter's hints and write the hidden word. Ported from games/matches/hidden-word.mjs (ARCH-13).
// State is plain data, the RNG state included: the legacy Maps and Sets (guesses, drafts, wanting a second answer,
// seats that spent a piece) are records and lists keyed by seat id. The word similarity table is data, not state: it is
// handed in once with `setWordData` (the engine reads no file), and the state holds only the words it chose.

import { botDueAt, botLevel, levelTable } from '../bots.ts';
import { int as drawInt, pick, shuffle } from '../rng.ts';
import type { GameEngine, Millis, Seat, SeatInfo, Step, Viewer } from '../types.ts';
import { cloneState, nextAfter, resultBySeat, seatId, UNAVAILABLE } from './shared/match.ts';
import {
  botDelay,
  engineGame,
  settle,
  step,
  type PrivateGame,
  type PrivateSeat,
} from './shared/private.ts';
import { required } from './shared/required.ts';
import type { ViewBoard, ViewCell } from './memory-hands.ts';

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
export const ENGINE_VERSION = 6;

// Broadcast values: 95% ends the hints, 10 hints in 15 minutes, 5 minutes to answer, 3 stages, first place takes 4 pieces.
const THRESHOLD = 95;
const HINT_LIMIT = 10;
const HINT_TIME = 15 * 60000;
const GUESS_TIME = 5 * 60000;
const STAGE_LIMIT = 3;
const FIRST_PRIZE = 4;
// Before round one the players had 30 minutes with a similarity terminal; that is the cap for choosing the first word.
const PREP_TIME = 30 * 60000;
// The rule card gives no limit for picking an envelope or the second word; the site caps both.
const SELECTION_TIME = 45000;
const REVEAL_TIME = 6500;
const PROBE_LIMIT = 60;
// Hard already points straight at the word from the first hint, so expert keeps that rule.
const OPENING_HINTS = levelTable({ beginner: 3, easy: 2, normal: 1, hard: 0, expert: 0 });
// Closest-fitting candidates a guessing bot picks among; hard already takes the best fit, so expert keeps it.
const GUESS_BREADTH = levelTable({ beginner: 14, easy: 9, normal: 2, hard: 1, expert: 1 });
// Share of guesses where the bot writes the best fit outright instead of picking within its breadth. Only normal uses it:
// its breadth of 2 and of 1 sit far on either side of an even guesser (GAMES-20 calibration).
const GUESS_FOCUS = levelTable({ beginner: 0, easy: 0, normal: 0.7, hard: 0, expert: 0 });
const CLUE_SCORE_WINDOW = 10;
const KOREAN_WORD = /^[가-힣]{1,15}$/;

// ---- the word data ------------------------------------------------------------------------------------------------

/** The parsed association file: the noun vocabulary and, per envelope word, its closest hints and a bot shortlist. */
export interface WordTable {
  words: readonly string[];
  answers: Readonly<Record<string, { nearest: readonly number[]; botHints?: readonly number[] }>>;
}

/** A word table with its score rows: `byte(hint, column)` is the half-point similarity of vocabulary word `hint`. */
export interface WordData extends WordTable {
  /** Half-percent steps, 0–200, of vocabulary word `hint` against the answer in column `column` of `answers`. */
  byte(hint: number, column: number): number;
}

interface WordIndex {
  data: WordData;
  wordIndex: Map<string, number>;
  answerWords: string[];
  answerColumns: Map<string, number>;
  /** The answers a new game may deal, worked out at the first deal on the edition. */
  dealable?: readonly string[];
}

/** The edition of the original 500-answer table: a game dealt before editions existed has no edition field. */
export const LEGACY_WORD_EDITION = 'legacy-500';

/** The edition every new game is dealt from once its data, versioning and replay checks passed (T272). */
export const CURRENT_WORD_EDITION = 'expanded-2012-v2';

// Each loaded edition is kept beside the others by id; a match names its edition once, at its deal, and every later
// read goes through that id. Nothing here is "the active edition", so matches of two editions can run side by side.
const editions = new Map<string, WordIndex>();

/**
 * Hands the engine one edition of its word data; the server calls it once per edition at boot, a test before its first
 * match. Without an id it is the original edition. Loading an id again replaces that edition only.
 */
export function setWordData(data: WordData, edition: string = LEGACY_WORD_EDITION): void {
  const answerWords = Object.keys(data.answers);
  editions.set(edition, {
    data,
    wordIndex: new Map(data.words.map((word, index) => [word, index])),
    answerWords,
    answerColumns: new Map(answerWords.map((word, column) => [word, column])),
  });
}

// A new game on an edition after the original deals only answers with at least this many other vocabulary words at
// THRESHOLD or more, so a presenter has clues that start the guessing (GAMES-22, owner 261210). The original table
// keeps its whole bank, so the version-4 records still replay.
const DEALABLE_WORDS = 5;

function dealableWords(edition: string, index: WordIndex): readonly string[] {
  if (edition === LEGACY_WORD_EDITION) return index.answerWords;
  // `nearest` runs from the closest word down, so it is read only until the first word under the threshold.
  index.dealable ??= index.answerWords.filter((answer, column) => {
    const own = index.wordIndex.get(answer);
    let count = 0;
    for (const hint of required(index.data.answers[answer], 'answer').nearest) {
      if (hint === own) continue;
      if (index.data.byte(hint, column) < THRESHOLD * 2) return false;
      count += 1;
      if (count >= DEALABLE_WORDS) return true;
    }
    return false;
  });
  return index.dealable;
}

/** The answers a new game on the loaded edition may deal (GAMES-22). */
export const dealableAnswers = (edition: string): readonly string[] => {
  const found = editions.get(edition);
  if (!found) throw new Error(`Hidden Word score edition ${edition} is not loaded`);
  return dealableWords(edition, found);
};

/** Whether the edition's data is loaded, so a caller can refuse a start or a restore naming one that is not. */
export const hasWordEdition = (edition: string): boolean => editions.has(edition);

/** Word data over the whole score matrix, one row per vocabulary word and one byte per answer, in answer order. */
export const wordDataFrom = (table: WordTable, scores: Uint8Array): WordData => {
  const width = Object.keys(table.answers).length;
  return { ...table, byte: (hint, column) => scores[hint * width + column] ?? 0 };
};

/** The edition a match plays with: its own pin, or the original for a game saved before the pin existed. */
export const editionOf = (game: { edition?: string | undefined }): string =>
  game.edition ?? LEGACY_WORD_EDITION;

// An edition that is not loaded is refused, never replaced by another: the scores would no longer be the match's own.
const data = (game: { edition?: string | undefined }): WordIndex => {
  const edition = editionOf(game);
  const found = editions.get(edition);
  if (!found) throw new Error(`Hidden Word score edition ${edition} is not loaded`);
  return found;
};

// ---- state --------------------------------------------------------------------------------------------------------

/** One checked word of the prep terminal: its similarity to each word of the seat's envelope, or null without data. */
interface Probe {
  word: string;
  scores: number[] | null;
}

export interface WordSeat extends PrivateSeat {
  envelope?: number;
  /** The word hidden in round one; round two draws from the envelope's other words. */
  firstWord?: string;
  word?: string | null;
  probes?: Probe[];
  /** The order of leaving (1 = first to leave). */
  leftAt?: number;
}

interface Hint {
  word: string;
  score: number;
  stage: number;
  automatic: boolean;
}

interface Revealed {
  text: string;
  detail: string;
  caption: string | undefined;
  tone: string | undefined;
}

interface Reveal {
  stage: number;
  rows: Revealed[];
  gains: { name: string; points: number }[];
  presenterPoints: number;
}

export interface WordResult {
  scores: Record<string, number>;
  messages?: Record<string, string>;
  ranking: string[];
  pieces?: Record<string, number>;
}

export interface WordCompassState extends PrivateGame {
  /** The score edition this match was dealt with; a state without it is a version-4 game on the original edition. */
  edition?: string;
  seats: WordSeat[];
  result?: WordResult;
  /** Six envelopes of five nouns each. */
  envelopes: string[][];
  /** The order in which seats present. */
  order: string[];
  speaker: string | null;
  orderIndex: number;
  secret: string | null;
  showSecret: boolean;
  stage: number;
  hints: Hint[];
  history: Reveal[];
  /** The answers handed in this stage, by seat id. */
  guesses: Record<string, string[]>;
  /** Seats that chose to write two answers for a piece. */
  wantExtra: string[];
  /** The first of two answers, by seat id. */
  drafts: Record<string, string>;
  /** Seats that already paid a piece this stage. */
  spent: string[];
  /** Spare pieces by seat id. */
  pieces: Record<string, number>;
  exits?: number;
}

/** What a seat sends. The server validates it against the contract; the engine refuses anything unclear. */
export interface WordCompassAction {
  type: string;
  index?: unknown;
  value?: unknown;
}

export interface WordCompassOptions {
  difficulty?: string | undefined;
  botDifficulty?: string | undefined;
  rounds?: number | undefined;
  /** Spare piece balances by seat index; a seat without one cannot pay for a second answer. */
  pieces?: readonly number[] | undefined;
  /** Private: answer words of the room's previous deals. They are never dealt and never appear in a view. */
  exclude?: readonly string[] | undefined;
  /** The score edition to deal from; the original edition unless the caller names one (the server names `CURRENT_WORD_EDITION`). */
  edition?: string | undefined;
}

const ENVELOPES = 6;
const ENVELOPE_SIZE = 5;

export interface WordCompassView {
  layout: string;
  title: string;
  phase: string;
  dueAt?: number | undefined;
  help?: string | undefined;
  boards: (ViewBoard & { role?: string })[];
  groups?: ViewGroup[];
  entry?: Record<string, unknown> | undefined;
}

interface ViewGroup {
  label: string | undefined;
  controls: Record<string, unknown>[];
  style?: string;
}

const control = (
  label: string,
  action?: unknown,
  tone?: unknown,
  detail?: unknown,
): Record<string, unknown> => ({ label, action, tone, detail });
const group = (label: string | undefined, controls: Record<string, unknown>[]): ViewGroup => ({
  label,
  controls,
});
const board = (label: string, columns: number, cells: ViewCell[], style?: string): ViewBoard => ({
  label,
  columns,
  cells,
  style,
});
const textEntry = (
  label: string,
  action: string,
  submitLabel: string,
  maxLength = 20,
): Record<string, unknown> => ({
  label,
  type: 'text',
  action: { type: action },
  field: 'value',
  submitLabel,
  maxLength,
});

const seatFor = (game: WordCompassState, id: string | null | undefined): WordSeat | undefined =>
  game.seats.find((seat) => seat.id === id && !seat.left);
const activeSeats = (game: WordCompassState): WordSeat[] => game.seats.filter((seat) => !seat.left);
const noun = (value: unknown): string =>
  typeof value === 'string' ? value.normalize('NFC').trim() : '';
const percent = (score: number): string => `${score.toFixed(1)}%`;
const dueOf = (game: WordCompassState, seat: WordSeat): number => botDueAt(game, seat) ?? Infinity;
const has = (record: Record<string, unknown>, id: string): boolean => Object.hasOwn(record, id);

/** One element of a list; an empty list draws once and gives nothing, as the legacy source did. */
function draw<T>(game: WordCompassState, values: readonly T[]): T | undefined {
  if (values.length) return pick(game.rng, values);
  drawInt(game.rng, 0, -1);
  return undefined;
}

/** The similarity of a hint to the hidden word, 0–100 in half points. */
function similarity(game: WordCompassState, secret: string, hint: string): number {
  const { data: source, wordIndex, answerColumns } = data(game);
  return (
    source.byte(
      required(wordIndex.get(hint), 'hint word'),
      required(answerColumns.get(secret), 'answer word'),
    ) / 2
  );
}

// ---- the match ----------------------------------------------------------------------------------------------------

const openEnvelopes = (game: WordCompassState): number[] =>
  game.envelopes
    .map((_, index) => index)
    .filter((index) => !game.seats.some((seat) => seat.envelope === index));

const wordChoices = (game: WordCompassState, seat: WordSeat): string[] =>
  required(game.envelopes[required(seat.envelope, 'envelope')], 'envelope words').filter(
    (word) => word !== seat.firstWord,
  );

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

// The prep terminal: a private look at how close any noun is to each word in the seat's own envelope.
function probeWord(game: WordCompassState, seat: WordSeat, word: string): boolean {
  if (!KOREAN_WORD.test(word)) return false;
  const known = data(game).wordIndex.has(word);
  const own = required(game.envelopes[required(seat.envelope, 'envelope')], 'envelope words');
  const scores = known ? own.map((answer) => similarity(game, answer, word)) : null;
  seat.probes = [...(seat.probes ?? []).filter((row) => row.word !== word), { word, scores }].slice(
    -PROBE_LIMIT,
  );
  return true;
}

// The last checks lie on the table where my word is chosen: my words once, then each checked word on its own line over
// its similarity to each of them, so a long checked word stays whole and the columns stay my words.
function recentProbeBoard(game: WordCompassState, seat: WordSeat): ViewBoard & { role: string } {
  const own = required(game.envelopes[required(seat.envelope, 'envelope')], 'envelope words');
  return {
    ...board(
      '최근 확인한 단어',
      own.length,
      [
        ...own.map((word) => ({ text: word, tone: 'gold', role: 'own' })),
        ...(seat.probes ?? [])
          .slice(-3)
          .reverse()
          .flatMap((row): ViewCell[] => [
            {
              text: row.word,
              detail: row.scores ? undefined : '유사도 데이터 없음',
              role: 'probe',
            },
            ...(row.scores ?? []).map((score) => ({
              text: percent(score),
              tone: score >= THRESHOLD ? 'mint' : undefined,
              role: 'score',
            })),
          ]),
      ],
      'word-recent',
    ),
    role: 'table',
  };
}

// The whole record is consulted in the sheet or the side panel, one column per word of mine at every size.
function probeBoard(game: WordCompassState, seat: WordSeat): ViewBoard & { role: string } {
  const own = required(game.envelopes[required(seat.envelope, 'envelope')], 'envelope words');
  return {
    ...board(
      '내 유사도 확인 기록',
      own.length + 1,
      [
        { text: '확인한 단어', tone: 'muted' },
        ...own.map((word) => ({
          text: word,
          tone: 'gold',
          detail: word === seat.firstWord ? '1라운드 사용' : undefined,
        })),
        ...(seat.probes ?? []).flatMap((row): ViewCell[] => [
          { text: row.word, detail: row.scores ? undefined : '유사도 데이터 없음' },
          ...own.map((_, index): ViewCell => {
            const score = row.scores?.[index];
            return score === undefined
              ? {}
              : { text: percent(score), tone: score >= THRESHOLD ? 'mint' : undefined };
          }),
        ]),
      ],
      'word-probes',
    ),
    role: 'info',
  };
}

function chooseWord(game: WordCompassState, seat: WordSeat, word: string, now: Millis): boolean {
  if (seat.word || !wordChoices(game, seat).includes(word)) return false;
  seat.word = word;
  if (game.round === 1) seat.firstWord = word;
  if (activeSeats(game).every((player) => player.word)) nextSpeaker(game, now);
  return true;
}

const nearest = (game: WordCompassState): readonly number[] =>
  required(data(game).data.answers[required(game.secret, 'secret')], 'answer').nearest;

function unusedNeighbors(game: WordCompassState): string[] {
  const used = new Set(game.hints.map((hint) => hint.word));
  const { words } = data(game).data;
  return nearest(game)
    .map((index) => required(words[index], 'word'))
    .filter((word) => !used.has(word));
}

function pickBotHint(game: WordCompassState, speaker: WordSeat): string | undefined {
  const secret = required(game.secret, 'secret');
  const { data: source, answerWords } = data(game);
  const used = new Set(game.hints.map((hint) => hint.word));
  const entry = required(source.answers[secret], 'answer');
  const shortlist = entry.botHints ?? entry.nearest;
  const candidates = shortlist
    .map((index) => required(source.words[index], 'word'))
    .filter((word) => !used.has(word));
  const level = botLevel(speaker, game.botDifficulty);
  const stageHints = game.hints.filter((hint) => hint.stage === game.stage).length;
  const opening = stageHints < OPENING_HINTS[level] - (game.stage - 1);
  const preferred = candidates.filter(
    (word) => similarity(game, secret, word) < THRESHOLD === opening,
  );
  const pool = preferred.length ? preferred : candidates;
  if (opening || !game.hints.length || pool.length < 2) return draw(game, pool.slice(0, 3));

  // Break close choices in favor of a clue that narrows the possibilities left by the visible scores.
  const contenders = answerWords.filter(
    (answer) =>
      !used.has(answer) &&
      game.hints.every(
        ({ word, score }) => Math.abs(similarity(game, answer, word) - score) <= CLUE_SCORE_WINDOW,
      ),
  );
  const ranked = pool
    .slice(0, 6)
    .map((word, index) => {
      const score = similarity(game, secret, word);
      const remaining = contenders.filter(
        (answer) =>
          answer !== word && Math.abs(similarity(game, answer, word) - score) <= CLUE_SCORE_WINDOW,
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

function startGuessing(game: WordCompassState, now: Millis, revealClosest = false): void {
  if (revealClosest) addHint(game, required(unusedNeighbors(game)[0], 'closest word'), true);
  step(game, 'guesses', now, GUESS_TIME, botDelay(game));
}

function hintError(game: WordCompassState, word: string): string | undefined {
  if (!KOREAN_WORD.test(word)) return '한글 단어 하나를 입력해 주세요.';
  if (word === game.secret) return '비밀 단어와 다른 단어를 입력해 주세요.';
  if (game.hints.some((hint) => hint.word === word)) return '이미 공개한 힌트예요.';
  if (!data(game).wordIndex.has(word))
    return '이 단어의 유사도 데이터가 없어요. 다른 단어를 입력해 주세요.';
  return undefined;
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

const canSpend = (game: WordCompassState, id: string): boolean =>
  !game.spent.includes(id) && (game.pieces[id] ?? 0) > 0;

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

function guessControls(
  game: WordCompassState,
  id: string,
): { groups: ViewGroup[]; entry: Record<string, unknown> } {
  const draft = game.drafts[id];
  if (game.wantExtra.includes(id)) {
    return {
      groups: [
        {
          ...group(undefined, [
            control(draft ? '첫 번째 답만 제출' : '한 단어만 제출하기', { type: 'single-guess' }),
          ]),
          style: 'word-guess',
        },
      ],
      // The first answer stands in the entry's own label, where the second is written, instead of on a board of its own.
      // Its role and `word` let the screen lay the answer on a word slip in the opened envelope beside the label.
      entry: draft
        ? {
            ...textEntry(
              `두 번째 답 · 첫 번째 답 ${draft}`,
              'extra-guess',
              '피스 1개로 답 2개 제출',
            ),
            role: 'first-answer',
            word: draft,
          }
        : textEntry('첫 번째 답', 'draft-guess', '두 번째 답 쓰기'),
    };
  }
  return {
    groups: canSpend(game, id)
      ? [
          {
            ...group(undefined, [control('피스 1개로 답 2개 쓰기', { type: 'use-piece' }, 'gold')]),
            style: 'word-guess',
          },
        ]
      : [],
    entry: textEntry('추리한 단어', 'guess', '답 제출'),
  };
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
        (total, hint) => total + Math.abs(similarity(game, word, hint.word) - hint.score),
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

// ---- views --------------------------------------------------------------------------------------------------------

function titleAndHelp(
  game: WordCompassState,
  own: WordSeat | undefined,
): { title: string; help?: string | undefined } {
  const { round, stage, phase, speaker } = game;
  if (phase === 'finished') return { title: '히든 워드 결과' };
  if (phase === 'envelopes') {
    return {
      title: '봉투 고르기',
      help:
        own?.envelope === undefined
          ? '명사 다섯 개가 든 봉투 여섯 개 중 하나를 골라요.'
          : '다른 참가자가 봉투를 고르고 있어요.',
    };
  }
  if (phase === 'choose') {
    return {
      title:
        round === 1
          ? '1라운드 준비 · 유사도 확인과 비밀 단어 고르기'
          : `${String(round)}라운드 · 비밀 단어 고르기`,
      help:
        (own?.word
          ? '다른 참가자가 비밀 단어를 고르고 있어요.'
          : round === 1
            ? '내 봉투에서 1라운드에 숨길 단어 하나를 골라요.'
            : '남은 네 단어 중 2라운드에 숨길 단어 하나를 골라요. 2라운드는 모든 승점이 2배예요.') +
        (round === 1 && own
          ? ' 모두가 고르기 전까지 단어를 입력해 내 봉투 단어들과의 유사도를 미리 확인할 수 있어요.'
          : ''),
    };
  }
  const presenter = required(seatFor(game, speaker), 'presenter');
  const period = `${String(round)}라운드 · ${String(stage)}차`;
  if (phase === 'hints') {
    return {
      title: `${period} · ${presenter.name}의 힌트 제시`,
      help:
        own === presenter
          ? `한글 명사를 입력해요. 고유명사도 쓸 수 있어요. ${String(THRESHOLD)}% 이상이면 바로 추리가 시작돼요. ` +
            `${String(HINT_LIMIT)}개 안에 나오지 않거나 시간이 끝나면 가장 가까운 단어가 공개돼요.`
          : `출제자가 힌트를 입력하고 있어요. ${String(THRESHOLD)}% 이상이 나오거나 힌트 ${String(HINT_LIMIT)}개가 끝나면 추리가 시작돼요.`,
    };
  }
  if (phase === 'guesses') {
    return {
      title: `${period} · ${presenter.name}의 단어 추리`,
      help:
        own === presenter
          ? '다른 참가자들이 답을 쓰고 있어요.'
          : own && has(game.guesses, own.id)
            ? '답을 제출했어요.'
            : `힌트와 유사도를 보고 정답을 적어요. 답은 동시에 공개돼요. 맞히면 ${String(round)}점, 아무도 못 맞히면 출제자가 ${String(stage * round)}점을 얻어요.`,
    };
  }
  const last = required(game.history.at(-1), 'last reveal');
  return {
    title: game.showSecret ? `${period} · 정답 ${game.secret ?? ''}` : `${period} · 정답자 없음`,
    help: last.presenterPoints ? `${presenter.name} +${String(last.presenterPoints)}점` : undefined,
  };
}

// What the hint and the answer rest on, kept on the table: the hints of this stage against the limit and the threshold
// while hints are given, and the points at stake (scoreGuesses) while hints are given and answers written.
function gaugeBoard(game: WordCompassState): ViewBoard & { role: string } {
  const { stage, round, phase } = game;
  const cells: ViewCell[] =
    phase === 'hints'
      ? [
          {
            text: `${String(game.hints.filter((hint) => hint.stage === stage).length)}/${String(HINT_LIMIT)}`,
            detail: '힌트',
            role: 'count',
          },
          { text: `${String(THRESHOLD)}% 이상이면 바로 추리`, role: 'threshold' },
        ]
      : [];
  cells.push(
    { text: `맞히면 +${String(round)}점`, role: 'stake', tone: 'mint' },
    { text: `아무도 못 맞히면 출제자 +${String(stage * round)}점`, role: 'stake' },
  );
  return { ...board('판돈', cells.length, cells, 'word-gauge'), role: 'table', keep: true };
}

// The seats on the table in seat order, with their match points, mine marked, the seat setting now and the seats that
// have set this round. The order of the seats still to set is not shown: nobody has seen it yet. Neither the label nor
// the style reads as a roster to the shared fit, which would put the seats away first; on an upright phone the answers
// of earlier stages go before them.
function seatBoard(
  game: WordCompassState,
  own: WordSeat | undefined,
): ViewBoard & { role: string } {
  const setting =
    ['hints', 'guesses', 'scored'].includes(game.phase) && game.speaker ? game.speaker : undefined;
  const done = new Set(setting ? game.order.slice(0, game.order.indexOf(setting)) : []);
  return {
    ...board(
      '자리',
      game.seats.length,
      game.seats.map((seat): ViewCell => {
        const state = seat.id === setting ? 'setting' : done.has(seat.id) ? 'done' : undefined;
        const mark = state === 'setting' ? '출제 중' : state === 'done' ? '출제 완료' : undefined;
        return {
          text: seat.name,
          detail: seat.left ? '자리 비움' : `${String(seat.points)}점`,
          tone: seat.left ? 'empty' : undefined,
          role: seat === own ? 'me' : 'seat',
          caption: seat === own ? ['나', mark].filter(Boolean).join(' · ') : mark,
          // Names the mark drawn beside the caption: a quill for the seat setting now, a stamp once it has set.
          ...(state && { state }),
        };
      }),
      'word-players',
    ),
    role: 'table',
  };
}

const publicScores = (game: WordCompassState): ViewBoard =>
  board(
    '참가자',
    Math.min(4, game.seats.length),
    game.seats.map((seat) => ({
      text: seat.name,
      detail: seat.left ? '자리 비움' : `${String(seat.points)}점`,
      tone: seat.left ? 'empty' : 'blue',
    })),
  );

// Every hint of the word in play is one record, in the order given, each stage opened by its mark. It never leaves the table.
function hintBoard(game: WordCompassState): ViewBoard {
  const cells: ViewCell[] = [];
  for (let n = 1; n <= game.stage; n += 1) {
    const hints = game.hints.filter((hint) => hint.stage === n);
    if (!hints.length) continue;
    cells.push({ text: `${String(n)}차`, tone: 'muted', role: 'stage' });
    for (const hint of hints) {
      cells.push({
        text: hint.word,
        detail: `${percent(hint.score)}${hint.automatic ? ' · 자동 공개' : ''}`,
        tone: hint.score >= THRESHOLD ? 'mint' : undefined,
        role: 'hint',
      });
    }
  }
  return { ...board('공개 힌트', 4, cells, 'word-hints'), keep: true };
}

// The answers revealed so far, stage by stage: the answer as the main text and the seat under it.
const answerBoard = (game: WordCompassState): ViewBoard =>
  board(
    '공개 답안',
    4,
    game.history.flatMap((result): ViewCell[] => [
      { text: `${String(result.stage)}차`, tone: 'muted', role: 'stage' },
      ...result.rows.map((row) => ({ ...row, role: 'answer' })),
    ]),
    'word-answers',
  );

// The outcome of the stage just revealed: the correct word or that nobody had it, then who gained how many points.
function resultBoard(game: WordCompassState): ViewBoard {
  const last = required(game.history.at(-1), 'last reveal');
  return {
    ...board(
      '이번 공개',
      1,
      [
        {
          text: game.showSecret ? `정답 ${game.secret ?? ''}` : '정답자 없음',
          tone: 'gold',
          role: 'result',
        },
        ...last.gains.map((gain) => ({
          text: gain.name,
          detail: `+${String(gain.points)}점`,
          role: 'gain',
        })),
      ],
      'word-result',
    ),
    keep: true,
  };
}

function view(game: WordCompassState, id: string | undefined): WordCompassView {
  const own = seatFor(game, id);
  const { phase, speaker } = game;
  const isPresenter = id === speaker;
  const boards: (ViewBoard & { role?: string })[] = [];
  const result: WordCompassView = {
    ...titleAndHelp(game, own),
    phase,
    dueAt: phase === 'finished' ? undefined : game.dueAt,
    boards,
    layout: 'word',
  };
  if (phase === 'hints' || phase === 'guesses') boards.push(gaugeBoard(game));
  if (phase === 'scored') boards.push(resultBoard(game));
  // The seats stand first on screen (match.css) but after the gauge or the reveal here, so that the shared fit takes
  // the answers and my word away before them.
  boards.push(phase === 'finished' ? publicScores(game) : seatBoard(game, own));
  // My own word comes first so that it can stand in the header line of the hints (match.css).
  if (own?.word)
    boards.push(
      board('내 비밀 단어', 1, [{ text: own.word, tone: 'gold', role: 'secret' }], 'word-secret'),
    );
  if (game.hints.length) boards.push(hintBoard(game));
  if (game.history.length) boards.push(answerBoard(game));
  if (phase === 'finished' && game.showSecret) {
    boards.push(
      board('마지막 정답', 1, [{ text: game.secret, tone: 'gold', role: 'last-answer' }]),
    );
  }
  if (!own) return result;
  if (phase === 'envelopes' && own.envelope === undefined) {
    result.groups = [
      group(
        '봉투',
        openEnvelopes(game).map((index) =>
          control(`${String(index + 1)}번 봉투`, { type: 'envelope', index }, 'gold'),
        ),
      ),
    ];
  }
  if (phase === 'choose' && !own.word) {
    result.groups = [
      group(
        '내 봉투',
        wordChoices(game, own).map((word) =>
          control(word, { type: 'choose', value: word }, 'gold'),
        ),
      ),
    ];
  }
  if (phase === 'choose' && game.round === 1) {
    result.entry = textEntry('유사도를 확인할 단어', 'probe', '유사도 확인', 15);
  }
  if (own.probes?.length && phase === 'choose') boards.push(recentProbeBoard(game, own));
  if (own.probes?.length && (phase === 'choose' || (phase === 'hints' && isPresenter))) {
    boards.push(probeBoard(game, own));
  }
  if (phase === 'hints' && isPresenter)
    result.entry = textEntry('힌트 단어', 'hint', '유사도 공개', 15);
  if (phase === 'guesses' && !isPresenter && !has(game.guesses, own.id)) {
    Object.assign(result, guessControls(game, own.id));
  }
  return result;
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
  step(game, 'envelopes', now, SELECTION_TIME, botDelay(game));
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
  if (game.phase === 'choose' && game.round === 1 && move.type === 'probe') {
    return (
      probeWord(game, own, noun(move.value)) || '유사도를 확인할 한글 단어를 하나 입력해 주세요.'
    );
  }
  if (game.phase === 'hints' && id === game.speaker && move.type === 'hint') {
    const word = noun(move.value);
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
  if (phase === 'envelopes' || phase === 'choose') {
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
  game.exits = (game.exits ?? 0) + 1;
  seat.leftAt = game.exits;
  const remaining = activeSeats(game);
  if (remaining.length <= 1) {
    settle(
      game,
      remaining.map((player) => player.id),
      () => 1,
    );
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
