import { assetImage } from '../../themes/assets.ts';
import { useLayoutEffect, useRef } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { AtlasSprite } from '../../results/AtlasSprite.tsx';
import { animateClass, burst, sound } from '../../ui/effects.ts';
import type { SoundName } from '../../ui/effects.ts';
import { places, resettle } from '../../ui/motion.ts';
import { useStageFit } from '../gem-exchange/stage-fit.ts';
import {
  PHASE,
  SHAPES,
  bidRule,
  helpText,
  litMask,
  placeWords,
  priceWords,
  recordCoin,
  roundState,
  seatDone,
  seatState,
  stackOf,
  standing,
  sumCoins,
  trayHint,
} from './auction-model.ts';
import type {
  AuctionAction,
  AuctionMe,
  AuctionSeat,
  AuctionTable,
  AuctionView,
  Lot,
} from './auction-model.ts';

// Auction Bingo in the play shell (T173, GAMES-16, DESIGN-7, DESIGN-11): the three lot boxes with their tags and posted
// prices, the one bingo card all seats share, my purse and bid tray, the seats, and the final boards. The shell draws
// the frame, the clock and the game information; this gives it the table and the posted record, with the legacy class
// names so the ported CSS applies (public/auction-view.js). Every control sends the action the legacy control sent.

export interface AuctionParts {
  table: ReactNode;
  /** The posted prices of every round: consulted, so they belong to the game information. */
  info: ReactNode;
}

/** Sends one action for the turn the table was drawn for; the server refuses it privately when it is late (PLAY-8). */
export type OnAuctionPlay = (turn: string, action: AuctionAction) => unknown;

const ATLAS = '/assets/matches/auction-atlas.webp';
const TOKEN = [0, 1, 2];
const SHAPE_MARK = ['○', '△', '☆'];
const BOX = [3, 4, 5];
const SLOT = [6, 7, 8];
const COIN: Record<number, number> = { 1: 9, 2: 10, 3: 11, 5: 12, 10: 13 };
const TICKET = 14;
const SEAL = 15;
// The second sheet: what I make my move with and the seats around the table.
const TABLE_ATLAS = '/assets/matches/auction-table-atlas.webp';
const TRAY = 0;
const PURSE = 1;
const PLAQUE = 2;
const FLAG = 3;
const PLATE = 4;
const PLATE_LIT = 5;
const ROUND = 6;
const ROUND_LIT = 7;
const ROUND_DONE = 8;
const PRICE_TAG = 9;
// Where a stretched picture's object sits in its cell (left, top, width, height as parts of the cell).
const BOUNDS: Record<number, readonly [number, number, number, number]> = {
  [TRAY]: [0.066, 0.352, 0.869, 0.305],
  [PLAQUE]: [0.064, 0.361, 0.873, 0.285],
  [PLATE]: [0.074, 0.359, 0.857, 0.291],
  [PLATE_LIT]: [0.068, 0.346, 0.865, 0.313],
  [PRICE_TAG]: [0.064, 0.318, 0.873, 0.371],
};

const sprite = (frame: number, className?: string) => (
  <AtlasSprite
    url={ATLAS}
    frame={frame}
    fallback={frame <= (SLOT.at(-1) ?? 0) ? SHAPE_MARK[frame % SHAPES.length] : undefined}
    {...(className ? { className } : {})}
  />
);
const prop = (frame: number, className?: string) => (
  <AtlasSprite url={TABLE_ATLAS} frame={frame} {...(className ? { className } : {})} />
);
const coinFace = (value: number) => (
  <AtlasSprite url={ATLAS} frame={COIN[value] ?? 9} fallback={String(value)} />
);

/** Lays one object of the second sheet over a whole element, its edges on the element's edges. */
function wear(frame: number): CSSProperties {
  const [left, top, width, height] = BOUNDS[frame] ?? [0, 0, 1, 1];
  return {
    backgroundImage: assetImage(TABLE_ATLAS),
    backgroundSize: `${String(400 / width)}% ${String(400 / height)}%`,
    backgroundPosition: `${String((100 * ((frame % 4) + left)) / (4 - width))}% ${String((100 * (Math.floor(frame / 4) + top)) / (4 - height))}%`,
    backgroundRepeat: 'no-repeat',
  };
}

