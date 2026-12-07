// The one table of game-difficulty values (GAMES-21): the rules read their numbers here and the views show the same rows.
// Plain frozen data and pure functions, shared by the server and the browser like the other rule modules in public/.

export const GAME_LEVEL_IDS = Object.freeze(["easy", "normal", "hard"]);
export const LEVEL_LABELS = Object.freeze({ easy: "쉬움", normal: "보통", hard: "어려움" });

const freezeValue = value => (Array.isArray(value) ? Object.freeze([...value]) : value);
const entry = (key, label, unit, easy, normal, hard) => Object.freeze({
  key, label, unit, easy: freezeValue(easy), normal: freezeValue(normal), hard: freezeValue(hard),
});
const values = (...entries) => Object.freeze({ values: Object.freeze(entries) });

// A value is a number, a [min, max] range, a short Korean string, or a boolean for a rule only some levels turn on.
// Times are in seconds as shown; a rule that needs milliseconds converts them.
export const GAME_LEVELS = Object.freeze({
  "cube-count": values(
    entry("size", "판 크기", "칸", 4, 5, 6),
    entry("height", "최대 높이", "층", 3, 4, 5),
    entry("cubes", "큐브 수", "개", [13, 23], [24, 38], [39, 58]),
  ),
  "flag-memory": values(
    entry("seen", "보는 국기", "개", 6, 10, 12),
    entry("duration", "한 장 보는 시간", "초", 1.7, 1, 1),
    entry("repeats", "국기 영상 반복", "번", 2, 3, 2),
    entry("choices", "보기", "개", 12, 25, 30),
    entry("picks", "찾을 국기", "개", 3, 5, 6),
    entry("lookalike", "비슷한 국기끼리 출제", "", false, false, true),
  ),
  // GAMES-16 fixes 20 seconds at normal, longer on easy and shorter on hard.
  "memory-hands": values(
    entry("observe", "카드 보는 시간", "초", 24, 20, 14),
  ),
  "secret-code": values(
    // Hard withholds "가운데 두 번호의 합".
    entry("basic", "기본 조건", "개", 6, 6, 5),
    entry("lowestNumber", "가장 작은 카드의 번호 공개", "", true, false, false),
    entry("shapeFirst", "자리 단서는 색·모양부터", "", false, false, true),
  ),
});

function checkLevel(level) {
  if (!GAME_LEVEL_IDS.includes(level)) throw new Error("Unknown game level: " + level);
}

function entryOf(gameId) {
  return Object.hasOwn(GAME_LEVELS, gameId) ? GAME_LEVELS[gameId] : null;
}

/** Every value the game's rules play with at `level`; an unknown game or level throws. */
export function levelValues(gameId, level) {
  const table = entryOf(gameId);
  if (!table) throw new Error("No level table for game: " + gameId);
  checkLevel(level);
  return Object.fromEntries((table.values ?? []).map(row => [row.key, row[level]]));
}

const isRange = value => Array.isArray(value);
const sameValue = (a, b) => (isRange(a) && isRange(b) ? a[0] === b[0] && a[1] === b[1] : a === b);
const differs = row => GAME_LEVEL_IDS.some(level => !sameValue(row[level], row.easy));

function display(value, unit) {
  if (typeof value === "boolean") return value ? "있음" : "없음";
  if (isRange(value)) return value[0] + "~" + value[1] + unit;
  return value + unit;
}

function span(row) {
  const levelValues = GAME_LEVEL_IDS.map(level => row[level]);
  const first = levelValues[0];
  if (typeof first === "number" || isRange(first)) {
    const low = Math.min(...levelValues.map(value => (isRange(value) ? value[0] : value)));
    const high = Math.max(...levelValues.map(value => (isRange(value) ? value[1] : value)));
    return low + "~" + high + row.unit;
  }
  if (typeof first === "boolean") {
    return GAME_LEVEL_IDS.filter(level => row[level]).map(level => LEVEL_LABELS[level]).join("·") + "에서 있음";
  }
  return [...new Set(levelValues)].map(value => value + row.unit).join(" / ");
}

function change(now, before) {
  if (sameValue(now, before)) return undefined;
  if (typeof now === "number" && typeof before === "number") return now > before ? "up" : "down";
  if (isRange(now) && isRange(before) && now[1] !== before[1]) return now[1] > before[1] ? "up" : "down";
  return "changed";
}

/**
 * The rows a view shows for a game at `level`: only values that differ between the levels, with Korean text and,
 * against `previous`, whether each rose, fell or changed. `"random"` shows each value's easy-to-hard span.
 * `variant` is accepted so that views never change their call; no game varies by it yet.
 */
export function levelRows(gameId, level, { variant, previous } = {}) {
  void variant;
  const table = entryOf(gameId);
  if (!table) return { same: false, rows: [] };
  if (table.same) return { same: true, rows: [] };
  if (level !== "random") checkLevel(level);
  const compare = level !== "random" && GAME_LEVEL_IDS.includes(previous) && previous !== level;
  const rows = (table.values ?? []).filter(differs).map(row => {
    if (level === "random") return { key: row.key, label: row.label, text: span(row) };
    const shown = { key: row.key, label: row.label, text: display(row[level], row.unit) };
    const moved = compare ? change(row[level], row[previous]) : undefined;
    return moved ? { ...shown, change: moved } : shown;
  });
  return { same: false, rows };
}
