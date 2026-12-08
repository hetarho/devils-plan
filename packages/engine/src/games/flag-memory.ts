// Flags Around the World (만국기), ported from games/flags.mjs and the quiz flow of server.mjs (ARCH-7, ARCH-13):
// flags flash in a repeated order, a blank interval follows, then an image-only board is answered within a
// minute and every correct pick earns a fraction (GAMES-8). A tie for the fewest hits plays one more round.

import { levelValues } from '../levels.ts';
import { createRng, shuffle } from '../rng.ts';
import { challenge, grid, memory, option, pickInput, range, tile, type Tile } from '../toolkit.ts';
import { observationEngine, type ObservationPuzzle } from './shared/observation.ts';

export const ENGINE_VERSION = 3;

const flagGroups = [
  'at pl mc id lv',
  'nl lu fr ru sk si hr rs py',
  'de be ro md ad',
  'it ie ci gn ml ng mx sn cm',
  'gh bo lt bj mm et',
  'cl cz ph cu pr pa do',
  'no is fi se dk fo',
  'gb au nz fj ws us my lr',
  'uy ar sv hn ni gt cr gr',
  'co ec ve am bg hu ir in ne',
  'bd jp kr vn cn ch tn tr al br za es pt',
  'bh qa ae kw om jo ps so',
].map((group) => group.split(' '));

/** The broadcast waits five seconds between the last flag and the answer board. */
const BLANK_MS = 5000;
/** How long the answer board stays open. */
const ANSWER_WINDOW_MS = 60000;
/** The answer board only lays out its choices: nine in three columns, twelve and sixteen in four, 25 in five. */
const answerColumns = (choices: number): number => (choices <= 9 ? 3 : choices <= 16 ? 4 : 5);

function flagCell(code: string, action?: string): Tile & { image: string } {
  return { ...tile('', 'flag', action), image: `/assets/flags/${code}.png` };
}

function flagMemory(
  rng: ReturnType<typeof createRng>,
  level: string,
  history: string[][],
): ObservationPuzzle {
  // Every game-difficulty value comes from the shared level table (GAMES-21); the flash time is in seconds.
  const values = levelValues('flag-memory', level);
  const [seen, choices, picks, seconds, repeats] = [
    values.seen,
    values.choices,
    values.picks,
    values.duration,
    values.repeats,
  ] as number[] as [number, number, number, number, number];
  const lookalike = Boolean(values.lookalike);
  const duration = Math.round(seconds * 1000);
  const columns = answerColumns(choices);
  const pool = shuffle(rng, flagGroups.flat());
  const recent = new Set(history.flat());
  const sequence = [
    ...pool.filter((code) => !recent.has(code)),
    ...pool.filter((code) => recent.has(code)),
  ].slice(0, seen);
  history.push(sequence);
  if (history.length > 4) history.shift();
  // As in the broadcast, only `picks` of the flags that were shown are on the answer board. The rest of the board was never shown.
  const solution = shuffle(rng, sequence).slice(0, picks);
  const observed = new Set(sequence);
  const unseen = pool.filter((code) => !observed.has(code));
  // Look-alikes (GAMES-8): the wrong options come first from the groups of the targets, then from the other flags.
  const targetGroups = flagGroups.filter((group) => group.some((code) => solution.includes(code)));
  const near = new Set(targetGroups.flat());
  const wrong = lookalike
    ? [...unseen.filter((code) => near.has(code)), ...unseen.filter((code) => !near.has(code))]
    : unseen;
  const options = shuffle(rng, [...solution, ...wrong.slice(0, choices - picks)]);
  const slides = sequence.map((code) => memory(duration, [], [grid(1, [flagCell(code)])]));
  const built = challenge(
    `앞에서 본 국기 ${String(picks)}개를 찾으세요.`,
    pickInput(
      options.map((code) => option(code, '')),
      picks,
      { min: 1, embedded: true },
    ),
    solution,
    {
      memory: [...range(repeats).flatMap(() => slides), memory(BLANK_MS, [])],
      grids: [
        grid(
          columns,
          options.map((code) => flagCell(code, code)),
        ),
      ],
    },
  );
  return { ...built, picks, view: { ...built.view, answerWindow: ANSWER_WINDOW_MS } };
}

function quiz(
  seed: number,
  rounds: number,
  level: string,
  history: unknown[],
): ObservationPuzzle[] {
  const rng = createRng(seed);
  return Array.from({ length: rounds }, () => flagMemory(rng, level, history as string[][]));
}

const engine = observationEngine({ id: 'flag-memory', version: ENGINE_VERSION, quiz });

export default engine;
