import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, ReactNode, RefObject } from 'react';
import { AtlasSprite } from '../../results/AtlasSprite.tsx';
import { FX, animateClass, banner, burst, flash, sound } from '../../ui/effects.ts';
import { settleZoom } from '../gem-exchange/stage-fit.ts';
import {
  FIT,
  FRAME,
  SHADE_KEYS,
  cubeColumns,
  cubeLabel,
  dockOf,
  facing,
  gradationEvents,
  gradationFaces,
  gradationLayout,
  hiddenCups,
  lastRound,
  myCups,
  nameOf,
  plates,
  roundLabel,
  roundPips,
  shadeOf,
  shadesLeft,
  largestFit,
  standOf,
  standOpen,
  widthCaps,
} from './gradation-model.ts';
import type {
  CupModel,
  GradationAction,
  GradationEvent,
  GradationTable,
  GradationView,
  PlateModel,
} from './gradation-model.ts';
import './gradation.css';

// Gradation in the play shell (T322, DESIGN-17, DESIGN-7, DESIGN-11): the duel's two screens face each other across
// the stand and the round track, mine nearest; every seat's plate sits on the table edge; my cubes and the close
// button are docked under the table. Every move is a tap or a drag onto the same target, and sends the payload the
// generic renderer sent from the boards (add/remove/lock/cup). Past rounds and duels go to the game information.

export interface GradationParts {
  table: ReactNode;
  info: ReactNode;
}

/** Sends one action for the turn the table was drawn for; the server refuses it privately when it is late (PLAY-8). */
export type OnGradationPlay = (turn: string, action: GradationAction) => unknown;

const ATLAS = '/assets/matches/gradation-atlas.webp';

const sprite = (frame: number, className?: string) => (
  <AtlasSprite url={ATLAS} frame={frame} {...(className ? { className } : {})} />
);
/** Words that a tight face leaves to assistive technology; the short form beside them says the same on screen. */
const More = ({ children }: { children: string }) => <span className="grad-more">{children}</span>;
/** The note of a plate, whose first word a tight face leaves out: "대기 1번" is "1번" and "자리 비움" is "비움". */
const noteNode = (note: string) => {
  const at = note.indexOf(' ') + 1;
  return at ? (
    <>
      <More>{note.slice(0, at)}</More>
      {note.slice(at)}
    </>
  ) : (
    note
  );
};
/** The wins and the streak against its goal: on a seat's plate, or in the head of its screen (gradationFaces). */
const recordNode = (plate: PlateModel) => (
  <>
    <span className="grad-wins">{`${String(plate.wins)}승`}</span>
    <span className="grad-streak" role="img" aria-label={`${String(plate.streak)}연승`}>
      {Array.from({ length: plate.goal }, (_, index) => (
        <span key={index} data-lit={index < plate.streak ? '' : undefined} />
      ))}
    </span>
  </>
);
/** What is held: a cube to drop in a cup, or one of my cups to set on the stand. */
type Held = { kind: 'cube'; value: number } | { kind: 'cup'; index: number };
/** Where a held thing lands: a cup place, or the stand. */
type Target = { kind: 'cup'; index: number } | { kind: 'stand' };

const targetOf = (node: Element | null): Target | undefined => {
  const drop = node?.closest<HTMLElement>('[data-grad-drop]')?.dataset.gradDrop;
  if (!drop) return undefined;
  if (drop === 'stand') return { kind: 'stand' };
  return { kind: 'cup', index: Number(drop) };
};

const DRAG_START_PX = 6;

