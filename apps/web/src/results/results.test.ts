import type { RoomView } from '@archive/contracts';
import { describe, expect, it } from 'vitest';
import { lobbyView } from '../net/fake-server.ts';
import { hasSteps } from '@archive/engine';
import {
  endActions,
  heavyResult,
  REPLAY_LEVELS,
  replayDefault,
  resultModel,
} from './results-model.ts';
import {
  announcements,
  logLine,
  outcome,
  recentLog,
  stakes,
  tokenClockText,
  zones,
} from './tournament-model.ts';
import type { TourGame } from './tournament-model.ts';
import type { TournamentStage } from '@archive/engine';

// The result sheet, the 한 판 더 choice and the tournament board as plain data (T192).

function finished(patch: Partial<RoomView> = {}): RoomView {
  const base = lobbyView('r1', ['가', '나', '다']);
  const scores = [5, 9, 5];
  return {
    ...base,
    stage: 'finished',
    playing: true,
    settings: { ...base.settings, games: ['cube-count', 'flag-memory'] },
    players: base.players.map((player, index) => ({
      ...player,
      playing: true,
      totalScore: scores[index] ?? 0,
      gameScores: [scores[index] ?? 0, 0],
    })),
    ...patch,
  };
}

describe('result sheet', () => {
  it('ranks by score with competition ranks and puts the winner first', () => {
    const model = resultModel(finished());
    expect(model.winner).toBe('우승 · 나');
    expect(model.rows.map((row) => row.label)).toEqual(['1위 · 나', '2위 · 가 (나)', '2위 · 다']);
    expect(model.rows.map((row) => row.score)).toEqual(['9점', '5점', '5점']);
  });

  it('names a shared first place a joint win and folds per-game scores only for several games', () => {
    const view = finished();
    const tied = {
      ...view,
      players: view.players.map((player) => ({ ...player, totalScore: 7, gameScores: [7, 0] })),
    };
    expect(resultModel(tied).winner).toContain('공동 우승');
    const pair = {
      ...view,
      players: view.players.map((player, index) => ({ ...player, totalScore: index < 2 ? 7 : 3 })),
    };
    expect(resultModel(pair).rows.map((row) => row.rank)).toEqual([1, 1, 3]);
    expect(resultModel(view).rows[0]?.perGame).toHaveLength(2);
    const single = finished({ settings: { ...view.settings, games: ['cube-count'] } });
    expect(resultModel(single).rows[0]?.perGame).toEqual([]);
  });

  it('names an AI seat by its AI label, a level computer 봇 and the viewer 나', () => {
    const view = finished();
    const players = view.players.map((player, index) => ({
      ...player,
      name: ['컴퓨터 1', '컴퓨터 2', '나'][index] ?? '',
      bot: index < 2,
      ...(index === 0 ? { botAi: 'ai-jev' as const } : {}),
      totalScore: [9, 5, 3][index] ?? 0,
    }));
    const model = resultModel({ ...view, players, selfId: players[2]?.id ?? '' });
    expect(model.rows.map((row) => row.label)).toEqual([
      '1위 · 컴퓨터 1 (AI · Jev 1.14)',
      '2위 · 컴퓨터 2 (봇)',
      '3위 · 나 (나)',
    ]);
    expect(model.winner).toBe('우승 · 컴퓨터 1 (AI · Jev 1.14)');
  });

  it('reads Heavy 13 from its settled ranking, with penalties, departures and pieces', () => {
    const heavy = {
      seats: [
        { id: 'p1', name: '가', penalty: 4, departed: false },
        { id: 'p2', name: '나', penalty: 1, departed: true },
      ],
      result: { winners: ['p2'], ranking: ['p2', 'p1'], pieces: { p2: 4 } },
    };
    expect(heavyResult({ seats: [], result: {} })).toBeNull();
    const model = resultModel(finished({ heavy }));
    expect(model.winner).toBe('우승 · 나');
    expect(model.rows[0]).toMatchObject({
      label: '1위 · 나 · 나감',
      score: '벌점 1점',
      pieces: '피스 +4',
    });
    expect(model.rows[1]?.label).toBe('2위 · 가 (나)');
  });
});

