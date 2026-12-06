// Gradation and Equation Signal reference players (GAMES-20): scripted players that stand in for an average player who
// has learned the rules. Each decides only from `rules.view(game, id, now)` of its own seat and acts only through
// `rules.act` with the moves that view offers. It imports nothing from `games/matches/private-duels.mjs` and shares no
// code with the bots. It never sees the rival's hidden cups or sealed equation: only its own cups or equation, the colour
// of a rival cup on the table, the values revealed after each round and the signals of its own guesses. Neither game's
// outcome depends on when a seat acts inside its clock, so both act as soon as their view lets them. A seat finds itself
// by its name, which is its id in the calibration table.
//
// Rules, fixed before the first baseline run and not changed to reach a target:
//
// Gradation. The tray sorts the cubes from small to large, so a cup's colour tells its rank, not its value: the darkest
// colour is the smallest or the largest cube, white the middle one.
// - Arranging (the add controls of `내 숫자 큐브`): it picks, in a seeded order, one tray of seven cubes that spends the
//   whole total of 30, adds its cubes one by one through the enabled add controls and presses `가림막 닫기`. With
//   chance 15% it instead presses enabled add controls at random until seven cubes are in, then closes.
// - Reading the rival ("the value most consistent with the reveals"): it lists every sorted tray of seven cubes, 0–9 at
//   most twice each, with a total of 30 or less, that agrees with the rival's values revealed in this duel's public cup
//   record at their colours (dark = rank 1 or 7, dark grey = rank 2 or 6, light grey = rank 3 or 5, white = rank 4)
//   and with the rival's cups left of each colour (`남은 컵 색`). Each tray counts once; a colour's two ranks split it.
//   Its guess for a face-down rival cup is the most likely value under that colour, ties to the larger value.
// - Following (a rival cup is on the table, `공개 대결 받침`): its large numbers face the cups the rival is most likely
//   to show high. It plays its smallest open cup above its guess; with none, its smallest open cup.
// - Leading (nothing on the table): it plays its open cup whose value is closest to the mean of its open cups, ties to
//   the smaller one.
// - With chance 15% a cup decision is a random open cup instead.
//
// Equation Signal (candidate elimination). Processing unit: one candidate drawn, or one candidate checked against one
// of its signal rows. Budget: 4000 units per guess.
// - Signals: its own rows (`<name>의 제시 수식과 색 신호`, rows without signals skipped). Green fixes a symbol to its cell,
//   yellow or red bans it there; green and yellow count a symbol at least that often, and a red caps it at the green
//   and yellow count of that row.
// - Drawing a candidate: it places "=" in a cell 2–8 where it is not banned, fills the cells before it with an expression
//   (digit first and last, no two operators next to each other, no number with a leading 0) from the symbols each cell
//   still allows, operators with chance 30%, then writes the expression's value, a whole number of exactly the length
//   left, after the "=". A draw that breaks a cell's allowed symbols or gives no such value is a spent unit.
// - Guessing: it keeps every drawn candidate that agrees with all its rows (green and yellow worked out as the rules
//   card says) and was not guessed before, and guesses one of them at random. With none, it guesses the drawn candidate
//   that agreed with the most rows in order; with no candidate drawn, the allowed symbols of each cell in a seeded order.
// - Sealing: a candidate drawn without signals, its value checked as the rules card says, through the entry.

import { randomSource } from "../toolkit.mjs";

const randomShare = .15;
const chance = (random, probability) => random.int(1, 10000) <= Math.round(probability * 10000);
const total = values => values.reduce((sum, value) => sum + value, 0);
const boardOf = (view, prefix) => (view.boards ?? []).find(entry => entry.label?.startsWith(prefix));
const controlsOf = view => (view.groups ?? []).flatMap(entry => entry.controls ?? []);

// ---------------------------------------------------------------- Gradation

const cupLimit = 30;
const tones = ["dark", "stone", "muted", "paper"];
// The tray ranks (0-based, small to large) that a colour can hold.
const ranksOf = tone => tone === 3 ? [3] : [tone, 6 - tone];

let allTrays;
function everyTray() {
  if (allTrays) return allTrays;
  allTrays = [];
  const build = (tray, from) => {
    if (total(tray) > cupLimit) return;
    if (tray.length === 7) {
      allTrays.push(tray);
      return;
    }
    for (let value = from; value <= 9; value += 1) {
      if (tray.filter(cube => cube === value).length < 2) build([...tray, value], value);
    }
  };
  build([], 0);
  return allTrays;
}

// Value distribution of the rival's face-down cup of colour `tone`.
function rivalGuess(reveals, left, tone) {
  const weights = Array(10).fill(0);
  for (const tray of everyTray()) {
    const open = tones.map((_, index) => ranksOf(index).map(rank => tray[rank]));
    const fits = reveals.every(({ tone: shade, value }) => {
      const at = open[shade].indexOf(value);
      if (at < 0) return false;
      open[shade].splice(at, 1);
      return true;
    }) && open.every((values, shade) => left[shade] === undefined || values.length === left[shade]);
    if (!fits || !open[tone].length) continue;
    for (const value of open[tone]) weights[value] += 1 / open[tone].length;
  }
  let best = 0;
  for (let value = 1; value <= 9; value += 1) if (weights[value] >= weights[best]) best = value;
  return best;
}