export function GradationGame({
  game,
  selfId,
  onPlay,
  children,
}: {
  game: GradationView;
  selfId: string;
  onPlay: OnGradationPlay;
  children: (parts: GradationParts) => ReactNode;
}) {
  const table = game.table;
  const root = useRef<HTMLElement>(null);
  const [held, setHeld] = useState<Held | null>(null);
  const [ghost, setGhost] = useState<{
    x: number;
    y: number;
    frame: number;
    text: string;
    lifted: boolean;
  } | null>(null);
  const drag = useRef<{ held: Held; x: number; y: number; moved: boolean } | null>(null);
  const dragged = useRef(false);
  useTableFit(root, game);

  // A held cup or cube is let go when the phase or turn moves on; a refused move keeps it (PLAY-8).
  useEffect(() => {
    setHeld(null);
  }, [game.turn, table.phase]);

  // The table's motion and effects (T323): each event between two successive views plays once on every screen that
  // sees it. The first view after mount only becomes the baseline, so a reload replays nothing; the effect helpers
  // keep quiet themes and reduced motion at the end state.
  const previous = useRef<GradationTable | null>(null);
  useEffect(() => {
    const before = previous.current;
    previous.current = table;
    const node = root.current;
    if (!before || !node) return;
    playEvents(node, gradationEvents(before, table, selfId));
  }, [table, selfId]);

  const send = (action: GradationAction) => {
    void onPlay(game.turn, action);
  };

  /** Lands a held thing on a target: the same payload as the generic renderer's drop. */
  const land = (what: Held, target: Target) => {
    if (what.kind === 'cube' && target.kind === 'cup') {
      send({ type: 'add', value: what.value, place: target.index });
      setHeld(null);
    } else if (what.kind === 'cup' && target.kind === 'stand') {
      send({ type: 'cup', index: what.index, slot: 'table' });
      setHeld(null);
    }
  };

  const grab = (what: Held, frame: number, text: string) => ({
    onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      drag.current = { held: what, x: event.clientX, y: event.clientY, moved: false };
      dragged.current = false;
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    onPointerMove: (event: ReactPointerEvent<HTMLElement>) => {
      const now = drag.current;
      if (!now) return;
      if (!now.moved && Math.hypot(event.clientX - now.x, event.clientY - now.y) < DRAG_START_PX)
        return;
      now.moved = true;
      setGhost({
        x: event.clientX,
        y: event.clientY,
        frame,
        text,
        lifted: now.held.kind === 'cup',
      });
    },
    onPointerUp: (event: ReactPointerEvent<HTMLElement>) => {
      const now = drag.current;
      drag.current = null;
      setGhost(null);
      if (!now?.moved) return;
      dragged.current = true;
      const target = targetOf(document.elementFromPoint(event.clientX, event.clientY));
      if (target) land(now.held, target);
    },
    onPointerCancel: () => {
      drag.current = null;
      setGhost(null);
    },
  });

  /** A tap picks a thing up or puts it down again; a drag ends in `land` and its click is swallowed. */
  const tapHold = (what: Held) => {
    if (dragged.current) {
      dragged.current = false;
      return;
    }
    setHeld((now) => (JSON.stringify(now) === JSON.stringify(what) ? null : what));
  };

  const tapTarget = (target: Target, fallback?: () => void) => {
    if (dragged.current) {
      dragged.current = false;
      return;
    }
    if (
      held &&
      ((held.kind === 'cube' && target.kind === 'cup') ||
        (held.kind === 'cup' && target.kind === 'stand'))
    )
      land(held, target);
    else fallback?.();
  };

  const { near, far } = facing(table, selfId);
  const mineNear = near?.id === selfId && table.mine !== null;
  const dock = dockOf(table, selfId);
  const pips = roundPips(table);
  const result = lastRound(table);
  const open = standOpen(table, selfId);
  const seatPlates = plates(table, selfId);

  const cupNode = (model: CupModel) => {
    const picture = (
      <>
        {sprite(model.frame, 'grad-cup-art')}
        {model.value !== null && <b className="grad-cup-value display-text">{model.value}</b>}
        <small className="grad-cup-shade">
          {SHADE_KEYS[model.shade] && shadeShort(model.shade)}
        </small>
      </>
    );
    const common = {
      className: 'grad-cup',
      'data-shade': SHADE_KEYS[model.shade],
      'data-state': model.state,
      'data-cup': model.index,
    };
    if (model.move === 'drop')
      return (
        <button
          key={model.index}
          type="button"
          {...common}
          data-grad-drop={model.index}
          data-ready={held?.kind === 'cube' ? '' : undefined}
          aria-label={model.label}
          onClick={() => {
            tapTarget({ kind: 'cup', index: model.index });
          }}
        >
          {picture}
        </button>
      );
    if (model.move === 'remove')
      return (
        <button
          key={model.index}
          type="button"
          {...common}
          aria-label={model.label}
          onClick={() => {
            send({ type: 'remove', index: model.index });
          }}
        >
          {picture}
        </button>
      );
    if (model.move === 'play') {
      const what: Held = { kind: 'cup', index: model.index };
      return (
        <button
          key={model.index}
          type="button"
          {...common}
          aria-label={model.label}
          aria-pressed={held?.kind === 'cup' && held.index === model.index}
          {...grab(what, model.frame, String(model.value ?? ''))}
          onClick={() => {
            tapHold(what);
          }}
        >
          {picture}
        </button>
      );
    }
    return (
      <span key={model.index} {...common} role="img" aria-label={model.label}>
        {picture}
      </span>
    );
  };

  const screen = (seat: (typeof table.pair)[number] | undefined, side: 'near' | 'far') => {
    if (!seat) return <div className={`grad-screen grad-screen-${side}`} />;
    const own = side === 'near' && mineNear;
    const cups = own ? myCups(table, selfId) : hiddenCups(table, seat.id);
    const lead = table.leading === seat.id && table.phase !== 'set-cups';
    const record = seatPlates.find((plate) => plate.id === seat.id);
    return (
      <section
        className={`grad-screen grad-screen-${side}`}
        aria-label={own ? '내 가림막' : `${seat.name} 님의 가림막`}
        data-seat={seat.id}
        {...(table.actor === seat.id ? { 'data-turn': '' } : {})}
      >
        <header className="grad-screen-head">
          {own ? (
            <b className="grad-screen-title">
              {'내 '}
              <More>가림막 · </More>
              {`합 ${String(table.mine?.total ?? 0)}/${String(table.limit)}`}
            </b>
          ) : (
            <b className="grad-screen-title grad-name">{seat.name}</b>
          )}
          {lead && (
            <span className="grad-lead" aria-label="선">
              <i>선</i>
            </span>
          )}
          {table.phase === 'set-cups' ? (
            <span className="grad-state">{seat.locked ? '배열 완료' : '배열 중'}</span>
          ) : (
            <span className="grad-score" data-match-score="">
              {`승점 ${String(seat.captures)}`}
            </span>
          )}
          {record && <span className="grad-record">{recordNode(record)}</span>}
        </header>
        <div className="grad-cups">{cups.map(cupNode)}</div>
        {table.phase !== 'set-cups' && (
          <ul className="grad-left" aria-label={`${own ? '내' : seat.name} 남은 컵 색`}>
            {shadesLeft(seat.left).map((entry, index) => (
              <li key={entry.shade} data-shade={SHADE_KEYS[index]}>
                <i aria-hidden="true" />
                {entry.shade.replace(' 회색', '')}
                {entry.shade.endsWith(' 회색') && <More> 회색</More>}
                {` ${String(entry.count)}`}
              </li>
            ))}
          </ul>
        )}
      </section>
    );
  };

  const stand = standOf(table);
  const middle = (
    <div className="grad-middle">
      <div className="grad-track" aria-label={roundLabel(table)}>
        <b className="grad-round display-text">{roundLabel(table)}</b>
        <ol className="grad-pips">
          {pips.map((pip, index) => (
            <li
              key={index}
              data-state={pip.state}
              title={pip.winner ? nameOf(table, pip.winner) : ''}
            />
          ))}
        </ol>
      </div>
      <section className="grad-stand" aria-label="공개 대결 받침">
        {sprite(FRAME.stand, 'grad-stand-art')}
        <div className="grad-stand-cups">
          {stand.map((shown) => (
            <figure
              key={shown.id}
              className="grad-stand-cup"
              data-seat={shown.id}
              data-side={shown.id === near?.id ? 'near' : 'far'}
              data-shade={SHADE_KEYS[shadeOf(shown.cup)]}
              data-state={shown.value === null ? 'down' : 'up'}
              {...(shown.won ? { 'data-won': '' } : {})}
            >
              {sprite(shown.frame, 'grad-cup-art')}
              {shown.value !== null && <b className="grad-cup-value display-text">{shown.value}</b>}
              <figcaption>
                <span className="grad-name">{shown.name}</span>
                <small>{shown.shade}</small>
              </figcaption>
            </figure>
          ))}
          {open && (
            <button
              type="button"
              className="grad-stand-drop"
              data-grad-drop="stand"
              data-ready={held?.kind === 'cup' ? '' : undefined}
              aria-label="컵 놓는 곳"
              onClick={() => {
                tapTarget({ kind: 'stand' });
              }}
            >
              {sprite(FRAME.place, 'grad-cup-art')}
              <span>컵 놓는 곳</span>
            </button>
          )}
        </div>
      </section>
      <p className="grad-result display-text" role="status">
        {result && (
          <>
            <span>{`${String(result.round)}라운드`}</span>{' '}
            {result.winner === null ? (
              <span>비김</span>
            ) : (
              <>
                <span className="grad-name">{result.winner}</span> <span>승</span>
              </>
            )}
          </>
        )}
      </p>
    </div>
  );

  const plateList = (
    <ul className="grad-plates" aria-label="참가자">
      {seatPlates.map((plate) => (
        <li
          key={plate.id}
          className="grad-plate"
          data-state={plate.state}
          {...(plate.self ? { 'data-self': '' } : {})}
          {...(table.pair.some((seat) => seat.id === plate.id) ? { 'data-duel-seat': '' } : {})}
        >
          <b className="grad-name">{plate.name}</b>
          <span className="grad-plate-line">
            {recordNode(plate)}
            <small>{noteNode(plate.note)}</small>
          </span>
        </li>
      ))}
    </ul>
  );

  const dockNode = (
    <div className="grad-dock">
      <p className="grad-prompt">{game.title}</p>
      {dock.kind === 'cubes' ? (
        <>
          <div className="grad-cubes" role="group" aria-label="내 숫자 큐브">
            {(table.mine?.cubes ?? []).map((cube) => {
              const what: Held = { kind: 'cube', value: cube.value };
              const label = cubeLabel(cube);
              return (
                <button
                  key={cube.value}
                  type="button"
                  className="grad-cube"
                  disabled={!cube.add}
                  aria-label={label}
                  aria-pressed={held?.kind === 'cube' && held.value === cube.value}
                  {...(cube.add ? grab(what, FRAME.cube, String(cube.value)) : {})}
                  onClick={() => {
                    tapHold(what);
                  }}
                >
                  {sprite(cube.add ? FRAME.cube : FRAME.cubeSpent, 'grad-cube-art')}
                  <b className="display-text">{cube.value}</b>
                  <small>{`×${String(cube.left)}`}</small>
                </button>
              );
            })}
          </div>
          <button
            type="button"
            className="frame primary grad-lock"
            disabled={!dock.canLock}
            onClick={() => {
              send({ type: 'lock' });
            }}
          >
            가림막 닫기
          </button>
        </>
      ) : (
        <p className="grad-dock-line" role="status">
          {dock.text}
        </p>
      )}
    </div>
  );

  const tableNode = (
    <section ref={root} className="grad" data-phase={table.phase}>
      <header className="grad-head">
        <span className="grad-plaque">
          <b className="grad-plaque-label display-text">{`${String(table.duel)}번째 대결`}</b>
          {table.pair.length === 2 && (
            <span className="grad-plaque-score" data-match-score="">
              <span className="grad-name grad-plaque-left">{table.pair[0]?.name ?? ''}</span>{' '}
              <span className="grad-plaque-points">
                {`${String(table.pair[0]?.captures ?? 0)} : ${String(table.pair[1]?.captures ?? 0)}`}
              </span>{' '}
              <span className="grad-name grad-plaque-right">{table.pair[1]?.name ?? ''}</span>
            </span>
          )}
        </span>
      </header>
      {plateList}
      <div className="grad-duel">
        {screen(far, 'far')}
        {middle}
        {screen(near, 'near')}
      </div>
      {table.phase !== 'finished' && dockNode}
      {ghost && (
        <span
          className="grad-ghost"
          data-state={ghost.lifted ? 'up' : undefined}
          style={{ left: ghost.x, top: ghost.y }}
          aria-hidden="true"
        >
          {sprite(ghost.frame, 'grad-cup-art')}
          <b className="display-text">{ghost.text}</b>
        </span>
      )}
    </section>
  );

  const info = <GradationRecords table={table} />;
  return <>{children({ table: tableNode, info })}</>;
}

