// 버티는 손 (GAMES-28): two to six seats bid time from a hidden budget of 10 minutes each over 19 auctions by
// holding a button; the last hand to let go wins the auction. A site game built on the type of play of the season 2
// day 2 prison match; the rules and the site rules it adds are in spec/ssot/GAMES.md (GAMES-28).
//
// One auction runs on the server's clock, in this order:
//   gather  every seat that wants the auction presses and holds its button
//   count   the 5-second free window: a seat not holding at its start has passed, a release spends nothing
//   bid     the holders' budgets drain in tenths of a second until every hand has let go; a seat whose budget runs
//           out is let go at that instant
// The auction runs while any hand holds, the last one included: the last hand to let go wins one 표식, having paid its
// own hold (the running time at the stop), like every seat pays its own. A sole hand at the count's end is an
// ordinary bid with one hand. Two or more last releases on the same tenth void the 표식. The decision waits for the end
// of that tenth so a release that reaches the server inside it still counts as one of the last.
//
// A computer's bid is the time it will itself spend, because it holds until its chosen instant whatever the others do
// (HOLD_LEVELS). The levels that read the public record (`rivalCeilings`) charge a rival only for the auctions it won.

import { botLevel, levelTable, type BotLevel } from '../bots.ts';
import { createRng, int, type RngState } from '../rng.ts';
import type { GameEngine, Millis, SeatInfo, Step, Viewer } from '../types.ts';
import {
  cloneState,
  nextAfter,
  resultBySeat,
  seatId,
  UNAVAILABLE,
  type LegacyResult,
} from './shared/match.ts';

export const ENGINE_VERSION = 2;

/** Seats a table holds (GAMES-28). */
export const MIN_SEATS = 2;
export const MAX_SEATS = 6;

/** The match's numbers: every seat's budget, the auctions, the three windows of an auction and the result pause. */
export const HOLD_BID = Object.freeze({
  /** Each seat's hidden budget: 10 minutes. */
  budgetMs: 600_000,
  auctions: 19,
  /** A tenth of a second: the unit budgets are spent and ties are judged in. */
  tenthMs: 100,
  /** Seats press and hold their button for this long before the count starts. */
  gatherMs: 4_000,
  /** The free window: letting go inside it spends nothing. */
  countMs: 5_000,
  /** How long an auction's result stays on the table before the next auction opens. */
  resultMs: 4_000,
});

export type HoldPhase = 'auction' | 'result' | 'finished';
export type HoldStage = 'gather' | 'count' | 'bid';

export interface HoldSeat {
  id: string;
  name: string;
  bot: boolean;
  botDifficulty?: BotLevel | undefined;
  /** What is left of the seat's budget; hidden from every viewer until the final ranking. */
  budgetMs: number;
  markers: number;
  /** The auctions this seat won, oldest first. */
  wins: number[];
  holding: boolean;
  /** When the hold began; once the count has ended, when the budget began to drain. */
  heldSince: number | null;
  rank?: number | undefined;
  /** A person who walked out; the seat passes every auction that is left. */
  left?: boolean | undefined;
  /**
   * A computer's own bid in each auction so far, in ms, 0 for a pass: what it did, which it remembers. Its decisions
   * read what it has left from these and the public record, never from `budgetMs`. Empty for a person.
   */
  bids: number[];
}

/** What a computer seat chose when the auction opened: when it presses and when it lets go. */
export interface BotPlan {
  holdAt: number;
  releaseAt: number;
  pressed: boolean;
}

export interface Release {
  seat: number;
  at: Millis;
}

export interface Auction {
  index: number;
  openedAt: Millis;
  startedAt: Millis;
  countEndsAt: Millis;
  stage: HoldStage;
  /** Every let-go since the count began, in the order the server noticed them. */
  releases: Release[];
  /** The tenth of the last release (no hand left); the auction is decided when that tenth is over. */
  endTenth?: number;
  /** A plan per seat; null for a person and for a computer that passes. */
  plans: (BotPlan | null)[];
}