describe('finished actions', () => {
  it('offers the host 한 판 더 and the way to the picker in practice only', () => {
    const view = finished({ mode: 'practice', openLobby: false });
    expect(endActions(view)).toMatchObject({ replay: true, rematch: '다른 게임 연습하기' });
    expect(endActions({ ...view, mode: 'casual', openLobby: true })).toMatchObject({
      replay: false,
      rematch: '대기실로 돌아가기',
    });
  });

  it('keeps the tournament action and tells a guest to wait', () => {
    const view = finished({ tournament: {} as RoomView['tournament'] });
    expect(endActions(view)).toMatchObject({ settle: true, rematch: null });
    const guest = endActions({ ...view, selfId: 'p2' });
    expect(guest).toMatchObject({ settle: false, replay: false });
    expect(guest.wait).toContain('결과를 확정');
  });

  it('lists the five steps and preselects the step just played, else step 3', () => {
    const view = finished();
    expect(REPLAY_LEVELS.map((level) => level.label)).toEqual([
      '1 입문',
      '2 쉬움',
      '3 보통',
      '4 어려움',
      '5 방송',
    ]);
    expect(replayDefault({ ...view, gameDifficulty: '4' })).toBe('4');
    expect(replayDefault({ ...view, settings: { ...view.settings, difficulty: 'random' } })).toBe(
      '3',
    );
  });

  it('reads an older name as its step', () => {
    const view = finished();
    expect(replayDefault({ ...view, gameDifficulty: 'hard' as never })).toBe('5');
    expect(replayDefault({ ...view, settings: { ...view.settings, difficulty: 'easy' } })).toBe(
      '1',
    );
  });

  it('shows no step choice for a game without steps', () => {
    expect(hasSteps('loop-fence')).toBe(true);
    expect(hasSteps('boundary')).toBe(false);
  });
});

const game = (patch: Partial<TourGame> = {}): TourGame => ({
  size: 4,
  day: 1,
  phase: 'before-main',
  lastDay: false,
  alive: ['p1', 'p2', 'p3', 'p4'],
  living: [],
  prison: [],
  exile: [],
  finalists: [],
  exileOpen: false,
  trialPassed: false,
  out: [],
  token: null,
  stage: null,
  log: [],
  finalWins: {},
  champion: null,
  standings: [],
  canTryTrial: false,
  ...patch,
});

describe('tournament board', () => {
  const view = lobbyView('t1', ['가', '나', '다', '라']);

  it('tells what each stage puts at stake', () => {
    const main: TournamentStage = {
      kind: 'main',
      gameId: 'market',
      participants: ['p1'],
      losers: 2,
    };
    expect(stakes(view, game(), main)).toContain('하위 2명은 탈락해요.');
    expect(stakes(view, game({ exileOpen: true }), main)).toContain('하위 2명은 유배지로 가요.');
    const final: TournamentStage = {
      kind: 'final',
      gameId: 'card-program',
      participants: ['p1', 'p2'],
      losers: 1,
    };
    expect(stakes(view, game({ finalWins: { p1: 1 } }), final)[1]).toBe('가 (나) 1승 · 나 0승');
  });

  it('badges each seat of a settled stage', () => {
    const entry = {
      day: 1,
      kind: 'main',
      ranking: ['p1', 'p2', 'p3'],
      living: ['p1'],
      prison: ['p2'],
      eliminated: ['p3'],
    };
    expect(outcome(game(), entry, 'p1')).toEqual(['생활동', 'good']);
    expect(outcome(game(), entry, 'p2')).toEqual(['감옥동', 'warn']);
    expect(outcome(game(), entry, 'p3')).toEqual(['탈락', 'bad']);
    expect(outcome(game({ lastDay: true, finalists: ['p1'] }), entry, 'p1')).toEqual([
      '결승 진출',
      'good',
    ]);
  });

  it('lists the houses, the newest log lines first, and the token countdown', () => {
    const list = zones(
      game({
        living: ['p1'],
        prison: ['p2'],
        exile: ['p3'],
        exileOpen: true,
        out: [{ id: 'p4', day: 1, stage: 'main' }],
      }),
    );
    expect(list.map((zone) => zone.key)).toEqual(['living', 'prison', 'exile', 'out']);
    expect(list.find((zone) => zone.key === 'exile')?.title).toBe('유배지 1 / 4');
    const log = Array.from({ length: 8 }, (_, index) => ({
      day: index + 1,
      kind: 'return',
      returned: ['p1'],
    }));
    expect(recentLog(game({ log })).map((entry) => entry.day)).toEqual([8, 7, 6, 5, 4, 3]);
    expect(logLine(view, log[0] ?? { day: 0, kind: '' })).toBe(
      '1일차 · 가 (나) 님이 유배지에서 돌아왔어요.',
    );
    expect(tokenClockText(9, true)).toContain('자동으로 옮겨져요');
    expect(tokenClockText(9, false)).toContain('쓰지 않은 것으로');
  });

  it('announces an elimination of me once, and the first day on entry', () => {
    const entry = {
      day: 1,
      kind: 'main',
      gameId: 'market',
      ranking: ['p2', 'p1'],
      eliminated: ['p1'],
    };
    const before = game();
    const after = game({ lastResult: entry });
    expect(announcements(view, after, before)[0]).toMatchObject({ title: '탈락', flash: 'red' });
    expect(announcements(view, after, after)).toEqual([]);
    expect(announcements(view, game(), undefined)[0]?.title).toBe('토너먼트');
  });
});