/**
 * Sizes the table from the stage it is given (T328, DESIGN-7): the layout from the stage's shape, the cup as large as
 * the width allows and the stage holds without scrolling, then the stand cups and cubes take the spare height. Each
 * trial draws the table as it is shown and asks the stage whether it overflows. Only when the smallest cup still
 * overflows is the table zoomed down as a whole, the way `useStageFit` does, as the last guard. The words keep their
 * size on screen (DESIGN-21), so the zoom is settled by drawing, not by one division.
 */
function fitTable(node: HTMLElement, stage: HTMLElement, box: HTMLElement) {
  box.style.zoom = '';
  stage.style.removeProperty('--stage-zoom');
  const width = stage.clientWidth;
  const room = stage.clientHeight;
  if (!width || !room) return;
  const layout = gradationLayout(width, room);
  node.dataset.layout = layout;
  const seats = node.querySelectorAll('.grad-plate').length;
  const { compact, tight } = gradationFaces(width, layout, seats);
  node.toggleAttribute('data-compact', compact);
  node.toggleAttribute('data-tight', tight);
  const caps = widthCaps(width, layout, room);
  const floor = Math.min(FIT.minCup[layout], caps.cup);
  const draw = (cup: number, big: number) => {
    node.style.setProperty('--grad-cup', `${String(cup)}px`);
    node.style.setProperty('--grad-big', `${String(big)}px`);
    const columns = cubeColumns(width, big);
    node.style.setProperty('--grad-cubes', String(columns));
    node.dataset.cubes = String(columns);
  };
  // The rows that hold the cups and cubes are what can grow past the width; decorations may overhang harmlessly.
  const rows = Array.from(node.querySelectorAll<HTMLElement>('.grad-duel, .grad-dock'));
  // Two readings of the height, the stage's scroll height and the bottom of the table's last row: in Chromium either
  // can lag behind a change of the size properties within one layout, so the larger one decides.
  const rowsBottom = () => {
    const top = node.getBoundingClientRect().top;
    let bottom = top;
    for (const row of Array.from(node.children))
      if (!row.classList.contains('grad-ghost'))
        bottom = Math.max(bottom, row.getBoundingClientRect().bottom);
    return bottom - top;
  };
  const wide = () => Math.max(...rows.map((row) => row.scrollWidth / Math.max(1, row.clientWidth)));
  const over = () => Math.max(stage.scrollHeight / room, rowsBottom() / room, wide());
  const fits = (cup: number, big: number) => {
    draw(cup, big);
    return over() <= 1.005;
  };
  const cup = largestFit(floor, caps.cup, (size) => fits(size, size));
  const big = largestFit(cup, Math.max(cup, caps.big), (size) => fits(cup, size));
  draw(cup, big);
  const zoom = settleZoom(room, (next) => {
    if (next === 1) return over() <= 1.005 ? room : over() * room;
    box.style.zoom = String(next);
    stage.style.setProperty('--stage-zoom', String(next));
    return Math.max(stage.scrollHeight, wide() * room);
  });
  // A cup or cube whose picture would be under 20px is drawn as a flat field instead (DESIGN-20).
  node.toggleAttribute('data-small-cup-art', cup * zoom < FIT.minLiftedArtBox);
  node.toggleAttribute('data-small-stand-art', big * zoom < FIT.minLiftedArtBox);
  node.toggleAttribute('data-flat-cup-art', cup * zoom < FIT.minCupArtBox);
  node.toggleAttribute('data-flat-stand-art', big * zoom < FIT.minCupArtBox);
}

