import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { AtlasSprite } from '../../results/AtlasSprite.tsx';
import { assetImage } from '../../themes/assets.ts';
import { Sheet } from '../../ui/Sheet.tsx';
import { animateClass, atlasSprite, burst, sound } from '../../ui/effects.ts';
import type { SoundName } from '../../ui/effects.ts';
import { arrive, fly, still } from '../../ui/motion.ts';
import {
  BUYERS,
  KINDS,
  RECENT_NOTES,
  bidState,
  confirmLabel,
  handHint,
  helpText,
  manitoNote,
  minus,
  nameOf,
  nextLead,
  phaseLabel,
  pinKey,
  pinWhen,
  placeName,
  product,
  roundOrder,
  roundPips,
  seatState,
  sightings,
  soldPlaces,
  trackOf,
} from './gem-model.ts';
import { GemSign } from './GemSign.tsx';
import { useStageFit } from './stage-fit.ts';
import type {
  GemAction,
  GemCard,
  GemSeat,
  GemTable,
  GemView,
  HistoryEntry,
  Pin,
  Sighting,
} from './gem-model.ts';

// Gem Black Market in the play shell (T172, GAMES-16, DESIGN-7, DESIGN-11): the market of buyer trays and a bin, the
// seats in this round's exchange order, my card and notebook beside or under them, and the settlement of a round.
// The shell draws the frame, the clock and the game information; this gives it the table and the records, with the
// legacy class names so the ported CSS applies (public/gems-view.js). Every control sends the action the legacy
// control sent.

export interface GemParts {
  table: ReactNode;
  /** The record of this round's exchanges and the cards in play: consulted, so they belong to the game information. */
  info: ReactNode;
}

/** Sends one action for the turn the table was drawn for; the server refuses it privately when it is late (PLAY-8). */
export type OnGemPlay = (turn: string, action: GemAction) => unknown;

const ATLAS = '/assets/matches/gems-atlas.webp';
const BLAST = '/assets/matches/gem-bomb-blast.webp';
const BACK = 5;
const BIN = 7;
const SCORE = 14;
const POUCH = 15;

/** How long the settlement waits before its first seat, and the most it gives one seat (all inside the review time). */
const SETTLE_START_MS = 500;
const SETTLE_STEP_MS = 650;
const SETTLE_TOTAL_MS = 7000;
const REVEAL_MS = 1000;

const SCORE_RULE =
  '득점은 내 카드 숫자 × 같은 종류 카드가 놓인 구매자 칸 수예요. 휴지통은 세지 않아요.';

const sprite = (frame: number, className?: string) => (
  <AtlasSprite url={ATLAS} frame={frame} {...(className ? { className } : {})} />
);

/** A card and its value. The compact face keeps the stone distinct at the size of a pin or crowded seat. */
function CardFace({
  card,
  className = '',
  plain = false,
  compact = false,
  flat = false,
  children,
}: {
  card: GemCard | null;
  className?: string;
  /** A decoration of something that already carries the card's name. */
  plain?: boolean;
  compact?: boolean;
  /** Also carries the flat face, which the CSS shows instead of the picture on a narrow stage. */
  flat?: boolean;
  children?: ReactNode;
}) {
  const label = card ? `${KINDS[card.kind] ?? ''} ${String(card.value)}` : '뒷면 카드';
  return (
    <span
      className={`gem-card ${compact ? 'gem-card-compact ' : ''}${className}`.trim()}
      {...(card ? { 'data-kind': card.kind, 'data-gem-label': KINDS[card.kind] } : {})}
      {...(plain ? {} : { role: 'img', 'aria-label': label })}
    >
      {compact
        ? card && <GemSign mark="stone" kind={card.kind} />
        : sprite(card ? card.kind : BACK)}
      {flat && card && <GemSign mark="stone" kind={card.kind} className="gem-card-flat" />}
      {card && <b className="gem-card-value">{minus(card.value)}</b>}
      {children}
    </span>
  );
}

/**
 * A card I saw, pinned to the slot or seat where I saw it: its gem and number over a paper saying at which exchange, or
 * that the place has exchanged since. Where I can exchange, the mark of it stands in the pin, clear of the words.
 */
