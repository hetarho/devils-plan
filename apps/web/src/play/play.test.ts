import type { RoomView } from '@archive/contracts';
import { describe, expect, it } from 'vitest';
import {
  clockModel,
  clockText,
  lockText,
  publicTurn,
  secondsLeft,
  standings,
  statusModel,
} from './play-model.ts';
import { sampleView } from './sample.ts';
import { CONNECTION_LOST_TEXT, createWarningStore, shownWarning } from './warnings.ts';

// The play shell's decisions over the sample view (T165): the public countdown (PLAY-12), the private
// warning (PLAY-8) and the status strip's text.

describe('clock', () => {
  it('reads whole seconds, with minutes once over two', () => {
    expect(clockText(27)).toBe('27초 남음');
    expect(clockText(119)).toBe('119초 남음');
    expect(clockText(125)).toBe('2분 05초 남음');
    expect(lockText(9)).toBe('9초 뒤에 다시 답할 수 있어요');
    expect(secondsLeft(10_001, 9_000)).toBe(2);
    expect(secondsLeft(1_000, 9_000)).toBe(0);
  });

  it('shows a public turn to every viewer, a spectator included', () => {
    const view = sampleView();
    expect(clockModel(view)).toMatchObject({ remaining: 27_000, publicTurn: true, locked: false });
    const spectator = { ...view, playing: false, selfId: 'p9' };
    expect(clockModel(spectator).publicTurn).toBe(true);
  });

  it('reads the Wall Go turn from its own payload', () => {
    const view = { ...sampleView(), match: undefined, playing: false, selfId: 'p9' };
    const wall = { ...view, wall: { activeId: 'p2', dueAt: 1_000_000 + 41_000 } };
    expect(publicTurn(wall)).toEqual({ activeId: 'p2', dueAt: 1_041_000 });
    expect(clockModel(wall)).toMatchObject({ remaining: 41_000, publicTurn: true });
    const settling = { ...view, wall: { activeId: null, dueAt: null } };
    expect(clockModel(settling)).toMatchObject({ remaining: undefined, reserve: true });
  });

  it('shows my retry lock to me as a lock, not as a public turn', () => {
    const view = { ...sampleView(), lockedUntil: 1_000_000 + 9_000 };
    expect(clockModel(view)).toMatchObject({ remaining: 9_000, locked: true, publicTurn: false });
  });

  it('keeps the flash sequence of Flags out of the answer clock', () => {
    const view = { ...sampleView(), match: undefined, answerUntil: 1_000_000 + 60_000 };
    const observing = {
      ...view,
      puzzle: { prompt: '', input: { mode: 'pick' }, phase: 'observe' },
    };
    expect(clockModel(observing).remaining).toBeUndefined();
    const choosing = { ...view, puzzle: { prompt: '', input: { mode: 'pick' }, phase: 'choose' } };
    expect(clockModel(choosing).remaining).toBe(60_000);
  });

  it('keeps the clock room while no clock shows, and none outside a question', () => {
    const view = sampleView();
    const idle = {
      ...view,
      match: {
        title: 'HIT, STAY',
        phase: 'play',
        turn: 't-2',
        round: 2,
        table: { activeId: 'p2' },
      },
    };
    expect(clockModel(idle)).toMatchObject({
      remaining: undefined,
      publicTurn: false,
      reserve: true,
    });
    expect(clockModel({ ...view, stage: 'reveal' }).reserve).toBe(false);
    expect(publicTurn({ ...view, match: undefined })).toBeNull();
  });
});

