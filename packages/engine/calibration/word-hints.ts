// How many hints a Hidden Word stage takes and how it ends, for computer presenters on one score edition (GAMES-16,
// GAMES-20, T272). Every seat is a computer of the given level, so the figures come from the engine's own bot
// presenters and guessers with no reference player; the all-bot table is the only place a stage's hint count can be
// read without a person's timing.
//
//   WORD_EDITION=<id> node packages/engine/calibration/word-hints.ts [--matches 200] [--seed 1] [--levels normal] [--seats 3]
//     [--dir <folder with scores.bin and association.json.gz>] [--bank original] [--everyday <rank>]
//
// `--everyday <rank>` also reports the share of computer hints, and of automatic clues, that are everyday words: a word
// whose place in the vocabulary is under the rank, an answer (`EVERYDAY_RANK` in word-data/presenter_hints.py), or one of
// the everyday added words the edition's table names (GAMES-30).
//
// `--answers <file>` presents each word of the file (one per line) instead of playing matches: computer presenters and
// guessers of the level take it through its stages, `--matches` times with other seeds (T443). It reports, per word and
// stage, the hints until guessing starts, how often only the automatic clue starts it, and the stage the word is solved.
//
// `--dir` plays another 500-answer table (the directional-only study table) under its own edition id. `--bank original`
// keeps the envelopes to the first 500 answers of the edition, so a 2,012-answer edition is read on the original bank.
//
// A stage ends when a hint scores 95% or more (the transition), or at the hint limit when the closest word is shown
// automatically (the fallback). Matches differ by seed only; the same seeds run on every edition so the comparison
// pairs the matches. The interval is a 95% percentile bootstrap over matches (10,000 draws, fixed seed).

import { pathToFileURL } from 'node:url';
import { readFileSync, realpathSync } from 'node:fs';
import engine, {
  type WordCompassOptions,
  type WordCompassState,
} from '../src/games/word-compass.ts';
import type { SeatInfo } from '../src/types.ts';
import { type BotLevel, BOT_LEVEL_IDS, isBotLevel } from '../src/bots.ts';
import { createRng, int } from '../src/rng.ts';
import { LEGACY_WORD_EDITION } from '../src/games/word-compass.ts';
import { setWordData } from '../src/games/word-compass.ts';
import { type LoadedWordEdition, readWordEdition, registerWordEdition } from './word-data.ts';
import { wordEditionFromEnv } from './reference-bluff-word.ts';

export interface StageSummary {
  stages: number;
  meanHints: number;
  interval95: [number, number];
  /** Shares of stages that ended on a hint of 95% or more, and on the automatic closest word. */
  transition: number;
  fallback: number;
  /** With `--everyday`: shares of the computer presenters' hints and of the automatic clues that are everyday words. */
  everydayHints?: number | null;
  everydayClues?: number | null;
}

export interface HintReport {
  edition: string;
  level: string;
  matches: number;
  seats: number;
  overall: StageSummary;
  byStage: Record<string, StageSummary>;
}

const STEP_CAP = 20_000;

/**
 * Plays one all-computer match and returns the closed stages as `[stage, hints, endedBy, words]`, the words being the
 * stage's hints in the order shown; after a fallback the last one is the automatic clue.
 */
export function playStages(
  seed: number,
  level: BotLevel,
  seats: number,
  edition: string | undefined,
  exclude: readonly string[] = [],
): [number, number, 'transition' | 'fallback', string[]][] {
  const players: SeatInfo[] = Array.from({ length: seats }, (_, index) => ({
    name: `bot${String(index)}`,
    bot: true,
    botDifficulty: level,
  }));
  const options: WordCompassOptions & { botDifficulty: string } = {
    difficulty: '3',
    botDifficulty: level,
    ...(edition !== undefined && { edition }),
    ...(exclude.length > 0 && { exclude }),
  };
  let { state, deadline } = engine.create(options, seed, players, 0);
  let now = 0;
  const closed: [number, number, 'transition' | 'fallback', string[]][] = [];
  for (let step = 0; step < STEP_CAP && state.phase !== 'finished'; step += 1) {
    now = deadline ?? now + 1000;
    const before = state.phase;
    ({ state, deadline } = engine.advance(state, now));
    const game: WordCompassState = state;
    if (before === 'hints' && game.phase === 'guesses') {
      const stageHints = game.hints.filter((hint) => hint.stage === game.stage);
      const last = stageHints.at(-1);
      closed.push([
        game.stage,
        stageHints.length,
        last?.automatic ? 'fallback' : 'transition',
        stageHints.map((hint) => hint.word),
      ]);
    }
  }
  if (state.phase !== 'finished') throw new Error(`match ${String(seed)} did not finish`);
  return closed;
}

