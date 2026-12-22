import { element, sprite } from '../../match/dom.ts';
import { loneNumberArt } from '../../match/match-art.ts';
import type { Model, Surface, View } from '../../match/match-model.ts';

export interface LoneNumberTable {
  rounds: number;
  survival: number[];
  nextSurvival: number | null;
  seats: {
    id: string;
    name: string;
    points: number;
    markers: number;
    used: number[];
    status: string;
    out?: [number, number] | null;
    kept?: number | null;
    me?: boolean;
    left?: boolean;
  }[];
  me?: {
    index: number;
    hand: number[];
    waiting: number | null;
    out: [number, number] | null;
    kept: number | null;
  };
  last: { winner: string | null; number: number | null; voided: number[] } | null;
}

const LONE_NUMBER_SIDES = ['왼쪽', '오른쪽'] as const;

function loneNumberCard(value: number | 'back' | 'slot', seat: number, label?: string) {
  const face = typeof value === 'number';
  const card = element('span', undefined, 'lone-number-card');
  card.dataset.face = face ? 'number' : value;
  card.append(sprite('lone-number-art', loneNumberArt(face ? 'face' : value, seat)));
  if (face) card.append(element('span', value, 'lone-number-value'));
  if (label) {
    card.setAttribute('role', 'img');
    card.setAttribute('aria-label', label);
  }
  return card;
}

export function loneNumberBoard(model: LoneNumberTable, phase: View['phase']) {
  const board = element('section', undefined, 'lone-number-board');
  board.dataset.matchStyle = 'lone-number';
  board.dataset.matchScore = '';
  board.setAttribute('aria-label', '외로운 숫자 테이블');

  const ladder = element('div', undefined, 'lone-number-ladder');
  ladder.setAttribute('role', 'group');
  ladder.setAttribute('aria-label', '생존 일정');
  // The final round decides the last three places even on a table with no earlier survival cuts.
  for (const round of [...model.survival, model.rounds]) {
    const final = round === model.rounds;
    const step = element('span', final ? `최종 ${String(round)}R` : `${String(round)}R`);
    step.setAttribute('aria-label', `${String(round)}라운드 ${final ? '최종 순위' : '생존'}`);
    if (phase !== 'finished' && round === (model.nextSurvival ?? model.rounds))
      step.setAttribute('aria-current', 'step');
    ladder.append(step);
  }

  const result = phase === 'result' || phase === 'finished' ? model.last : null;
  const outcome = element('p', undefined, 'lone-number-outcome');
  if (result?.winner) {
    const winner = model.seats.find(({ id }) => id === result.winner);
    if (winner) {
      const name = element('span', winner.name, 'lone-number-winner');
      name.title = winner.name;
      outcome.append(name);
    }
    const voided = result.voided.length ? ` · ${result.voided.join(', ')} 무효` : '';
    outcome.append(
      element(
        'span',
        `${winner ? ' · ' : ''}${String(result.number)} 승리${voided}`,
        'lone-number-verdict',
      ),
    );
  } else if (result) outcome.textContent = '모두 겹쳐 승자 없음';
  const summary = element('div', undefined, 'lone-number-summary');
  summary.append(element('strong', '생존'), ladder, outcome);
  board.append(summary);

  const seats = element('div', undefined, 'lone-number-seats');
  for (const [index, seat] of model.seats.entries()) {
    const spot = element('section', undefined, 'lone-number-seat');
    spot.setAttribute('aria-label', seat.name);
    if (seat.me) spot.dataset.me = '';
    if (result?.winner === seat.id) spot.dataset.winner = '';
    const name = element('strong', seat.name, 'lone-number-name');
    name.title = seat.name;
    // A seat that walked out plays on at random: only its place is added, so the note stays whole on one line.
    const left = seat.status.endsWith('위') ? `퇴장 · ${seat.status}` : '퇴장';
    const state = element('span', seat.left ? left : seat.status, 'lone-number-state');
    const head = element('div', undefined, 'lone-number-head');
    head.append(name, element('span', `${String(seat.points)}점`, 'lone-number-points'));
    const markers = element('span', undefined, 'lone-number-markers');
    markers.append(
      sprite('lone-number-art', loneNumberArt('marker')),
      element('span', `표식 ${String(seat.markers)}`),
    );
    const notes = element('div', undefined, 'lone-number-notes');
    notes.append(markers, state);

    const pair = seat.out ?? (seat.me ? model.me?.out : undefined);
    const slots = element('div', undefined, 'lone-number-slots');
    for (const [side, label] of LONE_NUMBER_SIDES.entries()) {
      const value = pair?.[side];
      const concealed = phase === 'out' && seat.status === '냈어요';
      const slot = loneNumberCard(
        value ?? (concealed ? 'back' : 'slot'),
        index,
        `${label} 슬롯 · ${String(value ?? (concealed ? '뒷면' : '비어 있음'))}`,
      );
      if (value !== undefined && value === (seat.kept ?? (seat.me ? model.me?.kept : null))) {
        slot.dataset.kept = '';
        slot.setAttribute('aria-label', `${label} 슬롯 · ${String(value)} 남김`);
      }
      slots.append(slot);
    }
    const used = element('div', undefined, 'lone-number-used');
    used.setAttribute('role', 'group');
    used.setAttribute('aria-label', '쓴 카드');
    used.append(
      element('span', '쓴 카드', 'lone-number-used-label'),
      ...seat.used.map((value) => loneNumberCard(value, index)),
    );
    if (!seat.used.length) used.append(element('span', '—'));
    const row = element('div', undefined, 'lone-number-row');
    row.append(slots, notes);
    spot.append(head, row, used);
    seats.append(spot);
  }
  board.append(seats);
  return board;
}