/** The public record of a finished auction: the winner and how long the auction ran, never who bid. */
export interface AuctionRecord {
  auction: number;
  winner: string | null;
  tenths: number;
}

export interface HoldState {
  rng: RngState;
  botDifficulty?: BotLevel | undefined;
  phase: HoldPhase;
  turn: number;
  seats: HoldSeat[];
  auction: Auction;
  /** Finished auctions, oldest first; public. */
  history: AuctionRecord[];
  dueAt?: number;
  /** Seat ids in rank order once the match ends. */
  ranked: string[];
  log: string[];
  result?: LegacyResult;
}

export interface HoldOptions {
  botDifficulty?: BotLevel;
}

export type HoldView = Record<string, unknown>;

/** `hold` presses the button before the count; `release` lets go, at any time. */
export type HoldAction = { type: 'hold' } | { type: 'release' };

// How a computer sizes its bid (GAMES-11, GAMES-28). A bid is the time the computer itself spends: every seat pays its
// own hold, the winner's included, and a computer holds to its chosen instant whatever the others do. `fraction` bids a
// random share of what is left, at most `max`; `pace` bids about its budget over the auctions that remain, with
// `noise` of spread, and passes when it has spent more than the even pace (`skipBehind`); `reach` is the chance that a
// seat which reads the public winners (`rivalCeilings`) and sees that outlasting every rival's whole remaining budget
// costs no more than `REACH_PACES` times its even pace bids that much. `normal` was tuned by T303 against GAMES-20
// under the old last-hand rule; T339 measures it again (spec/reports/261209-legendcal.md).
type HoldLevel =
  | { mode: 'fraction'; max: number }
  | {
      mode: 'pace';
      noise: number;
      /** How much above its even pace the bid aims. */
      boost: number;
      skipBehind: boolean;
      reach: number;
    };

/** The most a bid that outlasts every rival may cost, in even paces (a seat's budget over the auctions left). */
const REACH_PACES = 3;

export const HOLD_LEVELS = levelTable<HoldLevel>({
  beginner: { mode: 'fraction', max: 0.03 },
  easy: { mode: 'fraction', max: 0.07 },
  normal: { mode: 'pace', noise: 0.5, boost: 0.28, skipBehind: true, reach: 0 },
  hard: { mode: 'pace', noise: 0.3, boost: 1.15, skipBehind: true, reach: 0 },
  expert: { mode: 'pace', noise: 0.15, boost: 0.5, skipBehind: false, reach: 0.75 },
});

/** How soon after the auction opens a computer presses, by level: it is in time but not instant. */
const pressWait = levelTable({ beginner: 2600, easy: 2100, normal: 1500, hard: 1000, expert: 600 });

const at = <T>(values: readonly T[], index: number): T => {
  const value = values[index];
  if (value === undefined) throw new RangeError(`no entry ${String(index)}`);
  return value;
};

const format = (seat: HoldSeat) => `${seat.name}${seat.bot ? ' (봇)' : ''}`;
const tenthOf = (auction: Auction, time: Millis) =>
  Math.floor((time - auction.countEndsAt) / HOLD_BID.tenthMs);
const holders = (game: HoldState): number[] =>
  game.seats.flatMap((seat, index) => (seat.holding ? [index] : []));
/** The seat a computer or a person may still play: not walked out and not out of budget. */
const canHold = (seat: HoldSeat) => !seat.left && seat.budgetMs >= HOLD_BID.tenthMs;

// ── what a computer seat may see ─────────────────────────────────────────────────────────────────────────────

/**
 * What a computer seat knows: what it has left as it worked out from its own bids, its markers, the auctions left and
 * the public record, the winners and how long each auction ran. The real budget is hidden from its owner too (GAMES-28).
 */