interface Row {
  stage: number;
  hints: number;
  end: 'transition' | 'fallback';
  match: number;
  words: string[];
}

function everydayShares(rows: Row[], everyday: (word: string) => boolean) {
  const share = (words: string[]) =>
    words.length ? words.filter(everyday).length / words.length : null;
  const clue = (row: Row) => (row.end === 'fallback' ? row.words.slice(-1) : []);
  return {
    everydayHints: share(
      rows.flatMap((row) => row.words.slice(0, row.words.length - clue(row).length)),
    ),
    everydayClues: share(rows.flatMap(clue)),
  };
}

function summarize(
  rows: Row[],
  matches: number,
  everyday?: (word: string) => boolean,
): StageSummary {
  const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
  const byMatch = Array.from({ length: matches }, (_, match) =>
    rows.filter((row) => row.match === match).map((row) => row.hints),
  );
  const rng = createRng(20261210);
  const draws = Array.from({ length: 10_000 }, () => {
    const picked = Array.from({ length: matches }, () => byMatch[int(rng, 0, matches - 1)] ?? []);
    return mean(picked.flat());
  }).sort((a, b) => a - b);
  return {
    stages: rows.length,
    meanHints: mean(rows.map((row) => row.hints)),
    interval95: [draws[250] ?? NaN, draws[9749] ?? NaN],
    transition: rows.filter((row) => row.end === 'transition').length / rows.length,
    fallback: rows.filter((row) => row.end === 'fallback').length / rows.length,
    ...(everyday && everydayShares(rows, everyday)),
  };
}

export function hintReport(
  edition: string | undefined,
  level: BotLevel,
  matches: number,
  seed: number,
  seats: number,
  {
    dir,
    bank,
    everydayRank,
  }: {
    dir?: string | undefined;
    bank?: string | undefined;
    everydayRank?: number | undefined;
  } = {},
): HintReport {
  let id = edition;
  let loaded: LoadedWordEdition;
  if (dir !== undefined) {
    id = `table:${dir}`;
    loaded = readWordEdition(LEGACY_WORD_EDITION, { dir });
    setWordData(loaded.data, id);
  } else loaded = registerWordEdition(edition);
  const answers = Object.keys(loaded.table.answers);
  const exclude = bank === 'original' ? answers.slice(500) : [];
  let everyday: ((word: string) => boolean) | undefined;
  if (everydayRank !== undefined) {
    const { words, added } = loaded.table;
    const common = new Set([
      ...words.slice(0, everydayRank),
      ...(added ? words.slice(added.first, added.first + added.everyday) : []),
      ...answers,
    ]);
    everyday = (word) => common.has(word);
  }
  const rows: Row[] = [];
  for (let match = 0; match < matches; match += 1) {
    for (const [stage, hints, end, words] of playStages(seed + match, level, seats, id, exclude)) {
      rows.push({ stage, hints, end, match, words });
    }
  }
  const byStage: Record<string, StageSummary> = {};
  for (const stage of [...new Set(rows.map((row) => row.stage))].sort()) {
    byStage[String(stage)] = summarize(
      rows.filter((row) => row.stage === stage),
      matches,
      everyday,
    );
  }
  return {
    edition: `${id ?? 'legacy-500'}${bank === 'original' ? ' (original 500-answer bank)' : ''}`,
    level,
    matches,
    seats,
    overall: summarize(rows, matches, everyday),
    byStage,
  };
}

