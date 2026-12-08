// Secret Code (비밀 코드, GAMES-10, GAMES-16): clue cards over a labelled deck of 26; the first seat to buzz and name the
// four cards in alphabetical order survives. Ported from the code half of games/matches/private-cards.mjs (ARCH-13).
// State is plain data, the RNG state included: the clue rules keep their label and value, not the function that
// derived them, and the locked-out and skipping seats are lists of seat ids, not Sets.

import { botDueAt, botLevel, levelTable, scheduleBots } from '../bots.ts';
import { levelValues } from '../levels.ts';
import { int as drawInt, pick, shuffle } from '../rng.ts';
import { range, sum } from '../toolkit.ts';
import type { GameEngine, Millis, Seat, SeatInfo, Step, Viewer } from '../types.ts';
import { cloneState, nextAfter, resultBySeat, seatId, UNAVAILABLE } from './shared/match.ts';
import {
  botDelay,
  control,
  engineGame,
  finish,
  group,
  seatName,
  step,
  validIndex,
  type Control,
  type PrivateGame,
  type PrivateSeat,
} from './shared/private.ts';
import { required } from './shared/required.ts';
import type { ViewBoard, ViewCell } from './memory-hands.ts';

export const ENGINE_VERSION = 2;

const FORMS = ['◆', '●', '▲', '■', '⬟'];
const FORM_SHAPES = ['diamond', 'circle', 'triangle', 'square', 'pentagon'];
const FORM_NAMES = ['마름모', '원', '삼각형', '정사각형', '오각형'];
const COLORS = ['amber', 'purple', 'mint', 'blue', 'red'];
const COLOR_NAMES = ['황동색', '보라색', '청록색', '파란색', '붉은색'];
const DECK_SIZE = 26;

export interface CodeCard {
  id: string;
  number: number;
  color: number;
  form: number;
}

/** A clue as the table shows it: what it measures and the value the dealt four have. */
export interface CodeRule {
  label: string;
  value: string | number;
}

export interface CodeLayout {
  deck: CodeCard[];
  /** The four card letters in alphabetical order. */
  solution: string;
  rules: CodeRule[];
}

export interface CodeSeat extends PrivateSeat {
  solved?: boolean;
  /** The order of leaving (1 = first to leave). */
  departure?: number;
}

export interface CodeResult {
  scores: Record<string, number>;
  messages: Record<string, string>;
  ranking: string[];
}

export interface SecretCodeState extends PrivateGame {
  seats: CodeSeat[];
  result?: CodeResult;
  qualified: string[];
  cleared: boolean;
  departed: number;
  problem: number;
  layout: CodeLayout;
  buzz: string | null;
  /** The seats locked out of the open problem by a wrong answer. */
  waiting: string[];
  /** The seats that asked to skip the open problem. */
  skips: string[];
  /** Each seat's rack of four slots: its card letters in alphabetical order, then the empty slots (null). */
  marks: Record<string, (string | null)[]>;
  roundDue?: number;
  activity?: { player: string; code: string; correct: boolean };
}

/** What a seat sends. The server validates it against the contract; the engine refuses anything unclear. */
export interface SecretCodeAction {
  type: string;
  card?: unknown;
  index?: unknown;
  value?: unknown;
}

export interface SecretCodeOptions {
  difficulty?: string | undefined;
  botDifficulty?: string | undefined;
  rounds?: number | undefined;
}

export interface SecretCodeView {
  layout: string;
  title: string;
  phase: string;
  dueAt?: number | undefined;
  help: string;
  boards: ViewBoard[];
  groups: { label: string; controls: Control[] }[];
  entry?: Record<string, unknown> | undefined;
}

const board = (label: string, columns: number, cells: ViewCell[], style?: string): ViewBoard => ({
  label,
  columns,
  cells,
  style,
});
// A board the decision in front of the player rests on: the table never puts it away.
const keepOnTable = (surface: ViewBoard): ViewBoard => ({ ...surface, keep: true });

const seatFor = (game: SecretCodeState, id: string | null | undefined): CodeSeat | undefined =>
  game.seats.find((seat) => seat.id === id && !seat.left);

