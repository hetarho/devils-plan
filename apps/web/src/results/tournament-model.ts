import type { RoomView } from '@archive/contracts';
import { GAME_BY_ID } from '@archive/engine/display';
import type { LogEntry, StageKind, TournamentStage, TournamentView } from '@archive/engine/display';
import { FX } from '../ui/effects.ts';

// The tournament board as plain data (PLAY-7): day, stage stakes, zones, the last result and the log, with the
// legacy wording. The server sends the whole view; nothing here keeps state.

export interface LastResult extends LogEntry {
  notes?: Record<string, string>;
  simulated?: boolean;
}

/** The room's tournament view: the engine view plus what the server adds for this viewer. */
export interface TourGame extends Omit<TournamentView, 'log'> {
  log: LogEntry[];
  canTryTrial: boolean;
  tokenDueAt?: number;
  lastResult?: LastResult;
}

/** The room view's tournament payload, typed. The contract validates its fields; the rest is the engine view. */
export const tournamentOf = (view: RoomView): TourGame | undefined =>
  view.tournament as unknown as TourGame | undefined;

export const KIND: Record<StageKind, string> = {
  main: '메인 매치',
  prison: '감옥 매치',
  exile: '유배지 매치',
  'exile-final': '유배지 최종전',
  trial: '신의 시험',
  final: '결승',
};

export const KIND_ICON: Record<StageKind, number> = {
  main: FX.laurel,
  prison: FX.prison,
  exile: FX.exile,
  'exile-final': FX.exile,
  trial: FX.key,
  final: FX.swords,
};

/** The name a seat goes by: "(나)" for me, "(봇)" for a computer, a placeholder for one that left. */
export function nameIn(view: RoomView, id: string): string {
  const player = view.players.find((entry) => entry.id === id);
  if (!player) return '나간 참가자';
  return player.name + (id === view.selfId ? ' (나)' : player.bot ? ' (봇)' : '');
}

const stageTitle = (kind: StageKind, round?: number): string =>
  `${KIND[kind]}${round ? ` ${String(round)}차전` : ''}`;
export { stageTitle };

/** What a stage puts at stake, one line each. */
export function stakes(view: RoomView, game: TourGame, stage: TournamentStage): string[] {
  const fate = game.exileOpen ? '유배지로 가요' : '탈락해요';
  const lines: string[] = [];
  if (stage.kind === 'main' && game.lastDay) {
    lines.push('1위는 결승에 바로 올라가요.');
    if (stage.losers) lines.push(`최하위 ${String(stage.losers)}명은 ${fate}.`);
    lines.push('나머지는 감옥 매치에서 남은 결승 한 자리를 다퉈요.');
  } else if (stage.kind === 'main') {
    lines.push('상위권은 생활동으로, 나머지는 감옥 매치로 가요.');
    lines.push(`하위 ${String(stage.losers)}명은 ${fate}.`);
    lines.push('1위는 감옥동으로 갈 한 명을 생활동으로 데려올 수 있는 연맹의 징표를 받아요.');
  } else if (stage.kind === 'prison' && game.lastDay) {
    lines.push('1위만 결승에 올라가고 나머지는 탈락해요.');
  } else if (stage.kind === 'prison') {
    lines.push(`하위 ${String(stage.losers)}명은 ${fate}.`, '살아남으면 내일 메인 매치에 나가요.');
  } else if (stage.kind === 'exile') {
    lines.push(
      stage.reason === 'final'
        ? '유배지 최종전에 나갈 두 명을 가려요.'
        : '유배지 정원은 4명이라 새로 올 사람의 자리를 비워야 해요.',
    );
    lines.push(`하위 ${String(stage.losers)}명은 완전히 탈락해요.`);
  } else if (stage.kind === 'exile-final') {
    lines.push('이긴 사람은 본선에 복귀하고, 진 사람은 탈락해요.');
  } else if (stage.kind === 'trial') {
    lines.push('성공하면 본선 복귀와 피스 10개, 실패하면 그대로 탈락이에요.');
  } else {
    const wins = stage.participants
      .map((id) => `${nameIn(view, id)} ${String(game.finalWins[id] ?? 0)}승`)
      .join(' · ');
    lines.push('세 경기 중 두 경기를 먼저 이기면 우승이에요.', wins);
  }
  return lines;
}

