// Memory Poker (기억 포커, GAMES-10, GAMES-16): a rank ladder, duels on a face-up grid of 9, 12 or 16 cards (by step)
// memorised for a while, two hidden positions marked per seat, and three shared cards. Ported from the poker half of
// games/matches/private-cards.mjs (ARCH-13). State is plain data, the RNG state included: the seats already seen at the
// bottom and the seats that locked a choice are lists of seat ids, not Sets.

import { botDueAt, botLevel, levelTable, type BotLevel } from '../bots.ts';
import { levelValues } from '../levels.ts';
import { int as drawInt, pick, shuffle } from '../rng.ts';
import { range } from '../toolkit.ts';
import type { GameEngine, Millis, Seat, SeatInfo, Step, Viewer } from '../types.ts';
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
import { cloneState, nextAfter, resultBySeat, seatId, UNAVAILABLE } from './shared/match.ts';
import { required } from './shared/required.ts';

export const ENGINE_VERSION = 3;

const SUITS = ['♠', '♥', '♣', '♦'] as const;
const SUIT_NAMES: Record<string, string> = {
  '♠': '스페이드',
  '♥': '하트',
  '♣': '클로버',
  '♦': '다이아몬드',
};
const POKER_NAMES = [
  '하이 카드',
  '원 페어',
  '투 페어',
  '트리플',
  '스트레이트',
  '플러시',
  '풀 하우스',
  '포 카드',
  '스트레이트 플러시',
];

export interface PokerCard {
  suit: string;
  rank: number;
  tone: string;
}

const DECK: readonly PokerCard[] = SUITS.flatMap((suit, index) =>
  range(13).map((offset) => ({ suit, rank: offset + 2, tone: index % 2 ? 'red' : 'ink' })),
);

const printedRank = (rank: number): string =>
  ({ 11: 'J', 12: 'Q', 13: 'K', 14: 'A' })[rank] ?? String(rank);
const face = ({ suit, rank }: PokerCard): string => `${suit} ${printedRank(rank)}`;

/** A cell of a board as the view sends it. */
export type ViewCell = Record<string, unknown>;
export interface ViewBoard {
  label: string;
  columns: number;
  cells: ViewCell[];
  style?: string | undefined;
  keep?: boolean;
}
export interface MemoryHandsView {
  title: string;
  phase: string;
  dueAt?: number | undefined;
  boards: ViewBoard[];
  layout?: string;
  help?: string;
  groups?: { label: string; controls: Control[] }[];
  results?: string[];
}

const board = (label: string, columns: number, cells: ViewCell[], style?: string): ViewBoard => ({
  label,
  columns,
  cells,
  style,
});
// A board the decision in front of the player rests on: the table never puts it away.
const keepOnTable = (surface: ViewBoard): ViewBoard => ({ ...surface, keep: true });

const pokerCard = ({ suit, rank, tone }: PokerCard, detail?: string): ViewCell => ({
  text: printedRank(rank),
  symbol: suit,
  tone,
  detail,
  appearance: 'poker-face',
  ariaLabel: [`${SUIT_NAMES[suit] ?? ''} ${printedRank(rank)}`, detail].filter(Boolean).join(' · '),
});

interface HandRank {
  name: string;
  value: number;
}

function handRank(cards: readonly PokerCard[]): HandRank {
  const counts = new Map<number, number>();
  for (const card of cards) counts.set(card.rank, (counts.get(card.rank) ?? 0) + 1);
  const groups = [...counts.entries()].sort(([a, n], [b, m]) => m - n || b - a);
  const rankValues = groups.map(([rank]) => rank);
  const [head = 0, second = 0, , , tail = 0] = rankValues;
  const [count = 0, next = 0] = groups.map(([, n]) => n);
  const straight =
    groups.length === 5
      ? head - tail === 4
        ? head
        : head === 14 && second === 5 && tail === 2
          ? 5
          : 0
      : 0;
  const flush = cards.every((card) => card.suit === cards[0]?.suit);
  const category =
    straight && flush
      ? 8
      : count === 4
        ? 7
        : count === 3 && next === 2
          ? 6
          : flush
            ? 5
            : straight
              ? 4
              : count === 3
                ? 3
                : next === 2
                  ? 2
                  : count === 2
                    ? 1
                    : 0;
  const values = straight ? [straight] : rankValues;
  return {
    name: required(POKER_NAMES[category], 'hand name'),
    value: range(5).reduce((score, index) => score * 15 + (values[index] ?? 0), category),
  };
}