const codeCard = (card: CodeCard): ViewCell => ({
  text: card.id,
  detail: String(card.number),
  tone: COLORS[card.color],
  symbol: FORM_SHAPES[card.form],
  appearance: 'code-card',
  ariaLabel: `${card.id} · ${String(card.number)}번 · ${COLOR_NAMES[card.color] ?? ''} ${FORM_NAMES[card.form] ?? ''}`,
});

interface Condition {
  label: string;
  evaluate: (cards: readonly CodeCard[]) => string | number;
  value: string | number;
}

function makeCode(game: SecretCodeState): CodeLayout {
  const size = DECK_SIZE;
  const deck = shuffle(
    game.rng,
    range(size).map((index) => index + 1),
  ).map((number, index): CodeCard => ({
    id: String.fromCharCode(65 + index),
    number,
    color: drawInt(game.rng, 0, 4),
    form: drawInt(game.rng, 0, 4),
  }));
  const ordered = [...deck].sort((a, b) => a.number - b.number);
  const chosen = shuffle(game.rng, ordered)
    .slice(0, 4)
    .sort((a, b) => a.number - b.number) as [CodeCard, CodeCard, CodeCard, CodeCard];
  const clues: [string, (cards: readonly CodeCard[]) => number][] = [
    ['번호 합', (cards) => sum(cards.map((card) => card.number))],
    [
      '가장 큰 번호와 가장 작은 번호의 차',
      (cards) => required(cards[3], 'card').number - required(cards[0], 'card').number,
    ],
    ['홀수 카드 수', (cards) => cards.filter((card) => card.number % 2).length],
    ['서로 다른 색 수', (cards) => new Set(cards.map((card) => card.color)).size],
    ['서로 다른 도형 수', (cards) => new Set(cards.map((card) => card.form)).size],
    [
      '가운데 두 번호의 합',
      (cards) => required(cards[1], 'card').number + required(cards[2], 'card').number,
    ],
  ];
  // Difficulty changes only which conditions appear (shared level table, GAMES-21): hard withholds one sum and gives the
  // colour and shape clues first, easy adds the lowest number as a starting point.
  const { basic, lowestNumber, shapeFirst } = levelValues(
    'secret-code',
    game.difficulty ?? 'normal',
  );
  const rules: Condition[] = clues
    .slice(0, Number(basic))
    .map(([label, evaluate]) => ({ label, evaluate, value: evaluate(chosen) }));
  let solutions: CodeCard[][] = [];
  for (let a = 0; a < size - 3; a += 1) {
    for (let b = a + 1; b < size - 2; b += 1) {
      for (let c = b + 1; c < size - 1; c += 1) {
        for (let d = c + 1; d < size; d += 1) {
          const cards = [ordered[a], ordered[b], ordered[c], ordered[d]] as CodeCard[];
          if (rules.every((rule) => rule.evaluate(cards) === rule.value)) solutions.push(cards);
        }
      }
    }
  }
  const positional: Condition[] = chosen.flatMap(({ color, form, number }, index) => [
    {
      label: `번호가 작은 순서 ${String(index + 1)}번째 색`,
      evaluate: (cards: readonly CodeCard[]) =>
        COLOR_NAMES[required(cards[index], 'card').color] ?? '',
      value: COLOR_NAMES[color] ?? '',
    },
    {
      label: `번호가 작은 순서 ${String(index + 1)}번째 모양`,
      evaluate: (cards: readonly CodeCard[]) => FORMS[required(cards[index], 'card').form] ?? '',
      value: FORMS[form] ?? '',
    },
    {
      label: `번호가 작은 순서 ${String(index + 1)}번째 번호`,
      evaluate: (cards: readonly CodeCard[]) => required(cards[index], 'card').number,
      value: number,
    },
  ]);
  const exact = (rule: Condition): number => Number(rule.label.endsWith('번호'));
  if (shapeFirst) positional.sort((a, b) => exact(a) - exact(b));
  for (const rule of positional) {
    if (solutions.length === 1) break;
    const narrowed = solutions.filter((cards) => rule.evaluate(cards) === rule.value);
    if (narrowed.length < solutions.length) rules.push(rule);
    solutions = narrowed;
  }
  const lowest = positional[2];
  if (lowestNumber && lowest && !rules.includes(lowest)) rules.push(lowest);
  return {
    deck,
    solution: required(solutions[0], 'solution')
      .map((card) => card.id)
      .sort()
      .join(''),
    rules: rules.map(({ label, value }) => ({ label, value })),
  };
}

