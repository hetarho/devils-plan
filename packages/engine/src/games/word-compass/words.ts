import { required } from '../shared/required.ts';

export const THRESHOLD = 95;

// ---- the word data ------------------------------------------------------------------------------------------------

/** The parsed association file: the noun vocabulary and, per envelope word, its closest hints and a bot shortlist. */
export interface WordTable {
  words: readonly string[];
  answers: Readonly<Record<string, { nearest: readonly number[]; botHints?: readonly number[] }>>;
}

/** A word table with its score rows, in half points or in tenths of a point. */
export interface WordData extends WordTable {
  /** Cells per percentage point: 2 for a half-point table, 10 for a tenths table. A table without it is 2. */
  steps?: number;
  /**
   * The raw stored cell of vocabulary word `hint` against the answer in column `column` of `answers`, an integer of
   * 0 to 100 × `steps`. The name is from the first layout, one byte a cell; a tenths cell holds up to 1000.
   */
  byte(hint: number, column: number): number;
}

const HALF_POINTS = 2;
export const stepsOf = (source: Pick<WordData, 'steps'>): number => source.steps ?? HALF_POINTS;

/** THRESHOLD in the table's own integer cells, so a threshold test compares cells and never a fraction. */
export const thresholdCell = (source: Pick<WordData, 'steps'>): number =>
  THRESHOLD * stepsOf(source);

interface WordIndex {
  data: WordData;
  wordIndex: Map<string, number>;
  answerWords: string[];
  answerColumns: Map<string, number>;
  /** The answers a new game may deal, worked out at the first deal on the edition. */
  dealable?: readonly string[];
}

/** The edition of the original 500-answer table: a game dealt before editions existed has no edition field. */
export const LEGACY_WORD_EDITION = 'legacy-500';

/** The edition every new game is dealt from once its data, versioning and replay checks passed (T272, T433). */
export const CURRENT_WORD_EDITION = 'expanded-2012-v2-tenths';

// Each loaded edition is kept beside the others by id; a match names its edition once, at its deal, and every later
// read goes through that id. Nothing here is "the active edition", so matches of two editions can run side by side.
const editions = new Map<string, WordIndex>();

/**
 * Hands the engine one edition of its word data; the server calls it once per edition at boot, a test before its first
 * match. Without an id it is the original edition. Loading an id again replaces that edition only.
 */
export function setWordData(data: WordData, edition: string = LEGACY_WORD_EDITION): void {
  const answerWords = Object.keys(data.answers);
  editions.set(edition, {
    data,
    wordIndex: new Map(data.words.map((word, index) => [word, index])),
    answerWords,
    answerColumns: new Map(answerWords.map((word, column) => [word, column])),
  });
}

// A new game on an edition after the original deals only answers that at least this many hints score above THRESHOLD
// for, so a presenter has enough to give (GAMES-22, owner 261216). The answer itself, a hint that contains it and a
// hint at exactly THRESHOLD do not count. The original table keeps its whole bank, so the version-4 records still replay.
const DEALABLE_WORDS = 10;

export function dealableWords(edition: string, index: WordIndex): readonly string[] {
  if (edition === LEGACY_WORD_EDITION) return index.answerWords;
  const { data: source } = index;
  const threshold = thresholdCell(source);
  // `nearest` runs from the closest word down, so it is read only until the first word that is not above the threshold.
  index.dealable ??= index.answerWords.filter((answer, column) => {
    let count = 0;
    for (const hint of required(source.answers[answer], 'answer').nearest) {
      if (required(source.words[hint], 'word').includes(answer)) continue;
      if (source.byte(hint, column) <= threshold) return false;
      count += 1;
      if (count >= DEALABLE_WORDS) return true;
    }
    return false;
  });
  return index.dealable;
}

/** The answers a new game on the loaded edition may deal (GAMES-22). */
export const dealableAnswers = (edition: string): readonly string[] => {
  const found = editions.get(edition);
  if (!found) throw new Error(`Hidden Word score edition ${edition} is not loaded`);
  return dealableWords(edition, found);
};

/** Whether the edition's data is loaded, so a caller can refuse a start or a restore naming one that is not. */
export const hasWordEdition = (edition: string): boolean => editions.has(edition);

/** Word data over the whole score matrix, one row per vocabulary word and one cell per answer, in answer order. */
export const wordDataFrom = (
  table: WordTable,
  scores: Uint8Array | Uint16Array,
  steps: number = HALF_POINTS,
): WordData => {
  const width = Object.keys(table.answers).length;
  return { ...table, steps, byte: (hint, column) => scores[hint * width + column] ?? 0 };
};

/** The edition a match plays with: its own pin, or the original for a game saved before the pin existed. */
export const editionOf = (game: { edition?: string | undefined }): string =>
  game.edition ?? LEGACY_WORD_EDITION;

// An edition that is not loaded is refused, never replaced by another: the scores would no longer be the match's own.
export const data = (game: { edition?: string | undefined }): WordIndex => {
  const edition = editionOf(game);
  const found = editions.get(edition);
  if (!found) throw new Error(`Hidden Word score edition ${edition} is not loaded`);
  return found;
};

/** The raw cell of a hint against the hidden word, an integer in the steps of the match's edition. */
function cellOf(game: { edition?: string | undefined }, secret: string, hint: string): number {
  const { data: source, wordIndex, answerColumns } = data(game);
  return source.byte(
    required(wordIndex.get(hint), 'hint word'),
    required(answerColumns.get(secret), 'answer word'),
  );
}

/** The similarity of a hint to the hidden word, 0–100 in the steps of the match's edition. */
export const similarity = (
  game: { edition?: string | undefined },
  secret: string,
  hint: string,
): number => cellOf(game, secret, hint) / stepsOf(data(game).data);

/**
 * How far a shown score is from the one the hint would have for `answer`, in the edition's integer cells: tenths have
 * no exact binary fraction, so a difference or a sum of percentages could miss a limit or a tie by a rounding error.
 */
export const scoreGap = (
  game: { edition?: string | undefined },
  answer: string,
  hint: string,
  score: number,
): number => Math.abs(cellOf(game, answer, hint) - Math.round(score * stepsOf(data(game).data)));