function CoinStack({ amount }: { amount: number }) {
  return (
    <span className="auc-stack">
      {stackOf(amount).map((value, index) => (
        <span key={index} style={{ display: 'contents' }}>
          {sprite(COIN[value] ?? 9)}
        </span>
      ))}
    </span>
  );
}

/** The card of nine squares: filled squares carry their token, and the squares of a finished line are marked. */
function Bingo({ card, mask, small = false }: { card: number[]; mask: number; small?: boolean }) {
  const lit = litMask(mask);
  return (
    <div className={small ? 'auc-bingo auc-bingo-small' : 'auc-bingo'}>
      {card.map((shape, index) => {
        const filled = Boolean(mask & (1 << index));
        return (
          <div
            key={index}
            className="auc-slot"
            {...(lit & (1 << index) ? { 'data-line': '' } : {})}
            role="img"
            aria-label={`${SHAPES[shape] ?? ''}${filled ? ' 채움' : ' 빈칸'}`}
            style={{ animationDelay: `${String(index * 45)}ms` }}
          >
            {sprite(SLOT[shape] ?? 6)}
            {filled && sprite(TOKEN[shape] ?? 0, 'auc-token')}
          </div>
        );
      })}
    </div>
  );
}

/** What a lot's price says: a coin stack and the amount, or a seal for a secret price. */
function Price({ lot, last = false }: { lot: Lot; last?: boolean }) {
  const { words, secret, coin } = priceWords(lot, last);
  return (
    <>
      {secret && sprite(SEAL)}
      {coin !== null && <CoinStack amount={coin} />}
      <span>{words}</span>
    </>
  );
}

/** The posted prices of every round, one row a round: my bid on a line across the shapes, then one cell a shape. */
function Record({ table }: { table: AuctionTable }) {
  return (
    <div className="auc-record">
      <h3 className="auc-caption">경매 공시</h3>
      <div className="auc-record-grid">
        {SHAPES.map((name, shape) => (
          <span key={name} className="auc-record-head">
            {sprite(TOKEN[shape] ?? 0)}
            {name}
          </span>
        ))}
        {table.record.flatMap((entry, index) => [
          <span key={`round-${String(index)}`} className="auc-record-round">
            <b>{`${String(index + 1)}라운드`}</b>
            {entry.mine && (
              <small>
                내 입찰 {sprite(TOKEN[entry.mine.shape] ?? 0)}
                {`${String(entry.mine.bid)}원`}
              </small>
            )}
          </span>,
          ...entry.lots.map((lot, shape) => (
            <span
              key={`lot-${String(index)}-${String(shape)}`}
              className="auc-record-cell"
              {...(lot.secret ? { 'data-secret': '' } : {})}
            >
              {!lot.count ? (
                <small>—</small>
              ) : (
                <>
                  <b>
                    {lot.secret ? (
                      <>{sprite(SEAL)}비공개</>
                    ) : lot.cost === null ? (
                      '입찰 없음'
                    ) : (
                      <>
                        {sprite(COIN[recordCoin(lot.cost)] ?? 9)}
                        {`${String(lot.cost)}원`}
                      </>
                    )}
                  </b>
                  {/* Each name is its own piece with its comma: the list breaks only between names, and a name
                      wider than its cell is cut there. */}
                  <small>
                    {`${String(lot.count)}개 · `}
                    {lot.names.map((name, at) => (
                      <span key={at}>
                        {at ? ' ' : ''}
                        <span className="auc-record-entry">
                          <span className="auc-record-name">{name}</span>
                          {at < lot.names.length - 1 ? ',' : ''}
                        </span>
                      </span>
                    ))}
                  </small>
                </>
              )}
            </span>
          )),
        ])}
      </div>
    </div>
  );
}

/** The final boards, best place first: the card with what the seat filled, then its haul and its coins. */
function Finals({ table, selfId }: { table: AuctionTable; selfId: string }) {
  return (
    <ol className="auc-final">
      {standing(table).map((seat) => (
        <li
          key={seat.id}
          className="auc-final-row"
          {...(seat.id === selfId ? { 'data-self': '' } : {})}
        >
          <Bingo card={table.card} mask={seat.final.mask} small />
          <div className="auc-final-text">
            <b className="display-text">{`${placeWords(seat)} · ${seat.name}`}</b>
            <small>
              {SHAPES.map((name, shape) => (
                <span key={name} style={{ display: 'contents' }}>
                  {sprite(TOKEN[shape] ?? 0)}
                  {`${String(seat.final.stock[shape] ?? 0)} `}
                </span>
              ))}
              {`· ${String(seat.final.lines)}줄 빙고 · ${String(seat.final.cells)}칸 · 남은 동전 ${String(seat.final.coins)}원`}
            </small>
          </div>
        </li>
      ))}
    </ol>
  );
}

