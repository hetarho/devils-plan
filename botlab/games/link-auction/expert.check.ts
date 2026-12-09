// Checks the ported bot against the engine's own, decision by decision, at every level.
//   node botlab/games/link-auction/expert.check.ts [games per level=40]
// One seat is the engine's computer at the level, the other a "person" that this script plays (with the port at the
// same level and its own random source). Before the engine's computer acts, the port predicts its line and its bid
// from a copy of the engine's random state; then the engine acts and the two are compared.
import { seeded } from '../../kit.ts';
import { play, type Board } from './core.ts';
import { act, advance, engine, toBoard } from './engine.ts';
import { LEVELS, bidPlan, drawFrom, engineDraw, targetLine, type Level } from './expert.ts';

const games = Number(process.argv[2] ?? '40');
const counts: string[] = [];
for (const [name, level] of Object.entries(LEVELS) as [string, Level][]) {
  let lines = 0;
  let bids = 0;
  for (let game = 0; game < games; game += 1) {
    // the computer sits in room seat 0 in even games and 1 in odd ones
    const infos = [0, 1].map((seat) => (seat === game % 2 ? { name: 'bot', bot: true, botDifficulty: name as never } : { name: 'person', bot: false }));
    let state = engine.create({}, 500 + game, infos, 0).state;
    const bot = state.seats.findIndex((seat) => seat.bot);
    const mine = drawFrom(seeded(game * 53 + 11));
    let guard = 0;
    while (state.phase !== 'finished') {
      guard += 1;
      if (guard > 500) throw new Error('game did not end');
      const round = state.round;
      const draw = engineDraw(state.rng.value);
      let board: Board = toBoard(state);
      let line: number[] | null = null;
      if (state.selector === bot) {
        line = targetLine(board, bot, level, draw);
        play(board, { line });
      } else {
        state = act(state, 1 - bot, { line: targetLine(board, 1 - bot, level, mine) });
        board = toBoard(state);
      }
      const bid = bidPlan(board, bot, level, draw);
      const person = bidPlan(board, 1 - bot, level, mine);
      state = advance(state);
      if (line && state.marks.join('.') !== line.join('.')) throw new Error(`${name} game ${String(game)} round ${String(round)}: line ${state.marks.join('.')} (engine) vs ${line.join('.')} (port)`);
      if (line) lines += 1;
      const theirs = state.seats[bot]?.bid;
      if (!theirs) throw new Error('the engine bot did not bid');
      if (theirs.join('.') !== bid.join('.')) throw new Error(`${name} game ${String(game)} round ${String(round)}: bid ${theirs.join('.')} (engine) vs ${bid.join('.')} (port)`);
      bids += 1;
      state = act(state, 1 - bot, { bid: person });
    }
  }
  counts.push(`${name} ${String(lines)} lines + ${String(bids)} bids`);
}
console.log(`ok: the port plays the engine bot's decisions exactly: ${counts.join(', ')}`);