function PinTag({ pin, place, swap }: { pin: Pin; place: string; swap: boolean }) {
  return (
    <span
      className="gem-pin"
      id={`gem-pin-${pinKey(pin)}`}
      {...(pin.stale ? { 'data-stale': '' } : {})}
      role="img"
      aria-label={`${place} · ${pinWhen(pin)} 본 카드: ${KINDS[pin.kind] ?? ''} ${String(pin.value)}${pin.stale ? ' · 그 뒤 교환됨' : ''}`}
    >
      <CardFace card={pin} className="gem-pin-card" plain compact>
        {swap && (
          <span className="gem-swap-mini">
            <GemSign mark="swap" />
          </span>
        )}
      </CardFace>
      <span className="gem-pin-tag">
        <b>
          {pin.stale ? (
            '교환됨'
          ) : pin.step ? (
            <>
              {`${String(pin.step)}번`}
              {/* A full table on a phone has room for the short form only. */}
              <span className="gem-pin-more">째</span>
            </>
          ) : (
            '처음'
          )}
        </b>
      </span>
    </span>
  );
}

/** The cards in play and how one scores, on a plaque over the market: a decision on the table rests on them. */
function Catalogue({ deck }: { deck: number[][] }) {
  return (
    <div className="gem-catalogue">
      <ul
        className="gem-catalogue-kinds"
        aria-label={`이번 판 카드 ${String(deck.flat().length)}장`}
      >
        {deck.map((values, kind) =>
          values.length ? (
            <li
              key={kind}
              className="gem-catalogue-kind"
              data-kind={kind}
              aria-label={`${KINDS[kind] ?? ''} ${values.join(', ')}${kind === 0 ? ', 득점하면 피스 +1' : ''}`}
            >
              <GemSign mark="stone" kind={kind} className="gem-catalogue-card" />
              <b>{values.join('·').replaceAll('-', '−')}</b>
              {kind === 0 && (
                <small className="gem-catalogue-piece">
                  <GemSign mark="piece" />
                  +1
                </small>
              )}
            </li>
          ) : null,
        )}
      </ul>
      {/* One line in pictures: my card's number times the buyer trays holding the same kind; the bin does not count. */}
      <p className="gem-catalogue-rule" role="img" aria-label={SCORE_RULE}>
        <span className="gem-catalogue-mine">
          <b>n</b>
        </span>
        <span>숫자 ×</span>
        <GemSign mark="tray" />
        <span>같은 종류 수</span>
        <span className="gem-catalogue-bin">
          <GemSign mark="bin" />
        </span>
        <span>제외</span>
      </p>
    </div>
  );
}

