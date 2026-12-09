// Prints the replica's hit/miss tally per rival seat after one first board: trio at seat 0 vs given rivals.
import { DONE, SETUP, play, setupKinds, trioBoard, type Turn } from '../../core.ts';
import { expertTurn, placements } from '../../expert.ts';
import { seeded } from '../../../../kit/types.ts';
import make from '../trio.ts';
const kind = process.argv[2] ?? 'expert';
for (let seed = 1; seed <= Number(process.argv[3] ?? 2); seed += 1) {
  const r = seeded(seed);
  const s = [make({}), kind === 'trio' ? make({}) : null, null];
  const memos = [{}, {}, {}] as Record<string, unknown>[];
  const b = trioBoard();
  while (b.phase !== DONE) {
    let t: Turn;
    if (b.phase === SETUP) { const kinds = setupKinds(b); const pool = placements(b, b.turn).slice(0, 8); t = { kind: kinds[0] as number, place: (pool[Math.floor(r() * pool.length)] as { cell: number }).cell }; }
    else { const st = s[b.turn]; t = st ? (st.decide(b, { seat: b.turn, budgetMs: 100, random: r, memo: memos[b.turn] as Record<string, unknown> }) as Turn) : expertTurn(b); }
    play(b, t);
  }
  console.log(seed, 'order', b.result?.order.join(','), 'seat0 hit', JSON.stringify(memos[0]?.hit), 'miss', JSON.stringify(memos[0]?.miss), kind === 'trio' ? `seat1 hit ${JSON.stringify(memos[1]?.hit)} miss ${JSON.stringify(memos[1]?.miss)}` : '');
}