export interface Sight {
  level: BotLevel;
  /** What the seat has left by its own reckoning. */
  budgetMs: number;
  /** The auctions left, the one being opened included. */
  left: number;
  markers: number;
  history: readonly AuctionRecord[];
  seats: readonly { id: string; markers: number }[];
  self: string;
}

/**
 * What a seat has left from what it did and what was announced. A seat that wins pays the auction's running time,
 * which is its own hold; any other bid costs what the seat held, which is never longer than that time.
 */
export function ownBudget(
  bids: readonly number[],
  history: readonly AuctionRecord[],
  self: string,
): number {
  return history.reduce<number>((left, record, index) => {
    const ran = record.tenths * HOLD_BID.tenthMs;
    const spent = record.winner === self ? ran : Math.min(bids[index] ?? 0, ran);
    return Math.max(0, left - spent);
  }, HOLD_BID.budgetMs);
}

/**
 * Gives the record back to a state saved before seats kept their bids, so a restored room plays on (ARCH-9). What a
 * computer spent is what it held in the auctions it lost and the announced running time of those it won, all things
 * it did or was told, so the record rebuilt from that sum tells it nothing new: each lost auction gets what is left
 * of the sum, at most its running time, oldest first, and an auction under way gets its plan's bid. The reckoning
 * then equals what the seat has left, as a kept record does.
 */
function recallBids(game: HoldState): void {
  game.seats.forEach((seat, index) => {
    const stored: Partial<Pick<HoldSeat, 'bids'>> = seat;
    if (stored.bids) return;
    seat.bids = [];
    if (!seat.bot) return;
    const ran = (record: AuctionRecord) => record.tenths * HOLD_BID.tenthMs;
    let lost = game.history.reduce<number>(
      (rest, record) => (record.winner === seat.id ? rest - ran(record) : rest),
      HOLD_BID.budgetMs - seat.budgetMs,
    );
    for (const record of game.history) {
      if (record.winner === seat.id) {
        seat.bids.push(ran(record));
        continue;
      }
      const bid = Math.min(ran(record), Math.max(0, lost));
      lost -= bid;
      seat.bids.push(bid);
    }
    if (game.phase === 'auction' && game.auction.index > game.history.length) {
      const plan = game.auction.plans[index];
      seat.bids.push(plan ? plan.releaseAt - game.auction.countEndsAt : 0);
    }
  });
}

/** A working copy of a stored state, with what an older save lacks filled in. */
function load(state: HoldState): HoldState {
  const game = cloneState(state);
  recallBids(game);
  return game;
}

/** What `seat` may see as auction `index` opens. */
export function sightOf(game: HoldState, seat: HoldSeat, index: number): Sight {
  return {
    level: botLevel(seat, game.botDifficulty),
    budgetMs: ownBudget(seat.bids, game.history, seat.id),
    left: HOLD_BID.auctions - index + 1,
    markers: seat.markers,
    history: game.history,
    seats: game.seats.map(({ id, markers }) => ({ id, markers })),
    self: seat.id,
  };
}

/**
 * The most a rival can have left, from the public record alone. A winner held to the stop, so it spent the auction's
 * running time; a seat that lost an auction may have spent anything from nothing up to that time, so it is charged
 * nothing.
 */
function rivalCeilings(sight: Sight): number[] {
  return sight.seats
    .filter((seat) => seat.id !== sight.self)
    .map((seat) =>
      sight.history
        .filter((record) => record.winner === seat.id)
        .reduce<number>(
          (left, record) => left - record.tenths * HOLD_BID.tenthMs,
          HOLD_BID.budgetMs,
        ),
    );
}

const roundToTenth = (ms: number) =>
  Math.max(HOLD_BID.tenthMs, Math.round(ms / HOLD_BID.tenthMs) * HOLD_BID.tenthMs);