// Best to worst: solvers in the order they answered, the players still unsolved, then whoever left (latest first).
function end(game: SecretCodeState): void {
  const present = game.seats.filter((seat) => !seat.left);
  const solvers = game.qualified.filter((id) => seatFor(game, id));
  const unsolved = present.filter((seat) => !seat.solved).map((seat) => seat.id);
  const gone = game.seats
    .filter((seat) => seat.left)
    .sort((a, b) => (b.departure ?? 0) - (a.departure ?? 0))
    .map((seat) => seat.id);
  finish(
    game,
    Object.fromEntries(
      game.seats.map((seat) => [
        seat.id,
        seat.solved
          ? 1 - solvers.indexOf(seat.id) / (game.seats.length * 2)
          : Number(present.length === 1 && gone.length > 0),
      ]),
    ),
    Object.fromEntries(
      game.seats.map((seat) => [
        seat.id,
        seat.solved
          ? `${String(solvers.indexOf(seat.id) + 1)}번째로 코드를 맞혀 생존했어요.`
          : '끝까지 코드를 맞히지 못했어요.',
      ]),
    ),
  );
  required(game.result, 'result').ranking = [...solvers, ...unsolved, ...gone];
}

// Multiples of the room's private-match delay a bot takes to work out a new problem (GAMES-20 calibration: normal
// answers sooner than the other levels' 15, at their accuracy below).
const THINK = levelTable({ beginner: 15, easy: 15, normal: 10, hard: 15, expert: 15 });

// A round lasts until somebody answers correctly; a problem nobody can still answer is replaced inside the same round.
function round(game: SecretCodeState, now: Millis): void {
  const eligible = game.seats.filter((seat) => !seat.left && !seat.solved);
  if (
    (eligible.length < 2 && (game.seats.length > 1 || !eligible.length)) ||
    (game.cleared && game.round >= game.limit)
  ) {
    end(game);
    return;
  }
  if (game.cleared) game.round += 1;
  game.problem = game.cleared ? 1 : game.problem + 1;
  game.cleared = false;
  game.layout = makeCode(game);
  game.buzz = null;
  game.waiting = [];
  game.skips = [];
  game.marks = Object.fromEntries(
    eligible.map((seat) => [seat.id, Array<string | null>(4).fill(null)]),
  );
  step(
    game,
    'deduce',
    now,
    300000,
    botDelay(game) * THINK[botLevel(undefined, game.botDifficulty)] + drawInt(game.rng, 0, 12000),
  );
}

// The rack's cards in alphabetical order, then its empty slots: the player finds the cards, the code orders them (GAMES-10).
const arrange = (marks: readonly (string | null)[]): (string | null)[] => {
  const cards = marks.filter((mark): mark is string => mark !== null).sort();
  return [...cards, ...Array.from({ length: marks.length - cards.length }, () => null)];
};

function check(game: SecretCodeState, id: string, now: Millis): void {
  const marks = arrange(required(game.marks[id], 'marks'));
  game.marks[id] = marks;
  const correct = marks.every(Boolean) && marks.join('') === game.layout.solution;
  const seat = required(seatFor(game, id), 'seat');
  game.activity = {
    player: seat.name,
    code: marks.filter(Boolean).join(' · '),
    correct,
  };
  game.buzz = null;
  if (correct) {
    seat.solved = true;
    game.cleared = true;
    game.qualified.push(id);
    step(game, 'pause', now, 4700);
  } else {
    game.waiting.push(id);
    resume(game, now);
  }
}

// Back to the open problem, or on to a fresh one once every remaining player is locked out or asked to skip it.
function resume(game: SecretCodeState, now: Millis): void {
  const open = game.seats.filter(
    (player) => !player.left && !player.solved && !game.waiting.includes(player.id),
  );
  if (open.length && !open.every((player) => game.skips.includes(player.id))) {
    game.phase = 'deduce';
    game.turn += 1;
    scheduleBots(game, now, botDelay(game) * 3);
    game.dueAt = Math.max(now + 15000, game.roundDue ?? game.dueAt ?? 0);
  } else step(game, 'pause', now, 4200);
}

