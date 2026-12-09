// Monte Carlo judging of turns: play a turn, finish the game many times with the game's cheap noisy policy, and
// average what the seat ends with. It is the lab's yardstick for "how good was this turn really": it depends on no
// one evaluation function, so it can grade strategies that disagree. It is slow, so it is for offline analysis and
// not for a strategy's own turn.
import { seen, type GameModel, type Random, type Strategy } from './types.ts';

/** How noisy playouts are by default: enough that playouts differ, not so much that play stops making sense. */
export const NOISE = 0.25;

/** Finishes a copy of the state with the playout policy and returns it. */
export function playout<State, Turn>(model: GameModel<State, Turn>, state: State, random: Random, noise = NOISE): State {
  const at = model.clone(state);
  let guard = 0;
  while (!model.over(at)) {
    guard += 1;
    if (guard > 5000) throw new Error('playout did not end');
    model.play(at, model.policy(at, random, noise));
  }
  return at;
}

/** Mean utility for `seat` of each turn over `playouts` playouts. */
export function judge<State, Turn>(
  model: GameModel<State, Turn>,
  state: State,
  seat: number,
  turns: readonly Turn[],
  playouts: number,
  random: Random,
  noise = NOISE,
): number[] {
  return turns.map((turn) => {
    if (model.imagine) {
      // hidden information: every playout starts from a fresh draw of what the seat cannot see
      let total = 0;
      for (let index = 0; index < playouts; index += 1) {
        const next = model.imagine(state, seat, random);
        model.play(next, turn);
        total += model.utility(model.over(next) ? next : playout(model, next, random, noise), seat);
      }
      return total / playouts;
    }
    const next = model.clone(state);
    model.play(next, turn);
    if (model.over(next)) return model.utility(next, seat);
    let total = 0;
    for (let index = 0; index < playouts; index += 1) total += model.utility(playout(model, next, random, noise), seat);
    return total / playouts;
  });
}

/**
 * `judge` with a stronger yardstick: playouts are played by a strategy (a strong player on a small time budget)
 * instead of the game's cheap policy, which only supplies the noise (with chance `noise` a turn is the policy's
 * stray turn). Use it when the options being compared are stronger than the cheap policy: playouts cannot credit a
 * turn whose point the players in the playout would not find. Many times slower than `judge`.
 *
 * With `own`, the seat itself keeps playing by `own[i].strategy` after turn `i` (rivals still by `player`, and only
 * rivals stray): the value is then "commit to this option from here on", which is the fair way to compare styles or
 * whole strategies: a shared playout player favours the option that plays most like itself.
 */
export async function judgeBy<State, Turn>(
  model: GameModel<State, Turn>,
  player: Strategy<State, Turn>,
  budgetMs: number,
  state: State,
  seat: number,
  turns: readonly Turn[],
  playouts: number,
  random: Random,
  noise = NOISE,
  own?: readonly { strategy: Strategy<State, Turn>; budgetMs: number }[],
): Promise<number[]> {
  const values: number[] = [];
  for (const [which, turn] of turns.entries()) {
    const mine = own?.[which];
    let total = 0;
    for (let index = 0; index < playouts; index += 1) {
      const at = model.imagine ? model.imagine(state, seat, random) : model.clone(state);
      model.play(at, turn);
      const memos = new Map<number, Record<string, unknown>>();
      let guard = 0;
      while (!model.over(at)) {
        guard += 1;
        if (guard > 5000) throw new Error('playout did not end');
        const mover = model.turn(at);
        const committed = mine !== undefined && mover === seat;
        let next: Turn;
        if (!committed && random() < noise) next = model.policy(at, random, 1);
        else {
          let memo = memos.get(mover);
          if (!memo) memos.set(mover, (memo = {}));
          next = committed
            ? await mine.strategy.decide(seen(model, at, mover), { seat: mover, budgetMs: mine.budgetMs, random, memo })
            : await player.decide(seen(model, at, mover), { seat: mover, budgetMs, random, memo });
        }
        model.play(at, next);
      }
      total += model.utility(at, seat);
    }
    values.push(total / playouts);
  }
  return values;
}
