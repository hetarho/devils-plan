// Turns "these options in this position" into one question for a model, the same way offline (ask.ts) and in a
// game (chooser.ts), so that what was measured offline is exactly what plays.
import type { Ask } from './models.ts';
import type { GameModel, Random } from './types.ts';

export interface Candidate<Turn> {
  /** The option's name (the player spec that proposed the turn). */
  name: string;
  turn: Turn;
}

export interface Question<Turn> {
  /** The model request, without the model id. */
  ask: Omit<Ask, 'model'>;
  /** The candidates in the order they were listed: answer key o<n> is listed[n-1]. */
  listed: Candidate<Turn>[];
}

/**
 * Builds the question. Candidates must already be distinct turns. `labels` renames options for the model (a style
 * name instead of a file name); without a label an option is listed by its turn alone.
 */
export function question<State, Turn>(
  model: GameModel<State, Turn>,
  state: State,
  seat: number,
  candidates: readonly Candidate<Turn>[],
  promptName: string,
  random: Random,
  labels: ReadonlyMap<string, string> = new Map(),
): Question<Turn> {
  const prompt = model.prompts[promptName];
  if (!prompt) throw new Error(`unknown prompt "${promptName}": the game model has ${Object.keys(model.prompts).join(', ')}`);
  const listed = [...candidates];
  // the card shows only what the seat may see
  if (model.view) state = model.view(state, seat);
  if (prompt.order === 'shuffled') {
    for (let at = listed.length - 1; at > 0; at -= 1) {
      const other = Math.floor(random() * (at + 1));
      [listed[at], listed[other]] = [listed[other] as Candidate<Turn>, listed[at] as Candidate<Turn>];
    }
  }
  const options = Object.fromEntries(
    listed.map((candidate, at) => {
      const label = labels.get(candidate.name);
      const head = label ? `[${label}] ` : '';
      const after =
        prompt.shows === 'reply' && model.card.reply
          ? model.card.reply(state, seat, candidate.turn)
          : model.card.outcome(state, seat, candidate.turn);
      return [`o${String(at + 1)}`, `${head}${model.card.turn(state, candidate.turn)} → ${after}`];
    }),
  );
  return {
    ask: {
      state: [`${model.card.rules}\n${prompt.guide}`, model.card.board(state, seat), model.card.standing(state, seat)].join('\n\n'),
      instructions: prompt.instructions,
      options,
    },
    listed,
  };
}

/** Parses "name=label;name=label". */
export const labelMap = (text: string): Map<string, string> =>
  new Map(
    text
      .split(';')
      .filter(Boolean)
      .map((pair) => {
        const at = pair.lastIndexOf('=');
        return [pair.slice(0, at), pair.slice(at + 1)] as [string, string];
      }),
  );
