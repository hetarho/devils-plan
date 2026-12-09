// Decision-time tail of deep against the ported expert under the current machine load.
import { DONE, SETUP, duelBoard, play, type Board } from '../../core.ts';
import { expertTurn } from '../../expert.ts';
import { seeded } from '../../../../kit/types.ts';
import deep from '../deep.ts';

const strategy = deep(Object.fromEntries(new URLSearchParams(process.argv[2] ?? '')));
const times: number[] = [];
let gcLike = 0;
for (let g = 0; g < Number(process.argv[3] ?? 6); g += 1) {
  const random = seeded(g * 13 + 1);
  const memo = {};
  const board: Board = duelBoard(g % 2);
  while (board.phase !== DONE) {
    if (board.turn === 0 || board.phase === SETUP) {
      const t0 = performance.now();
      const c0 = process.cpuUsage();
      const turn = strategy.decide(board, { seat: board.turn, budgetMs: 100, random, memo }) as never;
      const took = performance.now() - t0;
      const cpu = process.cpuUsage(c0);
      if (took > 100) console.log(`slow ${took.toFixed(0)} ms wall, ${((cpu.user + cpu.system) / 1000).toFixed(0)} ms cpu, walls ${board.built}`);
      times.push(took);
      play(board, turn);
    } else play(board, expertTurn(board, random));
  }
}
void gcLike;
times.sort((a, b) => a - b);
const q = (f: number): string => (times[Math.floor(f * (times.length - 1))] as number).toFixed(0);
console.log(`n=${times.length} mean=${(times.reduce((a, b) => a + b, 0) / times.length).toFixed(1)} p50=${q(0.5)} p90=${q(0.9)} p99=${q(0.99)} max=${q(1)}`);