export type Tone = 'good' | 'bad' | 'warn' | '';

/** One seat's outcome badge in a settled stage's ranking. */
export function outcome(game: TourGame, entry: LastResult, id: string): [string, Tone] {
  if (entry.returned?.includes(id)) return ['복귀', 'good'];
  if (entry.eliminated?.includes(id)) return ['탈락', 'bad'];
  if (entry.exiled?.includes(id)) return ['유배지행', 'bad'];
  if (entry.kind === 'final') return entry.winner === id ? ['승리', 'good'] : ['패배', ''];
  if (entry.kind === 'trial') return entry.passed ? ['통과', 'good'] : ['실패', 'bad'];
  if (entry.kind === 'exile') return ['잔류', ''];
  if (
    game.lastDay &&
    (entry.kind === 'main' || entry.kind === 'prison') &&
    game.finalists.includes(id)
  ) {
    return ['결승 진출', 'good'];
  }
  if (entry.living?.includes(id)) return ['생활동', 'good'];
  if (entry.prison?.includes(id)) return ['감옥동', 'warn'];
  return ['생존', 'good'];
}

const isStage = (kind: string): kind is StageKind => kind in KIND;

/** One line of "지난 기록". */
export function logLine(view: RoomView, entry: LogEntry): string {
  const name = (id: string) => nameIn(view, id);
  if (entry.kind === 'token') {
    return `${String(entry.day)}일차 · 연맹의 징표로 ${name(entry.target ?? '')} 님이 생활동으로 옮겼어요.`;
  }
  if (entry.kind === 'promote') {
    return `${String(entry.day)}일차 · 감옥 매치 정원에 맞춰 ${(entry.moved ?? []).map(name).join(', ')} 님이 생활동으로 옮겼어요.`;
  }
  if (entry.kind === 'return') {
    return `${String(entry.day)}일차 · ${(entry.returned ?? []).map(name).join(', ')} 님이 유배지에서 돌아왔어요.`;
  }
  const game = entry.gameId ? GAME_BY_ID.get(entry.gameId) : undefined;
  const kind = isStage(entry.kind) ? stageTitle(entry.kind, entry.round) : entry.kind;
  const parts = [`${String(entry.day)}일차 ${kind} · ${game?.name ?? ''}`];
  const first = entry.ranking?.[0] ?? '';
  parts.push(
    entry.kind === 'trial'
      ? `${name(first)} ${entry.passed ? '통과' : '실패'}`
      : `1위 ${name(first)}`,
  );
  if (entry.exiled?.length) parts.push(`유배지행 ${entry.exiled.map(name).join(', ')}`);
  if (entry.eliminated?.length && entry.kind !== 'trial') {
    parts.push(`탈락 ${entry.eliminated.map(name).join(', ')}`);
  }
  if (entry.returned?.length && entry.kind !== 'trial') {
    parts.push(`복귀 ${entry.returned.map(name).join(', ')}`);
  }
  return parts.join(' · ');
}

/** Where I stand: the label and icon of my chip in the heading. */
export function myStatus(game: TourGame, selfId: string): [string, number] {
  if (game.champion === selfId) return ['우승', FX.crown];
  if (game.finalists.includes(selfId)) return ['결승 진출', FX.swords];
  if (game.out.some((entry) => entry.id === selfId)) return ['탈락 · 관전 중', FX.cracked];
  if (game.exile.includes(selfId)) return ['유배지 대기', FX.exile];
  if (game.living.includes(selfId)) return ['생활동', FX.living];
  if (game.prison.includes(selfId)) return ['감옥동', FX.prison];
  return ['생존 중', FX.laurel];
}

