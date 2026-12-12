import { AI_BOTS } from '@archive/contracts';
import type { Game } from '@archive/engine';
import { GAME_BY_ID, GAMES, GAME_LEVEL_IDS, LEVEL_LABELS, levelRows } from '@archive/engine';
import { describe, expect, it } from 'vitest';
import { lobbyView } from '../net/fake-server.ts';
import {
  defaultRoomTitle,
  gameAvailable,
  inviteFromSearch,
  inviteLink,
  aiLabel,
  aiOffered,
  botSeatName,
  gameLevelLabel,
  inviteState,
  lobbyTexts,
  nextLevelMemory,
  pickerBots,
  pickerModel,
  pickerStepEntry,
  pieceSummary,
  refreshedRoomList,
  roomRowClose,
  closeRoomPrompt,
  roomRowState,
  seatModels,
  startOpensPicker,
  shownPickerStep,
  startPayload,
} from './screen-logic.ts';
import type { PickerChoice } from './screen-logic.ts';
import { groupRows } from './LevelSummary.tsx';

// The entry, room list, lobby and picker decisions (T164), over small plain-data views.

const choice = (patch: Partial<PickerChoice> = {}): PickerChoice => ({
  bundle: 'season3',
  game: '',
  difficulty: '3',
  matchVariant: '',
  bots: [],
  ...patch,
});

const withBots = (mode: 'casual' | 'practice', humans: number, bots: number) => {
  const view = lobbyView(
    '123456',
    Array.from({ length: humans + bots }, (_, i) => `p${String(i)}`),
  );
  view.mode = mode;
  view.players.forEach((player, index) => {
    player.bot = index >= humans;
  });
  return view;
};

describe('room list', () => {
  it('distinguishes a failed first poll from an empty room list and keeps the last good result', () => {
    const retry = refreshedRoomList('loading', null);
    expect(retry).toBe('retrying');
    const empty = refreshedRoomList(retry, []);
    expect(empty).toEqual([]);
    expect(refreshedRoomList(empty, null)).toEqual([]);
    const rooms = [
      { code: '123456', title: '우리 방', stage: 'lobby' as const, players: 2, capacity: 4 },
    ];
    const populated = refreshedRoomList(empty, rooms);
    expect(refreshedRoomList(populated, null)).toEqual(rooms);
    expect(refreshedRoomList(populated, [])).toEqual([]);
  });

  it('opens only a waiting room with a free seat', () => {
    expect(roomRowState({ stage: 'lobby', players: 2, capacity: 4 })).toEqual({
      open: true,
      state: '대기 중',
    });
    expect(roomRowState({ stage: 'lobby', players: 4, capacity: 4 })).toEqual({
      open: false,
      state: '정원 마감',
    });
    expect(roomRowState({ stage: 'question', players: 2, capacity: 4 })).toEqual({
      open: false,
      state: '진행 중',
    });
    expect(roomRowState({ stage: 'finished', players: 2, capacity: 4 })).toEqual({
      open: false,
      state: '종료',
    });
  });

  it('offers the close control to an admin only and names the room (ADMIN-6)', () => {
    expect(roomRowClose(true)).toBe(true);
    expect(roomRowClose(false)).toBe(false);
    expect(closeRoomPrompt({ title: '한 판' })).toBe(
      '「한 판」 방을 닫을까요? 안에 있는 사람은 방 목록으로 돌아가요.',
    );
  });

  it('keeps a full lobby invite disabled until a seat opens', () => {
    const room = {
      code: '123456',
      title: '우리 방',
      stage: 'lobby' as const,
      players: 4,
      capacity: 4,
    };
    expect(inviteState([room], room.code)).toEqual({ title: room.title, disabled: true });
    const available = { ...room, players: 3 };
    expect(inviteState([available], room.code).disabled).toBe(false);
    expect(inviteState([{ ...available, stage: 'finished' }], room.code).disabled).toBe(true);
  });

  it('reads the invited room from the link and names it from the list', () => {
    expect(inviteFromSearch('?room=123456')).toBe('123456');
    expect(inviteFromSearch('?room=12345')).toBeNull();
    expect(inviteFromSearch('')).toBeNull();
    expect(inviteLink('https://site.example/x?y=1', '123456')).toBe(
      'https://site.example/?room=123456',
    );
    const rooms = [
      { code: '123456', title: '우리 방', stage: 'question' as const, players: 2, capacity: 4 },
    ];
    expect(inviteState(rooms, '123456')).toEqual({ title: '우리 방', disabled: true });
    expect(inviteState(rooms, '654321')).toEqual({ title: '654321', disabled: false });
    expect(defaultRoomTitle('tournament', '가')).toBe('가님의 토너먼트');
    expect(defaultRoomTitle('casual', '가')).toBe('가님의 방');
  });
});

