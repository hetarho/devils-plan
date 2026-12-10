import { FX, animateClass as animate, banner, burst, flash, sound } from '../../ui/effects.ts';
import { arrive } from '../../ui/motion.ts';
import { PROPS, frameAt } from '../../match/match-art.ts';
import type { SeatModel } from '../../match/match-art.ts';
import type { Surface, View } from '../../match/match-model.ts';

// Cues a match plays once per event, keyed by game id. Each is called once per drawing with the view drawn before
// (undefined on the first drawing, which plays nothing), the view just drawn and the panel.
interface HitSeatCell {
  seat?: SeatModel;
  role?: string;
  tone?: string;
}
interface HitOutcome {
  winners?: { seat: number; name: string; award: number }[];
  contested?: boolean;
  bound?: number;
  split?: boolean;
}
const boardOf = (view: View | undefined, style: string) =>
  (view?.boards as Surface[] | undefined)?.find((board) => board.style === style);
const hitSeats = (view: View | undefined) =>
  (boardOf(view, 'hit-table')?.cells ?? []) as readonly (HitSeatCell | null)[];
const hitMe = (view: View | undefined) => hitSeats(view).find((cell) => cell?.seat?.me)?.seat;
const hitFit = (view: View | undefined) =>
  boardOf(view, 'hit-gauge')?.cells?.find((cell) => cell?.role === 'sum')?.tone;
const hitHand = (view: View | undefined) =>
  (view?.boards as Surface[] | undefined)?.find(
    (board) => board.style === 'card-board' && !(board.cells ?? []).some((cell) => cell?.drop),
  )?.cells?.length ?? 0;
// HIT, STAY cue timings, in ms. A banner leaves 320ms after its hold; the coins at the winning seats wait for it.
const HIT_CUE = {
  settleHold: 1600,
  outHold: 1700,
  bannerLeaves: 320,
  clearRetry: 200,
  clearTries: 15,
  cardSlide: 480,
};
// Calls `play` once no banner is on screen, or gives up after a few tries (the next hand has begun by then).
function whenBannersClear(play: () => void, tries = HIT_CUE.clearTries) {
  if (!document.querySelector('.fx-banner')) {
    play();
    return;
  }
  if (tries > 0)
    setTimeout(() => {
      whenBannersClear(play, tries - 1);
    }, HIT_CUE.clearRetry);
}
type Cue = (before: View | undefined, after: View, panel: HTMLElement) => void;
export const matchCues: Record<string, Cue> = {
  'draw-limit'(before, after, panel) {
    if (!before) return;
    const sameHand = before.round === after.round;
    const seatNode = (index: number) =>
      panel.querySelector<HTMLElement>(
        `[data-match-style="hit-table"] > .match-grid > :nth-child(${String(index + 1)})`,
      );
    // The hand settles: who took the pot and how much, or the split, with coins bursting at each winner's seat.
    const outcome = after.outcome as HitOutcome | undefined;
    const winners = outcome?.winners ?? [];
    const [first] = winners;
    if (after.phase === 'settle' && before.phase !== 'settle' && outcome && first) {
      const mine = winners.some((winner) => hitSeats(after)[winner.seat]?.seat?.me);
      const why = outcome.contested
        ? `제한 ${String(outcome.bound)}에 가장 가까운 합`
        : '나머지가 모두 폴드';
      banner({
        title: outcome.split ? '팟 나눔' : mine ? '팟 획득' : first.name,
        icon: mine ? FX.crown : FX.coin,
        sound: mine ? 'win' : 'coin',
        hold: HIT_CUE.settleHold,
        detail: outcome.split
          ? winners.map((winner) => `${winner.name} ${String(winner.award)}칩`).join(' · ')
          : `팟 ${String(first.award)}칩 · ${why}`,
      });
      // The seats are looked up when the coins fly, since a later view may have drawn them again.
      setTimeout(() => {
        whenBannersClear(() => {
          for (const winner of winners) {
            const node = seatNode(winner.seat);
            if (!node?.offsetParent || !('seatAward' in node.dataset)) continue;
            animate(node, 'hit-win');
            burst(node, 'coins');
          }
        });
      }, HIT_CUE.settleHold + HIT_CUE.bannerLeaves);
    }
    // My chips are gone.
    const meBefore = hitMe(before);
    if (hitMe(after)?.state === 'out' && meBefore && meBefore.state !== 'out') {
      banner({
        title: '탈락',
        detail: '칩을 모두 잃었어요.',
        icon: FX.cracked,
        tone: 'red',
        sound: 'out',
        effect: 'shatter',
        hold: HIT_CUE.outHold,
      });
      flash('red');
    }
    // My sum passes the limit within one hand.
    if (sameHand && hitFit(after) === 'over' && hitFit(before) && hitFit(before) !== 'over') {
      animate(panel.querySelector('[data-match-style="hit-gauge"]'), 'fx-shake');
      flash('red');
      sound('bad');
    }
    // A card I drew slides in from the deck and turns over.
    const drawn = hitHand(after) - hitHand(before);
    if (sameHand && after.phase !== 'settle' && drawn > 0 && drawn < 3) {
      const deck = panel
        .querySelector('[data-match-style="hit-gauge"] [data-role="deck"] > .match-picture')
        ?.getBoundingClientRect();
      const cards = [
        ...panel.querySelectorAll<HTMLElement>(
          '[data-match-style="card-board"]:not(:has(.match-drop)) > .match-grid > *',
        ),
      ].slice(-drawn);
      for (const card of cards) {
        card.classList.remove('match-arrive', 'match-changed');
        // It shows the props card back until it stands edge-on (match.css, hit-card-face).
        card.style.setProperty('--card-back-frame', frameAt(PROPS['card-back']));
        arrive(card, deck, { duration: HIT_CUE.cardSlide });
        animate(card, 'hit-card-turn');
      }
    }
  },
};

