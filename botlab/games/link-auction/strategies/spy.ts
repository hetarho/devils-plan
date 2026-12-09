// Not an entrant: a measuring tool for secret bids. `spy?of=<player spec>` knows the CODE of the player it faces
// (not its random draws): before every decision it runs that player on the same public board a few times with its
// own random source, takes the bids it gets as the forecast, and answers with the best bid against them. Against a
// player whose bid is fixed by the board the forecast is exact; against one that draws its bid it is only a sample
// of the same distribution. `X` against `spy?of=X` is therefore "what X loses to a rival who has read its code".
// Params: of (the player spec; `|` stands for `?` and `;` for `&` inside it), n (forecasts per decision, default 6),
// coin (default 40), lines (default 3).
import { BID, clone, type Board, type Turn } from '../core.ts';
import { rateBids, rateLines } from '../eval.ts';
import { player, type GomokuStrategy } from '../lab.ts';

export default function spy(params: Record<string, string>): GomokuStrategy {
  const coin = Number(params.coin ?? '40');
  const n = Number(params.n ?? '6');
  const lines = Number(params.lines ?? '3');
  const spec = (params.of ?? 'core:expert').replaceAll('|', '?').replaceAll(';', '&');
  let target: GomokuStrategy | null = null;
  return {
    name: 'spy',
    async decide(board: Board, { seat, random, budgetMs }): Promise<Turn> {
      target ??= (await player(spec)) as GomokuStrategy;
      const rival = target;
      const forecast = async (at: Board, count: number): Promise<number[][]> => {
        const bids: number[][] = [];
        for (let index = 0; index < count; index += 1) {
          const turn = await rival.decide({ ...clone(at), turn: 1 - seat }, { seat: 1 - seat, budgetMs, random, memo: {} });
          if (turn.bid) bids.push(turn.bid);
        }
        return bids;
      };
      if (board.phase === BID) return { bid: (rateBids(board, seat, await forecast(board, n), coin)[0] as { bid: number[] }).bid };
      // marking: the line whose auction goes best against the forecast (fewer forecasts a line, to stay in time)
      const nexts = rateLines(board, seat, lines, () => 0);
      let best = nexts[0] as { line: number[] };
      let top = -Infinity;
      for (const entry of nexts) {
        const next: Board = { ...board, marks: entry.line, phase: BID, turn: seat };
        const value = (rateBids(next, seat, await forecast(next, Math.max(1, Math.floor(n / 2))), coin)[0] as { value: number }).value;
        if (value > top) {
          top = value;
          best = entry;
        }
      }
      return { line: best.line };
    },
  };
}