describe('lobby', () => {
  it('lists every seat with its occupant and the bot level that applies', () => {
    const view = withBots('casual', 1, 1);
    view.settings.capacity = 3;
    view.settings.botDifficulty = 'hard';
    const seats = seatModels(view);
    expect(seats.map((seat) => seat.player?.name ?? null)).toEqual(['p0', 'p1', null]);
    expect(seats[0]?.host).toBe(true);
    expect(seats[1]).toMatchObject({ level: null, levelLabel: '어려움' });
    const own = view.players[1];
    if (own) own.botDifficulty = 'beginner';
    expect(seatModels(view)[1]).toMatchObject({ level: 'beginner', levelLabel: '아주 쉬움' });
  });

  it('words the lobby by mode and role, and starts a tournament without the picker', () => {
    const host = withBots('casual', 2, 0);
    expect(lobbyTexts(host).playersHeading).toBe('참가자 2 / 16명');
    expect(lobbyTexts(host).intro).toBe('참가자가 모이면 할 게임을 골라 시작하세요.');
    const guest = { ...host, selfId: 'p2' };
    expect(lobbyTexts(guest).status).toBe('방장이 게임을 고르기를 기다리는 중이에요.');
    expect(startOpensPicker(host)).toBe(true);
    const tournament = { ...host, mode: 'tournament' as const };
    expect(startOpensPicker(tournament)).toBe(false);
    expect(lobbyTexts(tournament).start).toBe('토너먼트 시작');
  });

  it('shows the piece panel only outside an open lobby, with the reserve button while a game is next', () => {
    const view = withBots('casual', 1, 0);
    const self = view.players[0];
    expect(pieceSummary(view, self, 5)).toBeNull();
    view.openLobby = false;
    view.pieceTarget = 1;
    expect(pieceSummary(view, self, 5)).toMatchObject({
      text: '내 피스 1개',
      showButton: true,
      button: '피스 1개 쓰기 (+5점)',
    });
    if (self) self.pieceReserved = true;
    expect(pieceSummary(view, self, 5)).toMatchObject({
      text: '내 피스 1개 · 게임 시작 시 1개 사용',
      button: '피스 사용 예약 취소',
    });
  });
});

