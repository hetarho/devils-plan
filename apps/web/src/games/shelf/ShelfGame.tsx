import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { AtlasSprite } from '../../results/AtlasSprite.tsx';
import { banner, burst, flash, sound } from '../../ui/effects.ts';
import { arrive, carry, drop, fly, still } from '../../ui/motion.ts';
import type { Box, Carry } from '../../ui/motion.ts';
import {
  ATLAS,
  CARD,
  CHIP,
  LIMIT,
  ROCK,
  RULES,
  SHADES,
  canLock,
  canPass,
  canPlace,
  logLines,
  newPlacement,
  rackOf,
  redealt,
  seatById,
  slots,
  trayKind,
  turnKey,
  turnParts,
} from './shelf-model.ts';
import type {
  BetPieces,
  HeavyAction,
  HeavyPlaced,
  HeavyView,
  RackModel,
  SlotModel,
} from './shelf-model.ts';

// Heavy 13 in the play shell (T168, GAMES-15, DESIGN-7): three shared stands kept at one size and place, the seat
// slots under them and my move in the tray. The shell draws the frame, the clock and the game information; this gives
// it the table and the rules, with the legacy class names so the ported CSS applies (public/heavy-view.js). Every
// control sends the action the legacy control sent; reduced motion removes the motion and keeps every fact.

export interface ShelfParts {
  table: ReactNode;
  /** The placing record and the rules: consulted, so they belong to the game information. */
  info: ReactNode;
}

/** Sends one action for the turn the table was drawn for; the server refuses it privately when it is late (PLAY-8). */
export type OnShelfPlay = (turn: string, action: HeavyAction) => unknown;

/** How long the "+N" stamp stays over a stand that reached the limit. */
const STAMP_MS = 1650;

/** Runs keyframes on a node; nothing moves for viewers who asked for less motion. */
function wave(
  node: Element | null | undefined,
  frames: Keyframe[],
  options: KeyframeAnimationOptions,
) {
  if (!node || still()) return;
  node.animate(frames, options);
}