/** How long the seat bids, or null to pass; always a whole tenth within what the seat has left. */
export function bidOf(rng: RngState, sight: Sight): number | null {
  const level = HOLD_LEVELS[sight.level];
  const draw = () => int(rng, 0, 999_999) / 1_000_000;
  let want: number;
  if (level.mode === 'fraction') {
    want = sight.budgetMs * level.max * draw();
  } else {
    const even = sight.budgetMs / sight.left;
    const fair = (HOLD_BID.budgetMs * sight.left) / HOLD_BID.auctions;
    if (level.skipBehind && sight.budgetMs < fair * 0.75 && draw() < 0.5) return null;
    want = even * level.boost * Math.exp(level.noise * (draw() * 2 - 1));
    const ceiling = Math.max(0, ...rivalCeilings(sight));
    // Able to outlast every rival's whole remaining budget at a cost within a few even paces: mostly bid exactly that,
    // and pay it whatever the rivals do. Otherwise the seat keeps its pace, so two such seats do not always empty each other.
    const reachCost = ceiling + HOLD_BID.tenthMs;
    if (
      level.reach > 0 &&
      sight.budgetMs >= reachCost &&
      reachCost <= even * REACH_PACES &&
      draw() < level.reach
    ) {
      want = reachCost;
    }
  }
  if (want < HOLD_BID.tenthMs) return null;
  return Math.min(sight.budgetMs, roundToTenth(want));
}

// ── the match ────────────────────────────────────────────────────────────────────────────────────────────────

const blankAuction = (): Auction => ({
  index: 0,
  openedAt: 0,
  startedAt: 0,
  countEndsAt: 0,
  stage: 'gather',
  releases: [],
  plans: [],
});

/** Opens auction `index` at `time`; computers decide their bids now and the plans stay in the state. */
function openAuction(game: HoldState, index: number, time: Millis): void {
  const startedAt = time + HOLD_BID.gatherMs;
  const auction: Auction = {
    index,
    openedAt: time,
    startedAt,
    countEndsAt: startedAt + HOLD_BID.countMs,
    stage: 'gather',
    releases: [],
    plans: [],
  };
  game.seats.forEach((seat) => {
    seat.holding = false;
    seat.heldSince = null;
  });
  game.phase = 'auction';
  game.turn += 1;
  delete game.dueAt;
  // the plans read the auction being opened, not `game.auction`, which is still the one before it; a seat that cannot
  // press passes, as a person's view offers it no button
  auction.plans = game.seats.map((seat) => {
    if (!seat.bot) return null;
    const bid = canHold(seat) ? bidOf(game.rng, sightOf(game, seat, index)) : null;
    seat.bids.push(bid ?? 0);
    if (bid === null) return null;
    const wait = pressWait[botLevel(seat, game.botDifficulty)];
    return { holdAt: time + wait, releaseAt: auction.countEndsAt + bid, pressed: false };
  });
  game.auction = auction;
}

/** The competition ranks: by markers, then by what is left of the budget; equal seats share the rank. */
function settleFinal(game: HoldState): void {
  const key = (seat: HoldSeat) => [seat.markers, seat.budgetMs] as const;
  const ordered = [...game.seats].sort((a, b) => {
    const [x, y] = [key(a), key(b)];
    return y[0] - x[0] || y[1] - x[1];
  });
  const same = (a: HoldSeat, b: HoldSeat) => key(a)[0] === key(b)[0] && key(a)[1] === key(b)[1];
  ordered.forEach((seat, index) => {
    const before = ordered[index - 1];
    seat.rank = before && same(before, seat) ? at(ordered, index - 1).rank : index + 1;
  });
  game.ranked = ordered.map((seat) => seat.id);
  const count = game.seats.length;
  game.result = {
    ranking: [...game.ranked],
    scores: Object.fromEntries(
      game.seats.map((seat) => [
        seat.id,
        seat.left ? 0 : (count - (seat.rank ?? count)) / (count - 1),
      ]),
    ),
    messages: Object.fromEntries(
      game.seats.map((seat) => [
        seat.id,
        seat.left
          ? '경기 중 나감'
          : `${String(seat.rank)}위 · 표식 ${String(seat.markers)} · 남은 시간 ${(seat.budgetMs / 1000).toFixed(1)}초`,
      ]),
    ),
  };
  game.phase = 'finished';
  game.turn += 1;
  delete game.dueAt;
}