type Mode = 'pick' | 'stairs';

export interface FinalHand {
  id: string;
  marks: number[];
  hand: PokerCard[];
  rank: HandRank;
}

export interface PokerResult {
  scores: Record<string, number>;
  messages: Record<string, string>;
  ranking: string[];
  pieces: Record<string, number>;
}

export interface MemoryHandsState extends PrivateGame {
  seats: PrivateSeat[];
  result?: PokerResult;
  /** Seat ids from the top rank down. */
  ladder: string[];
  gone: string[];
  /** The opponents each seat has already named. */
  named: Record<string, string[]>;
  pieces: Record<string, number>;
  log: string[];
  votes: Record<string, string>;
  challenger: string | null;
  set: number;
  mode: Mode | null;
  tally?: [number, number];
  /** The seat ids that have stood among the two lowest ranks. */
  seen: string[];
  queue: string[];
  options?: string[];
  duel?: string[];
  open?: PokerCard[];
  shared?: PokerCard[];
  marks?: Record<string, number[]>;
  /** The seats that locked their two choices. */
  locked?: string[];
  last?: { finalHands: FinalHand[]; winner: string | null };
}

/** What a seat sends. The server validates it against the contract; the engine refuses anything unclear. */
export interface MemoryHandsAction {
  type: string;
  value?: unknown;
  target?: unknown;
  index?: unknown;
}

export interface MemoryHandsOptions {
  difficulty?: string | undefined;
  botDifficulty?: string | undefined;
  rounds?: number | undefined;
  /** Seat ids from the top rank down; the rest follow in a shuffled order. */
  initialLadder?: readonly string[] | undefined;
  ladderMode?: string | undefined;
}

const seatFor = (game: MemoryHandsState, id: string | null | undefined): PrivateSeat | undefined =>
  game.seats.find((seat) => seat.id === id && !seat.left);

function enlist(game: MemoryHandsState): void {
  for (const id of game.ladder.slice(-2)) {
    if (!game.seen.includes(id)) {
      game.seen.push(id);
      game.queue.push(id);
    }
  }
}

function pokerFinish(game: MemoryHandsState): void {
  const order = [...game.ladder, ...game.gone];
  finish(
    game,
    Object.fromEntries(
      game.ladder.map((id, index) => [id, 1 - index / Math.max(1, order.length - 1)]),
    ),
    Object.fromEntries(game.ladder.map((id, index) => [id, `최종 ${String(index + 1)}위`])),
  );
  const result = required(game.result, 'result');
  for (const id of game.gone) result.scores[id] = 0;
  result.ranking = order.filter((id) => !game.seats.find((seat) => seat.id === id)?.house);
  result.pieces = { ...game.pieces };
}

/** The shared cards come from outside the dealt grid. */
const SHARED_CARDS = 3;

function deal(game: MemoryHandsState, opponent: string, now: Millis): void {
  game.duel = [required(game.challenger, 'challenger'), opponent];
  const { cards, observe } = levelValues('memory-hands', game.difficulty ?? 'normal');
  const dealt = shuffle(game.rng, DECK);
  game.open = dealt.slice(0, Number(cards));
  game.shared = dealt.slice(Number(cards), Number(cards) + SHARED_CARDS);
  game.marks = Object.fromEntries(game.duel.map((id) => [id, []]));
  game.locked = [];
  game.round += 1;
  step(game, 'observe', now, Number(observe) * 1000);
}

/** The board's columns: a 3×3 grid at 9 cards, 4 columns at 12 and 16. */
const columnsFor = (cards: number): number => (cards <= 9 ? 3 : 4);

