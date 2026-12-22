import { element, sprite } from '../../match/dom.ts';
import { hiLoArt } from '../../match/match-art.ts';
import type { HiLoFrame } from '../../match/match-art.ts';
import { hiLoCap, hiLoHandColumns, hiLoLeftover } from '../../match/match-model.ts';
import type { Payload } from '../../match/match-model.ts';

type HiLoSide = 'high' | 'low';
type HiLoMarker = HiLoSide | 'swing';
const HI_LO_MARKERS = { high: '하이', low: '로우', swing: '스윙' } as const;
const HI_LO_TIERS = { gold: '금', silver: '은', bronze: '동', black: '흑' } as const;
const HI_LO_OPERATORS = {
  root: ['√', '루트'],
  multiply: ['×', '곱하기'],
  plus: ['+', '더하기'],
  minus: ['−', '빼기'],
  divide: ['÷', '나누기'],
} as const;
type HiLoCard =
  | { id: string; kind: 'number'; tier: keyof typeof HI_LO_TIERS; value: number }
  | { id: string; kind: keyof typeof HI_LO_OPERATORS };

// The hi-lo payload inside the room's match view. Only the viewer's own hand is used to build a draft.
export interface HiLoTable {
  round: number;
  betting: number;
  pot: number;
  bet: number;
  cap: number;
  actor: number | null;
  seats: {
    id: string;
    name: string;
    chips: number;
    put: number;
    open: HiLoCard[];
    ops: HiLoCard[];
    hidden: HiLoCard | null;
    hasHidden: boolean;
    folded: boolean;
    left: boolean;
    dealt: boolean;
    me: boolean;
    submitted: boolean;
  }[];
  me?: { index: number; hand: HiLoCard[]; submitted: boolean };
  last: {
    pot: number;
    carried: number;
    final?: boolean;
    heir?: string | null;
    seats: {
      id: string;
      outcome: 'folded' | 'played' | 'timeout';
      marker: HiLoMarker | null;
      equations: { side: HiLoSide; text: string; value: number }[];
      award: number;
    }[];
  } | null;
}

export function hiLoCard(card: HiLoCard | null) {
  const [frame, face, label] = !card
    ? (['back', '', '비공개 카드'] as const)
    : card.kind === 'number'
      ? ([
          card.tier,
          String(card.value),
          HI_LO_TIERS[card.tier] + ' ' + String(card.value),
        ] as const)
      : ([card.kind, ...HI_LO_OPERATORS[card.kind]] as const);
  const tile = element('span', undefined, 'hi-lo-card');
  tile.dataset.face = frame;
  tile.dataset.kind = card?.kind ?? 'back';
  if (card?.kind === 'number') tile.dataset.value = String(card.value);
  tile.setAttribute('role', 'img');
  tile.setAttribute('aria-label', label);
  tile.append(sprite('hi-lo-art', hiLoArt(frame)), element('span', face, 'hi-lo-face'));
  // The tier is written on the card as well as coloured (DESIGN-16).
  if (card?.kind === 'number') tile.append(element('span', HI_LO_TIERS[card.tier], 'hi-lo-tier'));
  return tile;
}

function hiLoChips(label: string, count: number, frame: HiLoFrame = 'chip') {
  const item = element('span', undefined, 'hi-lo-chips');
  const countText = String(count) + '칩';
  item.append(
    sprite('hi-lo-art', hiLoArt(frame)),
    element('span', label ? label + ' ' + countText : countText),
  );
  return item;
}

