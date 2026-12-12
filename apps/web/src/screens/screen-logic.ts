import type {
  AiBot,
  BotChoice,
  PlayerView,
  RoomMode,
  RoomSummary,
  RoomView,
} from '@archive/contracts';
import {
  BOT_LEVELS,
  BUNDLES,
  DEFAULT_GAME_LEVEL,
  GAME_BY_ID,
  LEVEL_LABELS,
  hasSteps,
  practiceSeatCount,
  toGameLevel,
  type BotLevel,
  type Game,
} from '@archive/engine/display';
import { AI_BOTS, AI_GAMES, isAiBot } from '@archive/contracts';
import { FX } from '../ui/effects.ts';

// The decisions of the entry, room list, lobby and game picker screens as pure functions of plain data
// (ported from public/app.js and catalogue-view.js), so the components only draw their results.

export interface ModeCard {
  id: RoomMode;
  name: string;
  /** The frame of the FX atlas drawn on the card. */
  icon: number;
  seats: string;
  text: string;
}

export const MODES: readonly ModeCard[] = Object.freeze([
  {
    id: 'tournament',
    name: '토너먼트',
    icon: FX.trophy,
    seats: '2~16명',
    text: '1일차부터 탈락자가 나와요. 메인 매치와 감옥 매치, 유배지를 거쳐 마지막 한 명이 우승해요.',
  },
  {
    id: 'casual',
    name: '캐주얼',
    icon: FX.living,
    seats: '1~16명',
    text: '방을 만들고 하고 싶은 게임을 골라 가볍게 즐겨요. 탈락 없이 몇 판이든 할 수 있어요.',
  },
  {
    id: 'practice',
    name: '게임 연습',
    icon: FX.key,
    seats: '혼자',
    text: '아무 게임이나 혼자 해 봐요. 상대가 필요한 게임은 컴퓨터가 함께해요.',
  },
]);

export const MODE_BY_ID: ReadonlyMap<string, ModeCard> = new Map(
  MODES.map((mode) => [mode.id, mode]),
);

export const PRACTICE_TITLE = '게임 연습';

/** The default name of a room made from a mode card. */
export const defaultRoomTitle = (mode: RoomMode, playerName: string) =>
  mode === 'tournament' ? `${playerName}님의 토너먼트` : `${playerName}님의 방`;

/** The room code an invitation link carries (`?room=123456`), or null. */
export function inviteFromSearch(search: string): string | null {
  const code = new URLSearchParams(search).get('room');
  return code !== null && /^\d{6}$/.test(code) ? code : null;
}

/** The link that opens the entry with `code` as the invited room. */
export function inviteLink(origin: string, code: string): string {
  const url = new URL('/', origin);
  url.searchParams.set('room', code);
  return url.toString();
}

export type RoomList = 'loading' | 'retrying' | RoomSummary[];

/** A failed poll keeps the last successful list, even when it was empty. */
export function refreshedRoomList(current: RoomList, next: RoomSummary[] | null): RoomList {
  if (next === null) return current === 'loading' ? 'retrying' : current;
  return JSON.stringify(current) === JSON.stringify(next) ? current : next;
}

export interface RoomRowState {
  open: boolean;
  state: string;
}

/** Only an admin is offered the close control, for a waiting room and a room in a game alike (ADMIN-6). */
export function roomRowClose(admin: boolean): boolean {
  return admin;
}

/** The confirm text of closing a room, naming it (ADMIN-6). */
export function closeRoomPrompt(item: Pick<RoomSummary, 'title'>): string {
  return `「${item.title}」 방을 닫을까요? 안에 있는 사람은 방 목록으로 돌아가요.`;
}

/** Whether a listed room admits a player, and its state text (PLAY-3). */
export function roomRowState(item: Pick<RoomSummary, 'stage' | 'players' | 'capacity'>) {
  const open = item.stage === 'lobby' && item.players < item.capacity;
  const state =
    item.stage === 'lobby'
      ? open
        ? '대기 중'
        : '정원 마감'
      : item.stage === 'finished'
        ? '종료'
        : '진행 중';
  return { open, state } satisfies RoomRowState;
}