// Seats the next challenger: the two lowest ranks first, then anyone pushed into them for the first time.
function next(game: MemoryHandsState, now: Millis): void {
  for (;;) {
    if (!game.challenger) {
      const upcoming = game.queue.shift();
      if (upcoming === undefined || game.ladder.length < 2) {
        pokerFinish(game);
        return;
      }
      game.challenger = upcoming;
      game.set = 0;
    }
    const challenger = game.challenger;
    const above = game.ladder.slice(0, Math.max(0, game.ladder.indexOf(challenger)));
    const open =
      game.mode === 'stairs'
        ? above.slice(-1)
        : above.filter((id) => !game.named[challenger]?.includes(id));
    if (!open.length) game.challenger = null;
    else if (game.mode === 'stairs') {
      deal(game, required(open[0], 'opponent'), now);
      return;
    } else {
      game.options = open;
      step(game, 'pick', now, 30000, botDelay(game));
      return;
    }
  }
}

function start(game: MemoryHandsState, now: Millis): void {
  game.seen = game.ladder.slice(-2);
  game.queue = game.ladder.slice(-2);
  next(game, now);
}

function chooseMode(game: MemoryHandsState, now: Millis): void {
  const votes = game.seats.filter((seat) => !seat.left).map((seat) => game.votes[seat.id]);
  const picks = votes.filter((vote) => vote === 'pick').length;
  // Naming wins with at least half of the table, the staircase needs a clear majority.
  game.mode = picks * 2 >= votes.length ? 'pick' : 'stairs';
  game.tally = [picks, votes.filter((vote) => vote !== 'pick').length];
  start(game, now);
}

function reveal(game: MemoryHandsState, now: Millis): void {
  const duel = required(game.duel, 'duel');
  const open = required(game.open, 'cards');
  const marksOf = required(game.marks, 'marks');
  const shared = required(game.shared, 'shared cards');
  const finalHands = duel.map((id): FinalHand => {
    const choices = required(marksOf[id], 'marks');
    const hand = choices.map((index) => required(open[index], 'card'));
    return {
      id,
      marks: [...choices],
      hand,
      rank: hand.length === 2 ? handRank(shared.concat(hand)) : { name: '미완성', value: -1 },
    };
  });
  const [challenger, defender] = finalHands as [FinalHand, FinalHand];
  const diff = challenger.rank.value - defender.rank.value;
  const winner =
    challenger.rank.value < 0 || diff < 0 ? defender.id : diff > 0 ? challenger.id : null;
  game.set += 1;
  if (winner === challenger.id) {
    const { ladder } = game;
    const rank = ladder.indexOf(challenger.id);
    const fell = ladder.indexOf(defender.id);
    const above = required(ladder[rank - 1], 'rank');
    ladder[rank - 1] = challenger.id;
    ladder[rank] = above;
    // A named opponent also drops one step, unless trading places with the challenger already did that.
    const at = ladder.indexOf(defender.id);
    if (at === fell && at + 1 < ladder.length) {
      const below = required(ladder[at + 1], 'rank');
      ladder[at + 1] = defender.id;
      ladder[at] = below;
    }
  } else if (winner) {
    if (game.mode === 'pick') game.pieces[defender.id] = (game.pieces[defender.id] ?? 0) + 1;
    game.challenger = null;
  }
  if (winner) {
    const loser = winner === challenger.id ? defender : challenger;
    game.log.push(
      `${seatName(game, winner)} 승 · ${seatName(game, loser.id)} 패` +
        (winner === defender.id && game.mode === 'pick' ? ' · 지목 방어 피스 1개' : ''),
    );
  }
  game.last = { finalHands, winner };
  step(game, 'reveal', now, 6500);
}

// The share of the face-up board a bot still recalls from the observation, as a share of 16 cards at every step;
// normal re-measured at step 3 by T223 (GAMES-20).
// Expert stops one short of the whole grid: two bots that recall every card always mark the same best pair, and every
// tied duel is dealt again.
const RECALL = levelTable({
  beginner: 2 / 16,
  easy: 4 / 16,
  normal: 7 / 16,
  hard: 14 / 16,
  expert: 15 / 16,
});

