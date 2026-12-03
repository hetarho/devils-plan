export function randomSource(seed) {
  let value = seed >>> 0;
  return {
    int(min, max) {
      value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
      return min + Math.floor(value / 4294967296 * (max - min + 1));
    },
    pick(values) {
      return values[this.int(0, values.length - 1)];
    },
    shuffle(values) {
      const result = [...values];
      for (let index = result.length - 1; index > 0; index -= 1) {
        const other = this.int(0, index);
        [result[index], result[other]] = [result[other], result[index]];
      }
      return result;
    },
  };
}

export const range = size => Array.from({ length: size }, (_, index) => index);
export const sum = values => values.reduce((total, value) => total + value, 0);
export const option = (value, label = value, detail = "") => ({ value: String(value), label: String(label), detail });
export const grid = (columns, cells, label = "") => ({ columns, cells, label });
export const tile = (text, tone = "", action) => ({ text: String(text), tone, ...(action !== undefined && { action: String(action) }) });
export const number = (min = 0, max = 999) => ({ mode: "number", min, max });
export const pick = (options, count = 1, { min = count, ordered = false, embedded = false } = {}) => (
  { mode: "pick", options, min, max: count, ordered, embedded }
);
export const memory = (duration, notes, grids = []) => ({ duration, notes, grids });
export const sameSet = (a, b) => a.length === b.length && new Set(a).size === a.length && a.every(value => b.includes(value));

export function challenge(prompt, input, solution, config = {}) {
  const { notes = [], grids = [], memory: slides = [], explanation, judge } = config;
  const compare = value => {
    if (input.mode === "number") return value === solution;
    return sameSet(value, solution);
  };
  return {
    view: { prompt, input, notes, grids, memory: slides },
    sample: solution,
    judge: judge || (value => ({
      points: Number(compare(value)),
      message: explanation || (input.mode === "number" ? `정답은 ${solution}입니다.` : `정답은 ${Array.isArray(solution) ? solution.join(" · ") : solution}입니다.`),
    })),
  };
}

export function validAnswer(input, value) {
  if (input.mode === "number") return Number.isInteger(value) && value >= input.min && value <= input.max;
  if (!Array.isArray(value)) return false;
  return value.length >= input.min && value.length <= input.max && new Set(value).size === value.length &&
    value.every(id => input.options.some(option => option.value === id));
}

export const memoryDuration = view => sum((view.memory || []).map(slide => slide.duration));