/** The invited room's row and whether the invite can be taken. */
export function inviteState(items: readonly RoomSummary[], code: string) {
  const room = items.find((item) => item.code === code);
  return { title: room?.title ?? code, disabled: room !== undefined && !roomRowState(room).open };
}

export const botLevelLabel = (level: string | null | undefined): string =>
  BOT_LEVELS.find(({ id }) => id === level)?.label ?? '';

/** The step's label; an older name shows its step, and a level drawn at the start shows as random (GAMES-21). */
export const gameLevelLabel = (level: string): string => {
  if (level === 'random') return '게임마다 랜덤';
  const step = toGameLevel(level);
  return step ? LEVEL_LABELS[step] : level;
};

export const isHost = (view: Pick<RoomView, 'hostId' | 'selfId'>) => view.hostId === view.selfId;

/** The label of an AI choice, or '' for anything else (ADMIN-2). */
export const aiLabel = (value: string | null | undefined): string =>
  AI_BOTS.find(({ id }) => id === value)?.label ?? '';

/** The AI choices of the Wall Go-only optgroup (ADMIN-2). */
export const AI_GROUP_LABEL = 'AI (벽바둑 전용)';

/** Whether the picker offers the AI choices: an admin, with a game that accepts an AI seat (ADMIN-2). */
export const aiOffered = (admin: boolean, game: string): boolean =>
  admin && (AI_GAMES as readonly string[]).includes(game);

export interface SeatModel {
  slot: number;
  player: PlayerView | null;
  host: boolean;
  /** The bot's own level when set, else the room default. */
  level: BotLevel | null;
  /** The seat's AI choice, which replaces its level. */
  ai: AiBot | null;
  /** The label of the effective level, shown to a non-host. */
  levelLabel: string;
}

/** One entry per seat of the room, the vacant ones included, in seat order (PLAY-3, GAMES-11). */
export function seatModels(view: RoomView): SeatModel[] {
  const baseline = view.settings.botDifficulty ?? 'normal';
  const occupied = new Map(view.players.map((player) => [player.slot, player]));
  return Array.from({ length: view.settings.capacity }, (_, index) => {
    const slot = index + 1;
    const player = occupied.get(slot) ?? null;
    return {
      slot,
      player,
      host: player?.id === view.hostId,
      level: player?.botDifficulty ?? null,
      ai: player?.botAi ?? null,
      levelLabel: aiLabel(player?.botAi) || botLevelLabel(player?.botDifficulty ?? baseline),
    };
  });
}

export const seatName = (player: PlayerView, selfId: string) =>
  player.name + (player.id === selfId ? ' (나)' : player.bot ? ' (봇)' : '');

export interface LobbyTexts {
  intro: string;
  status: string;
  start: string;
  playersHeading: string;
}

/** The lobby's words for the viewer, by mode and role. */
export function lobbyTexts(view: RoomView): LobbyTexts {
  const host = isHost(view);
  const tournament = view.mode === 'tournament';
  return {
    intro: tournament
      ? host
        ? '2~16명이 모이면 시작해요. 빈자리는 봇으로 채울 수 있어요.'
        : '방장이 토너먼트를 시작하기를 기다려요.'
      : host
        ? '참가자가 모이면 할 게임을 골라 시작하세요.'
        : '방장이 고른 게임을 함께 시작해요.',
    status: tournament
      ? '매일 메인 매치와 감옥 매치에서 탈락자가 나오고, 마지막 한 명이 우승해요.'
      : host
        ? ''
        : '방장이 게임을 고르기를 기다리는 중이에요.',
    start: tournament ? '토너먼트 시작' : '게임 시작',
    playersHeading: `참가자 ${String(view.players.length)} / ${String(view.settings.capacity)}명`,
  };
}

/** The host's start button starts a tournament at once and opens the game picker in the other modes. */
export const startOpensPicker = (view: Pick<RoomView, 'openLobby' | 'mode'>) =>
  view.openLobby && view.mode !== 'tournament';