export function createGradationReference(id, seed) {
  const random = randomSource(seed);
  let plan = null;
  return {
    plan(view, now) {
      const controls = controlsOf(view);
      const adds = controls.filter(control => control.action?.type === "add" && !control.disabled);
      const lock = controls.find(control => control.action?.type === "lock");
      const tray = boardOf(view, "내 가림막");
      if (adds.length || lock) {
        const placed = tray.cells.map(cell => Number(cell.text)).filter(Number.isInteger);
        if (!placed.length) {
          const full = everyTray().filter(entry => total(entry) === cupLimit);
          plan = chance(random, randomShare) ? "random" : random.pick(full);
        }
        if (placed.length === 7 && lock) return { at: now, move: lock.action };
        if (plan === "random" || !plan) return adds.length ? { at: now, move: random.pick(adds).action } : null;
        const rest = [...plan];
        for (const value of placed) rest.splice(rest.indexOf(value), 1);
        const next = adds.find(control => control.action.value === rest[0]);
        return { at: now, move: (next ?? random.pick(adds)).action };
      }
      const cups = (tray?.cells ?? []).filter(cell => cell.action?.type === "cup")
        .map(cell => ({ index: cell.action.index, value: Number(cell.text) })).sort((a, b) => a.value - b.value || a.index - b.index);
      if (!cups.length) return null;
      if (chance(random, randomShare)) return { at: now, move: { type: "cup", index: random.pick(cups).index } };
      const table = boardOf(view, "공개 대결 받침")?.cells ?? [];
      const shown = table.find(cell => cell.detail && cell.detail !== id && cell.tone !== "empty");
      if (!shown) {
        const mean = total(cups.map(cup => cup.value)) / cups.length;
        const pick = cups.reduce((best, cup) => Math.abs(cup.value - mean) < Math.abs(best.value - mean) ? cup : best);
        return { at: now, move: { type: "cup", index: pick.index } };
      }
      const rival = shown.detail;
      const reveals = (boardOf(view, "공개 컵 기록")?.cells ?? []).filter(cell => cell.text.startsWith(`${rival} · `))
        .map(cell => ({ tone: tones.indexOf(cell.tone), value: Number(cell.text.slice(rival.length + 3)) }));
      const left = [];
      for (const cell of boardOf(view, "남은 컵 색")?.cells ?? []) {
        if (cell.detail === rival) left[tones.indexOf(cell.tone)] = Number.parseInt(cell.text.split(" ").at(-1), 10);
      }
      // The face-down cup on the table is already off the rival's count of cups left, but still unrevealed.
      const tone = tones.indexOf(shown.tone);
      left[tone] = (left[tone] ?? 0) + 1;
      const guess = rivalGuess(reveals, left, tone);
      const pick = cups.find(cup => cup.value > guess) ?? cups[0];
      return { at: now, move: { type: "cup", index: pick.index } };
    },
  };
}

// ---------------------------------------------------------------- Equation Signal

const symbolSet = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "+", "-", "*", "/", "^", "="];
const operators = ["+", "-", "*", "/", "^"];
const cellCount = 9;
const unitBudget = 4000;
const operatorShare = .3;
const isDigit = char => char >= "0" && char <= "9";
const plain = text => String(text ?? "").replaceAll("×", "*").replaceAll("÷", "/").replaceAll("−", "-");

// Value of an expression as a fraction [top, bottom] with Numbers: ^ from the right, then × ÷, then + −.
function evaluate(expression) {
  const parts = expression.match(/\d+|[-+*/^]/g);
  if (!parts || parts.join("") !== expression || parts.length % 2 === 0) return null;
  const values = [];
  const ops = [];
  for (const [index, part] of parts.entries()) {
    if (index % 2 === 0) {
      if (!/^\d+$/.test(part) || (part.length > 1 && part[0] === "0")) return null;
      values.push([Number(part), 1]);
    } else ops.push(part);
  }
  for (let index = ops.length - 1; index >= 0; index -= 1) {
    if (ops[index] !== "^") continue;
    const [base] = values[index];
    const [power] = values[index + 1];
    if (base === 0 && power === 0) return null;
    const value = base ** power;
    if (!Number.isSafeInteger(value) || value > 1e9) return null;
    values.splice(index, 2, [value, 1]);
    ops.splice(index, 1);
  }
  for (let index = 0; index < ops.length;) {
    const [a, b] = [values[index], values[index + 1]];
    if (ops[index] === "*") values.splice(index, 2, [a[0] * b[0], a[1] * b[1]]);
    else if (ops[index] === "/") {
      if (!b[0]) return null;
      values.splice(index, 2, [a[0] * b[1], a[1] * b[0]]);
    } else {
      index += 1;
      continue;
    }
    ops.splice(index, 1);
  }
  const [top, bottom] = ops.reduce(([n, d], op, index) => {
    const [n2, d2] = values[index + 1];
    return [op === "+" ? n * d2 + n2 * d : n * d2 - n2 * d, d * d2];
  }, values[0]);
  if (!Number.isSafeInteger(top) || !Number.isSafeInteger(bottom)) return null;
  return [top, bottom];
}