export function loneNumberDock(
  me: NonNullable<LoneNumberTable['me']>,
  groups: readonly Surface[],
  renderControl: (
    model: Model,
    type: 'control',
    index: number,
    key: string,
    group: Surface,
  ) => HTMLElement,
) {
  const dock = element('section', undefined, 'lone-number-dock');
  const hand = element('div', undefined, 'lone-number-hand');
  const keep = element('div', undefined, 'lone-number-keep');
  const handGroup = groups.find(({ style }) => style === 'lone-number-hand');
  const keepGroup = groups.find(({ style }) => style === 'lone-number-keep');
  const playable = (group: Surface, model: Model, index: number) => {
    const value = Number(model.text);
    const button = renderControl(
      {
        ...model,
        text: '',
        ariaLabel: group === keepGroup ? `${String(value)} 남기기` : `${String(value)} 카드`,
      },
      'control',
      index,
      `${group.style ?? ''}-${String(value)}`,
      group,
    );
    button.append(loneNumberCard(value, me.index));
    return button;
  };

  const handLabel = element('strong', '내 손패');
  hand.setAttribute('role', 'group');
  hand.setAttribute('aria-label', '내 손패');
  hand.append(
    ...(handGroup?.controls
      ? handGroup.controls.map((model, index) => playable(handGroup, model, index))
      : me.hand
          .filter((value) => !me.out?.includes(value))
          .map((value) => loneNumberCard(value, me.index))),
  );
  const waiting = element('div', undefined, 'lone-number-waiting');
  waiting.append(
    element('strong', '쉬는 카드'),
    loneNumberCard(
      me.waiting ?? 'slot',
      me.index,
      me.waiting === null ? '없음' : String(me.waiting),
    ),
  );
  if (keepGroup?.controls) {
    keep.append(
      element('strong', '남길 카드'),
      ...keepGroup.controls.map((model, index) => playable(keepGroup, model, index)),
    );
  }
  dock.append(handLabel, hand, waiting, keep);
  return dock;
}