/** The piece panel's words and button, or null where the lobby shows none (GAMES-6). */
export function pieceSummary(view: RoomView, self: PlayerView | undefined, bonusCap: number) {
  if (view.openLobby || self === undefined) return null;
  const parts = [`내 피스 ${String(self.pieces)}개`];
  if (self.piecesEarned) parts.push(`이번 게임 +${String(self.piecesEarned)}개 획득`);
  if (self.pieceBonus && view.stage !== 'lobby') {
    parts.push(`이번 게임 보너스 +${String(self.pieceBonus)}점 (100점 한도)`);
  }
  if (self.pieceReserved) parts.push('게임 시작 시 1개 사용');
  return {
    text: parts.join(' · '),
    showButton: view.pieceTarget !== null && self.pieces !== 0,
    reserved: self.pieceReserved,
    button: self.pieceReserved ? '피스 사용 예약 취소' : `피스 1개 쓰기 (+${String(bonusCap)}점)`,
  };
}

// ---- the game picker -------------------------------------------------------------------------

export interface PickerChoice {
  /** The bundle chosen in the first step (GAMES-23); '' until chosen. */
  bundle: string;
  game: string;
  difficulty: string;
  matchVariant: string;
  /** The values the player picked in the computer menus, by menu; a menu not picked yet is absent. */
  bots: readonly string[];
  /** The admin's observe switch (ADMIN-7); absent until touched, so the room's kept choice shows first. */
  observe?: boolean;
}

export const EXILE_VARIANT = 'exile';
export const RECT_SUM_ID = 'rect-sum';

/** The picker's three steps (GAMES-2, GAMES-23): the bundle, then its games, then the chosen game's setup. */
export type PickerStep = 'bundles' | 'games' | 'setup';

/** The heading element of each step, the one a step focuses when it opens. */
export const PICKER_HEADINGS: Readonly<Record<PickerStep, string>> = Object.freeze({
  bundles: 'picker-heading',
  games: 'games-heading',
  setup: 'setup-heading',
});

/**
 * The step the picker shows: setup while its game is still playable, otherwise the games of a chosen bundle,
 * otherwise the bundles. A game the table no longer allows, after someone leaves or joins, returns the host
 * to the list.
 */
export function shownPickerStep(
  step: PickerStep,
  gameShown: boolean,
  bundleChosen: boolean,
): PickerStep {
  if (gameShown) return 'setup';
  return step !== 'bundles' && bundleChosen ? 'games' : 'bundles';
}

/**
 * What a change of step focuses on entry: the heading of the step now shown, going on and going back alike
 * (T293). A change of setting inside a step moves nothing, so this is null while the step stays.
 */
export function pickerStepEntry(from: PickerStep, to: PickerStep): string | null {
  return from === to ? null : PICKER_HEADINGS[to];
}

/** Whether the picker lists the game as chosen: a full or too small table disables it (GAMES-2). */
export function gameAvailable(game: Game, participants: number | null): boolean {
  return participants === null || (game.seats >= participants && game.minSeats <= participants);
}

/** The seats the picker counts: everyone in a lobby, the one person in practice. */
export const pickerCount = (view: RoomView, practice: boolean) =>
  view.players.filter((player) => !player.bot || !practice).length;

export interface PickerModel {
  practice: boolean;
  count: number;
  participants: number | null;
  /** The chosen bundle id, '' until chosen. */
  bundle: string;
  /** The chosen game id, '' once a table change makes it unavailable. */
  game: string;
  variantEnabled: boolean;
  exileEnabled: boolean;
  variant: string;
  showBotLevel: boolean;
  /** The number of computer menus: one per computer seat the game adds (GAMES-11). */
  botSeats: number;
  /** Whether the admin's `관전` switch is offered: practice, an admin, a game with a computer seat (ADMIN-7). */
  observeOffered: boolean;
  /** Observe mode is on: computers take every seat of the game and the admin watches. */
  observe: boolean;
  format: string;
  heading: string;
  back: string;
  intro: string;
}