/** Whose turn it is and what the table waits for. It reads beside the phase heading and keeps its place when empty. */
export function hiLoTurn(model: HiLoTable, phase: string): (HTMLElement | string)[] {
  const actor = model.actor === null ? undefined : model.seats[model.actor];
  // Each part keeps together: a narrow heading row sets a second one on a line of its own.
  const part = (kind: string, name: string | undefined, text: string) => {
    const node = element('span', undefined, kind);
    if (name) node.append(element('strong', name, 'hi-lo-name'));
    node.append(element('span', text));
    return node;
  };
  if (actor)
    return [
      part(
        'hi-lo-actor',
        actor.name,
        phase === 'discard' ? '버릴 카드 선택' : '베팅 차례 · ' + String(model.bet) + '칩',
      ),
    ];
  if (phase === 'equation') return ['참가자 모두 식 제출'];
  if (phase !== 'reveal' || !model.last) return [];
  // The result names every seat that took chips, then where a pot no seat won goes.
  const parts: HTMLElement[] = [];
  for (const result of model.last.seats) {
    const seat = result.award ? model.seats.find(({ id }) => id === result.id) : undefined;
    if (!seat) continue;
    const side = result.marker ? HI_LO_MARKERS[result.marker] + ' ' : '';
    parts.push(part('hi-lo-result', seat.name, side + '승'));
  }
  const leftover = hiLoLeftover(
    model.last,
    (id) => model.seats.find((seat) => seat.id === id)?.name,
  );
  if (leftover) parts.push(part('hi-lo-leftover', leftover.name, leftover.text));
  else if (!parts.length) parts.push(part('hi-lo-leftover', undefined, '승자 없음'));
  return parts;
}

export function hiLoBoard(
  model: HiLoTable,
  phase: string,
  open: (title: string, node: HTMLElement) => void,
) {
  const board = element('section', undefined, 'hi-lo-board');
  board.dataset.matchStyle = 'hi-lo';
  board.dataset.matchScore = '';
  const actor = model.actor === null ? undefined : model.seats[model.actor];
  const me = model.seats.find((seat) => seat.me);
  const facts = element('div', undefined, 'hi-lo-facts');
  facts.append(
    hiLoChips('판돈', phase === 'reveal' ? (model.last?.pot ?? model.pot) : model.pot, 'pot'),
    ...(me ? [hiLoChips('내 칩', me.chips)] : []),
    element('span', '하이 20 · 로우 1'),
  );
  const cap = hiLoCap(phase, model.cap);
  const capFact = element('span', cap.text);
  if (!cap.shown) {
    capFact.dataset.idle = '';
    capFact.setAttribute('aria-hidden', 'true');
  }
  facts.append(capFact);
  const seats = element('div', undefined, 'hi-lo-seats');
  seats.setAttribute('aria-label', '참가자');
  for (const seat of model.seats) {
    const spot = element('section', undefined, 'hi-lo-seat');
    spot.toggleAttribute('data-active', seat === actor);
    spot.toggleAttribute('data-me', seat.me);
    const summary = element('div', undefined, 'hi-lo-seat-summary');
    const name = element('strong', seat.name, 'hi-lo-name');
    name.title = seat.name;
    summary.append(name, hiLoChips('', seat.chips));
    const note = seat.left
      ? '나감'
      : seat.folded
        ? '폴드'
        : !seat.dealt
          ? '탈락'
          : phase === 'equation' && seat.submitted
            ? '제출 완료'
            : phase === 'bet' && seat.put > 0
              ? '베팅 ' + String(seat.put) + '칩'
              : '';
    const cards = element('div', undefined, 'hi-lo-seat-cards');
    if (seat.hidden || seat.hasHidden) cards.append(hiLoCard(seat.hidden));
    // Up to four numbers share the card row; up to six operators stand in the foot beside the bet.
    const shown = [...seat.open, ...seat.ops];
    cards.append(...shown.filter(({ kind }) => kind === 'number').map(hiLoCard));
    const ops = element('div', undefined, 'hi-lo-seat-ops');
    ops.append(...shown.filter(({ kind }) => kind !== 'number').map(hiLoCard));
    const foot = element('div', undefined, 'hi-lo-seat-foot');
    spot.append(summary, cards, foot);

    const revealed = model.last?.seats.find(({ id }) => seat.id === id);
    const marker = revealed?.marker ? HI_LO_MARKERS[revealed.marker] : '';
    const outcome = revealed?.award
      ? '+' + String(revealed.award) + '칩'
      : revealed?.outcome === 'timeout'
        ? '미제출'
        : '';
    const award = [marker, outcome].filter(Boolean).join(' · ');
    // The foot has one line of words: the result takes the place of the seat's state.
    if (award) foot.append(element('p', award, 'hi-lo-award'));
    else if (note) foot.append(element('span', note, 'hi-lo-seat-note'));
    foot.append(ops);
    if (revealed) {
      spot.toggleAttribute('data-winner', revealed.award > 0);
      // The equations take the place of the cards they are made of, so a seat keeps its size at the reveal.
      if (revealed.equations.length) {
        const equations = element('div', undefined, 'hi-lo-equations');
        for (const equation of revealed.equations) {
          const value = Number(equation.value.toPrecision(5));
          const side = revealed.marker === 'swing' ? HI_LO_MARKERS[equation.side] + ' ' : '';
          const line = element('p', undefined, 'hi-lo-equation');
          // Set close, with a break allowed between cards but not after a root.
          const text = equation.text.replace(/√\s+/g, '√').replace(/\s+/g, '\u200b');
          line.append(
            side,
            element('span', text + ' =\u00a0', 'hi-lo-equation-text'),
            element('span', String(value), 'hi-lo-equation-value'),
          );
          line.title = side + equation.text + ' = ' + String(value);
          equations.append(line);
        }
        equations.toggleAttribute('data-two', revealed.equations.length > 1);
        spot.dataset.revealed = '';
        spot.append(equations);
        // A narrow seat keeps only the values of a 스윙: pressing the seat shows every equation whole.
        const show = () => {
          const whole = element('div', undefined, 'hi-lo-whole');
          for (const line of equations.children)
            whole.append(element('p', (line as HTMLElement).title, 'hi-lo-equation'));
          open(seat.name + ' · 식', whole);
        };
        spot.setAttribute('role', 'button');
        spot.tabIndex = 0;
        spot.addEventListener('click', show);
        spot.addEventListener('keydown', (event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          show();
        });
      }
    }
    seats.append(spot);
  }
  board.append(facts, seats);
  return board;
}

