// 하나와 스물 view (ARCH-7): what one seat or a spectator sees of the table.

import type { Viewer } from '../../types.ts';
import { equationText, HI_LO, SYMBOL } from './cards.ts';
import { discardable, format, heldOf, type HiLoState, type HiLoView } from './model.ts';

const control = (label: string, action: Record<string, unknown>) => ({ label, action });

/**
 * A seat's hidden card, marker and equations stay with their owner until the reveal; a folded seat's never appear. The
 * open cards and operator cards are public (GAMES-26).
 */
export function view(game: HiLoState, viewer: Viewer): HiLoView {
  const me = viewer === 'spectator' ? undefined : game.seats[viewer];
  const done = game.phase === 'finished';
  const mine = me && me.dealt && !me.folded && !me.left && !done ? me : undefined;
  const actingNow = mine && game.actor === viewer;
  const groups: Record<string, unknown>[] = [];
  let toCall = 0;
  if (mine && actingNow && game.phase === 'bet') {
    toCall = Math.max(0, game.bet - mine.put);
    const controls: Record<string, unknown>[] = [];
    if (toCall === 0) controls.push(control('체크', { type: 'check' }));
    else {
      controls.push(control(`콜 ${String(toCall)}`, { type: 'call' }));
      controls.push(control('폴드', { type: 'fold' }));
    }
    const lowest = game.bet + 1;
    if (lowest <= game.cap) {
      controls.push(control(`${String(lowest)}칩으로 레이즈`, { type: 'raise', to: lowest }));
      if (game.cap > lowest)
        controls.push(control(`${String(game.cap)}칩으로 레이즈`, { type: 'raise', to: game.cap }));
    }
    groups.push({ label: '베팅', style: 'hi-lo-bet', keep: true, controls });
  }
  if (mine && actingNow && game.phase === 'discard') {
    groups.push({
      label: '버릴 카드',
      style: 'hi-lo-discard',
      keep: true,
      controls: discardable(mine).map((card) =>
        control(`${SYMBOL[card.kind] ?? ''} 버리기`, { type: 'discard', card: card.id }),
      ),
    });
  }
  const showAll = game.phase === 'reveal' || done;
  const last = game.last;
  const title = done
    ? '하나와 스물 결과'
    : `${String(game.round)}라운드 · ${
        game.phase === 'bet'
          ? `베팅 ${String(game.betting)}`
          : game.phase === 'discard'
            ? '카드 버리기'
            : game.phase === 'equation'
              ? '식 만들기'
              : '공개'
      }`;
  return {
    layout: 'hi-lo',
    title,
    phase: game.phase,
    dueAt: done ? undefined : game.dueAt,
    help: '하이는 20에, 로우는 1에 가까운 식이 이겨요. 카드를 모두 한 번씩 써서 식을 만들고, 곱하기·나누기를 먼저 계산해요. 베팅이 끝나면 하이·로우·스윙 중 하나를 몰래 고르고 90초 안에 식을 내요. 스윙은 두 쪽에서 모두 이겨야 판돈을 모두 가져요. 루트는 적용할 숫자 바로 앞에 놓으세요. 이긴 자리가 없으면 판돈은 다음 라운드로 넘어가요.',
    groups,
    results: game.log.slice(-3),
    table: {
      round: game.round,
      rounds: HI_LO.rounds,
      betting: game.betting,
      pot: game.pot,
      bet: game.bet,
      cap: game.cap,
      actor: game.actor,
      seats: game.seats.map((seat, index) => {
        const revealed = last?.seats.find((entry) => entry.id === seat.id);
        const own = seat === me;
        return {
          id: seat.id,
          name: format(seat),
          bot: seat.bot,
          chips: seat.chips,
          put: seat.put,
          dealt: seat.dealt,
          folded: seat.folded,
          left: seat.left,
          submitted: seat.dealt && !seat.folded && seat.submitted,
          open: seat.dealt ? seat.open : [],
          ops: seat.dealt ? seat.ops : [],
          // the hidden card shows to its owner, and to everyone at the reveal for a seat that stayed in
          hidden:
            own && seat.dealt && !done ? seat.hidden : showAll ? (revealed?.hidden ?? null) : null,
          hasHidden: seat.dealt && !seat.folded && seat.hidden !== null,
          marker: showAll ? (revealed?.marker ?? null) : own ? (seat.marker ?? null) : null,
          rank: done ? seat.rank : undefined,
          me: own,
          index,
        };
      }),
      me: mine && {
        index: viewer,
        hidden: mine.hidden,
        hand: heldOf(mine),
        toCall,
        canCheck: game.phase === 'bet' && actingNow === true && toCall === 0,
        minRaise: game.bet + 1,
        maxRaise: game.cap,
        discarding: game.phase === 'discard' && actingNow === true,
        submitted: mine.submitted,
        marker: mine.marker ?? null,
        equations: mine.equations.map((equation) => ({
          side: equation.side,
          text: equationText(equation.tokens),
          value: equation.value,
        })),
      },
      last: showAll ? last : null,
      ranked: done ? game.ranked : [],
    },
  };
}