/** How many of `cards` face-up cards a bot of `level` recalls. A pair needs two, so a small board never goes below 2. */
export const recalledCards = (level: BotLevel, cards: number): number =>
  Math.max(2, Math.round(RECALL[level] * cards));

function botMarks(game: MemoryHandsState, id: string): void {
  const open = required(game.open, 'cards');
  const shared = required(game.shared, 'shared cards');
  const candidate = shuffle(game.rng, range(open.length));
  const likely = candidate.slice(
    0,
    recalledCards(botLevel(seatFor(game, id), game.botDifficulty), open.length),
  );
  const pairs = likely.flatMap((a, index) =>
    likely.slice(index + 1).map((b): [number, number] => [a, b]),
  );
  const rankOf = (pair: [number, number]): number =>
    handRank(shared.concat(pair.map((index) => required(open[index], 'card')))).value;
  pairs.sort((a, b) => rankOf(b) - rankOf(a));
  const best = required(pairs[0], 'pair');
  required(game.marks, 'marks')[id] = best;
  required(game.locked, 'locks').push(id);
}

const MODES: readonly [Mode, string, string][] = [
  [
    'pick',
    '지목 방식',
    '탈락 후보가 자기보다 순위가 높은 사람 중 한 명을 지목해 대결해요. 지목당해 이기면 피스 1개를 받아요.',
  ],
  ['stairs', '계단 방식', '탈락 후보가 바로 윗 순위와 대결하고, 이기면 한 계단씩 올라가요.'],
];

function create(
  options: MemoryHandsOptions,
  seed: number,
  infos: readonly SeatInfo[],
  now: Millis,
): MemoryHandsState {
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
  const ids = base.seats.map((seat) => seat.id);
  const initial: readonly string[] = Array.isArray(options.initialLadder)
    ? [...(options.initialLadder as readonly string[])]
    : [];
  const game: MemoryHandsState = {
    seats: base.seats,
    rng: base.rng,
    difficulty: base.difficulty,
    botDifficulty: base.botDifficulty,
    limit: base.limit,
    phase: base.phase,
    round: base.round,
    turn: base.turn,
    ladder:
      initial.length &&
      initial.every((id) => ids.includes(id)) &&
      new Set(initial).size === initial.length
        ? [...initial, ...ids.filter((id) => !initial.includes(id))]
        : shuffle(base.rng, ids),
    gone: [],
    named: {},
    pieces: {},
    log: [],
    votes: {},
    challenger: null,
    set: 0,
    mode:
      options.ladderMode === 'pick' || options.ladderMode === 'stairs' ? options.ladderMode : null,
    seen: [],
    queue: [],
  };
  if (game.mode) start(game, now);
  else step(game, 'mode', now, 45000, botDelay(game));
  return game;
}