/** Decides the auction: charges every release its own tenths and gives the one last release its 표식, or none. */
function decide(game: HoldState, time: Millis): void {
  const { auction } = game;
  const stop = auction.endTenth ?? 0;
  for (const release of auction.releases) {
    const seat = at(game.seats, release.seat);
    seat.budgetMs = Math.max(0, seat.budgetMs - tenthOf(auction, release.at) * HOLD_BID.tenthMs);
  }
  // the last releases are those on the stop's tenth; one alone takes the 표식, several void it, no release means no bid
  const last = auction.releases.filter((release) => tenthOf(auction, release.at) === stop);
  let winner: HoldSeat | undefined;
  if (last.length === 1) {
    winner = at(game.seats, at(last, 0).seat);
    winner.markers += 1;
    winner.wins.push(auction.index);
  }
  for (const seat of game.seats) {
    seat.holding = false;
    seat.heldSince = null;
  }
  game.history.push({ auction: auction.index, winner: winner?.id ?? null, tenths: stop });
  game.log.push(
    winner
      ? `${String(auction.index)}번째 경매 · ${format(winner)} 승리`
      : `${String(auction.index)}번째 경매 · 승자 없음`,
  );
  if (auction.index >= HOLD_BID.auctions) {
    settleFinal(game);
    return;
  }
  game.phase = 'result';
  game.turn += 1;
  game.dueAt = time + HOLD_BID.resultMs;
}

/** Records a let-go after the count and notes the tenth of the release that leaves no hand. */
function letGo(game: HoldState, index: number, time: Millis): void {
  const seat = at(game.seats, index);
  const { auction } = game;
  seat.holding = false;
  seat.heldSince = null;
  auction.releases.push({ seat: index, at: time });
  if (auction.endTenth === undefined && holders(game).length === 0) {
    auction.endTenth = tenthOf(auction, time);
  }
}

interface Event {
  at: Millis;
  /** Order among events of the same time: a decision comes before what happens after the tenth. */
  order: number;
  run(): void;
}

/** The auction's pending events, each at its own time; the caller runs the earliest due one. */
function auctionEvents(game: HoldState): Event[] {
  const { auction } = game;
  const events: Event[] = [];
  if (auction.endTenth !== undefined) {
    const when = auction.countEndsAt + (auction.endTenth + 1) * HOLD_BID.tenthMs;
    events.push({
      at: when,
      order: 0,
      run: () => {
        decide(game, when);
      },
    });
  }
  if (auction.stage === 'gather') {
    events.push({
      at: auction.startedAt,
      order: 1,
      run: () => {
        auction.stage = 'count';
      },
    });
    auction.plans.forEach((plan, index) => {
      if (plan && !plan.pressed) {
        events.push({
          at: plan.holdAt,
          order: 2,
          run: () => {
            plan.pressed = true;
            const seat = at(game.seats, index);
            seat.holding = true;
            seat.heldSince = plan.holdAt;
          },
        });
      }
    });
  } else if (auction.stage === 'count') {
    events.push({
      at: auction.countEndsAt,
      order: 1,
      run: () => {
        auction.stage = 'bid';
        const hands = holders(game);
        for (const index of hands) at(game.seats, index).heldSince = auction.countEndsAt;
        // no hand at the count's end: nobody bids, so the auction is decided at once with no winner; a sole hand
        // is an ordinary bid that runs until it lets go
        if (hands.length === 0) {
          auction.endTenth = 0;
          decide(game, auction.countEndsAt);
        }
      },
    });
  } else {
    // the bid stage: a computer lets go at its chosen instant, and a seat out of budget is let go at that instant
    for (const index of holders(game)) {
      const seat = at(game.seats, index);
      const plan = at(auction.plans, index);
      const dry = (seat.heldSince ?? auction.countEndsAt) + seat.budgetMs;
      const planned = plan ? Math.min(plan.releaseAt, dry) : dry;
      events.push({
        at: planned,
        order: 2 + index / 100,
        run: () => {
          letGo(game, index, planned);
        },
      });
    }
  }
  return events;
}