function Pieces({ bet, label }: { bet: BetPieces; label: string | undefined }) {
  return (
    <>
      {bet.rock !== undefined && (
        <span
          className="heavy-rock"
          style={{ '--w': bet.rock } as CSSProperties}
          aria-hidden="true"
        >
          {String(bet.rock)}
        </span>
      )}
      {bet.card && <AtlasSprite url={ATLAS} frame={CARD} className="heavy-card" />}
      {bet.chip !== undefined && (
        <span
          className={`heavy-chip heavy-tint-${String(bet.chip)}`}
          {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
        />
      )}
    </>
  );
}

function Slot({ slot }: { slot: SlotModel }) {
  const { seat, bet } = slot;
  const classes = ['heavy-slot'];
  if (slot.mine) classes.push('is-me');
  if (seat.departed) classes.push('is-gone');
  const passed = slot.chipLabel !== undefined && seat.passed;
  const betClasses = ['heavy-bet'];
  if (slot.done) betClasses.push('is-done');
  const empty = !seat.departed && bet.rock === undefined && !bet.card && bet.chip === undefined;
  if (empty || slot.rank) betClasses.push('is-empty');
  return (
    <li
      className={classes.join(' ')}
      data-seat={seat.id}
      style={slot.rank ? undefined : { order: slot.order }}
      {...(slot.current ? { 'aria-current': 'step' as const } : {})}
    >
      <span className={betClasses.join(' ')}>
        {slot.rank ? (
          <span className="heavy-mark display-text">{slot.rank}</span>
        ) : seat.departed ? null : (
          <>
            <Pieces bet={bet} label={slot.chipLabel} />
            {passed && <span className="heavy-pass">패스</span>}
          </>
        )}
      </span>{' '}
      <strong>
        <small>{`${String(slot.number)}번`}</small> <span className="heavy-name">{seat.name}</span>
        {slot.mine ? (
          <small> (나)</small>
        ) : seat.bot ? (
          <>
            {' '}
            <small className="heavy-bot">봇</small>
          </>
        ) : null}
      </strong>{' '}
      <span className="heavy-penalty">
        벌점 <b className="display-text">{String(seat.penalty)}</b>
      </span>
      {slot.first && (
        <span className="heavy-first" role="img" aria-label="선">
          선
        </span>
      )}
      {slot.pieces !== undefined && (
        <>
          {' '}
          <span className="heavy-note">{`피스 +${String(slot.pieces)}`}</span>
        </>
      )}
      {seat.departed && (
        <>
          {' '}
          <span className="heavy-note">나감</span>
        </>
      )}
      {!seat.departed && slot.note !== undefined && (
        <>
          {' '}
          <span className="heavy-note">{slot.note}</span>
        </>
      )}
      {!seat.departed && slot.hint !== undefined && (
        <>
          {' '}
          <span className="heavy-hint">{slot.hint}</span>
        </>
      )}
    </li>
  );
}

function Rack({
  rack,
  enabled,
  stamp,
  onPress,
  onStamp,
}: {
  rack: RackModel;
  enabled: boolean;
  stamp: string | undefined;
  onPress: (plate: HTMLButtonElement) => void;
  onStamp: (node: HTMLSpanElement | null) => void;
}) {
  return (
    <button
      type="button"
      className={`heavy-rack heavy-tint-${String(rack.index)}${rack.near ? ' is-near' : ''}`}
      data-stack={rack.index}
      disabled={!enabled}
      aria-label={rack.label}
      onClick={(event) => {
        onPress(event.currentTarget);
      }}
    >
      <span className="heavy-block-stack">
        {rack.top.map((weight, order) => (
          <span
            // The newest rock lies on top of its pile; each lies over the ones beneath it, so a number is never covered.
            key={`${String(order)}/${String(rack.top.length)}`}
            className="heavy-rock"
            data-weight={weight}
            style={{ '--w': weight, zIndex: rack.top.length - order } as CSSProperties}
          >
            <AtlasSprite url={ATLAS} frame={ROCK + weight} />
            {String(weight)}
          </span>
        ))}
        {rack.more > 0 && <span className="heavy-more">{`+${String(rack.more)}`}</span>}
      </span>
      <span className="heavy-base">
        <span className="heavy-plinth">
          <span className="heavy-total display-text">
            <b>{String(rack.sum)}</b>
            <small>{`/${String(LIMIT)}`}</small>
          </span>
        </span>
        {rack.near && (
          <span className="heavy-warn" aria-hidden="true">
            !
          </span>
        )}
      </span>
      <span className="heavy-weight">
        <span>{rack.shade}</span> <span className="heavy-noun">바위 </span>
        <span>{`${String(rack.count)}개`}</span>
      </span>
      {stamp !== undefined && (
        <span ref={onStamp} className="heavy-stamp display-text" aria-hidden="true">
          {stamp}
        </span>
      )}
    </button>
  );
}

/** A rock flying off a collapsed stand: its animation and the copy that flies (a cancelled flight never removes it). */
interface Flying {
  cancel: () => void;
  ghost: Element | null;
}

interface Fallen {
  node: Node;
  box: Box;
}

export function ShelfGame({
  heavy,
  selfId,
  onPlay,
  children,
}: {
  heavy: HeavyView;
  selfId: string;
  onPlay: OnShelfPlay;
  children: (parts: ShelfParts) => ReactNode;
}) {
  const [weight, setWeight] = useState<number | undefined>(undefined);
  const [tint, setTint] = useState<number | undefined>(undefined);
  const [sending, setSending] = useState(false);
  const [stamp, setStamp] = useState<{ stack: number; text: string; key: number } | undefined>(
    undefined,
  );
  // A new turn drops the rock and chip being picked.
  const [turn, setTurn] = useState(heavy.turn);
  if (turn !== heavy.turn) {
    setTurn(heavy.turn);
    setWeight(undefined);
    setTint(undefined);
  }

  const racks = useRef<HTMLDivElement>(null);
  const seats = useRef<HTMLOListElement>(null);
  const tray = useRef<HTMLDivElement>(null);
  const before = useRef<HeavyView | undefined>(undefined);
  const busy = useRef(false);
  // Where my rock was when I let it go, so it reaches the pile from there.
  const letGo = useRef<DOMRect | undefined>(undefined);
  // The rocks each stand drew last, kept so a collapse throws them from where they lay.
  const piles = useRef<Fallen[][]>([]);
  const flights = useRef(new Set<Flying>());
  const timers = useRef<number[]>([]);
  const dragging = useRef<number | undefined>(undefined);
  const hold = useRef<Carry | undefined>(undefined);
  const stampKey = useRef(0);

  const mine = seatById(heavy, selfId);
  const kind = trayKind(heavy, selfId);

  const land = useCallback(() => {
    for (const flight of flights.current) {
      flight.cancel();
      flight.ghost?.remove();
    }
    flights.current.clear();
  }, []);

  // The "+N" is stamped in, held, and faded out over the stand.
  const onStamp = useCallback((node: HTMLSpanElement | null) => {
    if (!node) return;
    wave(
      node,
      [
        { scale: 2.6, opacity: 0, rotate: '-20deg' },
        { scale: 0.9, opacity: 1, rotate: '-9deg', offset: 0.6 },
        { scale: 1, opacity: 1, rotate: '-9deg' },
      ],
      { duration: 320, delay: 60, easing: 'cubic-bezier(.3, .7, .4, 1)', fill: 'backwards' },
    );
    wave(node, [{ opacity: 1 }, { opacity: 0, scale: 1.15 }], {
      duration: 300,
      delay: 1350,
      fill: 'forwards',
    });
  }, []);

  useEffect(() => {
    const waiting = timers.current;
    const going = flights.current;
    return () => {
      for (const timer of waiting) window.clearTimeout(timer);
      for (const flight of going) {
        flight.cancel();
        flight.ghost?.remove();
      }
      going.clear();
    };
  }, []);

  // What the arrival of a new view plays: chips laid on the cards at the reveal, cards turned into rocks when
  // placing begins, a rock falling onto its pile, a stand that reached the limit throwing its rocks to the seat that
  // pays, the new set dealt, and the final ranking coming in. Nothing moves for viewers who asked for less motion.
  useLayoutEffect(() => {
    const previous = before.current;
    before.current = heavy;
    const root = racks.current;
    const snapshot = () => {
      piles.current = [...(root?.children ?? [])].map((plate) =>
        [...plate.querySelectorAll('.heavy-block-stack .heavy-rock')]
          .map((node) => ({ node: node.cloneNode(true), box: node.getBoundingClientRect() }))
          // A stand too short for its pile draws none, and nothing then flies from it.
          .filter(({ box }) => box.width > 0),
      );
    };
    if (!previous) {
      snapshot();
      return;
    }
    const pile = piles.current;
    if (previous.turn !== heavy.turn) land();
    const board = seats.current;
    const rows = [...(board?.children ?? [])] as HTMLElement[];
    const fresh = redealt(previous, heavy);
    if (fresh) {
      banner({
        title: '2세트',
        detail: '바위와 칩을 새로 받았어요 · 받침대는 그대로',
        sound: 'reveal',
        hold: 1250,
      });
      for (const [order, piece] of [
        ...(tray.current?.querySelectorAll('.heavy-pieces > *') ?? []),
      ].entries()) {
        wave(
          piece,
          [{ scale: 0.5, opacity: 0 }, { scale: 1.1, opacity: 1, offset: 0.6 }, { scale: 1 }],
          { duration: 380, delay: 120 + order * 50, fill: 'backwards' },
        );
      }
    }
    // The chips are laid on the cards when the reveal begins, and the cards turn over into rocks when placing begins.
    if (previous.phase !== heavy.phase && heavy.phase === 'reveal') {
      for (const [order, chip] of [
        ...(board?.querySelectorAll('.heavy-bet .heavy-chip') ?? []),
      ].entries()) {
        drop(chip, { height: 16, delay: order * 70 });
      }
    }
    if (previous.phase === 'reveal' && heavy.phase === 'place' && !still()) {
      for (const [order, rock] of [
        ...(board?.querySelectorAll('.heavy-bet .heavy-rock') ?? []),
      ].entries()) {
        (rock as HTMLElement).style.animationDelay = `${String(order * 60)}ms`;
        rock.classList.add('heavy-flip');
      }
    }
    // A seat that has just locked puts its card down.
    for (const row of rows) {
      const was = previous.seats.find((seat) => seat.id === row.dataset.seat);
      const now = heavy.seats.find((seat) => seat.id === row.dataset.seat);
      if (heavy.phase === 'select' && was && !was.locked && now?.locked) {
        const piece = row.querySelector('.heavy-bet > *');
        if (piece) drop(piece, { height: 18 });
      }
    }
    // The final ranking comes in from the top, one slot after another.
    if (heavy.phase === 'finished' && previous.phase !== 'finished') {
      for (const [order, row] of rows.entries()) {
        wave(
          row,
          [
            { opacity: 0, translate: '0 -10px' },
            { opacity: 1, translate: '0 0' },
          ],
          {
            duration: 320,
            delay: order * 80,
            fill: 'backwards',
          },
        );
      }
    }
    if (previous.turn !== heavy.turn) showPlacement(previous, pile);
    snapshot();

    function showPlacement(prior: HeavyView, fallen: Fallen[][]) {
      const event = newPlacement(prior, heavy);
      const from = letGo.current;
      letGo.current = undefined;
      if (!event) return;
      const plate = root?.children[event.stack] as HTMLElement | undefined;
      const rock = plate?.querySelector('.heavy-rock');
      if (!plate || !rock) return;
      const slid = event.id === selfId && arrive(rock, from, { duration: 260, scale: 1.15 });
      if (!slid) drop(rock, { height: 46 });
      if (event.penalty) collapse(event, plate, fallen[event.stack] ?? []);
      sound(event.penalty ? 'bad' : 'place');
    }

    // The rocks that were on the stand tumble off and fly to the penalised seat, "+N" is stamped over the stand and
    // the seat's penalty number pops when they arrive.
    function collapse(event: HeavyPlaced, plate: HTMLElement, fallen: Fallen[]) {
      wave(
        plate,
        [
          { translate: '0 0' },
          { translate: '-5px 0' },
          { translate: '5px 0' },
          { translate: '0 0' },
        ],
        {
          duration: 360,
        },
      );
      const stackNode = plate.querySelector('.heavy-block-stack');
      if (stackNode) burst(stackNode, 'tap');
      if (event.id === selfId) flash('red');
      const slot = rows.find((row) => row.dataset.seat === event.id);
      const score = slot?.querySelector('.heavy-penalty b');
      const goal = (score ?? slot)?.getBoundingClientRect();
      if (goal) {
        for (const [order, { node, box }] of fallen.entries()) {
          const delay = 120 + order * 40;
          const flight = fly(node as Element, box, goal, {
            duration: 520,
            delay,
            arc: 80,
            lift: 1.1,
            fade: true,
          });
          if (!flight) continue;
          const last = document.body.lastElementChild;
          const ghost = last?.classList.contains('motion-ghost') ? last : null;
          const flying: Flying = {
            cancel: () => {
              flight.cancel();
            },
            ghost,
          };
          flights.current.add(flying);
          const settle = () => {
            flights.current.delete(flying);
          };
          flight.then(settle, settle);
          const tilt = order % 2 ? 1 : -1;
          if (ghost) {
            wave(
              ghost,
              [
                { rotate: '0deg' },
                { rotate: `${String(tilt * 18)}deg`, offset: delay / (delay + 520) },
                { rotate: `${String(tilt * 240)}deg` },
              ],
              { duration: delay + 520, easing: 'ease-in' },
            );
          }
        }
      }
      stampKey.current += 1;
      const key = stampKey.current;
      setStamp({ stack: event.stack, text: `+${String(event.penalty)}`, key });
      timers.current.push(
        window.setTimeout(() => {
          setStamp((current) => (current?.key === key ? undefined : current));
        }, STAMP_MS),
      );
      if (score) {
        wave(score, [{ scale: 1 }, { scale: 1.9, color: '#ffb39a', offset: 0.35 }, { scale: 1 }], {
          duration: 480,
          delay: 600,
          easing: 'ease-out',
        });
      }
    }
  }, [heavy, land, selfId]);

  const send = (action: HeavyAction): Promise<unknown> => {
    if (busy.current) return Promise.resolve();
    busy.current = true;
    setSending(true);
    return Promise.resolve(onPlay(turnKey(heavy), action)).finally(() => {
      busy.current = false;
      setSending(false);
    });
  };

  const place = (plate: Element) => {
    letGo.current = tray.current?.querySelector('.heavy-lift')?.getBoundingClientRect();
    return send({ action: 'place', stack: Number((plate as HTMLElement).dataset.stack) });
  };

  const rackModels = heavy.stacks.map((stack, index) => rackOf(stack, index));
  const slotModels = slots(heavy, selfId);
  const lines = logLines(heavy);
  const line = turnParts(heavy, selfId);

  const lift = (
    <button
      type="button"
      className="heavy-rock heavy-lift"
      style={{ '--w': mine?.choice?.weight ?? 0 } as CSSProperties}
      aria-label={`무게 ${String(mine?.choice?.weight ?? 0)} 바위 들기`}
      onPointerDown={(event) => {
        if (event.button !== 0 || busy.current) return;
        dragging.current = event.pointerId;
        hold.current = carry(event.currentTarget, event);
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        if (event.pointerId === dragging.current) hold.current?.move(event);
      }}
      onPointerUp={(event) => {
        if (event.pointerId !== dragging.current) return;
        dragging.current = undefined;
        const rock = event.currentTarget;
        const rack = document
          .elementFromPoint(event.clientX, event.clientY)
          ?.closest('[data-stack]');
        if (!rack || (rack as HTMLButtonElement).disabled) {
          hold.current?.release();
          return;
        }
        // The rock waits where it was let go until the table shows it on the pile.
        void place(rack).finally(() => {
          if (rock.isConnected) hold.current?.release();
        });
      }}
      onPointerCancel={() => {
        dragging.current = undefined;
        hold.current?.release();
      }}
    >
      <AtlasSprite url={ATLAS} frame={ROCK + (mine?.choice?.weight ?? 0)} />
      {String(mine?.choice?.weight ?? 0)}
    </button>
  );

  const trayNode = (
    <div ref={tray} className="heavy-tray">
      {kind === 'finished' && (
        <>
          <h3>경기 종료</h3>
          <p>벌점이 적은 순서예요. 1위는 피스 4개를 받고, 공동 1위면 똑같이 나눠요.</p>
        </>
      )}
      {kind === 'spectator' && <p>관전 중이에요.</p>}
      {kind === 'waiting' && (
        <>
          <h3>바위와 받침대 칩 고르기</h3>
          <p>다른 참가자가 칩을 고르고 있어요.</p>
        </>
      )}
      {kind === 'choose' && (
        <>
          <h3>바위와 받침대 칩 고르기</h3>
          <div className="heavy-pieces">
            {(heavy.inventory?.cards ?? []).map((card) => (
              <button
                key={card}
                type="button"
                className="heavy-rock"
                style={{ '--w': card } as CSSProperties}
                data-weight={card}
                aria-label={`무게 ${String(card)} 바위`}
                aria-pressed={weight === card}
                onClick={() => {
                  setWeight(card);
                }}
              >
                {String(card)}
              </button>
            ))}
          </div>
          <div className="heavy-pieces">
            {(heavy.inventory?.chips ?? []).map((count, color) => (
              <button
                // The chips are listed by colour; the count is text over the picture.
                key={SHADES[color] ?? color}
                type="button"
                className={`heavy-chip heavy-tint-${String(color)}`}
                data-tint={color}
                aria-label={`${SHADES[color] ?? ''} 칩 ${String(count)}개`}
                aria-pressed={tint === color}
                disabled={count === 0}
                onClick={() => {
                  setTint(color);
                }}
              >
                <AtlasSprite url={ATLAS} frame={CHIP + color} />
                {`×${String(count)}`}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="frame primary"
            disabled={!canLock(weight, tint) || sending}
            onClick={() => {
              if (weight !== undefined && tint !== undefined) {
                void send({ action: 'select', weight, tint });
              }
            }}
          >
            칩과 바위 뒤집어 놓기
          </button>
        </>
      )}
      {kind === 'reveal' && (
        <>
          <h3>색 칩 공개</h3>
          <p>모두가 낸 색 칩을 먼저 보여 드려요. 곧 바위 카드를 뒤집고 놓는 순서를 정해요.</p>
        </>
      )}
      {kind === 'forced' && <p>더 고를 것이 없어서 내 바위를 바로 받침대에 올려요.</p>}
      {kind === 'place' && (
        <>
          <h3>받침대에 바위 올리기</h3>
          <p>
            바위를 판으로 끌거나 표시된 받침대를 누르세요. 합이 13 이상이면 앞서 쌓인 바위 수만큼
            벌점이 붙어요.
          </p>
          {lift}
          <button
            type="button"
            className="frame secondary"
            disabled={!canPass(heavy, selfId) || sending}
            onClick={() => {
              void send({ action: 'pass' });
            }}
          >
            한 번 패스
          </button>
        </>
      )}
      {kind === 'idle' && <p>놓인 바위는 다음 차례에도 쌓여 있어요.</p>}
    </div>
  );

  const tableNode = (
    <div className="heavy-table">
      <p className="gomoku-message" role="status">
        {line.round !== undefined && (
          <>
            <span className="heavy-round">{line.round}</span>
            <span className="heavy-state"> · </span>
          </>
        )}
        {line.name !== undefined && <span className="heavy-actor">{line.name}</span>}
        <span className="heavy-state">{line.state}</span>
      </p>
      <div ref={racks} className="heavy-racks">
        {rackModels.map((rack) => (
          <Rack
            key={rack.index}
            rack={rack}
            enabled={canPlace(heavy, selfId, rack.index)}
            stamp={stamp?.stack === rack.index ? stamp.text : undefined}
            onPress={(plate) => {
              void place(plate);
            }}
            onStamp={onStamp}
          />
        ))}
      </div>
      <ol ref={seats} className="heavy-seats" aria-label="참가자와 배치 순서">
        {slotModels.map((slot) => (
          <Slot key={slot.seat.id} slot={slot} />
        ))}
      </ol>
      {trayNode}
    </div>
  );

  const info = (
    <div className="match-info">
      <ol className="heavy-log" aria-label="이번 라운드 배치 기록" aria-live="polite">
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ol>
      <details className="heavy-rules">
        <summary>진행 규칙</summary>
        {RULES.map((rule) => (
          <p key={rule}>{rule}</p>
        ))}
      </details>
    </div>
  );
  return <>{children({ table: tableNode, info })}</>;
}