function view(game: MemoryHandsState, id: string | undefined): MemoryHandsView {
  const seat = seatFor(game, id);
  const name = (playerId: string | null | undefined): string => seatName(game, playerId ?? '');
  const bottom = game.ladder.slice(-2);
  const dueling = ['observe', 'mark', 'reveal'].includes(game.phase);
  const ladder = board(
    '순위 사다리',
    Math.min(4, game.ladder.length),
    game.ladder.map((playerId, index) => ({
      text: `${String(index + 1)}위 ${name(playerId)}`,
      tone:
        playerId === game.challenger
          ? 'gold'
          : dueling && game.duel?.[1] === playerId
            ? 'blue'
            : undefined,
      detail: [
        playerId === game.challenger
          ? '도전 중'
          : dueling && game.duel?.[1] === playerId
            ? '상대'
            : bottom.includes(playerId)
              ? '탈락 후보'
              : '',
        game.pieces[playerId] ? `피스 +${String(game.pieces[playerId])}` : '',
      ]
        .filter(Boolean)
        .join(' · '),
    })),
  );
  // The opponent is chosen by rank, so the live ranking stays on the table while the vote and the naming are made.
  const standing = keepOnTable(ladder);
  const rule = game.mode === 'pick' ? '지목 방식' : '계단 방식';
  const results = [
    ...(game.tally
      ? [`지목 ${String(game.tally[0])}명 · 계단 ${String(game.tally[1])}명 → ${rule}`]
      : []),
    ...game.log.slice(-5),
  ];
  if (game.phase === 'mode') {
    return {
      title: '기억 포커 · 대결 방식 고르기',
      phase: game.phase,
      dueAt: game.dueAt,
      boards: [standing],
      help: '맨 아래 두 순위가 탈락 후보예요. 절반 이상이 지목 방식을 고르면 지목, 과반이 계단 방식을 고르면 계단으로 진행해요.',
      groups:
        seat && id && !game.votes[id]
          ? [
              group(
                '대결 방식',
                MODES.map(([value, label, detail], index) =>
                  control(label, { type: 'mode', value }, index ? 'mint' : 'gold', detail),
                ),
              ),
            ]
          : [],
      results: game.seats
        .filter((player) => game.votes[player.id])
        .map((player) => `${player.name} · 선택 완료`),
    };
  }
  if (game.phase === 'pick') {
    return {
      title: `기억 포커 · ${name(game.challenger)}의 지목`,
      phase: game.phase,
      dueAt: game.dueAt,
      boards: [standing],
      help: '탈락 후보가 자기보다 순위가 높은 사람 중 아직 지목하지 않은 한 명을 골라요.',
      groups:
        seat && id === game.challenger
          ? [
              group(
                '대결할 상대',
                (game.options ?? []).map((playerId) =>
                  control(
                    `${String(game.ladder.indexOf(playerId) + 1)}위 ${name(playerId)}`,
                    { type: 'name', target: playerId },
                    'gold',
                  ),
                ),
              ),
            ]
          : [],
      results,
    };
  }
  if (game.phase === 'finished' && !game.open) {
    return { title: '기억 포커 결과', phase: game.phase, boards: [ladder], results };
  }
  const open = required(game.open, 'cards');
  const duel = required(game.duel, 'duel');
  const showCards = game.phase === 'observe';
  const eligible =
    Boolean(seat) &&
    game.phase === 'mark' &&
    duel.includes(id ?? '') &&
    !game.locked?.includes(id ?? '');
  const marks = seat && id ? (game.marks?.[id] ?? []) : [];
  const revealed = ['reveal', 'finished'].includes(game.phase) && game.last ? game.last : undefined;
  const place = (index: number): string => String.fromCharCode(65 + index);
  const faces = board(
    `${String(open.length)}장 게임판`,
    columnsFor(open.length),
    open.map((card, index): ViewCell => {
      const pickers = revealed
        ? revealed.finalHands
            .filter((entry) => entry.marks.includes(index))
            .map((entry) => name(entry.id))
        : [];
      const marked = marks.includes(index);
      return {
        ...(showCards || revealed
          ? pokerCard(card, [place(index), ...pickers].join(' · '))
          : {
              text: marked ? `${place(index)} · 내 말` : place(index),
              symbol: marked ? 'marker' : undefined,
              appearance: 'poker-back',
              tone: 'card-back',
            }),
        ...(eligible &&
          (marks.length < 2 || marked) && { action: { type: 'mark', index }, drop: { index } }),
      };
    }),
    'poker-board',
  );
  return {
    layout: 'poker',
    title: showCards
      ? '기억 포커 · 카드 위치를 기억하세요'
      : game.phase === 'mark'
        ? '기억 포커 · 고를 카드 두 장에 말 놓기'
        : '기억 포커 · 대결 결과',
    phase: game.phase,
    dueAt: game.dueAt,
    help: `${rule} · ${duel.map((playerId) => name(playerId)).join(' ↔ ')} · ${String(game.set + (revealed ? 0 : 1))}세트. 공유 카드 3장과 합쳐 가장 높은 족보가 되는 두 장을 고르세요. 상대의 말은 공개 전까지 보이지 않아요.`,
    boards: [
      ladder,
      faces,
      ...(!showCards
        ? [
            keepOnTable(
              board(
                '공유 카드',
                3,
                required(game.shared, 'shared cards').map((card) => pokerCard(card)),
                'poker-shared',
              ),
            ),
          ]
        : []),
      ...(revealed
        ? [
            board(
              revealed.winner ? `${name(revealed.winner)} 승` : '무승부 · 새 카드로 다시 대결해요',
              2,
              revealed.finalHands.map((entry) => ({
                text: `${name(entry.id)} · ${entry.rank.name}`,
                detail: entry.hand.map(face).join('  '),
              })),
            ),
          ]
        : []),
    ],
    groups: eligible
      ? [
          group(
            `내 말 · ${String(2 - marks.length)}개 남음`,
            marks.length === 2
              ? [control('두 장 확정', { type: 'lock' }, 'gold')]
              : [
                  {
                    label: '말',
                    detail: '가려진 카드 위에 놓기',
                    symbol: 'marker',
                    appearance: 'poker-marker',
                    tone: 'gold',
                    drag: { type: 'mark' },
                  } as unknown as Control,
                ],
          ),
        ]
      : [],
    results,
  };
}