describe('status', () => {
  it('names the game, its origin and the round', () => {
    const status = statusModel(sampleView());
    expect(status).toMatchObject({
      heading: 'HIT, STAY',
      round: '2라운드 / 3',
      question: '경기 현황',
      finished: false,
      spectator: false,
    });
    expect(status.origin).toMatch(/화 · /);
    expect(status.settings).toContain('금요 게임방');
  });

  it('reads the step in the status strip, or "-" for a game without steps (GAMES-21)', () => {
    const view = sampleView();
    const stepped = { ...view, gameId: 'loop-fence', gameDifficulty: '3' as const };
    expect(statusModel(stepped).settings).toContain('게임 난이도 3 보통');
    expect(statusModel(stepped).levelInfo).toEqual({ gameId: 'loop-fence', level: '3' });
    const old = {
      ...stepped,
      gameDifficulty: undefined,
      settings: { ...view.settings, difficulty: 'hard' },
    };
    expect(statusModel(old).settings).toContain('게임 난이도 5 방송');
    expect(statusModel(old).levelInfo?.level).toBe('5');
    for (const gameId of ['boundary', 'draw-limit', 'link-auction', 'circuit']) {
      const plain = statusModel({ ...view, gameId, gameDifficulty: '3' as const });
      expect(plain.settings).toMatch(/게임 난이도 -$/);
      expect(plain.levelInfo).toMatchObject({ gameId });
    }
  });

  it('keeps the longer place of a series score until the game is over (DESIGN-7)', () => {
    const view = sampleView();
    const games = [...view.settings.games, ...view.settings.games];
    const series = { ...view, settings: { ...view.settings, games } } as RoomView;
    expect(statusModel(series)).toMatchObject({ series: true });
    expect(statusModel(series).score).toMatch(/^현재 \d+점 · 합계 \d+점$/);
    expect(statusModel({ ...series, stage: 'finished' }).series).toBe(false);
  });

  it('names a legend game by its entry and shows its own progress (GAMES-23)', () => {
    const base = sampleView();
    const legend = (gameId: string, entry: string, table?: object) =>
      ({
        ...base,
        gameId,
        settings: { ...base.settings, entry, matchVariant: 'classic' },
        ...(table ? { match: { title: '', phase: '', turn: '', round: 0, table } } : {}),
      }) as unknown as RoomView;
    const wall = statusModel(legend('boundary', 'boundary-classic'));
    expect(wall).toMatchObject({ heading: '벽바둑 (시즌 2 규칙)', round: '한 판' });
    expect(wall.origin).toBe('시즌 2 · 10화 · 5일차 감옥 매치');
    expect(statusModel(legend('hi-lo', 'hi-lo', { round: 3, rounds: 10 })).round).toBe(
      '3라운드 / 10',
    );
    expect(statusModel(legend('lone-number', 'lone-number', { round: 2, rounds: 12 })).round).toBe(
      '2라운드 / 12',
    );
    expect(statusModel(legend('hold-bid', 'hold-bid', { auction: 5, auctions: 19 })).round).toBe(
      '경매 5 / 19',
    );
    expect(statusModel(legend('hold-bid', 'hold-bid')).round).toBe('');
    const season3 = statusModel({
      ...base,
      gameId: 'boundary',
      settings: { ...base.settings, entry: 'boundary' },
    });
    expect(season3.heading).not.toBe('벽바둑 (시즌 2 규칙)');
    expect(season3.round).toBe('2라운드 / 3');
  });

  it('moves the score to the room score when the table shows the match score (PLAY-10)', () => {
    expect(statusModel(sampleView(), false).score).toMatch(/점$/);
    const covered = statusModel(sampleView(), true);
    expect(covered.score).toBe('');
    expect(covered.roomScore).toBe('10점');
  });

  it('turns to the result when the game is over', () => {
    const status = statusModel({ ...sampleView(), stage: 'finished' });
    expect(status).toMatchObject({
      heading: '최종 결과',
      origin: '',
      question: '순위',
      finished: true,
    });
  });

  it('ranks the seats with equal scores sharing a rank', () => {
    const view = sampleView();
    const tied = {
      ...view,
      players: view.players.map((player, index) => ({ ...player, totalScore: index < 2 ? 7 : 3 })),
    };
    expect(standings(tied).map((row) => row.rank)).toEqual([1, 1, 3, 3, 3]);
    expect(standings(view)[0]).toMatchObject({ name: '나', me: true });
  });

  it('ranks a running match by its own points, not the room score settled at its end (PLAY-10)', () => {
    const view = sampleView();
    const points = [0, 3, 1, 3, 2];
    const live = {
      ...view,
      players: view.players.map((player, index) => ({
        ...player,
        totalScore: 0,
        matchPoints: points[index] ?? 0,
      })),
    };
    const rows = standings(live);
    expect(rows.map((row) => [row.rank, row.score])).toEqual([
      [1, 3],
      [1, 3],
      [3, 2],
      [4, 1],
      [5, 0],
    ]);
    expect(rows.at(-1)).toMatchObject({ name: '나', me: true });
  });

  it('lists no standings while a legend card game is played: its table shows them (GAMES-23)', () => {
    const view = sampleView();
    for (const gameId of ['hi-lo', 'lone-number', 'hold-bid'])
      expect(standings({ ...view, gameId })).toEqual([]);
    // A season 3 game and 벽바둑 (시즌 2 규칙) keep their list, and so does a card game once it is settled.
    for (const gameId of ['draw-limit', 'boundary-classic'])
      expect(standings({ ...view, gameId })).toHaveLength(view.players.length);
    expect(standings({ ...view, gameId: 'hi-lo', stage: 'finished' })).toHaveLength(
      view.players.length,
    );
  });
});

describe('private warning', () => {
  it('shows a refusal until it is dismissed or cleared', () => {
    const store = createWarningStore();
    expect(shownWarning(store.getState(), false)).toBeNull();
    store.getState().show('낼 수 없는 카드예요.');
    expect(shownWarning(store.getState(), false)).toEqual({
      text: '낼 수 없는 카드예요.',
      connection: false,
    });
    store.getState().dismiss(false);
    expect(shownWarning(store.getState(), false)).toBeNull();
    store.getState().show('다시');
    store.getState().clear();
    expect(shownWarning(store.getState(), false)).toBeNull();
  });

  it('tells a lost connection from a refused move, and keeps a dismissed one closed until it returns', () => {
    const store = createWarningStore();
    expect(shownWarning(store.getState(), true)).toEqual({
      text: CONNECTION_LOST_TEXT,
      connection: true,
    });
    store.getState().show('낼 수 없는 카드예요.');
    expect(shownWarning(store.getState(), true)?.connection).toBe(false);
    store.getState().dismiss(true);
    expect(shownWarning(store.getState(), true)).toBeNull();
    store.getState().reconnected();
    expect(shownWarning(store.getState(), true)?.connection).toBe(true);
  });
});