/** Runs everything that came due by `now`, each at its own time, so a late call changes nothing but the clock. */
function catchUp(game: HoldState, now: Millis): void {
  for (let guard = 0; guard < 10_000; guard += 1) {
    if (game.phase === 'finished') return;
    if (game.phase === 'result') {
      const due = game.dueAt ?? Infinity;
      if (due > now) return;
      openAuction(game, game.auction.index + 1, due);
      continue;
    }
    const due = auctionEvents(game)
      .filter((event) => event.at <= now)
      .sort((a, b) => a.at - b.at || a.order - b.order)[0];
    if (!due) return;
    due.run();
  }
  throw new Error('hold-bid did not settle');
}

function play(game: HoldState, index: number, action: unknown, now: Millis): string | true {
  const seat = game.seats[index];
  const move = action as Partial<HoldAction> | null;
  if (!seat || game.phase !== 'auction' || seat.left) return UNAVAILABLE;
  const { auction } = game;
  if (move?.type === 'hold') {
    if (auction.stage !== 'gather') return '카운트가 시작되어 이번 경매는 넘겼어요.';
    if (seat.budgetMs < HOLD_BID.tenthMs) return '쓸 수 있는 시간이 남지 않았어요.';
    if (seat.holding) return '이미 버튼을 누르고 있어요.';
    seat.holding = true;
    seat.heldSince = now;
    return true;
  }
  if (move?.type === 'release') {
    if (!seat.holding) return '누르고 있지 않아요.';
    if (auction.stage === 'bid') letGo(game, index, now);
    else {
      // inside the free window a release spends nothing: the seat has passed
      seat.holding = false;
      seat.heldSince = null;
    }
    return true;
  }
  return UNAVAILABLE;
}

function nextDeadline(game: HoldState, now: Millis): Millis | null {
  if (game.phase === 'finished') return null;
  if (game.phase === 'result') return nextAfter(now, [game.dueAt]);
  return nextAfter(
    now,
    auctionEvents(game).map((event) => event.at),
  );
}

const stepOf = (game: HoldState, now: Millis): Step<HoldState> => ({
  state: game,
  deadline: nextDeadline(game, now),
});

function create(
  options: HoldOptions,
  seed: number,
  seats: readonly SeatInfo[],
  now: Millis,
): HoldState {
  if (seats.length < MIN_SEATS || seats.length > MAX_SEATS) {
    throw new RangeError(`버티는 손 seats ${String(MIN_SEATS)} to ${String(MAX_SEATS)} players`);
  }
  const game: HoldState = {
    rng: createRng(seed),
    botDifficulty: options.botDifficulty,
    phase: 'auction',
    turn: 0,
    seats: seats.map(({ name, bot, botDifficulty }, index) => ({
      id: seatId(index),
      name,
      bot,
      botDifficulty,
      budgetMs: HOLD_BID.budgetMs,
      markers: 0,
      wins: [],
      holding: false,
      heldSince: null,
      bids: [],
    })),
    auction: blankAuction(),
    history: [],
    ranked: [],
    log: [],
  };
  openAuction(game, 1, now);
  return game;
}

// ── the view ─────────────────────────────────────────────────────────────────────────────────────────────────

const action = (label: string, type: string) => ({ label, action: { type } });

/**
 * Nobody's remaining budget appears before the final ranking, not even the viewer's own; nobody's holding appears
 * to anyone else; an auction's result names its winner and how long it ran, never who bid (GAMES-28).
 */