/** The legacy act: true when accepted, a reason when refused, false when the move is not for this seat now. */
function act(
  game: MemoryHandsState,
  id: string,
  value: MemoryHandsAction | null | undefined,
  now: Millis,
): true | string | false {
  const seat = seatFor(game, id);
  if (!value || !seat) return false;
  if (game.phase === 'mode') {
    if (game.votes[id]) return '이미 대결 방식을 골랐어요.';
    if (value.type !== 'mode' || (value.value !== 'pick' && value.value !== 'stairs')) {
      return '표시된 대결 방식 중 하나를 골라 주세요.';
    }
    game.votes[id] = value.value;
    if (game.seats.every((player) => (player.left ?? false) || game.votes[player.id] !== undefined))
      chooseMode(game, now);
    return true;
  }
  if (game.phase === 'pick') {
    if (id !== game.challenger) return '도전자를 기다려 주세요.';
    const options = game.options ?? [];
    if (
      value.type !== 'name' ||
      typeof value.target !== 'string' ||
      !options.includes(value.target)
    ) {
      return '도전할 수 있는 참가자 중에서 골라 주세요.';
    }
    (game.named[id] ??= []).push(value.target);
    deal(game, value.target, now);
    return true;
  }
  const locked = game.locked ?? [];
  if (!game.duel?.includes(id) || game.phase !== 'mark' || locked.includes(id)) return false;
  const open = required(game.open, 'cards');
  const marked = required(required(game.marks, 'marks')[id], 'marks');
  if (value.type === 'mark' && validIndex(value.index, open.length)) {
    const index = marked.indexOf(value.index);
    if (index >= 0) marked.splice(index, 1);
    else if (marked.length < 2) marked.push(value.index);
    else return '이미 카드 두 장을 골랐어요. 하나를 빼고 다시 골라 주세요.';
    return true;
  }
  if (value.type === 'lock' && marked.length !== 2) return '카드 두 장을 고른 뒤 확정해 주세요.';
  if (value.type !== 'lock') return '표시된 카드 중에서 다시 골라 주세요.';
  locked.push(id);
  if (locked.length === 2) reveal(game, now);
  return true;
}

// The phase as it is now: a vote can end the vote phase while the seats are being walked.
const phaseOf = (game: MemoryHandsState): string => game.phase;

