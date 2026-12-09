import type { MatchView } from '@archive/contracts';

/** The fields the hold-bid screen reads from the validated match payload. */
export interface HoldBidView extends Pick<MatchView, 'turn' | 'groups'> {
  layout: 'hold-bid';
  help: string;
  table: {
    stage: 'gather' | 'count' | 'bid' | 'result' | 'finished';
    countEndsAt?: number;
    seats: { id: string; name: string; markers: number }[];
    me?: { index: number };
    last: { winner: string | null; tenths: number } | null;
  };
}

export const HOLD_BID_ATLAS = '/assets/matches/hold-bid-atlas.webp';
export const HOLD_BID_FRAMES = [
  'blue',
  'gold',
  'red',
  'green',
  'purple',
  'teal',
  'board',
  'marker',
] as const;

type Frame = (typeof HOLD_BID_FRAMES)[number];
export const holdBidFrame = (name: Frame) => HOLD_BID_FRAMES.indexOf(name);

export function holdBidOf(match: MatchView | undefined): HoldBidView | undefined {
  return match?.layout === 'hold-bid' && match.table
    ? (match as unknown as HoldBidView)
    : undefined;
}

export function mayHold(game: HoldBidView): boolean {
  return (
    game.table.stage === 'gather' &&
    game.table.me !== undefined &&
    (game.groups?.some((group) =>
      group.controls.some((control) => !control.disabled && control.action?.type === 'hold'),
    ) ??
      false)
  );
}

export function holdBidTenth(tenths: number): string {
  return (tenths / 10).toFixed(1);
}

/** Display the free count separately from the elapsed time that can cost a bid. */
export function holdBidClock({ stage, countEndsAt, last }: HoldBidView['table'], now: number) {
  const count =
    stage === 'count' && countEndsAt !== undefined
      ? Math.max(0, Math.ceil((countEndsAt - now) / 1000))
      : null;
  const tenths =
    stage === 'result' || stage === 'finished'
      ? (last?.tenths ?? 0)
      : stage === 'bid' && countEndsAt !== undefined
        ? Math.max(0, Math.floor((now - countEndsAt) / 100))
        : 0;
  return { count, tenths };
}

export function holdBidResult({ stage, seats, last }: HoldBidView['table']): string {
  if ((stage !== 'result' && stage !== 'finished') || !last) return '';
  const winner = seats.find((seat) => seat.id === last.winner);
  return winner ? `${winner.name} 승리` : '승자 없음';
}
