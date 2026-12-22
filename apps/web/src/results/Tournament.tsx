import { ThemeImage } from '../themes/ThemeImage.tsx';
import type { RoomView } from '@archive/contracts';
import { GAME_BY_ID } from '@archive/engine/display';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { Session } from '../net/session.ts';
import { Sprite } from '../screens/Sprite.tsx';
import { useScreenEntry } from '../screens/useScreenEntry.ts';
import { startCountdown } from '../ui/deadline.ts';
import { FX, animateClass, banner, burst, flash, rain } from '../ui/effects.ts';
import { places, resettle } from '../ui/motion.ts';
import { AtlasSprite } from './AtlasSprite.tsx';
import {
  KIND,
  KIND_ICON,
  announcements,
  dayLabel,
  logLine,
  myStatus,
  nameIn,
  outcome,
  recentLog,
  stageTitle,
  stakes,
  tokenClockText,
  tournamentOf,
  tourTitle,
  zones,
} from './tournament-model.ts';
import type { Announcement, TourGame } from './tournament-model.ts';
import type { LogEntry, TournamentStage } from '@archive/engine/display';
import './tour-final.css';

// The tournament board between two matches (stage "interlude", PLAY-7): the day, the next stage and its stakes,
// the last result, who stands in which house, and the log. Ported from the legacy tournament-view.js.

/** The piece token of the gems atlas, as in the site bar. */
const PIECE_ATLAS = '/assets/matches/gems-atlas.webp';
const PIECE_TOKEN = 8;

const NOT_CONNECTED = '연결이 끊겼어요. 연결이 돌아오면 다시 시도해 주세요.';

type Step = { kind: 'begin' } | { kind: 'trial' } | { kind: 'token'; target: string | null };

function Chip({
  view,
  id,
  extra,
  seat,
}: {
  view: RoomView;
  id: string;
  extra?: string;
  /** Marks the chip as a seat standing in a house, so it can walk to its next one. */
  seat?: boolean;
}) {
  const player = view.players.find((entry) => entry.id === id);
  return (
    <span
      className="tour-chip"
      {...(seat ? { 'data-seat': id } : {})}
      {...(id === view.selfId ? { 'data-self': '' } : {})}
      {...(player?.bot ? { 'data-bot': '' } : {})}
    >
      <b>{nameIn(view, id)}</b>
      {extra ? (
        <small>{extra}</small>
      ) : (
        player && (
          <small className="tour-pieces">
            <AtlasSprite url={PIECE_ATLAS} frame={PIECE_TOKEN} />
            {`피스 ${String(player.pieces)}`}
          </small>
        )
      )}
    </span>
  );
}

function play(item: Announcement) {
  const { flash: tone, crown, effect, ...rest } = item;
  banner({
    ...rest,
    ...(crown
      ? {
          effect: (crest) => {
            burst(crest, 'crown');
            rain(3.2, [FX.sparkle, FX.coin]);
          },
        }
      : effect
        ? { effect }
        : {}),
  });
  if (tone) flash(tone);
}

/** The seconds left until a deadline the server sent, counted on this device's clock so latency never steps it back. */
function useDeadline(dueAt: number | undefined, serverTime: number): number | undefined {
  const [left, setLeft] = useState<number | undefined>(undefined);
  useEffect(() => {
    if (dueAt === undefined) {
      setLeft(undefined);
      return;
    }
    return startCountdown(dueAt - serverTime, setLeft);
  }, [dueAt, serverTime]);
  return left;
}

function Button({
  label,
  className,
  onClick,
}: {
  label: string;
  className: string;
  onClick: () => void;
}) {
  return (
    <button type="button" className={`frame ${className}`} onClick={onClick}>
      {label}
    </button>
  );
}