/** Fits the table after every drawing and whenever its stage changes size. */
function useTableFit(table: RefObject<HTMLElement | null>, drawing: unknown) {
  useLayoutEffect(() => {
    const node = table.current;
    const box = node?.closest<HTMLElement>('#variant-board');
    const stage = node?.closest<HTMLElement>('#board-stage');
    if (node && box && stage) fitTable(node, stage, box);
  }, [table, drawing]);

  useEffect(() => {
    const node = table.current;
    const box = node?.closest<HTMLElement>('#variant-board');
    const stage = node?.closest<HTMLElement>('#board-stage');
    if (!node || !box || !stage) return;
    let size = '';
    let frame = 0;
    let later = 0;
    // The shell may still be settling its own layout when the stage first reports a size, so the fit runs again on
    // the next frame and once more when the window has stopped changing.
    const refit = () => {
      fitTable(node, stage, box);
      cancelAnimationFrame(frame);
      clearTimeout(later);
      frame = requestAnimationFrame(() => {
        fitTable(node, stage, box);
      });
      later = window.setTimeout(() => {
        fitTable(node, stage, box);
      }, 200);
    };
    const watch = new ResizeObserver(() => {
      const now = `${String(stage.clientWidth)}x${String(stage.clientHeight)}`;
      if (now === size) return;
      size = now;
      refit();
    });
    watch.observe(stage);
    window.addEventListener('resize', refit);
    return () => {
      watch.disconnect();
      window.removeEventListener('resize', refit);
      cancelAnimationFrame(frame);
      clearTimeout(later);
      box.style.zoom = '';
      stage.style.removeProperty('--stage-zoom');
    };
  }, [table]);
}

