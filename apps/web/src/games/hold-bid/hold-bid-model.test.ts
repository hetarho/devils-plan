import { describe, expect, it } from 'vitest';
import { holdBidClock, holdBidResult, holdBidTenth, mayHold } from './hold-bid-model.ts';
import type { HoldBidView } from './hold-bid-model.ts';

const table: HoldBidView['table'] = {
  stage: 'gather',
  countEndsAt: 9_000,
  seats: [
    { id: 'a', name: '방장', markers: 1 },
    { id: 'b', name: '손님', markers: 0 },
  ],
  me: { index: 0 },
  last: { winner: 'a', tenths: 23 },
};

describe('hold-bid screen model', () => {
  it('shows the free count separately and displays elapsed bids in whole tenths', () => {
    expect(holdBidClock({ ...table, stage: 'count' }, 4_001)).toEqual({ count: 5, tenths: 0 });
    expect(holdBidClock({ ...table, stage: 'count' }, 8_999)).toEqual({ count: 1, tenths: 0 });
    expect(holdBidClock({ ...table, stage: 'bid' }, 9_299)).toEqual({ count: null, tenths: 2 });
    const ended = holdBidClock({ ...table, stage: 'result' }, 20_000);
    expect(ended).toEqual({ count: null, tenths: 23 });
    expect(holdBidTenth(ended.tenths)).toBe('2.3');
  });

  it('names only the winner during the result and clears it with the next auction', () => {
    expect(holdBidResult({ ...table, stage: 'result' })).toBe('방장 승리');
    expect(holdBidResult({ ...table, stage: 'result', last: { winner: null, tenths: 0 } })).toBe(
      '승자 없음',
    );
    expect(holdBidResult(table)).toBe('');
  });

  it('offers a press only to a seat with the current server hold control', () => {
    const game: HoldBidView = {
      layout: 'hold-bid',
      turn: 'auction/0/0',
      help: '',
      table,
      groups: [{ controls: [{ action: { type: 'hold' } }] }],
    };
    expect(mayHold(game)).toBe(true);
    expect(mayHold({ ...game, groups: [] })).toBe(false);
    expect(mayHold({ ...game, table: { stage: 'gather', seats: [], last: null } })).toBe(false);
    expect(mayHold({ ...game, table: { ...table, stage: 'count' } })).toBe(false);
  });
});
