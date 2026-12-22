import type { HoldBidView as ContractHoldBidView, MatchView } from '@archive/contracts';

// The screen entry reads these from select.ts, so the model stays out of the first download (ARCH-10).
export { holdBidOf } from './select.ts';

/** The fields the hold-bid screen reads from the validated match payload. */
type ContractTable = ContractHoldBidView['table'];
export interface HoldBidView
  extends Pick<MatchView, 'turn' | 'groups'>, Pick<ContractHoldBidView, 'layout' | 'help'> {
  table: Pick<ContractTable, 'stage' | 'countEndsAt'> & {
    seats: Pick<ContractTable['seats'][number], 'id' | 'name' | 'markers'>[];
    me?: Pick<NonNullable<ContractTable['me']>, 'index'>;
    last: Pick<NonNullable<ContractTable['last']>, 'winner' | 'tenths'> | null;
  };
}

export const HOLD_BID_ATLAS = '/assets/matches/hold-bid-atlas.webp';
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

/** The verdict of a closed auction in two parts, so that only the winner's name ever gives way. */
export function holdBidVerdict({ stage, seats, last }: HoldBidView['table']) {
  if ((stage !== 'result' && stage !== 'finished') || !last) return { name: '', verdict: '' };
  const winner = seats.find((seat) => seat.id === last.winner);
  return winner ? { name: winner.name, verdict: ' 승리' } : { name: '', verdict: '승자 없음' };
}

export function holdBidResult(table: HoldBidView['table']): string {
  const { name, verdict } = holdBidVerdict(table);
  return name + verdict;
}