export function pickerModel(
  view: RoomView,
  choice: Pick<PickerChoice, 'bundle' | 'game' | 'matchVariant' | 'observe'>,
  admin = false,
): PickerModel {
  const practice = view.mode === 'practice';
  const count = pickerCount(view, practice);
  const participants = practice ? null : count;
  const chosen = GAME_BY_ID.get(choice.game);
  // A game outside the chosen bundle is not chosen (GAMES-2).
  const game =
    chosen?.bundle === choice.bundle && gameAvailable(chosen, participants) ? chosen : undefined;
  const variantEnabled = game?.id === RECT_SUM_ID;
  const exileEnabled = practice || (count >= 2 && count <= 3);
  const variant = variantEnabled && exileEnabled ? choice.matchVariant : '';
  const progression = variantEnabled ? variant : undefined;
  const seats = practice && game !== undefined ? practiceSeatCount(game, progression) : 0;
  const observeOffered = practice && admin && seats > 1;
  const observe = observeOffered && (choice.observe ?? view.settings.observe === true);
  const botSeats = observe ? seats : Math.max(0, seats - count);
  return {
    practice,
    count,
    participants,
    bundle: BUNDLES.some(({ id }) => id === choice.bundle) ? choice.bundle : '',
    game: game?.id ?? '',
    variantEnabled,
    exileEnabled,
    variant,
    showBotLevel: botSeats > 0,
    botSeats,
    observeOffered,
    observe,
    format:
      progression === EXILE_VARIANT
        ? '한 번 맞히면 생존 · 마지막 한 명이 남으면 종료'
        : (game?.format ?? ''),
    heading: practice ? '연습할 게임' : '이번에 할 게임',
    back: practice ? '← 연습 끝내기' : '← 대기실',
    intro: practice
      ? '아무 게임이나 골라 혼자 해 보세요. 상대가 필요한 게임은 컴퓨터가 함께해요.'
      : `현재 참가자 ${String(count)}명 · 수용 인원에 맞는 게임을 고르세요.`,
  };
}

/** The name of the computer menu at `index`, as the server names the seat (GAMES-11). */
export const botSeatName = (index: number): string => `컴퓨터 ${String(index + 1)}`;

const isBotChoice = (value: string): value is BotChoice =>
  isAiBot(value) || BOT_LEVELS.some(({ id }) => id === value);

/**
 * The value each computer menu holds, in order: the player's pick, else the seat the room kept, else the
 * practice bot level. An AI value the viewer or the game does not offer falls back to the practice level.
 */
export function pickerBots(
  view: Pick<RoomView, 'settings'>,
  choice: Pick<PickerChoice, 'bots'>,
  admin: boolean,
  model: Pick<PickerModel, 'game' | 'botSeats'>,
): BotChoice[] {
  const level: BotLevel = view.settings.botDifficulty ?? 'normal';
  const offered = aiOffered(admin, model.game);
  return Array.from({ length: model.botSeats }, (_, index) => {
    const value = choice.bots[index] ?? view.settings.botSeats?.[index] ?? level;
    if (!isBotChoice(value)) return level;
    return isAiBot(value) && !offered ? level : value;
  });
}

/** What the picker's start button sends: the game, its level and the options its table enables. */
export function startPayload(
  model: PickerModel,
  choice: PickerChoice,
  admin: boolean,
  view: Pick<RoomView, 'settings'>,
) {
  const bots = pickerBots(view, choice, admin, model);
  const entry = GAME_BY_ID.get(model.game);
  return {
    // A legend entry built on another game's engine starts that engine, with its variant (GAMES-23).
    game: entry?.engine ?? model.game,
    // A game without steps sends no step (GAMES-21).
    ...(hasSteps(model.game) && {
      difficulty: toGameLevel(choice.difficulty) ?? DEFAULT_GAME_LEVEL,
    }),
    ...(model.botSeats > 0 && { bots }),
    ...(model.observe && { observe: true }),
    ...(model.variantEnabled && model.variant !== '' && { matchVariant: model.variant }),
    ...(entry?.variant !== undefined && { matchVariant: entry.variant }),
    // The server starts a legend variant only from the entry that names it.
    ...(entry?.engine !== undefined && { entry: entry.id }),
  };
}

export interface LevelMemory {
  key: string;
  level: string;
  previous: string | undefined;
}

/**
 * The level last shown in the picker summary. A change of level marks the values against it; a change of
 * game or progression starts over without marks, and any other change keeps the marks already shown.
 */
export function nextLevelMemory(
  memory: LevelMemory | undefined,
  gameId: string,
  variant: string | undefined,
  level: string,
): LevelMemory {
  const key = `${gameId}|${variant ?? ''}`;
  const previous =
    memory?.key !== key ? undefined : memory.level !== level ? memory.level : memory.previous;
  return { key, level, previous };
}