export interface Zone {
  key: string;
  title: string;
  icon: number;
  ids: string[];
}

/** The houses the seats stand in, as the legacy board lists them. */
export function zones(game: TourGame): Zone[] {
  const list: Zone[] = [];
  const closing = game.phase === 'final' || game.phase === 'done';
  if (game.finalists.length) {
    list.push({
      key: 'final',
      title: game.champion ? '우승' : '결승 진출',
      icon: game.champion ? FX.crown : FX.swords,
      ids: game.finalists,
    });
  }
  if (!closing && (game.living.length || game.prison.length)) {
    // On the last day the main-match winner already stands under "결승 진출".
    const living = game.living.filter((id) => !game.finalists.includes(id));
    if (living.length || !game.finalists.length) {
      list.push({ key: 'living', title: '생활동', icon: FX.living, ids: living });
    }
    list.push({ key: 'prison', title: '감옥동', icon: FX.prison, ids: game.prison });
  } else if (!closing && game.alive.length) {
    list.push({ key: 'alive', title: '본선 참가자', icon: FX.laurel, ids: game.alive });
  }
  if (game.exileOpen || game.exile.length) {
    list.push({
      key: 'exile',
      title: `유배지 ${String(game.exile.length)} / 4`,
      icon: FX.exile,
      ids: game.exile,
    });
  }
  list.push({
    key: 'out',
    title: '탈락',
    icon: FX.cracked,
    ids: [...game.out].reverse().map((entry) => entry.id),
  });
  return list;
}

/** The newest six settled lines, newest first; an unsettled trial has no line yet. */
export const recentLog = (game: TourGame): LogEntry[] =>
  game.log
    .filter((entry) => entry.kind !== 'trial' || entry.ranking)
    .slice(-6)
    .reverse();

/** The heading's big word: the day, the final, or the end. */
export const dayLabel = (game: TourGame): string =>
  game.phase === 'done' ? '종료' : game.phase === 'final' ? '결승' : `${String(game.day)}일차`;

/** The page title above the stage card. */
export function tourTitle(game: TourGame): string {
  if (game.phase === 'done') return '토너먼트 결과';
  if (game.token) return '연맹의 징표';
  const stage = game.stage;
  if (!stage) return '토너먼트';
  return `${KIND[stage.kind]} · ${GAME_BY_ID.get(stage.gameId)?.name ?? ''}`;
}

/** The token countdown line; its seconds come from the deadline the server sent. */
export const tokenClockText = (seconds: number, required: boolean): string =>
  `${String(seconds)}초 뒤에는 ${required ? '가장 순위가 높은 사람이 자동으로 옮겨져요' : '쓰지 않은 것으로 처리돼요'}.`;

/** The token countdown warns in its last five seconds, the bounds the answer clock uses. */
export const tokenClockUrgent = (seconds: number | undefined): boolean =>
  seconds !== undefined && seconds <= 5 && seconds > 0;

export interface Announcement {
  title: string;
  detail?: string;
  icon?: number;
  tone?: 'gold' | 'red' | 'green';
  sound?: 'drum' | 'out' | 'lose' | 'win' | 'good' | 'reveal' | 'coin';
  effect?: 'shatter' | 'confetti' | 'sparkle' | 'coins';
  hold?: number;
  flash?: 'red';
  crown?: boolean;
  fresh?: boolean;
}