export interface AnswerStages {
  answer: string;
  /** Mean hints until guessing starts, by stage, over the plays that reached the stage. */
  hints: number[];
  /** Plays, by stage, whose guessing only the automatic clue started. */
  fallbacks: number[];
  /** Plays that ended at each stage: solved there, or shown after the last one. */
  solved: number[];
  unsolved: number;
}

/**
 * Presents `answer` through its stages to computer seats, whatever the envelopes held: a match is played to its first
 * hint stage, the hidden word is replaced, and it goes on until that word is shown.
 */
export function playAnswer(
  answer: string,
  level: BotLevel,
  plays: number,
  seed: number,
  seats: number,
  edition: string | undefined,
): AnswerStages {
  const hints: number[][] = [[], [], []];
  const fallbacks = [0, 0, 0];
  const solved = [0, 0, 0];
  let unsolved = 0;
  const players: SeatInfo[] = Array.from({ length: seats }, (_, index) => ({
    name: `bot${String(index)}`,
    bot: true,
    botDifficulty: level,
  }));
  for (let play = 0; play < plays; play += 1) {
    let { state, deadline } = engine.create(
      {
        difficulty: '3',
        botDifficulty: level,
        ...(edition !== undefined && { edition }),
      },
      seed + play,
      players,
      0,
    );
    let now = 0;
    let replaced = false;
    let done = false;
    for (let step = 0; step < STEP_CAP && !done; step += 1) {
      if (!replaced && state.phase === 'hints') {
        state = { ...state, secret: answer };
        replaced = true;
      }
      now = deadline ?? now + 1000;
      const before = state.phase;
      ({ state, deadline } = engine.advance(state, now));
      const game: WordCompassState = state;
      if (!replaced) continue;
      if (before === 'hints' && game.phase === 'guesses') {
        const shown = game.hints.filter((hint) => hint.stage === game.stage);
        hints[game.stage - 1]?.push(shown.length);
        if (shown.at(-1)?.automatic)
          fallbacks[game.stage - 1] = (fallbacks[game.stage - 1] ?? 0) + 1;
      }
      if (game.phase === 'scored' && game.showSecret) {
        if (game.history.at(-1)?.presenterPoints === 0)
          solved[game.stage - 1] = (solved[game.stage - 1] ?? 0) + 1;
        else unsolved += 1;
        done = true;
      }
    }
    if (!done) throw new Error(`the word ${answer} was not shown`);
  }
  return {
    answer,
    hints: hints.map((values) =>
      values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0,
    ),
    fallbacks,
    solved,
    unsolved,
  };
}

const given = (value: string | undefined): string | undefined =>
  value === undefined || value === '' ? undefined : value;

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(realpathSync(entry)).href) {
  const flags: Record<string, string> = {
    matches: '200',
    seed: '1',
    levels: 'normal',
    seats: '3',
    dir: '',
    bank: '',
    everyday: '',
    answers: '',
  };
  const argv = process.argv.slice(2);
  for (let index = 0; index < argv.length; index += 2) {
    const name = (argv[index] ?? '').replace(/^--/, '');
    if (!(name in flags)) throw new Error(`unknown option ${argv[index] ?? ''}`);
    flags[name] = argv[index + 1] ?? '';
  }
  const levels = (flags.levels ?? '').split(',');
  if (!levels.every(isBotLevel)) throw new Error(`levels are ${BOT_LEVEL_IDS.join(', ')}`);
  const listed = given(flags.answers);
  const reports = levels.map((level) => {
    if (listed !== undefined) {
      const edition = wordEditionFromEnv();
      registerWordEdition(edition);
      return {
        level,
        answers: readFileSync(listed, 'utf8')
          .split('\n')
          .filter(Boolean)
          .map((answer) =>
            playAnswer(
              answer,
              level,
              Number(flags.matches),
              Number(flags.seed),
              Number(flags.seats),
              edition,
            ),
          ),
      };
    }
    return hintReport(
      wordEditionFromEnv(),
      level,
      Number(flags.matches),
      Number(flags.seed),
      Number(flags.seats),
      {
        dir: given(flags.dir),
        bank: given(flags.bank),
        everydayRank: flags.everyday ? Number(flags.everyday) : undefined,
      },
    );
  });
  console.log(JSON.stringify(reports, null, 1));
}
