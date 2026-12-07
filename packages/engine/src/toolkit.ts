// Shared helpers from games/toolkit.mjs. The question builders return plain data; the legacy `judge`
// closure becomes `judgeChallenge`, so a quiz can live in serializable state (ARCH-7).

export const range = (size: number): number[] => Array.from({ length: size }, (_, index) => index);

export const sum = (values: readonly number[]): number =>
  values.reduce((total, value) => total + value, 0);

export const sameSet = <T>(a: readonly T[], b: readonly T[]): boolean =>
  a.length === b.length && new Set(a).size === a.length && a.every((value) => b.includes(value));

export interface Option {
  value: string;
  label: string;
  detail: string;
}

export const option = (
  value: string | number,
  label: string | number = value,
  detail = '',
): Option => ({ value: String(value), label: String(label), detail });

export interface Tile {
  text: string;
  tone: string;
  action?: string;
}

export const tile = (text: string | number, tone = '', action?: string | number): Tile => ({
  text: String(text),
  tone,
  ...(action !== undefined && { action: String(action) }),
});

export interface Grid {
  columns: number;
  cells: Tile[];
  label: string;
}

export const grid = (columns: number, cells: Tile[], label = ''): Grid => ({
  columns,
  cells,
  label,
});

export interface NumberInput {
  mode: 'number';
  min: number;
  max: number;
}

export interface PickInput {
  mode: 'pick';
  options: Option[];
  min: number;
  max: number;
  ordered: boolean;
  embedded: boolean;
}

export type Input = NumberInput | PickInput;
export type Answer = number | string[];

export const numberInput = (min = 0, max = 999): NumberInput => ({ mode: 'number', min, max });

/** The legacy `pick` input builder; renamed so it does not clash with the RNG's `pick`. */
export const pickInput = (
  options: Option[],
  count = 1,
  { min = count, ordered = false, embedded = false } = {},
): PickInput => ({ mode: 'pick', options, min, max: count, ordered, embedded });

export interface Slide {
  duration: number;
  notes: string[];
  grids: Grid[];
}

export const memory = (duration: number, notes: string[], grids: Grid[] = []): Slide => ({
  duration,
  notes,
  grids,
});

export interface ChallengeView {
  prompt: string;
  input: Input;
  notes: string[];
  grids: Grid[];
  memory: Slide[];
}

export interface Challenge<Extra = object> {
  view: ChallengeView & Extra;
  sample: Answer;
  /** The judge's message; without it `judgeChallenge` states the answer. */
  explanation?: string;
}

export interface Judgement {
  points: number;
  message: string;
}

export function challenge(
  prompt: string,
  input: Input,
  solution: Answer,
  config: { notes?: string[]; grids?: Grid[]; memory?: Slide[]; explanation?: string } = {},
): Challenge {
  const { notes = [], grids = [], memory: slides = [], explanation } = config;
  return {
    view: { prompt, input, notes, grids, memory: slides },
    sample: solution,
    ...(explanation !== undefined && { explanation }),
  };
}

/** The legacy default judge: one point for the exact number or the same set of picks. */
export function judgeChallenge(puzzle: Challenge, value: Answer): Judgement {
  const { input } = puzzle.view;
  const { sample } = puzzle;
  const right =
    input.mode === 'number'
      ? value === sample
      : Array.isArray(value) && Array.isArray(sample) && sameSet(value, sample);
  const stated = Array.isArray(sample) ? sample.join(' · ') : String(sample);
  return { points: Number(right), message: puzzle.explanation ?? `정답은 ${stated}입니다.` };
}

export function validAnswer(input: Input, value: unknown): value is Answer {
  if (input.mode === 'number') {
    return (
      Number.isInteger(value) && (value as number) >= input.min && (value as number) <= input.max
    );
  }
  if (!Array.isArray(value)) return false;
  return (
    value.length >= input.min &&
    value.length <= input.max &&
    new Set(value).size === value.length &&
    value.every((id) => input.options.some((choice) => choice.value === id))
  );
}

export const memoryDuration = (view: { memory?: readonly Slide[] }): number =>
  sum((view.memory ?? []).map((slide) => slide.duration));