// Chance in 20 that a buzzing bot locks the right four cards; hard already never misses, so expert keeps that rule.
const BEST = levelTable({ beginner: 2, easy: 5, normal: 15, hard: 20, expert: 20 });

function create(
  options: SecretCodeOptions,
  seed: number,
  infos: readonly SeatInfo[],
  now: Millis,
): SecretCodeState {
  const base = engineGame({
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
  });
  const game: SecretCodeState = {
    seats: base.seats,
    rng: base.rng,
    difficulty: base.difficulty,
    botDifficulty: base.botDifficulty,
    phase: base.phase,
    round: base.round,
    turn: base.turn,
    // Three rounds for the broadcast's four players: one survivor per round until a single player is left.
    limit: Math.max(1, base.seats.length - 1),
    qualified: [],
    cleared: true,
    departed: 0,
    problem: 0,
    layout: { deck: [], solution: '', rules: [] },
    buzz: null,
    waiting: [],
    skips: [],
    marks: {},
  };
  round(game, now);
  return game;
}

function view(game: SecretCodeState, id: string | undefined): SecretCodeView {
  const seat = seatFor(game, id);
  const marks = seat && id ? (game.marks[id] ?? []) : [];
  const canMark = Boolean(
    seat &&
    !seat.solved &&
    !game.waiting.includes(id ?? '') &&
    (game.phase === 'deduce' || game.buzz === id),
  );
  const answering = Boolean(seat) && game.phase === 'buzz' && game.buzz === id;
  const { activity } = game;
  const discarded = game.phase === 'pause' && !game.cleared;
  const cluesBoard = board(
    '단서 카드',
    3,
    game.layout.rules.map((rule) => {
      const form = FORMS.indexOf(String(rule.value));
      return {
        text: rule.label,
        detail: form === -1 ? String(rule.value) : FORM_NAMES[form],
        appearance: 'code-clue',
        symbol: FORM_SHAPES[form],
      };
    }),
    'code-clues',
  );
  const boards: ViewBoard[] = [
    // The dealt clues stay with the deck while a player can still deduce or lock a set.
    canMark ? keepOnTable(cluesBoard) : cluesBoard,
    board(
      '공개 카드',
      7,
      game.layout.deck.map((card) => ({
        ...codeCard(card),
        ...(canMark && {
          drag: { type: 'place', card: card.id },
          action: { type: 'pick', card: card.id },
        }),
      })),
      'code-deck',
    ),
    ...(marks.length
      ? [
          board(
            '내 등록대 · 알파벳순',
            4,
            marks.map((mark, index) => ({
              ...(mark
                ? codeCard(required(game.layout.deck[mark.charCodeAt(0) - 65], 'card'))
                : { text: '빈 슬롯', appearance: 'code-empty' }),
              ...(canMark && {
                drop: { index },
                ...(mark && { action: { type: 'remove', index } }),
              }),
            })),
            'code-rack',
          ),
        ]
      : []),
    board(
      '생존 확정 · 잠금',
      Math.min(4, game.seats.length),
      game.seats.map((player) => ({
        text: player.name,
        tone: player.solved ? 'mint' : undefined,
        detail: player.left
          ? '자리 비움'
          : player.solved
            ? `${String(game.qualified.indexOf(player.id) + 1)}번째 생존 확정`
            : game.result
              ? '끝까지 못 맞힘'
              : game.waiting.includes(player.id)
                ? '오답 · 이 문제 잠금'
                : game.skips.includes(player.id)
                  ? '넘기기 신청'
                  : '추리 중',
      })),
    ),
    ...(activity
      ? [
          board('최근 공개 기록', 1, [
            {
              text: activity.player + (activity.correct ? ' 성공' : ' 실패'),
              detail: activity.code || '시간 안에 말하지 못함',
            },
          ]),
        ]
      : []),
    ...(discarded
      ? [
          board('풀지 못한 문제의 코드', 1, [
            { text: game.layout.solution, detail: '같은 라운드에서 새 문제가 나와요' },
          ]),
        ]
      : []),
  ];
  return {
    layout: 'code',
    title:
      game.phase === 'buzz'
        ? `${seatName(game, game.buzz ?? '')}의 대답 시간 · 10초`
        : game.phase === 'pause'
          ? '공개 판정'
          : game.phase === 'finished'
            ? '비밀 코드 결과'
            : `${String(game.round)}라운드 · 조건에 맞는 카드 네 장을 찾으면 버저`,
    phase: game.phase,
    dueAt: game.dueAt,
    help: '조건을 모두 만족하는 카드 네 장의 알파벳을 순서대로 늘어놓으면 코드예요. 등록대는 알파벳순으로 저절로 정렬되고, 코드를 입력할 때는 순서와 대소문자를 가리지 않아요. 버저를 누르고 10초 안에 등록하거나 코드를 말해요. 틀리면 이 문제에는 다시 답할 수 없고, 맞히면 바로 생존이 확정돼요.',
    boards,
    groups:
      canMark && game.phase === 'deduce'
        ? [
            group('버저', [
              control('버저 누르기', { type: 'buzz' }, 'gold'),
              id && game.skips.includes(id)
                ? ({
                    label: '넘기기 신청함',
                    detail: '남은 사람이 모두 신청하면 새 문제',
                    disabled: true,
                  } as unknown as Control)
                : control(
                    '이 문제 넘기기',
                    { type: 'skip' },
                    'muted',
                    '남은 사람이 모두 신청하면 새 문제',
                  ),
            ]),
          ]
        : answering && marks.every(Boolean)
          ? [group('등록', [control('코드 카드 네 장 등록', { type: 'lock' }, 'gold')])]
          : [],
    entry: answering
      ? {
          label: '코드 네 글자 · 순서 상관없음',
          type: 'text',
          action: { type: 'say' },
          field: 'value',
          submitLabel: '코드 말하기',
          maxLength: 4,
        }
      : undefined,
  };
}

