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

export const difficultyValue = (difficulty, values) => values[difficulty === "easy" ? 0 : difficulty === "normal" ? 1 : 2];
export const range = size => Array.from({ length: size }, (_, index) => index);
export const sum = values => values.reduce((total, value) => total + value, 0);
export const clamp = value => Math.max(0, Math.min(1, value));
export const option = (value, label = value, detail = "") => ({ value: String(value), label: String(label), detail });
export const grid = (columns, cells, label = "") => ({ columns, cells, label });
export const tile = (text, tone = "", action) => ({ text: String(text), tone, ...(action !== undefined && { action: String(action) }) });
export const number = (min = 0, max = 999) => ({ mode: "number", min, max });
export const text = (max = 20) => ({ mode: "text", max });
export const pick = (options, count = 1, { min = count, ordered = false, embedded = false } = {}) => (
  { mode: "pick", options, min, max: count, ordered, embedded }
);
export const fields = fields => ({ mode: "fields", fields: fields.map(([label, options]) => ({ label, options })) });
export const memory = (duration, notes, grids = []) => ({ duration, notes, grids });
export const percent = result => Math.round(clamp(result) * 100);
export const normalizeText = value => value.normalize("NFC").replace(/\s+/g, "").toUpperCase();
export const sameSet = (a, b) => a.length === b.length && new Set(a).size === a.length && a.every(value => b.includes(value));
export const filled = (count, callback) => Array.from({ length: count }, (_, index) => callback(index));

export function challenge(prompt, input, solution, config = {}) {
  const { notes = [], grids = [], memory: slides = [], explanation, judge } = config;
  const compare = value => {
    if (input.mode === "text") return normalizeText(value) === normalizeText(solution);
    if (input.mode === "number") return value === solution;
    if (input.mode === "fields" || input.ordered) return value.length === solution.length && value.every((entry, index) => entry === solution[index]);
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
  if (input.mode === "text") return typeof value === "string" && Boolean(value.trim()) && value.length <= input.max;
  if (!Array.isArray(value)) return false;
  if (input.mode === "fields") return value.length === input.fields.length && input.fields.every((field, index) =>
    field.options.some(option => option.value === value[index]));
  return value.length >= input.min && value.length <= input.max && new Set(value).size === value.length &&
    value.every(id => input.options.some(option => option.value === id));
}

export const memoryDuration = view => sum((view.memory || []).map(slide => slide.duration));