function advance(game: MemoryHandsState, now: Millis): void {
  for (let guard = 0; guard < 60 && game.phase !== 'finished'; guard += 1) {
    const turn = game.turn;
    if (game.phase === 'mode') {
      for (const seat of game.seats) {
        if (
          phaseOf(game) === 'mode' &&
          seat.bot &&
          !seat.left &&
          !game.votes[seat.id] &&
          now >= (botDueAt(game, seat) ?? Infinity)
        ) {
          // Bots near the bottom would rather choose their opponent; the rest avoid being named.
          const low =
            game.ladder.indexOf(seat.id) >=
            game.ladder.length - Math.max(2, Math.ceil(game.ladder.length / 3));
          act(
            game,
            seat.id,
            { type: 'mode', value: drawInt(game.rng, 1, 10) <= (low ? 7 : 3) ? 'pick' : 'stairs' },
            now,
          );
        }
      }
      if (phaseOf(game) === 'mode' && now >= required(game.dueAt, 'due')) chooseMode(game, now);
    } else if (game.phase === 'pick') {
      const seat = seatFor(game, game.challenger);
      const options = game.options ?? [];
      if (
        seat?.bot ? now >= (botDueAt(game, seat) ?? Infinity) : now >= required(game.dueAt, 'due')
      ) {
        act(
          game,
          required(game.challenger, 'challenger'),
          {
            type: 'name',
            target: seat?.bot ? pick(game.rng, options) : options.at(-1),
          },
          now,
        );
      }
    } else if (game.phase === 'observe') {
      if (now >= required(game.dueAt, 'due')) step(game, 'mark', now, 60000, botDelay(game));
    } else if (game.phase === 'mark') {
      for (const id of required(game.duel, 'duel')) {
        const seat = seatFor(game, id);
        if (seat?.bot && now >= (botDueAt(game, seat) ?? Infinity) && !game.locked?.includes(id)) {
          botMarks(game, id);
        }
      }
      if (now >= required(game.dueAt, 'due') || game.locked?.length === 2) reveal(game, now);
    } else if (game.phase === 'reveal' && now >= required(game.dueAt, 'due')) {
      const last = required(game.last, 'last duel');
      if (last.winner) {
        enlist(game);
        next(game, now);
      } else deal(game, required(game.duel?.[1], 'opponent'), now);
    }
    if (game.turn === turn) break;
  }
}

function leave(game: MemoryHandsState, id: string, now: Millis): void {
  const seat = seatFor(game, id);
  if (!seat || game.phase === 'finished') return;
  seat.left = true;
  const dueling =
    ['pick', 'observe', 'mark', 'reveal'].includes(game.phase) &&
    (game.challenger === id || game.duel?.includes(id));
  game.ladder = game.ladder.filter((value) => value !== id);
  game.gone.unshift(id);
  if (game.ladder.length < 2) {
    pokerFinish(game);
    return;
  }
  if (game.phase === 'mode') {
    if (game.seats.every((player) => (player.left ?? false) || game.votes[player.id] !== undefined))
      chooseMode(game, now);
    return;
  }
  if (game.challenger === id) game.challenger = null;
  enlist(game);
  if (dueling || game.phase === 'pick') next(game, now);
}

/** When `advance` must run next: the phase's deadline or the next waiting computer seat's move. */
function stepOf(game: MemoryHandsState, now: Millis): Step<MemoryHandsState> {
  if (game.phase === 'finished') return { state: game, deadline: null };
  let wakes: (number | undefined)[] = [];
  if (game.phase === 'mode') {
    wakes = game.seats
      .filter((seat) => seat.bot && !seat.left && !game.votes[seat.id])
      .map((seat) => botDueAt(game, seat));
  } else if (game.phase === 'pick') {
    const seat = seatFor(game, game.challenger);
    wakes = seat?.bot ? [botDueAt(game, seat)] : [];
  } else if (game.phase === 'mark') {
    wakes = (game.duel ?? [])
      .filter((id) => !game.locked?.includes(id))
      .map((id) => seatFor(game, id))
      .filter((seat) => seat?.bot)
      .map((seat) => botDueAt(game, seat));
  }
  return { state: game, deadline: nextAfter(now, [game.dueAt, ...wakes]) };
}

export interface MemoryHandsRoomResult {
  scores: number[];
  messages: (string | null)[];
}

const engine: GameEngine<
  MemoryHandsState,
  MemoryHandsAction,
  MemoryHandsView,
  MemoryHandsOptions
> & {
  result(state: MemoryHandsState): MemoryHandsRoomResult | null;
} = {
  id: 'memory-hands',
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
  result: (state) => resultBySeat(state.result, state.seats.filter((seat) => !seat.house).length),
};

export default engine;