/** The legacy act: true when accepted, a reason when refused, false when the move is not for this seat now. */
function act(
  game: SecretCodeState,
  id: string,
  move: SecretCodeAction | null | undefined,
  now: Millis,
): true | string | false {
  const player = seatFor(game, id);
  if (
    !move ||
    !player ||
    player.solved ||
    game.waiting.includes(id) ||
    (game.phase !== 'deduce' && !(game.phase === 'buzz' && game.buzz === id))
  ) {
    return false;
  }
  const marks = required(game.marks[id], 'marks');
  if (move.type === 'buzz' && game.phase === 'deduce') {
    game.buzz = id;
    game.roundDue = required(game.dueAt, 'due');
    step(game, 'buzz', now, 10000);
    return true;
  }
  if (move.type === 'lock' && game.buzz === id && marks.every(Boolean)) {
    check(game, id, now);
    return true;
  }
  if (
    move.type === 'say' &&
    game.buzz === id &&
    typeof move.value === 'string' &&
    /^[a-z]{4}$/i.test(move.value.trim())
  ) {
    // A typed code is read in any letter order and either case; check puts it in alphabetical order.
    game.marks[id] = Array.from(move.value.trim().toUpperCase());
    check(game, id, now);
    return true;
  }
  if (move.type === 'skip' && game.phase === 'deduce' && !game.skips.includes(id)) {
    game.skips.push(id);
    if (
      game.seats.every(
        (seat) =>
          (seat.left ?? false) ||
          (seat.solved ?? false) ||
          game.waiting.includes(seat.id) ||
          game.skips.includes(seat.id),
      )
    ) {
      step(game, 'pause', now, 4200);
    }
    return true;
  }
  if (move.type === 'remove' && validIndex(move.index, marks.length) && marks[move.index]) {
    marks[move.index] = null;
    game.marks[id] = arrange(marks);
    return true;
  }
  if (move.type === 'lock' && game.buzz === id)
    return '비밀번호 네 칸을 모두 채운 뒤 제출해 주세요.';
  if (move.type === 'say' && game.buzz === id) return '비밀번호는 알파벳 네 글자로 입력해 주세요.';
  if (
    !['pick', 'place'].includes(move.type) ||
    !game.layout.deck.some((card) => card.id === move.card)
  ) {
    return '현재 판에 있는 글자 카드를 골라 주세요.';
  }
  const card = move.card as string;
  const existing = marks.indexOf(card);
  if (existing >= 0) {
    // Picking a card on the rack takes it off; dropping it there again changes nothing, as the rack keeps its own order.
    if (move.type === 'pick') {
      marks[existing] = null;
      game.marks[id] = arrange(marks);
    }
    return true;
  }
  // A card dropped on a card takes its place; anywhere else it fills an empty slot. The rack then sorts itself.
  const index =
    move.type === 'place' && validIndex(move.index, marks.length) && marks[move.index]
      ? move.index
      : marks.indexOf(null);
  if (!validIndex(index, marks.length)) {
    return '등록대가 가득 찼어요. 카드를 빼거나 바꿀 카드 위에 놓아 주세요.';
  }
  marks[index] = card;
  game.marks[id] = arrange(marks);
  return true;
}