export interface HiLoDraft {
  round: number;
  seat: number;
  marker: HiLoMarker | null;
  side: HiLoSide;
  orders: Record<HiLoSide, string[]>;
}

export function hiLoBuilder(
  draft: HiLoDraft,
  hand: readonly HiLoCard[],
  submit: (button: HTMLButtonElement, action: Payload) => void,
  remember: (key: string, node: HTMLElement) => void,
) {
  const builder = element('section', undefined, 'hi-lo-builder');
  builder.setAttribute('aria-label', '수식 만들기');
  // A hand holds seven to ten cards: one row where ten keep their press size, else two even rows (match.css).
  const columns = hiLoHandColumns(hand.length);
  builder.style.setProperty('--hi-lo-hand', String(columns.one));
  builder.style.setProperty('--hi-lo-half', String(columns.two));
  function render(focusKey?: string) {
    const focus = new Map<string, HTMLElement>();
    function button(label: string, key: string, click: (node: HTMLButtonElement) => void) {
      const node = element('button', label);
      node.type = 'button';
      node.dataset.matchKey = key;
      focus.set(key, node);
      remember(key, node);
      node.addEventListener('click', () => {
        click(node);
      });
      return node;
    }
    const ordered = draft.orders[draft.side];
    const progress = (side: HiLoSide) =>
      String(draft.orders[side].length) + '/' + String(hand.length);

    const commands = element('div', undefined, 'hi-lo-commands');
    for (const marker of ['high', 'low', 'swing'] as const) {
      const key = 'hi-lo-' + marker;
      const node = button(HI_LO_MARKERS[marker], key, () => {
        draft.marker = marker;
        if (marker !== 'swing') draft.side = marker;
        render(key);
      });
      node.className = 'hi-lo-marker';
      node.setAttribute('aria-pressed', String(draft.marker === marker));
      node.prepend(sprite('hi-lo-art', hiLoArt(marker)));
      commands.append(node);
    }
    const ready = (side: HiLoSide) => draft.orders[side].length === hand.length;
    const send = button('식 제출', 'hi-lo-submit', (node) => {
      if (!draft.marker) return;
      const action: Payload =
        draft.marker === 'swing'
          ? {
              type: 'submit',
              marker: draft.marker,
              high: [...draft.orders.high],
              low: [...draft.orders.low],
            }
          : { type: 'submit', marker: draft.marker, cards: [...draft.orders[draft.marker]] };
      submit(node, action);
    });
    send.className = 'primary';
    send.disabled =
      !draft.marker ||
      !(draft.marker === 'swing' ? ready('high') && ready('low') : ready(draft.marker));
    commands.append(send);

    // The equation so far reads in order on one line. A 스윙 has two, one shown at a time.
    const line = element('div', undefined, 'hi-lo-line');
    if (draft.marker === 'swing') {
      for (const side of ['high', 'low'] as const) {
        const key = 'hi-lo-side-' + side;
        const tab = button('', key, () => {
          draft.side = side;
          render(key);
        });
        tab.className = 'hi-lo-side';
        tab.append(
          element('span', HI_LO_MARKERS[side] + ' 식'),
          element('span', progress(side), 'hi-lo-count'),
        );
        tab.setAttribute('aria-pressed', String(draft.side === side));
        line.append(tab);
      }
    }
    const placed = ordered.flatMap((id) => hand.find((card) => card.id === id) ?? []);
    const back = button('', 'hi-lo-back', () => {
      if (!ordered.length) return;
      ordered.pop();
      render('hi-lo-back');
    });
    back.className = 'hi-lo-order';
    back.setAttribute('aria-disabled', String(!ordered.length));
    const faces = element('span', undefined, 'hi-lo-order-cards');
    const names: string[] = [];
    for (const card of placed) {
      const face = hiLoCard(card);
      names.push(face.getAttribute('aria-label') ?? '');
      face.setAttribute('aria-hidden', 'true');
      faces.append(face);
    }
    if (!placed.length) faces.textContent = '카드를 차례로 누르세요';
    back.setAttribute(
      'aria-label',
      placed.length
        ? '카드 순서 ' + names.join(', ') + ' · 마지막 카드 되돌리기'
        : '카드 순서 비어 있음',
    );
    // The two sides of a 스윙 count on their own tabs.
    const count = draft.marker === 'swing' ? '' : progress(draft.side);
    back.append(faces, element('span', count, 'hi-lo-count'));
    line.append(back);

    const available = element('div', undefined, 'hi-lo-hand');
    available.setAttribute('role', 'group');
    available.setAttribute('aria-label', '내 카드');
    for (const [index, card] of hand.entries()) {
      const place = ordered.indexOf(card.id);
      const key = 'hi-lo-hand-' + card.id;
      const node = button('', key, () => {
        if (place >= 0) {
          ordered.splice(place, 1);
          render(key);
          return;
        }
        ordered.push(card.id);
        const next = hand
          .slice(index + 1)
          .concat(hand.slice(0, index))
          .find(({ id }) => !ordered.includes(id));
        render(next ? 'hi-lo-hand-' + next.id : key);
      });
      const face = hiLoCard(card);
      node.className = 'hi-lo-card-button';
      node.setAttribute('aria-pressed', String(place >= 0));
      node.setAttribute(
        'aria-label',
        (face.getAttribute('aria-label') ?? '') +
          (place >= 0 ? ' ' + String(place + 1) + '번째 · 되돌리기' : ' 놓기'),
      );
      face.setAttribute('aria-hidden', 'true');
      node.append(face);
      if (place >= 0) node.append(element('span', String(place + 1), 'hi-lo-place'));
      available.append(node);
    }
    builder.replaceChildren(commands, line, available);
    if (focusKey) focus.get(focusKey)?.focus({ preventScroll: true });
  }
  render();
  return builder;
}