function view(game: HoldState, viewer: Viewer): HoldView {
  const me = viewer === 'spectator' ? undefined : game.seats[viewer];
  const done = game.phase === 'finished';
  const { auction } = game;
  const live = game.phase === 'auction';
  const mine = me && !me.left && !done ? me : undefined;
  const last = game.history.at(-1) ?? null;
  const groups: Record<string, unknown>[] = [];
  if (mine && live) {
    if (mine.holding) {
      groups.push({
        label: '버튼',
        style: 'hold-bid-button',
        keep: true,
        controls: [action('놓기', 'release')],
      });
    } else if (auction.stage === 'gather' && canHold(mine)) {
      groups.push({
        label: '버튼',
        style: 'hold-bid-button',
        keep: true,
        controls: [action('누르고 있기', 'hold')],
      });
    }
  }
  const stageTitle: Record<HoldStage, string> = {
    gather: '버튼을 누르세요',
    count: '5초 카운트',
    bid: '버티는 중',
  };
  const title = done
    ? '버티는 손 결과'
    : live
      ? `${String(auction.index)}번째 경매 · ${stageTitle[auction.stage]}`
      : `${String(last?.auction ?? game.auction.index)}번째 경매 결과`;
  return {
    layout: 'hold-bid',
    title,
    phase: game.phase,
    dueAt: done
      ? undefined
      : live
        ? auction.stage === 'gather'
          ? auction.startedAt
          : auction.stage === 'count'
            ? auction.countEndsAt
            : undefined
        : game.dueAt,
    help: '경매마다 버튼을 누르고 있다가 카운트 5초 안에 놓으면 아무것도 쓰지 않고 넘겨요. 카운트가 끝난 뒤에는 누르고 있는 동안 시간이 줄고, 마지막까지 버틴 손이 표식을 가져가요.',
    groups,
    results: game.log.slice(-3),
    table: {
      auction: live ? auction.index : (last?.auction ?? auction.index),
      auctions: HOLD_BID.auctions,
      stage: live ? auction.stage : game.phase,
      openedAt: live ? auction.openedAt : undefined,
      startedAt: live ? auction.startedAt : undefined,
      countEndsAt: live ? auction.countEndsAt : undefined,
      seats: game.seats.map((seat) => ({
        id: seat.id,
        name: format(seat),
        bot: seat.bot,
        markers: seat.markers,
        left: seat.left,
        rank: done ? seat.rank : undefined,
        budgetMs: done ? seat.budgetMs : undefined,
        me: seat === me,
      })),
      me: mine && { index: viewer, holding: mine.holding },
      last,
      ranked: done ? game.ranked : [],
    },
  };
}

function depart(game: HoldState, index: number, now: Millis): void {
  const seat = game.seats[index];
  if (!seat || game.result || seat.left) return;
  catchUp(game, now);
  if (game.phase === 'finished') return;
  if (game.phase === 'auction' && seat.holding) play(game, index, { type: 'release' }, now);
  seat.left = true;
}

const engine: GameEngine<HoldState, unknown, HoldView, HoldOptions> & {
  result(state: HoldState): ReturnType<typeof resultBySeat>;
} = {
  id: 'hold-bid',
  version: ENGINE_VERSION,
  create(options, seed, seats, now) {
    return stepOf(create(options, seed, seats, now), now);
  },
  act(state, seat, action, now) {
    const game = load(state);
    catchUp(game, now);
    const outcome = play(game, seat, action, now);
    if (outcome !== true) return { reason: outcome };
    catchUp(game, now);
    return stepOf(game, now);
  },
  advance(state, now) {
    const game = load(state);
    catchUp(game, now);
    return stepOf(game, now);
  },
  leave(state, seat, now) {
    const game = load(state);
    depart(game, seat, now);
    catchUp(game, now);
    return stepOf(game, now);
  },
  view,
  /** The settled result by seat index for the room. */
  result: (state) => resultBySeat(state.result, state.seats.length),
};

export default engine;