function Stage({
  view,
  game,
  send,
  rematch,
}: {
  view: RoomView;
  game: TourGame;
  send: (step: Step) => void;
  rematch: () => void;
}) {
  const host = view.hostId === view.selfId;
  const left = useDeadline(game.token ? game.tokenDueAt : undefined, view.serverTime);

  if (game.phase === 'done') {
    return (
      <div className="frame panel tour-stage tour-champion">
        <Sprite frame={FX.trophy} className="tour-trophy" />
        <p className="tour-kind">최종 우승</p>
        <h2 className="display-text tour-champion-name">
          {game.champion ? nameIn(view, game.champion) : '우승자 없음'}
        </h2>
        <ol className="tour-standings">
          {game.standings.map((id, index) => (
            <li
              key={id}
              {...(id === view.selfId ? { 'data-self': '' } : {})}
              style={{ animationDelay: `${String(Math.min(index, 10) * 70)}ms` }}
            >
              <span className="tour-rank">{`${String(index + 1)}위`}</span>
              <Chip view={view} id={id} />
            </li>
          ))}
        </ol>
        {host ? (
          <Button label="대기실로 돌아가기" className="primary full" onClick={rematch} />
        ) : (
          <p className="subtle">방장이 대기실로 돌아갈 때까지 기다려 주세요.</p>
        )}
      </div>
    );
  }

  const token = game.token;
  if (token) {
    const mine = token.holder === view.selfId;
    return (
      <div className="frame panel tour-stage tour-token">
        <Sprite frame={FX.key} className="tour-emblem" />
        <div className="tour-stage-body">
          <p className="tour-kind">연맹의 징표</p>
          <h2 className="display-text">
            {mine
              ? '누구를 생활동으로 데려올까요?'
              : `${nameIn(view, token.holder)} 님이 고르는 중이에요`}
          </h2>
          <p className="subtle">
            {token.required
              ? '감옥 매치 자리가 모자라서 이번에는 한 명을 꼭 데려와야 해요.'
              : '메인 매치 1위는 감옥동으로 갈 한 명을 생활동으로 옮길 수 있어요. 쓰지 않아도 괜찮아요.'}
          </p>
          <p className="observation-clock tour-clock" data-clock="">
            {left === undefined ? '' : tokenClockText(left, token.required)}
          </p>
          {mine && (
            <div className="tour-choices">
              {token.candidates.map((id) => (
                <Button
                  key={id}
                  label={nameIn(view, id)}
                  className="secondary"
                  onClick={() => {
                    send({ kind: 'token', target: id });
                  }}
                />
              ))}
              {!token.required && (
                <Button
                  label="쓰지 않기"
                  className="secondary tour-skip"
                  onClick={() => {
                    send({ kind: 'token', target: null });
                  }}
                />
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  const stage = game.stage;
  if (!stage) return <div className="frame panel tour-stage" />;
  return <StageCard view={view} game={game} stage={stage} host={host} send={send} />;
}

function StageCard({
  view,
  game,
  stage,
  host,
  send,
}: {
  view: RoomView;
  game: TourGame;
  stage: TournamentStage;
  host: boolean;
  send: (step: Step) => void;
}) {
  const info = GAME_BY_ID.get(stage.gameId);
  const bots = stage.participants.every(
    (id) => view.players.find((player) => player.id === id)?.bot,
  );
  const begin = stage.kind === 'trial' ? '신의 시험 시작' : bots ? '결과 보기' : '매치 시작';
  return (
    <div className="frame panel tour-stage">
      {info && <ThemeImage className="game-art" alt="" loading="lazy" src={info.cover} />}
      <div className="tour-stage-body">
        <p className="tour-kind">
          <Sprite frame={KIND_ICON[stage.kind]} className="tour-kind-icon" />
          {stageTitle(stage.kind, stage.round)}
        </p>
        <h2 className="display-text">{info?.name}</h2>
        <p className="subtle">{info?.description}</p>
        <ul className="tour-stakes">
          {stakes(view, game, stage).map((text) => (
            <li key={text}>{text}</li>
          ))}
        </ul>
        <p className="tour-caption">{`출전 ${String(stage.participants.length)}명`}</p>
        <div className="tour-chips">
          {stage.participants.map((id) => (
            <Chip key={id} view={view} id={id} />
          ))}
        </div>
        {host ? (
          <>
            <Button
              label={begin}
              className="primary full tour-begin"
              onClick={() => {
                send({ kind: 'begin' });
              }}
            />
            {bots && <p className="subtle">컴퓨터끼리 치르는 매치라 결과만 바로 보여 줘요.</p>}
          </>
        ) : (
          <p className="subtle">방장이 매치를 시작하기를 기다리는 중이에요.</p>
        )}
        {game.canTryTrial && (
          <div className="frame tour-trial">
            <Sprite frame={FX.key} className="tour-trial-icon" />
            <p>
              유배지에 숨겨진 신의 시험에 도전할 수 있어요. 성공하면 피스 10개와 함께 복귀하고,
              실패하면 탈락해요. 하루에 한 명만 도전할 수 있고, 토너먼트에서 단 한 명만 통과할 수
              있어요.
            </p>
            <Button
              label="신의 시험 도전"
              className="secondary"
              onClick={() => {
                send({ kind: 'trial' });
              }}
            />
          </div>
        )}
      </div>
    </div>
  );
}

function LastResult({ view, game }: { view: RoomView; game: TourGame }) {
  const entry = game.lastResult;
  if (!entry?.ranking) return null;
  const info = entry.gameId ? GAME_BY_ID.get(entry.gameId) : undefined;
  const kind = entry.kind in KIND ? KIND[entry.kind as keyof typeof KIND] : entry.kind;
  return (
    <div className="frame panel tour-result">
      <h2>{`${String(entry.day)}일차 ${kind}${entry.round ? ` ${String(entry.round)}차전` : ''} 결과 · ${info?.name ?? ''}`}</h2>
      {entry.simulated && <p className="subtle">컴퓨터끼리 치른 매치예요.</p>}
      <ol className="tour-ranking">
        {entry.ranking.map((id, index) => {
          const [label, tone] = outcome(game, entry, id);
          const note = entry.notes?.[id];
          return (
            <li
              key={id}
              {...(id === view.selfId ? { 'data-self': '' } : {})}
              style={{ animationDelay: `${String(Math.min(index, 10) * 70)}ms` }}
            >
              <span className="tour-rank">{String(index + 1)}</span>
              <div className="tour-who">
                <b>{nameIn(view, id)}</b>
                {note && <small>{note}</small>}
              </div>
              <span className="tour-badge" {...(tone ? { 'data-tone': tone } : {})}>
                {label}
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function Zones({ view, game }: { view: RoomView; game: TourGame }) {
  return (
    <div className="tour-zones">
      {zones(game).map((zone) => (
        <section key={zone.key} className="frame tour-zone" data-zone={zone.key}>
          <h3 className="tour-zone-title">
            <Sprite frame={zone.icon} className="tour-zone-icon" />
            {zone.title}
            <small>{`${String(zone.ids.length)}명`}</small>
          </h3>
          <div className="tour-chips">
            {zone.ids.length ? (
              zone.ids.map((id) => <Chip key={id} view={view} id={id} seat />)
            ) : (
              <span className="subtle">
                {zone.key === 'out' ? '아직 탈락자가 없어요.' : '비어 있어요.'}
              </span>
            )}
          </div>
        </section>
      ))}
    </div>
  );
}

function Log({ view, entries }: { view: RoomView; entries: LogEntry[] }) {
  if (!entries.length) return null;
  return (
    <section className="frame tour-log">
      <h3 className="tour-zone-title">지난 기록</h3>
      <ul>
        {entries.map((entry, index) => (
          <li key={`${String(entries.length - index)}:${logLine(view, entry)}`}>
            {logLine(view, entry)}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The tournament screen: its heading, the stage and last result beside the houses and the log. */
export function Tournament({
  view,
  session,
  onNotice,
  onLeave,
}: {
  view: RoomView;
  session: Session;
  onNotice: (message: string | null) => void;
  onLeave: () => void;
}): ReactNode {
  const game = tournamentOf(view);
  useScreenEntry('tournament-heading');
  const root = useRef<HTMLDivElement>(null);
  const seen = useRef<{ code: string; game: TourGame } | undefined>(undefined);
  const seats = useRef<Map<string, DOMRect>>(new Map());
  const dayBadge = useRef<HTMLDivElement>(null);

  // Players walk from one house to another when a day settles; news about the change is announced once.
  useLayoutEffect(() => {
    const node = root.current;
    if (!node || !game) return;
    const key = (item: Element) => (item as HTMLElement).dataset.seat ?? '';
    const nodes = node.querySelectorAll('[data-seat]');
    resettle(nodes, seats.current, key, { duration: 520 });
    seats.current = places(nodes, key);
  });
  useEffect(() => {
    if (!game) return;
    const before = seen.current?.code === view.code ? seen.current.game : undefined;
    seen.current = { code: view.code, game };
    try {
      for (const item of announcements(view, game, before)) play(item);
    } catch (error) {
      console.error('Unable to announce the tournament change', error);
    }
    // One announcement per distinct tournament state.
  }, [JSON.stringify(game), view.code]);

  const day = game?.day;
  const lastDay = useRef(day);
  useEffect(() => {
    if (lastDay.current !== day) animateClass(dayBadge.current, 'fx-pop');
    lastDay.current = day;
  }, [day]);

  if (!game) return null;
  const send = (step: Step) => {
    onNotice(session.send({ type: 'room.tournament', step }) ? null : NOT_CONNECTED);
  };
  const rematch = () => {
    onNotice(session.send({ type: 'room.rematch' }) ? null : NOT_CONNECTED);
  };
  const [label, icon] = myStatus(game, view.selfId);
  const mine = view.players.find((player) => player.id === view.selfId);
  const survivors = game.size - game.out.length - game.exile.length;
  return (
    <section id="tournament" className="screen" aria-labelledby="tournament-heading">
      <button type="button" className="muted-button" data-leave onClick={onLeave}>
        ← 방 나가기
      </button>
      <div id="tournament-root" ref={root}>
        <header className="tour-top">
          <div className="tour-day display-text" ref={dayBadge}>
            {dayLabel(game)}
          </div>
          <div className="tour-titles">
            <h1 id="tournament-heading" tabIndex={-1}>
              {tourTitle(game)}
            </h1>
            <p className="subtle">{`${view.settings.title} · 참가 ${String(game.size)}명 · 생존 ${String(survivors)}명`}</p>
          </div>
          <div className="frame tour-me">
            <Sprite frame={icon} className="tour-me-icon" />
            <b>{label}</b>
            <small>{`피스 ${String(mine?.pieces ?? 0)}개`}</small>
          </div>
        </header>
        <div className="tour-layout">
          <div className="tour-main">
            <Stage view={view} game={game} send={send} rematch={rematch} />
            <LastResult view={view} game={game} />
          </div>
          <div className="tour-side">
            <Zones view={view} game={game} />
            <Log view={view} entries={recentLog(game)} />
          </div>
        </div>
      </div>
    </section>
  );
}