const find = (root: HTMLElement, selector: string) => root.querySelector<HTMLElement>(selector);
const seatSelector = (id: string) => `[data-seat="${CSS.escape(id)}"]`;

/** Plays what changed on the table: CSS motion on the cup or cube, and the site's bursts, banners and sounds. */
function playEvents(root: HTMLElement, events: readonly GradationEvent[]) {
  const stand = (id: string) => find(root, `.grad-stand-cup${seatSelector(id)}`);
  const matchWon = events.some((event) => event.kind === 'match-won');
  for (const event of events) {
    switch (event.kind) {
      case 'cube-in':
        animateClass(
          find(root, `.grad-screen-near .grad-cup[data-cup="${String(event.cup)}"]`),
          'grad-drop',
        );
        sound('tap');
        break;
      case 'cube-out':
        animateClass(
          find(root, `.grad-screen-near .grad-cup[data-cup="${String(event.cup)}"]`),
          'grad-pop',
        );
        break;
      case 'screen-closed':
        animateClass(find(root, `.grad-screen${seatSelector(event.id)}`), 'grad-closing');
        sound('place');
        break;
      case 'cup-played':
        animateClass(stand(event.id), 'grad-slide');
        sound('place');
        break;
      case 'reveal':
        for (const cup of root.querySelectorAll<HTMLElement>('.grad-stand-cup'))
          animateClass(cup, 'grad-lift');
        sound('reveal');
        break;
      case 'round-won': {
        const cup = stand(event.id);
        animateClass(cup, 'grad-mark');
        burst(cup, 'sparkle');
        sound('good');
        break;
      }
      case 'round-drawn':
        sound('tap');
        break;
      case 'duel-won':
        if (matchWon) break;
        flash('gold');
        banner({
          title: `${event.name} 대결 승리`,
          icon: FX.laurel,
          sound: 'win',
          effect: 'sparkle',
          hold: 1300,
        });
        break;
      case 'duel-drawn':
        banner({ title: '대결 비김 · 다시 겨뤄요', tone: 'green', sound: 'tap', hold: 1100 });
        break;
      case 'match-won':
        flash('gold');
        banner({
          title: `${event.name} ${String(event.streak)}연승 · 승리`,
          icon: FX.trophy,
          sound: 'win',
          effect: 'crown',
          hold: 1800,
        });
        break;
    }
  }
}

const shadeShort = (shade: number) => ['먹', '짙', '밝', '백'][shade] ?? '';

/** Past rounds of this duel and past duels: only consulted, so they live in the game information (DESIGN-7). */
function GradationRecords({ table }: { table: GradationTable }) {
  return (
    <div className="match-info grad-records">
      {table.samples.length > 0 && (
        <section>
          <h3>공개 컵 기록</h3>
          <ol>
            {table.samples.map((sample, round) => (
              <li key={round}>
                {`${String(round + 1)}라운드 · `}
                {sample.cups
                  .map((shown) => `${nameOf(table, shown.id)} ${String(shown.value)}`)
                  .join(' : ')}
                {` · ${sample.winner ? `${nameOf(table, sample.winner)} 승` : '비김'}`}
              </li>
            ))}
          </ol>
        </section>
      )}
      {table.log.length > 0 && (
        <section>
          <h3>지난 대결</h3>
          <ol>
            {table.log.map((duel, index) => (
              <li key={index}>
                {`${duel.names[0] ?? ''} ${String(duel.totals[0] ?? 0)} : ${String(duel.totals[1] ?? 0)} ${duel.names[1] ?? ''} · ${duel.winner ? `${duel.winner} 승` : '동점 · 재대결'}`}
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}