function advance(game: SecretCodeState, now: Millis): void {
  if (game.phase === 'buzz' && now >= required(game.dueAt, 'due')) {
    const buzzer = required(game.buzz, 'buzzer');
    required(game.marks[buzzer], 'marks').fill(null);
    check(game, buzzer, now);
  }
  if (game.phase === 'deduce') {
    const ready = game.seats.filter(
      (seat) =>
        seat.bot &&
        !seat.solved &&
        !seat.left &&
        !game.waiting.includes(seat.id) &&
        now >= (botDueAt(game, seat) ?? Infinity),
    );
    const bot = ready.length ? pick(game.rng, ready) : null;
    if (bot) {
      act(game, bot.id, { type: 'buzz' }, now);
      const odds = BEST[botLevel(bot, game.botDifficulty)];
      const best = odds >= 20 || drawInt(game.rng, 1, 20) <= odds;
      game.marks[bot.id] = best
        ? Array.from(game.layout.solution)
        : shuffle(game.rng, game.layout.deck)
            .slice(0, 4)
            .map((card) => card.id)
            .sort();
      check(game, bot.id, now);
    }
  }
  if (game.phase === 'deduce' && now >= required(game.dueAt, 'due')) step(game, 'pause', now, 4500);
  if (game.phase === 'pause' && now >= required(game.dueAt, 'due')) round(game, now);
}

function leave(game: SecretCodeState, id: string, now: Millis): void {
  const player = seatFor(game, id);
  if (!player || game.result) return;
  player.left = true;
  game.departed += 1;
  player.departure = game.departed;
  const eligible = game.seats.filter((seat) => !seat.left && !seat.solved);
  if (eligible.length < 2 && (game.seats.length > 1 || !eligible.length)) end(game);
  else if (game.buzz === id) {
    game.buzz = null;
    resume(game, now);
  } else if (
    game.phase === 'deduce' &&
    eligible.every((seat) => game.waiting.includes(seat.id) || game.skips.includes(seat.id))
  ) {
    step(game, 'pause', now, 4200);
  }
}

/** When `advance` must run next: the phase's deadline or the next waiting computer seat's buzz. */
function stepOf(game: SecretCodeState, now: Millis): Step<SecretCodeState> {
  if (game.phase === 'finished') return { state: game, deadline: null };
  const wakes =
    game.phase === 'deduce'
      ? game.seats
          .filter(
            (seat) => seat.bot && !seat.solved && !seat.left && !game.waiting.includes(seat.id),
          )
          .map((seat) => botDueAt(game, seat))
      : [];
  return { state: game, deadline: nextAfter(now, [game.dueAt, ...wakes]) };
}

export interface SecretCodeRoomResult {
  scores: number[];
  messages: (string | null)[];
}

const engine: GameEngine<SecretCodeState, SecretCodeAction, SecretCodeView, SecretCodeOptions> & {
  result(state: SecretCodeState): SecretCodeRoomResult | null;
} = {
  id: 'secret-code',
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
  /** The room's result by seat index: the final standing's scores and messages. */
  result: (state) => resultBySeat(state.result, state.seats.length),
};

export default engine;
