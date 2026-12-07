// What a game difficulty sets for a game (GAMES-21): a summary of one fixed height beside a level control and the full
// list in the sheet. Every value, name and unit comes from `levelRows` of the level table; this view only lays them out.
import { GAME_BY_ID } from "./catalog.js";
import { LEVEL_LABELS, levelRows } from "./game-levels.js";
import { openSheet } from "./sheet.js";

const SAME_TEXT = "모든 난이도에서 규칙이 같아요";
// Only the older series API draws a level at the start; its rows give each value's easy-to-hard span.
const RANDOM_LABEL = "랜덤";
const RANDOM_TEXT = "시작할 때 쉬움·보통·어려움 중 하나를 뽑아요. 값마다 쉬움~어려움 범위예요.";
// A change is told by its symbol and its name as well as by its colour.
const MARKS = Object.freeze({
  up: { symbol: "▲", name: "이전보다 높음" },
  down: { symbol: "▼", name: "이전보다 낮음" },
  changed: { symbol: "◆", name: "이전과 다름" },
});

function mark(change) {
  const { symbol, name } = MARKS[change] ?? MARKS.changed;
  const node = document.createElement("span");
  node.className = "level-mark is-" + (MARKS[change] ? change : "changed");
  node.setAttribute("role", "img");
  node.setAttribute("aria-label", name);
  node.title = name;
  node.textContent = symbol;
  return node;
}

// One row as "label text" with its change mark.
function rowNode(row, tag = "span") {
  const node = document.createElement(tag);
  node.className = "level-row";
  const label = document.createElement("span");
  label.className = "level-label";
  label.textContent = row.label;
  const value = document.createElement("strong");
  value.className = "level-value";
  value.textContent = row.text;
  node.append(label, " ", value);
  if (row.change) node.append(" ", mark(row.change));
  return node;
}

// The rows of a match whose stages are other games carry their stage; the first row of each stage names it.
function groups(rows) {
  const list = [];
  for (const row of rows) {
    const last = list.at(-1);
    if (last && last.stage === row.stage) last.rows.push(row);
    else list.push({ stage: row.stage, stageName: row.stageName, rows: [row] });
  }
  return list;
}

function summaryLine(gameId, level, options) {
  const { same, rows } = levelRows(gameId, level, options);
  const line = document.createElement("span");
  line.className = "level-line";
  if (same) {
    line.textContent = SAME_TEXT;
    return { line, more: false };
  }
  let first = true;
  for (const group of groups(rows)) {
    if (group.stageName) {
      if (!first) line.append(" / ");
      const stage = document.createElement("span");
      stage.className = "level-stage";
      stage.textContent = group.stageName;
      line.append(stage, " ");
    }
    group.rows.forEach((row, index) => {
      if (index) line.append(" · ");
      line.append(rowNode(row));
    });
    first = false;
  }
  return { line, more: rows.length > 0 };
}

// The button shows only while the line is clipped; it keeps its room, so showing it never moves the line.
function fitButton(block) {
  const line = block.querySelector(".level-line");
  const button = block.querySelector(".level-more");
  if (!line || !button) return;
  button.style.visibility = line.scrollHeight > line.clientHeight + 1 ? "visible" : "hidden";
}

const watched = new WeakSet();
let observer;

function watch(block) {
  if (watched.has(block) || typeof ResizeObserver !== "function") return;
  observer ??= new ResizeObserver(entries => entries.forEach(entry => fitButton(entry.target)));
  observer.observe(block);
  watched.add(block);
}

/**
 * Draws the summary of `gameId` at `level` in `node`: one line of rows clipped with "…", a "자세히" button while
 * any row is clipped, and one line for a game whose rules are the same at every level. An empty game empties the block
 * and keeps its height. `previous` is the level shown before, for the change marks.
 */
export function renderLevelSummary(node, gameId, level, { variant, previous } = {}) {
  node.classList.add("level-summary");
  if (!gameId) {
    node.replaceChildren();
    return;
  }
  const options = { variant, previous };
  const { line, more } = summaryLine(gameId, level, options);
  line.title = line.textContent;
  node.replaceChildren(line);
  if (more) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "level-more";
    button.textContent = "자세히";
    button.setAttribute("aria-label", "난이도 값 자세히 보기");
    button.addEventListener("click", () => openLevelSheet(gameId, level, options));
    node.append(button);
    watch(node);
    fitButton(node);
  }
}

// Every row of `gameId` at `level`, grouped by stage, with the change marks against `previous`.
function levelList(gameId, level, options) {
  const { same, rows } = levelRows(gameId, level, options);
  const body = document.createElement("div");
  body.className = "level-sheet";
  if (level === "random") {
    const line = document.createElement("p");
    line.textContent = RANDOM_TEXT;
    body.append(line);
  }
  if (same) {
    const line = document.createElement("p");
    line.textContent = SAME_TEXT;
    body.append(line);
  }
  for (const group of groups(rows)) {
    if (group.stageName) {
      const heading = document.createElement("h3");
      heading.textContent = group.stageName;
      body.append(heading);
    }
    const list = document.createElement("ul");
    list.className = "level-list";
    list.append(...group.rows.map(row => rowNode(row, "li")));
    body.append(list);
  }
  return body;
}

/** "쉬움", "보통" or "어려움", and for a level drawn at the start of the game, that it is drawn. */
export function levelLabel(level) {
  return level === "random" ? RANDOM_LABEL : LEVEL_LABELS[level] ?? level;
}

/** Opens every row of `gameId` at `level` with its change mark in the sheet, titled "<game> · <level label>". */
export function openLevelSheet(gameId, level, { variant, previous } = {}) {
  const name = GAME_BY_ID.get(gameId)?.name ?? "";
  openSheet(name + " · " + levelLabel(level), levelList(gameId, level, { variant, previous }));
}

/** Fills `node` with every row of `gameId` at `level`, read-only and without marks, as the game information shows it. */
export function renderLevelList(node, gameId, level, { variant } = {}) {
  node.replaceChildren(...(gameId ? [levelList(gameId, level, { variant })] : []));
}