// The colours a guess earns against an answer, as the rules card says: green first, then yellow up to the count left.
function signalOf(answer, guess) {
  const marks = Array(guess.length).fill("red");
  const left = new Map();
  for (let index = 0; index < answer.length; index += 1) {
    if (answer[index] === guess[index]) marks[index] = "mint";
    else left.set(answer[index], (left.get(answer[index]) ?? 0) + 1);
  }
  for (let index = 0; index < guess.length; index += 1) {
    if (marks[index] === "mint" || !(left.get(guess[index]) > 0)) continue;
    marks[index] = "amber";
    left.set(guess[index], left.get(guess[index]) - 1);
  }
  return marks.join();
}

function constraintsOf(rows) {
  const fixed = Array(cellCount).fill(null);
  const banned = Array.from({ length: cellCount }, () => new Set());
  const cap = new Map();
  for (const { guess, marks } of rows) {
    const live = new Map();
    for (let index = 0; index < cellCount; index += 1) {
      if (marks[index] === "mint") fixed[index] = guess[index];
      else banned[index].add(guess[index]);
      if (marks[index] !== "red") live.set(guess[index], (live.get(guess[index]) ?? 0) + 1);
    }
    for (let index = 0; index < cellCount; index += 1) if (marks[index] === "red") cap.set(guess[index], live.get(guess[index]) ?? 0);
  }
  const allowed = range => range.map(index => fixed[index] ? [fixed[index]] :
    symbolSet.filter(char => !banned[index].has(char) && cap.get(char) !== 0));
  return allowed(Array.from({ length: cellCount }, (_, index) => index));
}

// One drawn candidate, or null when the draw breaks the allowed symbols.
function draw(random, allowed) {
  const spots = [];
  for (let at = 2; at <= cellCount - 2; at += 1) if (allowed[at].includes("=")) spots.push(at);
  if (!spots.length) return null;
  const at = random.pick(spots);
  let text = "";
  for (let index = 0; index < at; index += 1) {
    const previous = text.at(-1);
    const options = allowed[index].filter(char => {
      if (char === "=") return false;
      if (operators.includes(char)) return index > 0 && index < at - 1 && isDigit(previous);
      // A digit right after a lone leading 0 would make a number with a leading 0.
      return !(previous === "0" && (text.length === 1 || !isDigit(text.at(-2))));
    });
    if (!options.length) return null;
    const ops = options.filter(char => operators.includes(char));
    const digits = options.filter(isDigit);
    const pool = ops.length && (!digits.length || chance(random, operatorShare)) ? ops : digits;
    if (!pool.length) return null;
    text += random.pick(pool);
  }
  const value = evaluate(text);
  if (!value || value[1] === 0 || value[0] % value[1] !== 0) return null;
  const whole = value[0] / value[1];
  if (whole < 0 || !Number.isSafeInteger(whole)) return null;
  const right = String(whole);
  if (right.length !== cellCount - at - 1) return null;
  const candidate = `${text}=${right}`;
  return [...candidate].every((char, index) => allowed[index].includes(char)) ? candidate : null;
}

function ownRows(view, id) {
  const cells = boardOf(view, `${id}의 제시 수식과 색 신호`)?.cells ?? [];
  const rows = [];
  for (let start = 0; start + cellCount <= cells.length; start += cellCount) {
    const row = cells.slice(start, start + cellCount);
    if (row.some(cell => !["mint", "amber", "red"].includes(cell.tone))) continue;
    rows.push({ guess: row.map(cell => plain(cell.text)).join(""), marks: row.map(cell => cell.tone) });
  }
  return rows;
}

export function createEquationReference(id, seed) {
  const random = randomSource(seed);
  const fullyAllowed = Array.from({ length: cellCount }, () => symbolSet);
  return {
    plan(view, now) {
      if (!view.entry || !["seal", "signals"].includes(view.phase)) return null;
      if (view.phase === "seal") {
        for (;;) {
          const value = draw(random, fullyAllowed);
          if (value) return { at: now, move: { type: "lock", value } };
        }
      }
      const rows = ownRows(view, id);
      const tried = new Set(rows.map(row => row.guess));
      const allowed = constraintsOf(rows);
      const fits = [];
      let best = null;
      let bestScore = -1;
      for (let units = 0; units < unitBudget;) {
        units += 1;
        const candidate = draw(random, allowed);
        if (!candidate || tried.has(candidate)) continue;
        let agreed = 0;
        for (const row of rows) {
          units += 1;
          if (signalOf(candidate, row.guess) !== row.marks.join()) break;
          agreed += 1;
        }
        if (agreed === rows.length) fits.push(candidate);
        else if (agreed > bestScore) [best, bestScore] = [candidate, agreed];
      }
      const value = fits.length ? random.pick(fits) : best ?? allowed.map(options => random.pick(options.length ? options : symbolSet)).join("");
      return { at: now, move: { type: "lock", value } };
    },
  };
}