export function AuctionGame({
  auction: game,
  selfId,
  onPlay,
  children,
}: {
  auction: AuctionView;
  selfId: string;
  onPlay: OnAuctionPlay;
  children: (parts: AuctionParts) => ReactNode;
}) {
  const { table } = game;
  const me = table.me;
  const root = useRef<HTMLElement>(null);
  const before = useRef<AuctionView | undefined>(undefined);
  const drawn = useRef('');
  const working = useRef(false);
  const coinBoxes = useRef<Map<string, DOMRect>>(new Map());

  const send = (action: AuctionAction, cue?: SoundName) => {
    if (working.current || game.phase === 'finished') return;
    working.current = true;
    if (cue) sound(cue);
    void Promise.resolve(onPlay(game.turn, action)).finally(() => {
      working.current = false;
    });
  };

  // Plays what changed since the last drawing: coins sliding between the purse and the bid box, the lots opening.
  // The slots and the lot tokens rise in on the first draw and when the phase changes, not on every coin tap.
  useLayoutEffect(() => {
    const node = root.current;
    if (!node) return;
    const key = JSON.stringify([game, selfId]);
    if (key === drawn.current) return;
    drawn.current = key;
    const previous = before.current;
    before.current = game;
    node.classList.toggle('auc-arrive', previous?.phase !== game.phase);
    const coinKey = (coin: Element) => (coin as HTMLElement).dataset.coin ?? '';
    const was = coinBoxes.current;
    const coins = [...node.querySelectorAll<HTMLElement>('[data-coin]')];
    resettle(coins, was, coinKey, { duration: 280 });
    for (const coin of coins) coin.classList.toggle('auc-fresh', !was.has(coinKey(coin)));
    coinBoxes.current = places(coins, coinKey);

    if (!previous) {
      for (const child of node.children) child.classList.add('match-enter');
      return;
    }
    if (previous.phase === game.phase) return;
    animateClass(node.querySelector<HTMLElement>('.auc-phase'), 'fx-swap');
    if (game.phase === 'auction') {
      sound('flip');
      for (const box of node.querySelectorAll<HTMLElement>('.auc-box')) animateClass(box, 'fx-pop');
    } else if (game.phase === 'announce') {
      sound('reveal');
      for (const price of node.querySelectorAll<HTMLElement>('.auc-price')) {
        animateClass(price, 'fx-drop');
        burst(price, 'sparkle');
      }
    } else if (game.phase === 'tag') sound('turn');
  }, [game, selfId]);

  useStageFit(root, game);

  // ---- the header: title, rounds, phase and help ----
  const head = (
    <header className="auc-head">
      <h2 className="auc-title display-text">경매 빙고</h2>
      <div
        className="auc-rounds"
        aria-label={`${String(table.round)} / ${String(table.limit)} 라운드`}
      >
        <span className="auc-track">
          {Array.from({ length: table.limit }, (_, index) => {
            const state = roundState(game, index + 1);
            return (
              <AtlasSprite
                key={index}
                url={TABLE_ATLAS}
                frame={state === 'past' ? ROUND_DONE : state === 'now' ? ROUND_LIT : ROUND}
                className="auc-round-token"
              />
            );
          })}
        </span>
        <b className="auc-round-text display-text">{`${String(table.round)} / ${String(table.limit)}`}</b>
      </div>
      <p className="auc-phase">{PHASE[game.phase]}</p>
      <p className="auc-help">{helpText(game)}</p>
    </header>
  );

  // ---- the three lots ----
  const hidden = game.phase === 'tag';
  const lastRecord = table.record.at(-1);
  // The lots show this round's posted prices once announced; while I name a lot and bid they keep what the round
  // before posted (the record is the history).
  const posted = game.phase === 'announce' ? lastRecord?.lots : undefined;
  const lastLots = hidden || game.phase === 'auction' ? lastRecord?.lots : undefined;
  const boxes = (
    <div className="auc-boxes">
      {SHAPES.map((name, shape) => {
        const pickers = table.seats.filter((seat) => seat.shape === shape && !hidden);
        const mine = me?.shape === shape;
        const lotInfo = posted?.[shape];
        const prior = lastLots?.[shape];
        const inside = (
          <>
            {sprite(BOX[shape] ?? 3, 'auc-box-art')}
            <strong className="auc-box-name display-text">
              {sprite(TOKEN[shape] ?? 0)}
              {name}
            </strong>
            {me?.canTag ? (
              <span className="auc-hint">이름표 넣기</span>
            ) : hidden ? (
              <span className="auc-hint">{mine ? '내 이름표를 넣었어요' : '봉인됨'}</span>
            ) : (
              <>
                <div className="auc-lot">
                  {pickers.map((seat) => (
                    <span key={seat.id} style={{ display: 'contents' }}>
                      {sprite(TOKEN[shape] ?? 0)}
                    </span>
                  ))}
                  {pickers.length > 0 && (
                    <b
                      className="auc-count display-text"
                      aria-hidden="true"
                    >{`×${String(pickers.length)}`}</b>
                  )}
                </div>
                <span className={pickers.length ? 'auc-hint auc-pays' : 'auc-hint'}>
                  {pickers.length ? `낙찰하면 ${name} ${String(pickers.length)}개` : '이름표 없음'}
                </span>
                <div className="auc-tickets">
                  {pickers.map((seat) => (
                    <span
                      key={seat.id}
                      className="auc-ticket"
                      {...(seat.id === selfId ? { 'data-self': '' } : {})}
                    >
                      {sprite(TICKET)}
                      <b>{seat.name}</b>
                    </span>
                  ))}
                </div>
              </>
            )}
            {lotInfo && (
              <div className="auc-price">
                <Price lot={lotInfo} />
              </div>
            )}
            {prior && (
              <span className="auc-price auc-last" style={wear(PRICE_TAG)}>
                <small>지난 라운드</small>
                <Price lot={prior} last />
              </span>
            )}
          </>
        );
        const marks = {
          'data-shape': shape,
          // More than four tags on one lot: its tags stand two to a line inside the same box.
          ...(!hidden && pickers.length > 4 ? { 'data-crowd': '' } : {}),
          ...(mine ? { 'data-mine': '' } : {}),
        };
        return me?.canTag ? (
          <button
            key={shape}
            type="button"
            className="auc-box"
            aria-label={`${name} 상자에 이름표 넣기`}
            {...marks}
            onClick={() => {
              send({ type: 'tag', shape }, 'place');
            }}
          >
            {inside}
          </button>
        ) : (
          <div key={shape} className="auc-box" {...marks}>
            {inside}
          </div>
        );
      })}
    </div>
  );

  const floor = (
    <div className="auc-floor">
      {boxes}
      <div className="auc-mine">
        <h3 className="auc-caption">빙고판 · 모두 같은 판이에요</h3>
        <Bingo card={table.card} mask={0} />
      </div>
    </div>
  );

  // ---- my purse and my bid ----
  const desk = (mine: AuctionMe) => {
    const held = mine.coins.filter((coin) => !coin.loaded);
    const loaded = mine.coins.filter((coin) => coin.loaded);
    const hint = trayHint(mine);
    return (
      <div className="auc-desk">
        <div className="auc-purse">
          <h3 className="auc-caption">
            {prop(PURSE, 'auc-pouch')}
            {`내 동전 ${String(sumCoins(held))}원 · ${String(held.length)}개`}
          </h3>
          <div className="auc-coins">
            {[...held]
              .sort((a, b) => a.value - b.value)
              .map((coin) =>
                mine.bidding ? (
                  <button
                    key={coin.id}
                    type="button"
                    className="auc-coin"
                    data-coin={coin.id}
                    aria-label={`${String(coin.value)}원 동전을 입찰함에 넣기`}
                    onClick={() => {
                      send({ type: 'coin', coin: coin.id }, 'coin');
                    }}
                  >
                    {coinFace(coin.value)}
                  </button>
                ) : (
                  <span key={coin.id} className="auc-coin" data-coin={coin.id}>
                    {coinFace(coin.value)}
                  </span>
                ),
              )}
            {!held.length && <span className="auc-hint">남은 동전이 없어요.</span>}
          </div>
        </div>
        {/* The limit every bid rests on stays beside my bid while I name a lot and while I bid. */}
        {(game.phase === 'tag' || game.phase === 'auction') && (
          <p className="auc-rule">{bidRule(table)}</p>
        )}
        {mine.bidding ? (
          <div className="auc-tray">
            <h3 className="auc-caption">{`입찰함 · ${String(sumCoins(loaded))}원`}</h3>
            {/* My loaded coins lie on the tray picture. */}
            <div className="auc-tray-bed" style={wear(TRAY)}>
              <div className="auc-coins">
                {loaded.map((coin) => (
                  <button
                    key={coin.id}
                    type="button"
                    className="auc-coin"
                    data-coin={coin.id}
                    aria-label={`${String(coin.value)}원 동전을 주머니로 되돌리기`}
                    onClick={() => {
                      send({ type: 'coin', coin: coin.id }, 'tap');
                    }}
                  >
                    {coinFace(coin.value)}
                  </button>
                ))}
                {hint && <span className="auc-hint">{hint}</span>}
              </div>
            </div>
            <div className="auc-actions">
              {/* With no coin at all there is nothing to seal: the hint on the tray says why, and the exchange and
                  giving up stay. */}
              {mine.coins.length > 0 && (
                <button
                  type="button"
                  className="frame primary auc-seal"
                  disabled={!loaded.length}
                  onClick={() => {
                    send({ type: 'bid' }, 'place');
                  }}
                >
                  {sprite(SEAL)}
                  {`${String(sumCoins(loaded))}원으로 봉인`}
                </button>
              )}
              {mine.pieces > 0 && (
                // The plaque shows the piece, the arrow and the coin on its left; the words stand on its dark field.
                <button
                  type="button"
                  className="auc-plaque"
                  style={wear(PLAQUE)}
                  onClick={() => {
                    send({ type: 'redeem' }, 'coin');
                  }}
                >
                  <span>피스 1개 → 1원</span>{' '}
                  <small>{`(남은 피스 ${String(mine.pieces)}개)`}</small>
                </button>
              )}
              {!mine.coins.length && (
                <button
                  type="button"
                  className="frame secondary auc-pass"
                  onClick={() => {
                    send({ type: 'pass' });
                  }}
                >
                  {prop(FLAG)}
                  <span>입찰 포기</span> <small>(바로 최하위)</small>
                </button>
              )}
            </div>
          </div>
        ) : game.phase === 'auction' && mine.bid !== null ? (
          <div className="auc-tray auc-sealed">
            {sprite(SEAL)}
            <p>{`${String(mine.bid)}원으로 봉인했어요. 다른 참가자를 기다리는 중이에요.`}</p>
          </div>
        ) : (
          // An empty place where my bid stands while bidding, so the table keeps one height and the lots one place.
          <div className="auc-tray-space" aria-hidden="true" />
        )}
      </div>
    );
  };

  // ---- the seats ----
  const seatList = (
    <ul className="auc-seats">
      {table.seats.map((seat: AuctionSeat) => {
        const own = seat.id === selfId;
        const done = seatDone(game, seat);
        return (
          <li
            key={seat.id}
            className="auc-seat"
            style={wear(own ? PLATE_LIT : PLATE)}
            {...(own ? { 'data-self': '' } : {})}
            {...(seat.dropped || seat.left ? { 'data-out': '' } : {})}
            {...(done ? { 'data-done': '' } : {})}
          >
            {sprite(done ? SEAL : TICKET)}
            <b>{seat.name}</b>
            <small>{seatState(game, seat)}</small>
          </li>
        );
      })}
    </ul>
  );

  const tableNode = (
    <section
      ref={root}
      className="auc"
      data-seats={table.seats.length}
      data-phase={game.phase}
      style={{ '--seats': table.seats.length } as CSSProperties}
      onClick={(event) => {
        // The rules line folds to two lines on a narrow screen; a tap on the heading opens it (legacy app.js).
        if (event.target instanceof Element && event.target.closest('.auc-head')) {
          event.currentTarget.classList.toggle('help-open');
        }
      }}
    >
      {head}
      {game.phase === 'finished' ? (
        <Finals table={table} selfId={selfId} />
      ) : (
        <>
          {floor}
          {me && !me.dropped && desk(me)}
          {seatList}
        </>
      )}
    </section>
  );

  const info = (
    <div className="match-info">{table.record.length > 0 && <Record table={table} />}</div>
  );
  return <>{children({ table: tableNode, info })}</>;
}