describe('game picker', () => {
  it('focuses the heading of every step it enters, going back as well as on (T293, T308)', () => {
    // Going on: each new step opens at its heading.
    expect(pickerStepEntry('bundles', 'games')).toBe('games-heading');
    expect(pickerStepEntry('games', 'setup')).toBe('setup-heading');
    // Going back on both paths lands on the step's heading, never on the card chosen before.
    expect(pickerStepEntry('setup', 'games')).toBe('games-heading');
    expect(pickerStepEntry('games', 'bundles')).toBe('picker-heading');
    // A change of setting inside a step moves nothing.
    expect(pickerStepEntry('setup', 'setup')).toBeNull();
    expect(pickerStepEntry('bundles', 'bundles')).toBeNull();
  });

  it('shows setup while its game plays, the games of a chosen bundle, else the bundles', () => {
    expect(shownPickerStep('setup', true, true)).toBe('setup');
    expect(shownPickerStep('games', false, true)).toBe('games');
    // A game the table no longer allows drops the host to the list of the bundle still chosen.
    expect(shownPickerStep('setup', false, true)).toBe('games');
    expect(shownPickerStep('games', false, false)).toBe('bundles');
    expect(shownPickerStep('bundles', false, true)).toBe('bundles');
  });

  it('disables games the table cannot seat', () => {
    const duel = GAME_BY_ID.get('link-auction');
    const solo = GAME_BY_ID.get('magic');
    if (!duel || !solo) throw new Error('catalogue');
    expect(gameAvailable(duel, 1)).toBe(false);
    expect(gameAvailable(duel, 2)).toBe(true);
    expect(gameAvailable(duel, 3)).toBe(false);
    expect(gameAvailable(solo, 1)).toBe(true);
    expect(gameAvailable(solo, 2)).toBe(false);
    expect(gameAvailable(duel, null)).toBe(true);
    // A chosen game that the table no longer fits is dropped from the choice.
    const view = withBots('casual', 1, 0);
    expect(pickerModel(view, choice({ game: 'link-auction' })).game).toBe('');
    expect(pickerModel(view, choice({ game: 'magic' })).game).toBe('magic');
  });

  it('offers the exile progression of Count the Rectangles only to two or three players', () => {
    const one = pickerModel(
      withBots('casual', 1, 0),
      choice({ game: 'rect-sum', matchVariant: 'exile' }),
    );
    expect(one).toMatchObject({ variantEnabled: true, exileEnabled: false, variant: '' });
    const two = pickerModel(
      withBots('casual', 2, 0),
      choice({ game: 'rect-sum', matchVariant: 'exile' }),
    );
    expect(two).toMatchObject({ exileEnabled: true, variant: 'exile' });
    expect(two.format).toBe('한 번 맞히면 생존 · 마지막 한 명이 남으면 종료');
    const other = pickerModel(
      withBots('casual', 2, 0),
      choice({ game: 'magic', matchVariant: 'exile' }),
    );
    expect(other).toMatchObject({ variantEnabled: false, variant: '' });
  });

  it('shows the bot level in practice only when the game adds computer seats, and sends it then', () => {
    const view = withBots('practice', 1, 1);
    const solo = pickerModel(view, choice({ game: 'cube-count' }));
    expect(solo).toMatchObject({ practice: true, count: 1, showBotLevel: false });
    expect(startPayload(solo, choice({ game: 'cube-count' }), false, view)).toEqual({
      game: 'cube-count',
      difficulty: '3',
    });
    const table = pickerModel(view, choice({ game: 'shelf' }));
    expect(table.showBotLevel).toBe(true);
    expect(
      startPayload(
        table,
        choice({ game: 'shelf', difficulty: '5', bots: ['expert', 'easy', 'hard'] }),
        false,
        view,
      ),
    ).toEqual({ game: 'shelf', bots: ['expert', 'easy', 'hard'] });
    const exile = pickerModel(view, choice({ game: 'rect-sum', matchVariant: 'exile' }));
    expect(exile.showBotLevel).toBe(true);
    expect(
      startPayload(exile, choice({ game: 'rect-sum', matchVariant: 'exile' }), false, view),
    ).toMatchObject({ matchVariant: 'exile', bots: ['normal'] });
  });

  it('chooses a game only inside the chosen bundle and starts a legend entry by its engine (GAMES-23)', () => {
    const view = withBots('practice', 1, 1);
    // A season 3 game outside the chosen bundle, or with no bundle chosen yet, is not chosen.
    expect(pickerModel(view, choice({ bundle: 'legend', game: 'shelf' }))).toMatchObject({
      bundle: 'legend',
      game: '',
    });
    expect(pickerModel(view, choice({ bundle: '', game: 'shelf' }))).toMatchObject({
      bundle: '',
      game: '',
    });
    const season3 = pickerModel(view, choice({ game: 'shelf' }));
    expect(season3).toMatchObject({ bundle: 'season3', game: 'shelf' });
    expect(startPayload(season3, choice({ game: 'shelf' }), false, view)).toEqual({
      game: 'shelf',
      bots: ['normal', 'normal', 'normal'],
    });
    // A legend entry on another game's engine sends that engine as the game and its variant.
    const wall = GAME_BY_ID.get('boundary');
    if (!wall) throw new Error('boundary is a catalogue game');
    const legend = {
      ...wall,
      id: 'legend-wall',
      bundle: 'legend' as const,
      season: 2 as const,
      engine: 'boundary',
      variant: 'classic',
    };
    // No legend row is catalogued yet, so the entry stands in the shared index for this test only.
    const index = GAME_BY_ID as Map<string, Game>;
    index.set(legend.id, legend);
    try {
      const model = pickerModel(view, choice({ bundle: 'legend', game: 'legend-wall' }));
      expect(model).toMatchObject({ game: 'legend-wall', botSeats: 2 });
      expect(
        startPayload(model, choice({ bundle: 'legend', game: 'legend-wall' }), false, view),
      ).toEqual({
        game: 'boundary',
        bots: ['normal', 'normal'],
        matchVariant: 'classic',
        entry: 'legend-wall',
      });
    } finally {
      index.delete(legend.id);
    }
  });

  it('counts only people in practice, and everyone in a lobby', () => {
    expect(pickerModel(withBots('practice', 1, 3), choice()).count).toBe(1);
    expect(pickerModel(withBots('casual', 2, 1), choice()).count).toBe(3);
    expect(pickerModel(withBots('casual', 2, 1), choice()).intro).toContain('현재 참가자 3명');
  });

  it('marks level changes against the level shown before, and starts over for another game', () => {
    const first = nextLevelMemory(undefined, 'cube-count', undefined, '3');
    expect(first.previous).toBeUndefined();
    const raised = nextLevelMemory(first, 'cube-count', undefined, '5');
    expect(raised.previous).toBe('3');
    // Another change that is not the level keeps the marks already shown.
    expect(nextLevelMemory(raised, 'cube-count', undefined, '5').previous).toBe('3');
    expect(nextLevelMemory(raised, 'rect-sum', undefined, '5').previous).toBeUndefined();
    expect(nextLevelMemory(raised, 'cube-count', 'exile', '5').previous).toBeUndefined();
  });

  it('draws the values of the same level table the rules read, grouped by stage', () => {
    const { rows } = levelRows('cube-count', '5', { previous: '3' });
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => row.change === 'up')).toBe(true);
    const either = levelRows('branch-choice', '3');
    const groups = groupRows(either.rows);
    expect(groups.map((group) => group.stage)).toEqual(['cube-count', 'rect-sum', 'memory-hands']);
    expect(levelRows('shelf', '3')).toEqual({ none: true, rows: [] });
    // Every catalogue game has a level entry, so the summary never reads an unknown game.
    for (const game of GAMES) expect(() => levelRows(game.id, '3')).not.toThrow();
  });

  it('lists the five steps from `1 입문` to `5 방송` and presets the third (GAMES-21)', () => {
    expect(GAME_LEVEL_IDS.map((id) => LEVEL_LABELS[id])).toEqual([
      '1 입문',
      '2 쉬움',
      '3 보통',
      '4 어려움',
      '5 방송',
    ]);
    const view = withBots('practice', 1, 1);
    const model = pickerModel(view, choice({ game: 'loop-fence' }));
    expect(
      startPayload(model, choice({ game: 'loop-fence', difficulty: '5' }), false, view),
    ).toEqual({
      game: 'loop-fence',
      difficulty: '5',
    });
    // An older name that is still stored is sent as its step.
    expect(
      startPayload(model, choice({ game: 'loop-fence', difficulty: 'hard' }), false, view),
    ).toMatchObject({
      difficulty: '5',
    });
  });

  it('shows how the step changes the values and says so once for a game without steps', () => {
    const { rows } = levelRows('loop-fence', '5', { previous: '3' });
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.some((row) => row.change === 'up')).toBe(true);
    // The clue share falls as the board grows (GAMES-10); every other row rises.
    expect(rows.filter((row) => row.change === 'down').map((row) => row.key)).toEqual(['clues']);
    expect(levelRows('boundary', '3')).toEqual({ none: true, rows: [] });
    expect(gameLevelLabel('hard')).toBe('5 방송');
    expect(gameLevelLabel('3')).toBe('3 보통');
    expect(gameLevelLabel('random')).toBe('게임마다 랜덤');
  });

  it('gives every game a cover under the web public assets', () => {
    const covers = Object.keys(
      import.meta.glob('../../public/assets/**/*.webp', { query: '?url' }),
    ).map((path) => path.replace('../../public', ''));
    // The legend covers are drawn by T294.
    for (const game of GAMES.filter((row) => row.bundle === 'season3')) {
      expect(covers).toContain(game.cover);
    }
  });

  it('gives one menu per computer seat, named in order', () => {
    const view = withBots('practice', 1, 1);
    const menus = (game: string, variant = '') =>
      pickerModel(view, choice({ game, matchVariant: variant })).botSeats;
    expect(menus('boundary')).toBe(2);
    expect(menus('shelf')).toBe(3);
    expect(menus('rect-sum', 'exile')).toBe(1);
    expect(menus('cube-count')).toBe(0);
    expect([0, 1, 2].map(botSeatName)).toEqual(['컴퓨터 1', '컴퓨터 2', '컴퓨터 3']);
    expect(pickerModel(withBots('casual', 2, 0), choice({ game: 'shelf' })).botSeats).toBe(0);
  });

  it('starts each menu at the kept seat, the practice level or normal, and falls back off Wall Go', () => {
    const view = withBots('practice', 1, 1);
    const model = pickerModel(view, choice({ game: 'boundary' }));
    expect(pickerBots(view, choice(), false, model)).toEqual(['normal', 'normal']);
    view.settings.botDifficulty = 'hard';
    expect(pickerBots(view, choice(), false, model)).toEqual(['hard', 'hard']);
    view.settings.botSeats = ['ai-jev', 'easy'];
    expect(pickerBots(view, choice(), true, model)).toEqual(['ai-jev', 'easy']);
    // A non-admin never holds an AI value, and a pick overrides the kept seat.
    expect(pickerBots(view, choice(), false, model)).toEqual(['hard', 'easy']);
    expect(pickerBots(view, choice({ bots: ['expert'] }), true, model)).toEqual(['expert', 'easy']);
    // Another game turns the AI value back into the practice level.
    const other = pickerModel(view, choice({ game: 'shelf' }));
    expect(pickerBots(view, choice({ bots: ['ai-pplx'] }), true, other)).toEqual([
      'hard',
      'easy',
      'hard',
    ]);
  });

  it('offers the AI choices to an admin on Wall Go only and sends each menu in bots', () => {
    const view = withBots('practice', 1, 1);
    const model = pickerModel(view, choice({ game: 'boundary' }));
    const ai = choice({ game: 'boundary', bots: ['ai-jev', 'ai-pplx'] });
    expect(aiOffered(true, 'boundary')).toBe(true);
    expect(aiOffered(false, 'boundary')).toBe(false);
    expect(aiOffered(true, 'shelf')).toBe(false);
    const sent = startPayload(model, ai, true, view);
    expect(sent).toMatchObject({ bots: ['ai-jev', 'ai-pplx'] });
    expect(sent).not.toHaveProperty('botAi');
    expect(sent).not.toHaveProperty('botDifficulty');
    expect(startPayload(model, ai, false, view)).toMatchObject({ bots: ['normal', 'normal'] });
    const other = pickerModel(view, choice({ game: 'shelf' }));
    expect(startPayload(other, { ...ai, game: 'shelf' }, true, view).bots).toEqual([
      'normal',
      'normal',
      'normal',
    ]);
  });

  it('offers observe to an admin in a practice game with a computer seat only', () => {
    const view = withBots('practice', 1, 1);
    const on = choice({ game: 'boundary', observe: true });
    const model = pickerModel(view, on, true);
    expect(model).toMatchObject({ observeOffered: true, observe: true, botSeats: 3 });
    expect(
      pickerModel(view, choice({ game: 'rect-sum', matchVariant: 'exile', observe: true }), true)
        .botSeats,
    ).toBe(2);
    expect(pickerModel(view, choice({ game: 'boundary', observe: false }), true)).toMatchObject({
      observeOffered: true,
      observe: false,
      botSeats: 2,
    });
    // A non-admin, a lobby and a solo game never offer it, whatever the choice holds.
    expect(pickerModel(view, on, false)).toMatchObject({
      observeOffered: false,
      observe: false,
      botSeats: 2,
    });
    expect(pickerModel(withBots('casual', 2, 0), on, true).observeOffered).toBe(false);
    expect(
      pickerModel(view, choice({ game: 'cube-count', observe: true }), true).observeOffered,
    ).toBe(false);
  });

  it('starts the observe switch from the pick, else the room, else off, and sends it with every menu', () => {
    const view = withBots('practice', 1, 1);
    const pick = (patch: Partial<PickerChoice>) =>
      pickerModel(view, choice({ game: 'boundary', ...patch }), true);
    expect(pick({}).observe).toBe(false);
    view.settings.observe = true;
    expect(pick({}).observe).toBe(true);
    expect(pick({ observe: false }).observe).toBe(false);
    view.settings.botSeats = ['ai-jev', 'easy', 'ai-liquid'];
    const model = pick({ observe: true, bots: ['ai-pplx'] });
    expect(pickerBots(view, choice({ bots: ['ai-pplx'] }), true, model)).toEqual([
      'ai-pplx',
      'easy',
      'ai-liquid',
    ]);
    expect(
      startPayload(
        model,
        choice({ game: 'boundary', observe: true, bots: ['ai-pplx'] }),
        true,
        view,
      ),
    ).toMatchObject({
      observe: true,
      bots: ['ai-pplx', 'easy', 'ai-liquid'],
    });
    // Off drops the last menu and keeps the others' choices; nothing says observe.
    const off = pick({ observe: false });
    const sent = startPayload(off, choice({ game: 'boundary', observe: false }), true, view);
    expect(sent.bots).toEqual(['ai-jev', 'easy']);
    expect(sent).not.toHaveProperty('observe');
    expect(
      startPayload(
        pickerModel(view, choice({ game: 'boundary' }), false),
        choice({ game: 'boundary' }),
        false,
        view,
      ),
    ).not.toHaveProperty('observe');
  });

  it('labels a seat holding an AI choice by it', () => {
    const view = withBots('casual', 2, 1);
    const seated = {
      ...view,
      players: view.players.map((p) => (p.bot ? { ...p, botAi: 'ai-pplx' as const } : p)),
    };
    const bot = seatModels(seated).find((s) => s.player?.bot);
    expect(bot).toMatchObject({ ai: 'ai-pplx', levelLabel: aiLabel('ai-pplx') });
    expect(aiLabel('ai-pplx')).toBe('AI · Perplexity Decider');
    // The menus list the five choices in the contract's order, Perplexity Decider first (ADMIN-2).
    expect(AI_BOTS.map((bot) => aiLabel(bot.id))).toEqual([
      'AI · Perplexity Decider',
      'AI · Jev 1.14',
      'AI · DeepSeek V4.1 Flash',
      'AI · Qwen4 35B',
      'AI · Liquid d1.3-ultra',
    ]);
  });
});