function History({ history }: { history: readonly HistoryEntry[] }) {
  return (
    <div className="gem-history">
      <h3 className="gem-caption">이번 라운드 교환 기록</h3>
      <ol>
        {history.map((entry, index) => (
          <li key={index}>
            <GemSign mark="swap" />
            <span>{entry.text}</span>
            <small>{entry.pass ? '2차 · 역순' : '1차 · 정순'}</small>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Deck({ deck }: { deck: number[][] }) {
  return (
    <div className="gem-deck">
      <h3 className="gem-caption">{`이번 판 카드 ${String(deck.flat().length)}장`}</h3>
      <div className="gem-deck-row">
        {deck.map((values, kind) =>
          values.length ? (
            <div key={kind} className="gem-deck-kind">
              {sprite(kind)}
              <b>{KINDS[kind]}</b>
              <small>{values.join(' · ') + (kind === 0 ? ' · 득점하면 피스 +1' : '')}</small>
            </div>
          ) : null,
        )}
      </div>
      <p className="gem-hint">{SCORE_RULE}</p>
    </div>
  );
}

export function GemGame({
  gem: game,
  selfId,
  onPlay,
  children,
}: {
  gem: GemView;
  selfId: string;
  onPlay: OnGemPlay;
  children: (parts: GemParts) => ReactNode;
}) {
  const { table } = game;
  const me = table.me;
  const [book, setBook] = useState(false);
  const root = useRef<HTMLElement>(null);
  const before = useRef<GemView | undefined>(undefined);
  const drawn = useRef('');
  const working = useRef(false);
  const settling = useRef({ run: 0, timers: [] as number[] });

  const send = (action: GemAction, cue: SoundName = 'place') => {
    if (working.current || game.phase === 'finished') return;
    working.current = true;
    sound(cue);
    void Promise.resolve(onPlay(game.turn, action)).finally(() => {
      working.current = false;
    });
  };

  // The two cards of an exchange cross the table to each other's place.
  const showTrade = ({ actor, target, position }: HistoryEntry) => {
    const slots = [...(root.current?.querySelectorAll<HTMLElement>('.gem-slot') ?? [])];
    const ends = [
      slots.find((slot) => slot.dataset.seat === actor),
      slots.find((slot) =>
        target === undefined
          ? slot.dataset.place === String(position)
          : slot.dataset.seat === target,
      ),
    ];
    const [first, second] = ends;
    if (!first || !second) return;
    const cards = ends.map((slot) => slot?.querySelector<HTMLElement>('.gem-card'));
    const boxes = cards.map((card) => card?.getBoundingClientRect());
    for (const [index, card] of cards.entries()) {
      const slot = ends[index];
      const from = boxes[1 - index];
      if (!card || !slot || !from) continue;
      const flight = arrive(card, from, { duration: 560 });
      if (!flight) continue;
      slot.classList.add('gem-crossing');
      const settle = () => {
        slot.classList.remove('gem-crossing');
      };
      flight.finished.then(settle, settle);
    }
    sound('flip');
  };

  // A peek turns the slot's card face up for a moment, with a sound and a sparkle, then settles into its pin.
  const reveal = (row: Sighting, timers: number[]) => {
    const slot = root.current?.querySelector<HTMLElement>(
      `.gem-slot[data-place="${String(row.position)}"]`,
    );
    const pinned = slot?.querySelector<HTMLElement>('.gem-pin');
    if (!slot || !pinned || still()) return;
    const face = document.createElement('span');
    face.className = 'gem-card gem-reveal';
    face.setAttribute('aria-hidden', 'true');
    face.dataset.kind = String(row.kind);
    face.dataset.gemLabel = KINDS[row.kind] ?? '';
    face.append(atlasSprite(ATLAS, row.kind));
    const value = document.createElement('b');
    value.className = 'gem-card-value';
    value.textContent = minus(row.value);
    face.append(value);
    slot.append(face);
    pinned.classList.add('gem-pin-waiting');
    animateClass(face, 'gem-flip');
    sound('reveal');
    burst(slot, 'sparkle');
    timers.push(
      window.setTimeout(() => {
        const from = face.getBoundingClientRect();
        face.remove();
        pinned.classList.remove('gem-pin-waiting');
        const small = pinned.querySelector<HTMLElement>('.gem-pin-card');
        if (!small?.isConnected) return;
        arrive(small, from, {
          scale: from.width / Math.max(1, small.getBoundingClientRect().width),
          duration: 420,
        });
        animateClass(pinned.querySelector<HTMLElement>('.gem-pin-tag'), 'fx-pop');
      }, REVEAL_MS),
    );
  };

  // The round-end settlement, seat by seat in this round's order: the buyer trays that match light, take their stamp
  // and send a score gem to the seat; the product and the result come up under the card; a trap shakes and bursts.
  // It ends well inside the review time, and nothing of it plays under reduced motion.
  const settle = (run: number, timers: number[]) => {
    const node = root.current;
    if (still() || !node) return;
    const rows = [...node.querySelectorAll<HTMLElement>('.gem-seat')].filter((item) =>
      item.querySelector('.gem-result'),
    );
    const places = [...node.querySelectorAll<HTMLElement>('.gem-market > .gem-place')];
    const step = Math.min(SETTLE_STEP_MS, SETTLE_TOTAL_MS / Math.max(1, rows.length));
    const point = (box: DOMRect, size: number) =>
      new DOMRect(
        box.left + box.width / 2 - size / 2,
        box.top + box.height / 2 - size / 2,
        size,
        size,
      );
    const gem = () => atlasSprite(ATLAS, SCORE, 'gem-flying');
    node.classList.add('gem-settling');
    for (const [index, item] of rows.entries()) {
      timers.push(
        window.setTimeout(
          () => {
            if (run !== settling.current.run || !item.isConnected) return;
            const line = item.querySelector<HTMLElement>('.gem-product');
            const card = item.querySelector<HTMLElement>('.gem-slot .gem-card');
            if (!card) return;
            const buyers = line?.dataset.buyers ? line.dataset.buyers.split(' ').map(Number) : [];
            const target = card.getBoundingClientRect();
            for (const position of buyers) {
              const place = places[position];
              const art = place?.querySelector('.gem-card');
              if (!place || !art) continue;
              place.classList.add('gem-stamped');
              animateClass(place, 'gem-lit');
              fly(gem(), point(art.getBoundingClientRect(), 30), point(target, 30), {
                duration: 520,
                arc: 46,
              });
            }
            item.classList.add('gem-settled');
            if (line?.dataset.trap !== undefined) {
              const blast = document.createElement('i');
              blast.className = 'gem-blast';
              blast.style.backgroundImage = assetImage(BLAST);
              card.parentElement?.append(blast);
              blast.addEventListener('animationend', () => {
                blast.remove();
              });
              animateClass(card, 'fx-shake');
              burst(card, 'shatter');
              sound('bad');
            } else sound(buyers.length ? 'coin' : 'tap');
            const earned = item.querySelector<HTMLElement>('.gem-earn[data-tone="good"]');
            if (earned && item.dataset.self !== undefined) burst(earned, 'coins');
          },
          SETTLE_START_MS + index * step,
        ),
      );
    }
    timers.push(
      window.setTimeout(
        () => {
          if (run !== settling.current.run) return;
          node.classList.remove('gem-settling');
          // The first-player marker lands on the next round's lead.
          animateClass(node.querySelector<HTMLElement>('[data-crowned] .gem-lead'), 'fx-pop');
          animateClass(node.querySelector<HTMLElement>('.gem-track-crown'), 'fx-pop');
        },
        SETTLE_START_MS + rows.length * step + 400,
      ),
    );
  };

  // Plays what changed since the last drawing: the exchange crossing the table, a peek turning up, the settlement.
  useLayoutEffect(() => {
    const key = JSON.stringify([game, selfId]);
    if (key === drawn.current) return;
    drawn.current = key;
    const previous = before.current;
    before.current = game;
    const node = root.current;
    // Any later drawing shows the settlement as it ends; only the change into the round end plays it.
    const state = settling.current;
    state.run += 1;
    for (const timer of state.timers.splice(0)) window.clearTimeout(timer);
    node?.classList.remove('gem-settling');
    if (!node) return;
    const timers = state.timers;
    if (!previous) {
      for (const child of node.children) child.classList.add('match-enter');
      return;
    }
    const was = previous.table;
    if (previous.phase !== game.phase || was.round !== table.round) {
      animateClass(node.querySelector<HTMLElement>('.auc-phase'), 'fx-swap');
      if (game.phase === 'round-end') {
        sound('reveal');
        for (const card of node.querySelectorAll<HTMLElement>('.gem-card')) {
          animateClass(card, 'gem-flip');
        }
        settle(state.run, timers);
      } else if (game.phase === 'trade') {
        sound('flip');
        for (const card of node.querySelectorAll<HTMLElement>('.gem-card')) {
          animateClass(card, 'fx-drop');
        }
      }
    } else if (game.phase === 'trade') {
      const last = table.history.at(-1);
      const turnChanged =
        was.turnOf !== table.turnOf || was.history.length !== table.history.length;
      if (last && table.history.length > was.history.length) showTrade(last);
      if (turnChanged) {
        animateClass(document.querySelector<HTMLElement>('.gem-history li:last-child'), 'fx-pop');
        animateClass(
          node.querySelector<HTMLElement>('.gem-track-pawn[data-state="now"]'),
          'fx-pop',
        );
        animateClass(node.querySelector<HTMLElement>('.gem-track-count'), 'fx-pop');
        if (me?.isTurn)
          animateClass(node.querySelector<HTMLElement>('.gem-card-large'), 'gem-flip');
      }
      if ((me?.notes.length ?? 0) > (was.me?.notes.length ?? 0)) {
        animateClass(node.querySelector<HTMLElement>('.gem-notes'), 'fx-glow');
      }
      for (const row of (me?.seen ?? []).slice(was.me?.seen.length ?? 0)) {
        if (row.how === 'peek') reveal(row, timers);
        else {
          animateClass(node.querySelector<HTMLElement>(`#gem-pin-${pinKey(row)}`), 'fx-pop');
        }
      }
    }
  }, [game]);

  useEffect(() => {
    const state = settling.current;
    return () => {
      state.run += 1;
      for (const timer of state.timers.splice(0)) window.clearTimeout(timer);
    };
  }, []);

  useStageFit(root, game);

  const pins = sightings(table);
  const sold = soldPlaces(game);
  const dealt = game.phase !== 'bid';
  const roundEnd = game.phase === 'round-end';
  const trading = game.phase === 'trade';
  const crown =
    roundEnd && table.round < table.limit
      ? nextLead(table)?.id
      : table.seats.find((seat) => seat.lead)?.id;
  const track = trackOf(game);

  // ---- the header: title, rounds, phase and help ----
  const head = (
    <header className="auc-head">
      <h2 className="auc-title display-text">보석 암시장</h2>
      <div className="auc-rounds">
        {roundPips(game).map((state, index) => (
          <i key={index} className="auc-pip" data-state={state === 'later' ? undefined : state} />
        ))}
      </div>
      <p className="auc-phase">{phaseLabel(game)}</p>
      <p className="auc-help">{helpText(game)}</p>
    </header>
  );

  // ---- the sealed auction for the first player ----
  const bidding = (
    <div className="gem-bid">
      {sprite(POUCH, 'gem-pouch')}
      <div className="gem-bid-body">
        <h3 className="gem-caption">1라운드 선 플레이어 · 비공개 피스 경매</h3>
        {me?.canBid ? (
          <>
            <p className="gem-hint">{`가장 많이 건 사람만 피스를 내고 선이 돼요. 내 피스 ${String(me.pieces)}개`}</p>
            <div className="gem-bid-choices">
              {Array.from({ length: me.pieces + 1 }, (_, amount) => (
                <button
                  key={amount}
                  type="button"
                  className="gem-bid-choice"
                  aria-label={`피스 ${String(amount)}개 걸기`}
                  onClick={() => {
                    send({ type: 'bid', amount }, 'coin');
                  }}
                >
                  {amount ? (
                    <>
                      <span className="gem-pile">
                        {Array.from({ length: Math.min(amount, 5) }, (_, count) => (
                          <span key={count} style={{ display: 'contents' }}>
                            <GemSign mark="piece" />
                          </span>
                        ))}
                      </span>
                      <b>{`${String(amount)}개`}</b>
                    </>
                  ) : (
                    <span className="gem-bid-zero">걸지 않기</span>
                  )}
                </button>
              ))}
            </div>
          </>
        ) : (
          <p className="gem-hint">
            {me
              ? '입찰을 봉인했어요. 다른 참가자를 기다리는 중이에요.'
              : '참가자들이 비공개로 입찰하고 있어요.'}
          </p>
        )}
      </div>
    </div>
  );

  // ---- the market: three buyer trays and the bin ----
  const swapMarket = Boolean(me?.isTurn && me.canMarket);
  const market = (
    <div
      className="gem-market"
      {...(me?.isTurn && !me.canMarket && trading ? { 'data-locked': '' } : {})}
    >
      {table.market.map((slot, position) => {
        const buyer = position < BUYERS;
        const place = placeName(position);
        const seen = trading ? pins.get(`p${String(position)}`) : undefined;
        const inside = (
          <>
            <CardFace card={slot.card} flat />
            {seen && <PinTag pin={seen} place={place} swap={swapMarket} />}
            {swapMarket && !seen && <span className="gem-swap-tag">교환</span>}
          </>
        );
        return (
          <div
            key={position}
            className={buyer ? 'gem-place' : 'gem-place gem-place-bin'}
            {...(buyer && roundEnd && sold.has(position) ? { 'data-sold': '' } : {})}
          >
            {buyer ? (
              <span className="gem-tray" aria-hidden="true" />
            ) : (
              sprite(BIN, 'gem-place-art')
            )}
            {buyer && roundEnd && sold.has(position) && (
              <GemSign mark="check" className="gem-sold" />
            )}
            {swapMarket ? (
              <button
                type="button"
                className="gem-slot"
                data-place={position}
                aria-label={`${place} 카드와 교환`}
                {...(seen ? { 'aria-describedby': `gem-pin-p${String(position)}` } : {})}
                onClick={() => {
                  send({ type: 'trade-market', position });
                }}
              >
                {inside}
              </button>
            ) : (
              <div className="gem-slot" data-place={position}>
                {inside}
              </div>
            )}
            <strong className="gem-place-name">{place}</strong>
            {!buyer && <small className="gem-hint gem-bin-note">점수 제외</small>}
            {me?.canInspect && (
              <button
                type="button"
                className="gem-peek"
                aria-label={`피스 1개로 ${place} 카드 몰래 보기`}
                onClick={() => {
                  send({ type: 'inspect', position }, 'flip');
                }}
              >
                <GemSign mark="peek" />
                보기
                <span className="gem-peek-cost">
                  <GemSign mark="piece" />1
                </span>
              </button>
            )}
          </div>
        );
      })}
    </div>
  );

  // ---- the exchange order as pawns ----
  const counter = !track.trading ? (
    <b className="display-text">교환 끝</b>
  ) : track.step >= track.total ? (
    <>
      <b className="display-text">마지막 교환</b>
      <small>{`${String(track.total)}/${String(track.total)}`}</small>
    </>
  ) : (
    <>
      <b className="display-text">{`${String(track.step)}/${String(track.total)}`}</b>
      <small>번째 교환</small>
    </>
  );
  const next = track.next;
  const lead = !trading && table.round < table.limit ? nextLead(table) : undefined;
  const after = next ? (
    <p className="gem-track-next" {...(next.id === selfId ? { 'data-self': '' } : {})}>
      <small>{track.startsSecond ? '2차 시작' : '다음'}</small>
      <b>{next.id === selfId ? '나' : next.name}</b>
    </p>
  ) : trading ? (
    <p className="gem-track-next">
      <small>끝나면</small>
      <b>정산</b>
    </p>
  ) : table.round < table.limit ? (
    <p className="gem-track-next" data-lead="">
      <GemSign mark="lead" className="gem-track-crown" />
      <small>다음 라운드 선</small>
      <b>{lead?.id === selfId ? '나' : (lead?.name ?? '')}</b>
    </p>
  ) : (
    <p className="gem-track-next">
      <small>마지막 라운드</small>
      <b>최종 결과로</b>
    </p>
  );
  const trackNode = (
    <div
      className="gem-track"
      data-pass={track.reverse ? 'reverse' : 'forward'}
      data-step={track.step}
      data-total={track.total}
      style={{ '--seats': track.order.length } as CSSProperties}
    >
      <ol
        className="gem-track-pawns"
        aria-label={`이번 라운드 교환 순서 · ${track.reverse ? '2차 역순' : '1차 정순'}`}
      >
        {track.order.flatMap((seat, index) => {
          const at = track.reverse ? track.order.length - 1 - index : index;
          const now = trading && seat.id === table.turnOf;
          const state = now ? 'now' : at < track.inPass ? 'done' : undefined;
          return [
            ...(index
              ? [
                  <li key={`arrow-${seat.id}`} className="gem-track-arrow" aria-hidden="true">
                    <GemSign mark="arrow" />
                  </li>,
                ]
              : []),
            <li
              key={seat.id}
              className="gem-track-pawn"
              data-seat={seat.id}
              {...(state ? { 'data-state': state } : {})}
              {...(seat.id === selfId ? { 'data-self': '' } : {})}
              aria-label={`${String(index + 1)}번 ${seat.name}${seat.lead ? ' · 선' : ''}${now ? ' · 교환 중' : at < track.inPass ? ' · 이번 차례 끝' : ''}`}
            >
              <GemSign mark={seat.lead ? 'lead' : 'pawn'} className="gem-track-piece" />
              <b>{String(index + 1)}</b>
              {state === 'done' && <GemSign mark="check" className="gem-track-seal" />}
            </li>,
          ];
        })}
      </ol>
      <p className="gem-track-count">{counter}</p>
      {after}
    </div>
  );

  // ---- the seats, in this round's exchange order once the cards are dealt ----
  const seatTile = (seat: GemSeat, index: number) => {
    const own = seat.id === selfId;
    // On my turn the whole tile of a seat I can exchange with is the button, so a full table on a phone still gives
    // a target the size of the tile. Its parts are spans, as a button holds.
    const swap = dealt && Boolean(me?.isTurn) && !own && !seat.left;
    const seen = trading && !(own && me?.isTurn) ? pins.get(`s${seat.id}`) : undefined;
    const shown = seat.card ?? (own ? (me?.card ?? null) : null);
    const how = seat.earn !== null ? product(table, seat) : null;
    const gain = (seat.earn ?? 0) + seat.bonus;
    const word = dealt ? seatState(table, seat) : '';
    const body = (
      <>
        <span
          className="gem-seat-head"
          {...(roundEnd && seat.id === crown && !seat.lead ? { 'data-crowned': '' } : {})}
        >
          {dealt && seat.id === crown && <GemSign mark="lead" className="gem-lead" />}
          <span className="gem-seat-text">
            <span className="gem-seat-no">{`${String(dealt ? index + 1 : seat.order)}.`}</span>
            <b>{seat.name}</b>
            <small>
              <span className="gem-stat gem-stat-points">
                <GemSign mark="score" />
                {`${minus(seat.points)}점`}
              </span>{' '}
              <span className="gem-stat gem-stat-pieces">
                <GemSign mark="piece" />
                {String(seat.pieces)}
              </span>
            </small>
          </span>
        </span>
        {!dealt ? (
          <span className="gem-seat-state">{bidState(seat)}</span>
        ) : (
          <>
            <span className="gem-slot" data-seat={seat.id}>
              <CardFace card={shown} compact />
              {seen && <PinTag pin={seen} place={own ? '내 자리' : seat.name} swap={swap} />}
              {swap && !seen && <span className="gem-swap-tag">교환</span>}
            </span>
            {/* Whose final score my points multiply never changes: a mask chip on my seat, the sentence stays in the help. */}
            {own && me?.buddy && <ManitoChip buddy={me.buddy} />}
            {word && (
              <span className="gem-seat-state" {...(seat.left ? { 'data-left': '' } : {})}>
                {word}
              </span>
            )}
            {seat.earn !== null && (
              <>
                {how && (
                  <b
                    className="gem-product display-text"
                    data-buyers={how.buyers.join(' ')}
                    {...(how.trap ? { 'data-trap': '' } : {})}
                    aria-label={
                      how.trap
                        ? `폭탄 ${String(seat.card?.value ?? '')}점`
                        : `${KINDS[seat.card?.kind ?? 0] ?? ''} ${String(seat.card?.value ?? '')} × 같은 종류 구매자 ${String(how.buyers.length)}장`
                    }
                  >
                    {how.trap
                      ? minus(seat.card?.value ?? 0)
                      : `${String(seat.card?.value ?? '')} × ${String(how.buyers.length)}`}
                  </b>
                )}
                <span className="gem-result">
                  <span
                    className="gem-earn"
                    data-tone={gain > 0 ? 'good' : gain < 0 ? 'bad' : ''}
                  >{`${gain > 0 ? '+' : ''}${minus(gain)}점`}</span>
                  {/* The piece and the bomb bonus are tokens of their own, so a narrow seat drops them under the points. */}
                  {seat.piece && (
                    <span className="gem-bonus gem-bonus-piece" role="img" aria-label="피스 +1">
                      <GemSign mark="piece" />
                      +1
                    </span>
                  )}
                  {seat.bonus > 0 && (
                    <span
                      className="gem-bonus"
                      role="img"
                      aria-label={`폭탄을 남이 가져가 +${String(seat.bonus)}`}
                      title={`폭탄을 남이 가져가 +${String(seat.bonus)}`}
                    >
                      <GemSign mark="stone" kind={4} />
                      {`+${String(seat.bonus)}`}
                    </span>
                  )}
                </span>
              </>
            )}
          </>
        )}
      </>
    );
    const marks = {
      ...(own ? { 'data-self': '' } : {}),
      ...(seat.id === table.turnOf ? { 'data-turn': '' } : {}),
      ...(seat.left ? { 'data-left': '' } : {}),
    };
    return swap ? (
      <button
        key={seat.id}
        type="button"
        className="gem-seat"
        aria-label={`${seat.name} 님 카드와 교환`}
        {...(seen ? { 'aria-describedby': `gem-pin-s${seat.id}` } : {})}
        {...marks}
        onClick={() => {
          send({ type: 'trade-seat', target: seat.id });
        }}
      >
        {body}
      </button>
    ) : (
      <div key={seat.id} className="gem-seat" {...marks}>
        {body}
      </div>
    );
  };
  const seatList = (
    <div className="gem-seats" {...(table.seats.length > 6 ? { 'data-crowd': '' } : {})}>
      {(dealt ? roundOrder(table) : table.seats).map(seatTile)}
    </div>
  );

  // ---- my card, my notebook and the confirmation ----
  const notes = me?.notes ?? [];
  const mine = me && (
    <div className="gem-mine">
      {dealt && (
        <div className="gem-hand">
          <h3 className="gem-caption">내 카드</h3>
          <CardFace card={me.card} className="gem-card-large" />
          <p className="gem-hint">{handHint(me)}</p>
        </div>
      )}
      <div className="gem-side">
        {/* During the bid there is no seat card to carry the mask chip, so the sentence stays here. */}
        {me.buddy && !dealt && (
          <div className="gem-manito">
            <GemSign mark="mask" />
            <p>{manitoNote(me.buddy)}</p>
          </div>
        )}
        {notes.length > 0 && (
          // The pins hold what I saw, so the notebook opens in the sheet; a broad stage writes its latest lines here too.
          <div className="gem-notes">
            <h3 className="gem-caption">
              <span className="gem-notes-title">
                <span className="gem-notes-icon" aria-hidden="true" />
                <b>내 수첩</b>
              </span>
              <button
                type="button"
                className="gem-notes-all"
                {...(notes.length > RECENT_NOTES ? {} : { 'data-few': '' })}
                onClick={() => {
                  setBook(true);
                }}
              >{`전체 ${String(notes.length)}줄`}</button>
            </h3>
            <ul>
              {notes.slice(-RECENT_NOTES).map((text, index) => (
                <li key={`${String(notes.length)}-${String(index)}`}>{text}</li>
              ))}
            </ul>
          </div>
        )}
        {roundEnd && !me.confirmed && (
          <button
            type="button"
            className="frame primary full gem-confirm"
            onClick={() => {
              send({ type: 'confirm' });
            }}
          >
            {confirmLabel(table)}
          </button>
        )}
      </div>
    </div>
  );

  const tableNode = (
    <section
      ref={root}
      className="gem"
      onClick={(event) => {
        // The rules line folds to two lines on a narrow screen; a tap on the heading opens it (legacy app.js).
        if (event.target instanceof Element && event.target.closest('.auc-head')) {
          event.currentTarget.classList.toggle('help-open');
        }
      }}
    >
      {head}
      {game.phase === 'finished' && table.finals && <Finals table={table} selfId={selfId} />}
      {game.phase === 'bid' && bidding}
      {/* The plaque of the cards in play stands over the market; a wide stage moves it over the exchange order. */}
      {table.market.length > 0 && table.deck && game.phase !== 'finished' && (
        <Catalogue deck={table.deck} />
      )}
      {table.market.length > 0 && market}
      {(trading || roundEnd) && trackNode}
      {seatList}
      {mine && game.phase !== 'finished' && mine}
      <Sheet open={book} onOpenChange={setBook} title="내 수첩 · 내가 직접 본 카드">
        <div className="gem-notes gem-notes-book">
          <ul>
            {notes.map((text, index) => (
              <li key={index}>{text}</li>
            ))}
          </ul>
        </div>
      </Sheet>
    </section>
  );

  const info = (
    <div className="match-info">
      {table.history.length > 0 && <History history={table.history} />}
      {table.deck && <Deck deck={table.deck} />}
    </div>
  );
  return <>{children({ table: tableNode, info })}</>;
}

/** My seat's mask chip: whose final score my points multiply. */
function ManitoChip({ buddy }: { buddy: string }) {
  const note = manitoNote(buddy);
  return (
    <span
      className="gem-mask-chip"
      role="img"
      aria-label={`내 승점은 ${buddy} 님의 최종 승점에 곱해져요`}
      title={note}
    >
      <GemSign mark="mask" />
      <b>{`× ${buddy}`}</b>
    </span>
  );
}

/** The final standing: rank, name and the points times the points of the seat whose score they multiply. */
function Finals({ table, selfId }: { table: GemTable; selfId: string }) {
  return (
    <ol className="gem-final">
      {(table.finals ?? []).map((row, index) => (
        <li
          key={row.id}
          className="gem-final-row"
          {...(row.id === selfId ? { 'data-self': '' } : {})}
        >
          <span className="gem-final-rank display-text">{`${String(index + 1)}위`}</span>
          <div className="gem-final-text">
            <b className="display-text">{nameOf(table, row.id)}</b>
            <small>
              {row.left ? (
                '자리 비움'
              ) : (
                <>
                  <GemSign mark="score" />
                  {`${String(row.points)}점 × `}
                  <GemSign mark="mask" />
                  {`${nameOf(table, row.source)} ${String(row.sourcePoints)}점`}
                </>
              )}
            </small>
          </div>
          <strong className="gem-final-total">{row.left ? '—' : `${String(row.total)}점`}</strong>
        </li>
      ))}
    </ol>
  );
}