/** What to announce when this view follows `previous` (the last one drawn for the same room). */
export function announcements(
  view: RoomView,
  game: TourGame,
  previous: TourGame | undefined,
): Announcement[] {
  const self = view.selfId;
  const out: Announcement[] = [];
  if (!previous) {
    if (game.day === 1 && !game.log.length) {
      out.push({
        title: '토너먼트',
        detail: `${String(game.size)}명 중 단 한 명만 살아남아요`,
        icon: FX.swords,
        sound: 'drum',
        hold: 1500,
      });
    }
    return out;
  }
  const entry = game.lastResult;
  if (entry?.ranking && JSON.stringify(entry) !== JSON.stringify(previous.lastResult)) {
    const kind = isStage(entry.kind) ? entry.kind : 'main';
    if (entry.eliminated?.includes(self)) {
      out.push({
        title: '탈락',
        detail: '여기까지예요. 남은 경기를 지켜볼 수 있어요.',
        icon: FX.cracked,
        tone: 'red',
        sound: 'out',
        effect: 'shatter',
        hold: 1700,
        flash: 'red',
      });
    } else if (entry.exiled?.includes(self)) {
      out.push({
        title: '유배지행',
        detail: '아직 돌아올 기회가 남아 있어요.',
        icon: FX.exile,
        tone: 'red',
        sound: 'lose',
        hold: 1700,
        flash: 'red',
      });
    } else if (entry.returned?.includes(self)) {
      out.push({
        title: '본선 복귀',
        detail: '유배지에서 돌아왔어요!',
        icon: FX.key,
        tone: 'green',
        sound: 'win',
        effect: 'confetti',
        hold: 1700,
      });
    } else if (entry.kind === 'final' && entry.winner === self) {
      out.push({
        title: `결승 ${String(entry.round)}차전 승리`,
        icon: FX.swords,
        sound: 'good',
        effect: 'sparkle',
      });
    } else if (entry.ranking.includes(self) && entry.living?.includes(self)) {
      const finalist = game.finalists.includes(self);
      out.push({
        title: finalist ? '결승 진출' : '생활동',
        detail: entry.ranking[0] === self ? '1위로 통과했어요!' : '편안한 밤을 보내요.',
        icon: finalist ? FX.swords : FX.living,
        sound: 'good',
        effect: entry.ranking[0] === self ? 'confetti' : 'sparkle',
      });
    } else if (entry.ranking.includes(self) && entry.prison?.includes(self)) {
      const main = entry.kind === 'main';
      out.push({
        title: game.finalists.includes(self)
          ? '결승 진출'
          : game.lastDay && entry.kind === 'prison'
            ? '생존'
            : '감옥동',
        detail: main ? '감옥 매치에서 살아남아야 해요.' : '살아남았어요!',
        icon: FX.prison,
        tone: main ? 'red' : 'green',
        sound: main ? 'lose' : 'good',
      });
    } else if (entry.ranking.includes(self)) {
      out.push({ title: '생존', icon: FX.laurel, tone: 'green', sound: 'good', effect: 'sparkle' });
    } else {
      const gone = [...(entry.eliminated ?? []), ...(entry.exiled ?? [])]
        .map((id) => nameIn(view, id))
        .join(', ');
      out.push({
        title: '결과 발표',
        detail: gone ? `${gone} ${entry.exiled?.length ? '유배지행' : '탈락'}` : KIND[kind],
        icon: KIND_ICON[kind],
        sound: 'reveal',
      });
    }
  }
  if (game.champion && !previous.champion) {
    out.push({
      title: game.champion === self ? '우승!' : '우승자 탄생',
      detail: nameIn(view, game.champion),
      icon: FX.crown,
      sound: 'win',
      hold: 2200,
      fresh: true,
      crown: true,
    });
  } else if (game.day !== previous.day) {
    out.push({
      title: `${String(game.day)}일차`,
      detail: game.lastDay ? '결승 진출자 두 명을 가리는 마지막 날' : '새로운 하루가 시작됐어요',
      icon: FX.laurel,
      sound: 'drum',
    });
  }
  if (game.token?.holder === self && !previous.token) {
    out.push({
      title: '연맹의 징표',
      detail: '한 명을 생활동으로 데려올 수 있어요',
      icon: FX.key,
      sound: 'coin',
      effect: 'coins',
    });
  }
  return out;
}
