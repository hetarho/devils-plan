import { GARDEN_COLORS } from "./garden-rules.js";
import { renderRoulette } from "./roulette-view.js";
import { createBoard } from "./board.js";
import { DIFFICULTIES, GAME_ID } from "./puzzles.js";
import { BOT_LEVELS } from "./bot-levels.js";
import { GAME_BY_ID, GOMOKU_ID, HEAVY_ID, ROULETTE_ID, WALL_ID, gameOrigin, practiceSeatCount } from "./catalog.js";
import { createCatalogue } from "./catalogue-view.js";
import { createChallengeView } from "./challenge-view.js";
import { PIECE_BONUS, STARTING_PIECES } from "./pieces.js";
import { FX, animate, atlasSprite, banner, burst, flash, fxSprite, installEffects, rain, setSound, sound, soundOn } from "./effects.js";
import { createTournamentView } from "./tournament-view.js";
import { closeSheet, openSheet, sheetShows } from "./sheet.js";
import { levelLabel, renderLevelList, renderLevelSummary } from "./level-view.js";
import { GAME_LEVEL_IDS } from "./game-levels.js";

const $ = id => document.getElementById(id);
const screens = ["identity", "rooms", "settings", "lobby", "picker", "tournament", "game"];
const MODES = [
  { id: "tournament", name: "토너먼트", icon: FX.trophy, seats: "2~16명",
    text: "1일차부터 탈락자가 나와요. 메인 매치와 감옥 매치, 유배지를 거쳐 마지막 한 명이 우승해요." },
  { id: "casual", name: "캐주얼", icon: FX.living, seats: "1~16명",
    text: "방을 만들고 하고 싶은 게임을 골라 가볍게 즐겨요. 탈락 없이 몇 판이든 할 수 있어요." },
  { id: "practice", name: "게임 연습", icon: FX.key, seats: "혼자",
    text: "아무 게임이나 혼자 해 봐요. 상대가 필요한 게임은 컴퓨터가 함께해요." },
];
const MODE_BY_ID = new Map(MODES.map(mode => [mode.id, mode]));
const fixedMatchDifficulty = new Set([GOMOKU_ID, ROULETTE_ID, WALL_ID]);
const tabletopLoaders = {
  symmetric: () => import("./symmetry-view.js").then(module => module.createSymmetryView),
  "auction-mosaic": () => import("./auction-view.js").then(module => module.createAuctionView),
  "gem-exchange": () => import("./gems-view.js").then(module => module.createGemsView),
  [GOMOKU_ID]: () => import("./gomoku-view.js").then(module => module.createGomokuView),
  [WALL_ID]: () => import("./wall-view.js").then(module => module.createWallView),
  [HEAVY_ID]: () => import("./heavy-view.js").then(module => module.createHeavyView),
};
const loadGardenView = () => import("./garden-view.js").then(module => module.createGardenView);
const loadMatchView = () => import("./match-view.js").then(module => module.createMatchView);
const loadedTabletops = new Map();
const board = createBoard($("board"));
let catalogue;
const challenge = createChallengeView($("variant-board"), $("answer-controls"), $("answer-form"), $("question-help"));
const profileKey = "brain-games-id";
const membershipKey = "brain-games-room";
const reloadKey = "brain-games-reload";
// A tab whose code is out of date reloads itself at most once in this window.
const RELOAD_GUARD_MS = 5 * 60 * 1000;
const invited = new URL(location.href).searchParams.get("room");
let inviteCode = /^\d{6}$/.test(invited || "") ? invited : null;
let playerId = readStorage("localStorage", profileKey) || "";
let membership = readMembership();
let room;
// The last room state whose screen finished drawing; a state that failed to draw is drawn again on the next poll.
let drawnRoom;
let drawFailures = 0;
let screenError = false;
let screen;
let busy = false;
let polling = false;
let revision = 0;
let renderedRooms;
let activeBoard;
let tabletop;
let lobbySeatsKey;
let copiedRoomCode;
let pollingError = false;
let gameWarning = "";
let warningTrigger;
let gameConnectionLost = false;
let connectionDismissed = false;
let pendingMode = "casual";
const tournamentView = createTournamentView($("tournament-root"), {
  onBegin: trigger => roomAction("tournament", trigger, { type: "begin" }),
  onToken: (trigger, target) => roomAction("tournament", trigger, { type: "token", target }),
  onTrial: trigger => roomAction("tournament", trigger, { type: "trial" }),
  onRematch: trigger => roomAction("rematch", trigger),
});

function readStorage(storage, key) {
  try { return window[storage].getItem(key); } catch { return null; }
}

function writeStorage(storage, key, value) {
  try {
    if (value) window[storage].setItem(key, value);
    else window[storage].removeItem(key);
  } catch { /* The current tab can still play. */ }
}

let reloading = false;
// Reload once when this tab's code can no longer draw a screen, but only when the page itself can be fetched,
// so a phone that is offline keeps the screen it has. The membership in sessionStorage brings the player back.
async function reloadOnce() {
  if (reloading) return;
  const last = Number(readStorage("sessionStorage", reloadKey)) || 0;
  if (Date.now() - last < RELOAD_GUARD_MS) return;
  reloading = true;
  try {
    const response = await fetch(location.href, { cache: "no-store" });
    if (!response.ok) return;
  } catch {
    return;
  } finally {
    reloading = false;
  }
  const stamp = String(Date.now());
  writeStorage("sessionStorage", reloadKey, stamp);
  // Without a stamp that sticks there is no guard, so there is no reload either.
  if (readStorage("sessionStorage", reloadKey) !== stamp) return;
  location.reload();
}

function readMembership() {
  try { return JSON.parse(readStorage("sessionStorage", membershipKey)); } catch { return null; }
}

function saveMembership(next) {
  membership = next;
  writeStorage("sessionStorage", membershipKey, next && JSON.stringify(next));
}

function showNotice(message = "") {
  $("notice").textContent = message;
  $("notice").hidden = !message;
}

function renderGameWarning() {
  const warning = $("game-warning");
  const label = $("game-warning-text");
  const connection = !gameWarning && gameConnectionLost && !connectionDismissed;
  const message = gameWarning || (connection ? "방과의 연결이 끊겨 다시 연결하는 중이에요." : "");
  warning.hidden = !message;
  warning.toggleAttribute("data-connection", connection);
  if (label.textContent !== message) label.textContent = message;
}

function showGameWarning(message = "", trigger) {
  gameWarning = message;
  warningTrigger = trigger;
  renderGameWarning();
}

$("dismiss-game-warning").addEventListener("click", () => {
  const trigger = warningTrigger?.isConnected ? warningTrigger : $("game-heading");
  connectionDismissed = gameConnectionLost;
  showGameWarning();
  trigger.focus({ preventScroll: true });
});

const SCREEN_ERROR = "게임 화면을 처리하는 중 오류가 났어요. 새로고침 후 다시 시도해 주세요.";

// One failing cleanup step must not leave the others undone.
function safely(step) {
  try { step(); } catch (error) { console.error("Unable to clear the previous screen", error); }
}

function showScreen(next) {
  if (screen === next) return;
  document.documentElement.dataset.started = "true";
  const left = screen;
  screen = next;
  for (const id of screens) $(id).hidden = id !== next;
  // Each screen opens at its top; a game screen never scrolls.
  window.scrollTo(0, 0);
  $("player-label").textContent = playerId;
  $("player-menu").hidden = !playerId || !["rooms", "settings"].includes(next);
  if (next !== "game") {
    gameConnectionLost = false;
    connectionDismissed = false;
    safely(() => showGameWarning());
    safely(() => board.clear());
    safely(() => challenge.clear());
    safely(() => tabletop?.destroy());
    tabletop = undefined;
    activeBoard = undefined;
    safely(() => $("table-info").replaceChildren());
    safely(() => showInfoSheet(false));
    if (left === "game") safely(() => closeSheet());
  }
  if (next === "rooms") renderedRooms = undefined;
  $(next + "-heading")?.focus({ preventScroll: true });
}

function showScreenError() {
  screenError = true;
  if (screen === "game") showGameWarning(SCREEN_ERROR);
  else showNotice(SCREEN_ERROR);
}

function clearScreenError() {
  if (!screenError) return;
  screenError = false;
  if (gameWarning === SCREEN_ERROR) showGameWarning();
  if ($("notice").textContent === SCREEN_ERROR) showNotice();
}

class RoomRequestError extends Error {
  constructor(message, status, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function request(path, payload, token) {
  let response;
  try {
    response = await fetch(path, {
      method: payload === undefined ? "GET" : "POST",
      headers: {
        ...(payload !== undefined && { "Content-Type": "application/json" }),
        ...(token && { Authorization: `Bearer ${token}` }),
      },
      body: payload === undefined ? undefined : JSON.stringify(payload),
      signal: AbortSignal.timeout(6500),
    });
  } catch {
    throw new RoomRequestError("서버에 연결할 수 없어요. 다시 시도해 주세요.", undefined, "connection");
  }
  let data;
  try {
    data = await response.json();
  } catch {
    throw new RoomRequestError("서버 응답을 읽을 수 없어요. 다시 시도해 주세요.", response.status, "connection");
  }
  if (!response.ok) throw new RoomRequestError(data.message || "요청을 처리할 수 없어요.", response.status, data.code);
  return data;
}

function clearInvite() {
  inviteCode = null;
  const url = new URL(location.href);
  url.searchParams.delete("room");
  history.replaceState(null, "", url);
}

function cell(text, className) {
  const span = document.createElement("span");
  span.textContent = text;
  if (className) span.className = className;
  return span;
}

function roomRow(item) {
  const row = document.createElement("div");
  row.className = "room-row";
  const open = item.stage === "lobby" && item.players < item.capacity;
  const state = item.stage === "lobby" ? open ? "대기 중" : "정원 마감" : item.stage === "finished" ? "종료" : "진행 중";
  const name = cell(item.title, "room-title");
  if (MODE_BY_ID.has(item.mode)) name.append(cell(MODE_BY_ID.get(item.mode).name, "room-mode"));
  name.append(cell(item.code, "row-code"));
  const action = document.createElement("button");
  action.type = "button";
  action.className = "frame secondary";
  action.textContent = "입장";
  action.dataset.join = item.code;
  action.disabled = !open;
  action.setAttribute("aria-label", item.title + " 입장");
  row.append(name, cell(`${item.players} / ${item.capacity}명`, "occupancy"),
    cell(state, open ? "room-status open" : "room-status"), action);
  return row;
}

function renderRoomList(items) {
  const key = JSON.stringify(items);
  if (key === renderedRooms) return;
  renderedRooms = key;
  const list = $("room-list");
  const oldFocus = list.contains(document.activeElement) ? document.activeElement.dataset.join : "";
  const invitedRoom = items.find(item => item.code === inviteCode);
  $("invite").hidden = !inviteCode;
  $("invite-code").textContent = invitedRoom ? invitedRoom.title : inviteCode || "";
  $("join-invite").disabled = Boolean(invitedRoom && invitedRoom.stage !== "lobby");

  if (!items.length) {
    const empty = document.createElement("p");
    empty.className = "empty-list";
    empty.textContent = "아직 열린 방이 없어요.";
    list.replaceChildren(empty);
  } else {
    list.replaceChildren(...items.map(roomRow));
    if (oldFocus) list.querySelector(`[data-join="${oldFocus}"]`)?.focus();
  }
}

function renderPieces(target, player) {
  target.hidden = room.openLobby || player.pieces === undefined;
  if (target.hidden) return;
  const button = target.querySelector("[data-reserve-piece]");
  button.hidden = room.pieceTarget === null || player.pieces === 0;
  button.setAttribute("aria-pressed", String(player.pieceReserved));
  button.textContent = player.pieceReserved ? "피스 사용 예약 취소" : `피스 1개 쓰기 (+${PIECE_BONUS}점)`;
  const summary = [`내 피스 ${player.pieces}개`];
  if (player.piecesEarned) summary.push(`이번 게임 +${player.piecesEarned}개 획득`);
  if (player.pieceBonus && room.stage !== "lobby") summary.push(`이번 게임 보너스 +${player.pieceBonus}점 (100점 한도)`);
  if (player.pieceReserved) summary.push("게임 시작 시 1개 사용");
  const description = target.querySelector("[data-piece-summary]");
  const text = summary.join(" · ");
  if (description.textContent !== text) description.textContent = text;
}

function playerName(player) {
  return player.name + (player.id === room.selfId ? " (나)" : player.bot ? " (봇)" : "");
}

function renderLobbySeats(host) {
  const { players, code, settings } = room;
  const baseline = settings.botDifficulty ?? "normal";
  const key = JSON.stringify([code, host, settings.capacity, baseline,
    players.map(({ id, name, slot, bot, botDifficulty }) => [id, name, slot, bot, botDifficulty])]);
  if (lobbySeatsKey === key) return;
  lobbySeatsKey = undefined;
  const target = $("lobby-players");
  const occupied = new Map(players.map(player => [player.slot, player]));
  target.replaceChildren(...Array.from({ length: settings.capacity }, (_, index) => {
    const slot = index + 1;
    const player = occupied.get(slot);
    const item = document.createElement("li");
    item.classList.toggle("vacant", !player);
    item.append(cell(String(slot).padStart(2, "0"), "seat-number"), cell(player ? playerName(player) : "빈자리", "seat-name"));
    if (player?.id === room.hostId) item.append(cell("방장", "subtle"));
    if (player?.bot && !host) item.append(cell(botLevelLabel(player.botDifficulty ?? baseline), "subtle"));
    if (host && (!player || player.bot)) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "frame secondary seat-button";
      button.textContent = player ? "빼기" : "＋ 봇 추가";
      button.setAttribute("aria-label", `${slot}번 자리 ${player ? "봇 빼기" : "봇 추가"}`);
      button.addEventListener("click", () => roomAction("seats", button, { slot, occupied: !player }));
      if (player?.bot) {
        const actions = document.createElement("div");
        actions.className = "seat-bot-actions";
        const difficulty = document.createElement("select");
        difficulty.className = "seat-difficulty";
        difficulty.dataset.slot = slot;
        difficulty.setAttribute("aria-label", `${slot}번 자리 봇 난이도`);
        difficulty.append(new Option(`기본 · ${botLevelLabel(baseline)}`, ""));
        for (const { id, label } of BOT_LEVELS) difficulty.append(new Option(label, id));
        difficulty.value = player.botDifficulty ?? "";
        difficulty.addEventListener("change", () => roomAction("bot-level", difficulty, { slot, difficulty: difficulty.value || null }));
        actions.append(difficulty, button);
        item.append(actions);
      } else item.append(button);
    }
    return item;
  }));
  // Marked only once drawn, so seats that failed to draw are drawn again.
  lobbySeatsKey = key;
}

// Heavy 13 draws its ranking on the table; the sheet repeats the settled result (rank, penalty, departure) ahead of the records.
function renderHeavyStandings({ seats, result }) {
  const names = result.winners.map(id => seats.find(seat => seat.id === id)).map(playerName);
  $("winner").textContent = `${names.length === 1 ? "우승" : "공동 우승"} · ${names.join(", ")}`;
  $("standings").replaceChildren(...result.ranking.map((id, index) => {
    const seat = seats.find(entry => entry.id === id);
    const item = document.createElement("li");
    const row = document.createElement("div");
    row.className = "standing-row";
    row.append(cell(`${result.winners.includes(id) ? 1 : index + 1}위 · ${playerName(seat)}${seat.departed ? " · 나감" : ""}`), cell(`벌점 ${seat.penalty}점`));
    item.append(row);
    if (result.pieces[id]) item.append(cell(`피스 +${result.pieces[id]}`, "standing-pieces"));
    return item;
  }));
}

function renderStandings(players, games) {
  const compare = (a, b) => (b.flagHits ?? b.totalScore) - (a.flagHits ?? a.totalScore) ||
    (b.flagTieHits ?? 0) - (a.flagTieHits ?? 0);
  const sorted = [...players].sort(compare);
  const winners = sorted.filter(player => compare(player, sorted[0]) === 0);
  $("winner").textContent = `${winners.length > 1 ? "공동 우승" : "우승"} · ${winners.map(playerName).join(", ")}`;
  $("standings").replaceChildren(...sorted.map(player => {
    const rank = sorted.findIndex(other => compare(other, player) === 0) + 1;
    const item = document.createElement("li");
    const row = document.createElement("div");
    row.className = "standing-row";
    row.append(cell(`${rank}위 · ${playerName(player)}`), cell(`${player.flagHits ?? player.totalScore}점`));
    item.append(row);
    if (player.flagTieHits !== undefined) item.append(cell(`동점 결정전 ${player.flagTieHits}점`, "subtle"));
    if (player.pieces !== undefined) item.append(cell(`보유 피스 ${player.pieces}개`, "standing-pieces"));
    if (games.length > 1) {
      const scores = document.createElement("details");
      const summary = document.createElement("summary");
      summary.textContent = "게임별 점수";
      const breakdown = document.createElement("dl");
      for (const [index, id] of games.entries()) {
        const name = document.createElement("dt");
        const score = document.createElement("dd");
        name.textContent = GAME_BY_ID.get(id).name;
        score.textContent = `${player.gameScores[index]}점`;
        breakdown.append(name, score);
      }
      scores.append(summary, breakdown);
      item.append(scores);
    }
    return item;
  }));
}

function botLevelLabel(level) {
  return BOT_LEVELS.find(({ id }) => id === level)?.label ?? difficultyLabel(level);
}

function difficultyLabel(difficulty) {
  return difficulty === "random" ? "게임마다 랜덤" : DIFFICULTIES[difficulty].label;
}

function settingsText(settings, difficulty = settings.difficulty) {
  const parts = fixedMatchDifficulty.has(room.gameId) ? [] : [`게임 난이도 ${difficultyLabel(difficulty)}`];
  const levels = new Set(room.players.filter(player => player.bot).map(player => player.botDifficulty ?? settings.botDifficulty ?? difficulty));
  if (levels.size) parts.push(levels.size === 1 ? `봇 난이도 ${botLevelLabel([...levels][0])}` : "봇 난이도 개별 설정");
  return parts.join(" · ");
}

function renderLobby() {
  const host = room.hostId === room.selfId;
  const tournament = room.mode === "tournament";
  $("lobby-heading").textContent = room.settings.title;
  $("lobby-settings").textContent = tournament ?
    host ? "2~16명이 모이면 시작해요. 빈자리는 봇으로 채울 수 있어요." : "방장이 토너먼트를 시작하기를 기다려요." :
    host ? "참가자가 모이면 할 게임을 골라 시작하세요." : "방장이 고른 게임을 함께 시작해요.";
  $("lobby-code").textContent = room.code;
  $("players-heading").textContent = `참가자 ${room.players.length} / ${room.settings.capacity}명`;
  $("start-game").hidden = !host;
  $("start-game").textContent = tournament ? "토너먼트 시작" : "게임 시작";
  $("bot-difficulty-field").hidden = !host;
  $("bot-difficulty").value = room.settings.botDifficulty ?? "normal";
  $("lobby-status").textContent = tournament ? "매일 메인 매치와 감옥 매치에서 탈락자가 나오고, 마지막 한 명이 우승해요." :
    host ? "" : "방장이 게임을 고르기를 기다리는 중이에요.";
  if (copiedRoomCode !== room.code) {
    $("invite-link").hidden = true;
    $("copy-room").textContent = "초대 링크";
  }
  renderLobbySeats(host);
  for (const select of $("lobby-players").querySelectorAll(".seat-difficulty")) {
    const player = room.players.find(player => player.slot === Number(select.dataset.slot));
    select.value = player?.botDifficulty ?? "";
  }
  disableLobbyControls(busy);
  renderPieces($("lobby-pieces"), room.players.find(player => player.id === room.selfId));
}

function disableLobbyControls(disabled) {
  for (const control of $("lobby").querySelectorAll(".seat-button, .seat-difficulty, #start-game, #bot-difficulty")) {
    control.disabled = disabled;
  }
}

function openPicker() {
  showNotice();
  catalogue ??= createCatalogue($("game-catalogue"), $("catalogue-filters"));
  catalogue.reset();
  pickerForm.reset();
  pickerLevel = undefined;
  practiceBotDifficulty.value = room.settings.botDifficulty ?? "normal";
  renderPicker();
  showScreen("picker");
}

function renderPicker() {
  const practice = room.mode === "practice";
  const count = room.players.filter(player => !player.bot || !practice).length;
  $("picker-heading").textContent = practice ? "연습할 게임" : "이번에 할 게임";
  $("close-picker").textContent = practice ? "← 연습 끝내기" : "← 대기실";
  $("picker-count").textContent = practice ? "아무 게임이나 골라 혼자 해 보세요. 상대가 필요한 게임은 컴퓨터가 함께해요." :
    `현재 참가자 ${count}명 · 수용 인원에 맞는 게임을 고르세요.`;
  catalogue.setParticipants(practice ? null : count);
  const selected = $("picker-form").elements.game.value;
  const variant = $("picker-form").elements.matchVariant;
  variant.disabled = selected !== "rect-sum";
  variant.options[1].disabled = !practice && (count < 2 || count > 3);
  if (variant.options[1].disabled) variant.value = "";
  const game = GAME_BY_ID.get(selected);
  const progression = variant.disabled ? undefined : variant.value;
  const showBotLevel = practice && game && practiceSeatCount(game, progression) > count;
  $("practice-bot-difficulty-setting").hidden = !showBotLevel;
  practiceBotDifficulty.disabled = !showBotLevel;
  $("match-format").textContent = progression === "exile" ?
    "한 번 맞히면 생존 · 마지막 한 명이 남으면 종료" : game?.format ?? "";
  $("picker-choice").textContent = game?.name ?? "게임을 골라 주세요";
  $("picker-choice").classList.toggle("is-chosen", Boolean(selected));
  renderPickerLevel(selected, progression);
}

// The level last shown in the picker summary. A change of level marks the values against it; a change of game or
// progression starts over without marks, and any other change keeps the marks already shown.
let pickerLevel;

function renderPickerLevel(gameId, variant) {
  const level = pickerForm.elements.difficulty.value;
  const key = gameId + "|" + (variant ?? "");
  const previous = pickerLevel?.key !== key ? undefined :
    pickerLevel.level !== level ? pickerLevel.level : pickerLevel.previous;
  pickerLevel = { key, level, previous };
  renderLevelSummary($("picker-levels"), gameId, level, { variant, previous });
}

let countdownTimer;

function renderRoundProgress(show, players, isCube, remaining) {
  const roster = $("solve-order");
  roster.hidden = !show;
  if (show) {
    const byRank = [...players].sort((a, b) => (a.solveRank ?? Infinity) - (b.solveRank ?? Infinity));
    roster.replaceChildren(...byRank.map(player => {
      const item = document.createElement("li");
      item.toggleAttribute("data-solved", Boolean(player.solveRank));
      const status = isCube && player.solveRank ? player.solveRank + "번째 정답" :
        player.submitted ? "제출 완료" : "푸는 중";
      item.append(cell(playerName(player)), cell(status));
      return item;
    }));
  }

  clearTimeout(countdownTimer);
  const countdown = $("round-countdown");
  countdown.hidden = remaining === undefined;
  if (remaining === undefined) return;
  const deadline = performance.now() + remaining;
  function tick() {
    const timeLeft = deadline - performance.now();
    const text = String(Math.max(1, Math.ceil(timeLeft / 1000)));
    if (countdown.textContent !== text) {
      countdown.textContent = text;
      animate(countdown, "fx-pop");
      sound("tick");
    }
    if (timeLeft > 0) countdownTimer = setTimeout(tick, Math.min(100, timeLeft));
    else poll();
  }
  tick();
}

let answerClockTimer;
let pendingDraft = Promise.resolve();

const clockText = seconds => seconds >= 120 ? `${Math.floor(seconds / 60)}분 ${String(seconds % 60).padStart(2, "0")}초 남음` : seconds + "초 남음";

function renderAnswerClock(remaining, { locked, publicTurn, audible, reserve }) {
  clearTimeout(answerClockTimer);
  const clock = $("answer-clock");
  clock.hidden = remaining === undefined;
  clock.toggleAttribute("data-public-turn", publicTurn);
  clock.removeAttribute("data-urgent");
  clock.toggleAttribute("data-idle", remaining === undefined && reserve);
  if (remaining === undefined) {
    if (reserve) clock.textContent = clockText(0);
    return;
  }
  const deadline = performance.now() + remaining;
  let shown;
  function tick() {
    const left = deadline - performance.now();
    const seconds = Math.max(0, Math.ceil(left / 1000));
    clock.textContent = locked ? `${seconds}초 뒤에 다시 답할 수 있어요` : clockText(seconds);
    const urgent = !locked && seconds <= 5 && seconds > 0;
    clock.toggleAttribute("data-urgent", urgent);
    if (audible && urgent && seconds !== shown) sound("tick");
    shown = seconds;
    if (left > 0) answerClockTimer = setTimeout(tick, Math.min(left, 200));
    else poll();
  }
  tick();
}

function flagDraftWriter() {
  const { code, token } = membership;
  const position = roundPosition();
  const startedAt = room.startedAt;
  let selection = 0;
  const choosing = () => membership?.token === token && room?.matchId === position.matchId &&
    room.startedAt === startedAt && room.stage === "question" && !room.submitted;
  return value => {
    const draft = ++selection;
    pendingDraft = pendingDraft.then(async () => {
      if (!choosing()) return;
      try {
        await request("/api/rooms/" + code + "/draft", { ...position, value }, token);
      } catch (error) {
        if (draft === selection && choosing() && !busy && !gameWarning && error.code !== "stale_turn") {
          showGameWarning("국기 선택을 저장하지 못했어요. 선택 시간이 끝나기 전에 답을 제출해 주세요.");
        }
      }
    });
  };
}

function openTabletop(load, onPlay, gameId) {
  const target = $("variant-board");
  const loaded = loadedTabletops.get(load);
  if (loaded) return loaded(target, onPlay, gameId);

  const placeholder = document.createElement("div");
  const message = document.createElement("p");
  message.className = "empty-list";
  message.setAttribute("role", "status");
  message.textContent = "게임 화면을 불러오는 중이에요.";
  placeholder.append(message);
  target.replaceChildren(placeholder);

  let phase = "loading";
  let latest, view, imported = false;
  load().then(createView => {
    imported = true;
    loadedTabletops.set(load, createView);
    if (phase === "disposed") return;
    const { state, selfId, serverTime, receivedAt } = latest;
    latest = undefined;
    view = createView(target, onPlay, gameId);
    // Account for time spent waiting for the module, even when the room did not change.
    view.update(state, selfId, serverTime + performance.now() - receivedAt);
    phase = "ready";
  }).catch(error => {
    if (phase === "disposed") return;
    phase = "failed";
    latest = undefined;
    try { view?.destroy(); } catch { /* The view is dropped either way. */ }
    view = undefined;
    console.error("Unable to load the game view", error);
    if (imported) {
      // The module loaded but its first draw threw: a failed draw like any other, drawn again on the next poll
      // and reloaded once at the limit. The placeholder below is left for when both are spent.
      drawFailures += 1;
      activeBoard = undefined;
      drawnRoom = undefined;
      showScreenError();
      if (drawFailures < 2) return;
      reloadOnce();
    }
    message.textContent = "게임 화면을 불러오지 못했어요.";
    const reload = document.createElement("button");
    reload.type = "button";
    reload.className = "frame secondary";
    reload.textContent = "새로고침";
    reload.addEventListener("click", () => location.reload());
    placeholder.append(reload);
    target.replaceChildren(placeholder);
    if (!imported) reloadOnce();
  });

  return {
    update(state, selfId, serverTime) {
      if (view) view.update(state, selfId, serverTime);
      else if (phase === "loading") latest = { state, selfId, serverTime, receivedAt: performance.now() };
    },
    destroy() {
      phase = "disposed";
      latest = undefined;
      view?.destroy();
      placeholder.remove();
    },
  };
}

function renderGame(oldRoom, serverTime) {
  const { stage, players, selfId, hostId, puzzle, roulette, gomoku, wall, heavy, match, round, roundLimit, nextAt, answerUntil, gameId, gameIndex, gameDifficulty, settings } = room;
  const garden = match?.garden;
  const elapsed = serverTime - room.startedAt;
  const host = selfId === hostId;
  const finished = stage === "finished";
  const revealed = stage === "reveal";
  const waiting = stage === "question" && room.submitted;
  const isCube = Boolean(puzzle?.board);
  const watchingFlags = room.flagTiebreak === "watching";
  const countdown = stage === "countdown";
  const choosingFlags = stage === "question" && Boolean(answerUntil) && puzzle?.phase === "choose" && !watchingFlags;
  const tabletopState = garden ?? gomoku ?? wall ?? heavy ?? match;
  const tour = Boolean(room.tournament);
  const seated = players.filter(entry => entry.playing !== false);
  const locked = stage === "question" && room.lockedUntil !== undefined;
  const showBoard = !finished || Boolean(tabletopState || roulette);
  const key = `${room.code}/${room.matchId}/${gameIndex}/${round}/${room.startedAt}/${puzzle?.phase ?? ""}/${roulette?.turn ?? ""}/${roulette?.result ? "result" : ""}/${garden ? "garden" : ""}`;

  if (showBoard && activeBoard !== key) {
    try {
      activeBoard = key;
      $("board").hidden = !isCube;
      $("variant-board").hidden = isCube;
      $("board-stage").classList.toggle("is-puzzle", !isCube);
      $("board-stage").classList.toggle("is-garden", Boolean(garden));
      tabletop?.destroy();
      tabletop = undefined;
      if (!roulette) $("table-info").replaceChildren();
      if (isCube) board.set(puzzle.board, elapsed);
      else board.clear();
      if (tabletopState) {
        challenge.clear();
        const matchId = room.matchId;
        const load = garden ? loadGardenView : tabletopLoaders[gameId] ?? loadMatchView;
        tabletop = openTabletop(load, (trigger, turn, value) => {
          if (garden) {
            if (room.matchId !== matchId) return;
            if (room.match?.garden?.turn !== turn) {
              showGameWarning("판이 바뀌었어요. 지금 화면에서 가능한 행동을 다시 골라 주세요.", trigger);
              return;
            }
            return roomAction("turn", trigger, { gameIndex, matchId, turn: room.match.turn, value: { type: "garden", gardenTurn: turn, move: value } });
          }
          return roomAction("turn", trigger, { gameIndex, matchId, turn, value });
        }, gameId);
      } else if (roulette) {
        challenge.clear();
        renderRoulette($("variant-board"), roulette, selfId, (trigger, value) => {
          roomAction("turn", trigger, { gameIndex, matchId: room.matchId, turn: roulette.turn, value });
        });
      } else challenge.mount(puzzle, elapsed, choosingFlags ? flagDraftWriter() : undefined);
    } catch (error) {
      // A table that failed to mount is mounted again on the next draw.
      activeBoard = undefined;
      safely(() => tabletop?.destroy());
      tabletop = undefined;
      throw error;
    }
  } else if (!showBoard && activeBoard) {
    activeBoard = undefined;
    tabletop?.destroy();
    tabletop = undefined;
    $("table-info").replaceChildren();
    board.clear();
    challenge.clear();
  }
  if (tabletopState) tabletop?.update(tabletopState, selfId, serverTime);
  const answerButton = $("answer-form").querySelector('button[type="submit"]');
  answerButton.textContent = isCube ? "개수 맞히기" : "고른 국기 확정";
  challenge.enable(Boolean(puzzle && stage === "question" && !waiting && !watchingFlags && puzzle.phase !== "observe" &&
    room.playing && !locked));
  renderRoundProgress(!tabletopState && !roulette && !finished && (isCube || seated.length > 1), seated, isCube, countdown ? Math.max(0, nextAt - serverTime) : undefined);
  const clockedGame = tabletopState ?? roulette;
  const mySeat = (gomoku ?? heavy)?.seats.find(seat => seat.id === selfId);
  const myBid = gomoku?.phase === "bid" && mySeat && !mySeat.locked;
  const myPick = heavy?.phase === "select" && mySeat && !mySeat.locked;
  const myTurn = clockedGame?.activeId === selfId;
  // During simultaneous Garden choices, activeId identifies the viewer's own pending action.
  const publicTurn = Boolean(clockedGame?.activeId) &&
    (!garden || ["choose", "install", "place", "share"].includes(garden.phase));
  let deadline;
  if (stage === "question") {
    if (locked) deadline = room.lockedUntil;
    else if (choosingFlags && !waiting) deadline = answerUntil;
    else if (publicTurn || myTurn || (match && !garden) || myBid || myPick) deadline = clockedGame.dueAt;
  }
  renderAnswerClock(deadline === undefined ? undefined : deadline - serverTime, {
    locked,
    publicTurn: publicTurn && !locked && deadline !== undefined,
    audible: !publicTurn || myTurn,
    reserve: stage === "question" && !locked && Boolean(clockedGame),
  });

  const player = players.find(player => player.id === selfId);
  const game = GAME_BY_ID.get(gameId);
  $("game-heading").textContent = garden ? "양자택일 · 잔디 깔기" : finished && !tabletopState && !roulette ? "최종 결과" : game.name;
  $("game-origin").hidden = finished;
  $("game-origin").textContent = finished ? "" : gameOrigin(game);
  $("game-settings").textContent = [settings.title, settingsText(settings, finished ? undefined : gameDifficulty)].filter(Boolean).join(" · ");
  renderGameLevel(`${room.code}/${room.matchId}/${gameIndex}/${room.startedAt}`, gameId, settings.matchVariant, gameDifficulty ?? settings.difficulty);
  $("game-layout").classList.toggle("finished-layout", !showBoard);
  $("game-layout").classList.toggle("garden-layout", Boolean(tabletopState));
  $("game-layout").classList.toggle("table-layout", Boolean(tabletopState || roulette));
  $("board-panel").hidden = !showBoard;
  $("round-label").textContent = finished ? `게임 ${settings.games.length}개 완료` :
    garden ? `배치 ${garden.placements.length}개 · ${garden.seats.length}명` : tabletopState ? `${tabletopState.round}라운드` :
      room.flagTiebreak ? "만국기 동점 결정전" : isCube ? "큐브 세기" :
        roulette ? `${roulette.round ?? 1}라운드 · ${Math.floor(roulette.turn)}번째 턴` : `${round + 1}라운드 / ${room.openLobby ? 3 : roundLimit}`;
  const gardenScore = seat => seat.points + seat.seriesScore;
  renderScoreLine();
  $("spectator-badge").hidden = room.playing;
  const pieceChip = $("piece-chip");
  pieceChip.hidden = !room.openLobby;
  if (!pieceChip.hidden && pieceChip.dataset.count !== String(player.pieces)) {
    pieceChip.dataset.count = player.pieces;
    pieceChip.replaceChildren(atlasSprite("/assets/matches/gems-atlas.webp", 8), cell(`피스 ${player.pieces}개`));
  }
  $("progress").hidden = finished || Boolean(tabletopState || roulette);
  $("progress").replaceChildren(...Array.from({ length: roundLimit }, (_, index) => {
    const bar = document.createElement("i");
    bar.className = index < round ? "past" : index === round ? "active" : "";
    return bar;
  }));

  const activeSeat = roulette?.seats.find(seat => seat.id === roulette.activeId);
  const roulettePrompt = revealed ? "타일 공개" : roulette?.activeId === selfId ? "내 차례예요" : activeSeat?.name + " 차례";
  $("question").textContent = finished ? "순위" : garden ? "공원 점수" : gomoku ? "오목 대국" : wall ? "영역 대결" : heavy ? "받침대 대결" : match ? "경기 현황" : puzzle?.prompt ?? roulettePrompt;
  $("garden-scores").hidden = !garden;
  if (garden) {
    const ranking = [...garden.seats].filter(seat => !seat.left).sort((a, b) => gardenScore(b) - gardenScore(a) || a.priority - b.priority);
    $("garden-scores").replaceChildren(...ranking.map(seat => {
      const row = document.createElement("li");
      const dot = cell("", "garden-seat-dot");
      dot.style.backgroundColor = GARDEN_COLORS[seat.color];
      row.append(dot, cell(playerName(seat)), cell(gardenScore(seat) + "점", "subtle"));
      return row;
    }));
  }
  const submitted = seated.filter(player => player.submitted).length;
  let status = waiting ? `답안 제출 완료 · ${submitted} / ${seated.length}명` : "";
  if (watchingFlags && stage === "question") status = "최하위 동점자끼리 진행 중이에요.";
  if (room.flagTiebreak === "playing" && waiting) status = "국기 선택을 마쳤어요.";
  if (revealed && player.flagRoundHits !== undefined) {
    status = players.filter(seat => seat.flagRoundHits !== undefined)
      .map(seat => `${playerName(seat)} ${seat.flagRoundHits}점`).join(" · ");
  }
  if (isCube && stage === "question" && room.feedback) status = room.feedback.message;
  if (countdown) status = "모두 맞혔어요.";
  if (revealed && !host && !status) status = "방장이 다음 단계를 열 때까지 기다려 주세요.";
  if (finished && !host) status = tour ? "방장이 결과를 확정하면 다음 단계로 넘어가요." :
    room.openLobby ? "방장이 대기실로 돌아갈 때까지 기다려 주세요." : "방장이 다시 게임을 열 수 있어요.";
  $("answer-status").hidden = !status;
  $("answer-status").textContent = status;

  $("result").hidden = !revealed && !countdown;
  if (countdown || (revealed && isCube)) {
    $("result").replaceChildren(cell(`전체 큐브 ${puzzle.answer}개`, "answer-total"));
  } else if (revealed) {
    const { points, message } = room.feedback;
    const label = player.flagRoundHits !== undefined ? `이번 라운드 ${player.flagRoundHits}점` :
      room.choice === null ? "" : points === 1 ? "이번 라운드 만점" : points ? `이번 라운드 점수 ${Math.round(points * 100)}%` : "이번 라운드 0점";
    const lines = label ? [cell(label, points === 1 ? "success" : "")] : [];
    $("result").replaceChildren(...lines, cell(message, isCube ? "answer-total" : ""));
  }

  $("reveal-now").hidden = !host || !waiting || isCube || Boolean(answerUntil);
  $("next-round").hidden = !host || !revealed;
  $("next-round").textContent = round + 1 < roundLimit ? (room.openLobby && roundLimit === 4 && round === 2 ? "동점 결정전 시작" : "다음 라운드") :
    gameIndex + 1 < settings.games.length ? "다음 게임" : "최종 결과 보기";
  $("rematch").hidden = !host || !finished || tour;
  $("rematch").textContent = room.mode === "practice" ? "다른 게임 연습하기" : room.openLobby ? "대기실로 돌아가기" : settings.capacity === 1 ? "다시 연습" : "다시 대결";
  renderReplay(host && finished && room.mode === "practice", settings.difficulty);
  $("settle-stage").hidden = !host || !finished || !tour;
  $("winner").hidden = !finished;
  announceResult(finished && (tabletopState || roulette) ? `${room.code}/${room.matchId}/${gameIndex}/${room.startedAt}` : undefined);
  $("standings").hidden = !finished;
  if (finished && heavy) renderHeavyStandings(heavy);
  else if (finished) renderStandings(seated, settings.games);
  renderPieces($("game-pieces"), player);
  if (oldRoom?.stage === "question" && !oldRoom.submitted && waiting && document.activeElement === document.body) {
    $("answer-status").setAttribute("tabindex", "-1");
    $("answer-status").focus({ preventScroll: true });
  }
}


// A table that already shows the match score keeps it there (PLAY-10): the status line then drops its unlabeled score and
// the room's cumulative score has its own labeled place in the game information. Whether the table shows one is read from
// the drawn table, so it holds for a view that loads late and for a match that puts its boards away on a narrow window.
const TABLE_SCORE = "#variant-board :is([data-match-score], .gem-stat, .heavy-penalty)";

function renderScoreLine() {
  if (!room || room.stage === "lobby" || room.stage === "interlude") return;
  const { players, selfId, stage, gomoku, heavy, match, gameIndex, settings } = room;
  const player = players.find(entry => entry.id === selfId);
  const garden = match?.garden;
  const finished = stage === "finished";
  const covered = Boolean(room.playing && player && !garden && document.querySelector(TABLE_SCORE));
  const gardenSeat = garden?.seats.find(seat => seat.id === selfId);
  const heavySeat = heavy?.seats.find(seat => seat.id === selfId);
  const label = !room.playing || covered ? "" : garden ? gardenSeat ? `내 점수 ${gardenSeat.points + gardenSeat.seriesScore}점` : "" :
    gomoku ? gomoku.coins === undefined ? "" : `내 칩 ${gomoku.coins}개` : heavy ? heavySeat ? `내 벌점 ${heavySeat.penalty}점` : "" : !finished && settings.games.length > 1 ?
      `현재 ${player.gameScores[gameIndex]}점 · 합계 ${player.totalScore}점` : `${player.flagHits ?? player.totalScore}점`;
  const status = $("score-label");
  if (status.textContent !== label) status.textContent = label;
  status.hidden = !label;
  const total = covered ? `${player.totalScore}점` : "";
  if ($("room-score-value").textContent !== total) $("room-score-value").textContent = total;
  $("room-score").hidden = !covered;
}
new MutationObserver(() => { if (screen === "game") renderScoreLine(); }).observe($("variant-board"), { childList: true, subtree: true });

// The game information holds the applied level's values, folded and read-only, for every participant (GAMES-21).
// A finished game of a random series that kept no applied level shows the drawn level's ranges.
const shownLevels = new Set([...GAME_LEVEL_IDS, "random"]);
let gameLevelKey;

function renderGameLevel(gameKey, gameId, variant, level) {
  const fold = $("game-level");
  const key = GAME_BY_ID.has(gameId) && shownLevels.has(level) ? [gameKey, gameId, variant ?? "", level].join("|") : "";
  if (key === gameLevelKey) return;
  gameLevelKey = key;
  fold.hidden = !key;
  if (!sheetShows($("play-info"))) fold.open = false;
  if (!key) return $("game-level-rows").replaceChildren();
  $("game-level-title").textContent = "난이도 · " + levelLabel(level);
  renderLevelList($("game-level-rows"), gameId, level, { variant });
}

// 한 판 더: the picker's difficulty options, preselected to the level just played, with the values of the chosen level.
let replayLevel;

function renderReplayLevel(previous) {
  replayLevel = $("replay-difficulty").value;
  renderLevelSummary($("replay-levels"), room.gameId, replayLevel, { variant: room.settings.matchVariant, previous });
}

function renderReplay(visible, played) {
  $("replay-choice").hidden = !visible;
  if (!visible) return;
  const select = $("replay-difficulty");
  if (!select.options.length) {
    select.replaceChildren(...Array.from(document.querySelectorAll("#picker-form select[name=difficulty] option"),
      option => new Option(option.textContent, option.value)));
  }
  if (select.dataset.matchId !== String(room.matchId)) {
    select.dataset.matchId = String(room.matchId);
    select.value = Array.from(select.options).some(option => option.value === played) ? played : "normal";
    renderReplayLevel();
  }
}

function applyRoom(data) {
  const { serverTime, ...state } = data;
  const key = JSON.stringify(state);
  if (key === drawnRoom) return;
  const oldRoom = room;
  room = state;
  try {
    if (oldRoom?.code !== room.code || oldRoom?.matchId !== room.matchId) showGameWarning();
    if (room.stage === "lobby") {
      if (room.mode === "practice") {
        if (screen === "picker") renderPicker();
        else openPicker();
      } else if (screen === "picker" && room.hostId === room.selfId) renderPicker();
      else {
        renderLobby();
        showScreen("lobby");
      }
    } else if (room.stage === "interlude") {
      tournamentView.update(room, serverTime);
      showScreen("tournament");
    } else {
      showScreen("game");
      renderGame(oldRoom, serverTime);
    }
  } catch (error) {
    drawFailures += 1;
    throw error;
  }
  drawnRoom = key;
  drawFailures = 0;
  try {
    announce(oldRoom?.code === room.code ? oldRoom : undefined);
  } catch (error) {
    console.error("Unable to announce the room change", error);
  }
}

function turnOwner(state) {
  if (state?.stage !== "question") return undefined;
  return (state.match?.garden ?? state.gomoku ?? state.wall ?? state.heavy ?? state.match ?? state.roulette)?.activeId;
}

// How long the table takes to play out its own ending: land being claimed, tiles opening one by one, the last stones landing.
function closingTime() {
  if (room.wall) return 1900;
  if (room.roulette) return room.roulette.tileCount * 420 + 700;
  if (room.gomoku) return 1000;
  return 0;
}

function celebrate(me) {
  const after = closingTime();
  if (!room.playing) {
    banner({ title: "매치 종료", icon: FX.laurel, sound: "reveal", after });
    return;
  }
  const seated = room.players.filter(player => player.playing !== false);
  const value = player => player.flagHits ?? player.totalScore;
  const rank = seated.filter(player => value(player) > value(me)).length + 1;
  if (rank === 1 && (seated.length > 1 || value(me) > 0)) {
    banner({ title: seated.length > 1 ? "승리!" : "성공!", icon: FX.trophy, sound: "win", hold: 1500, after,
      effect: crest => { burst(crest, "crown"); rain(2.6, [FX.sparkle]); } });
  } else {
    const last = seated.length > 1 && rank === seated.length;
    banner({ title: seated.length > 1 ? `${rank}위` : "게임 종료", icon: FX.laurel, sound: last ? "lose" : "reveal", after });
  }
}

// Sounds and screen effects for what just changed in the room.
function announce(old) {
  if (!old) return;
  const me = room.players.find(player => player.id === room.selfId);
  const before = old.players.find(player => player.id === room.selfId);
  const running = !["lobby", "interlude"].includes(room.stage);
  if (running && room.matchId && old.matchId !== room.matchId) {
    banner({ title: GAME_BY_ID.get(room.gameId).name, detail: room.playing ? "게임 시작" : "관전 시작", icon: FX.swords, sound: "drum", fresh: true });
  }
  if (old.stage === "lobby" && room.stage === "lobby" && room.players.length > old.players.length) sound("flip");
  if (room.gameId === GAME_ID && running && old.matchId === room.matchId && old.round === room.round) {
    if (!old.submitted && room.submitted) {
      burst($("answer-form"), "sparkle");
      flash("green");
      sound("good");
    } else if (room.lockedUntil && room.lockedUntil !== old.lockedUntil) {
      animate($("answer-form"), "fx-shake");
      flash("red");
      sound("bad");
    }
  }
  if (old.stage === "question" && room.stage === "reveal" && room.feedback && room.playing) {
    if (room.feedback.points >= 1) {
      burst($("result"), "sparkle");
      sound("good");
    } else if (!room.feedback.points) {
      animate($("result"), "fx-shake");
      sound("bad");
    } else sound("reveal");
  }
  if (turnOwner(room) === room.selfId && turnOwner(old) !== room.selfId) {
    sound("turn");
    animate($("board-panel"), "fx-glow");
  }
  if (me && before && me.pieces > before.pieces) {
    burst($("piece-chip").hidden ? null : $("piece-chip"), "coins");
    sound("coin");
  }
  if (old.stage !== "finished" && room.stage === "finished" && old.matchId === room.matchId) celebrate(me);
}

function showRooms() {
  tournamentView.destroy();
  showScreen("rooms");
  renderRoomList([]);
  poll();
}

async function perform(trigger, operation) {
  if (busy) return;
  busy = true;
  revision += 1;
  pollingError = false;
  showNotice();
  if (screen === "game") showGameWarning();
  if (trigger) trigger.disabled = true;
  if (screen === "lobby") disableLobbyControls(true);
  try {
    await operation();
  } catch (error) {
    let message;
    if (error instanceof RoomRequestError) {
      message = screen === "game" && error.code === "connection" ?
        "서버 응답을 받지 못했어요. 연결이 돌아오면 판을 확인한 뒤 다시 시도해 주세요." : error.message;
    } else {
      console.error("Unable to update the game screen", error);
      message = SCREEN_ERROR;
      // Only a failed draw is cleared by the next good draw; any other error stays until the next action.
      if (drawFailures > 0) screenError = true;
      if (drawFailures >= 2) reloadOnce();
    }
    if (screen === "game") showGameWarning(message, trigger);
    else showNotice(message);
  } finally {
    if (trigger) trigger.disabled = false;
    busy = false;
    if (screen === "lobby" && room) renderLobby();
    if (screen === "rooms") poll();
  }
}

function enterRoom(data) {
  clearInvite();
  copiedRoomCode = undefined;
  saveMembership({ code: data.state.code, token: data.token });
  applyRoom(data.state);
}

function joinRoom(code, trigger) {
  perform(trigger, async () => {
    const data = await request(`/api/rooms/${code}/join`, { name: playerId });
    enterRoom(data);
  });
}

function roomAction(action, trigger, payload = {}) {
  if (!membership) return;
  return perform(trigger, async () => {
    const { code, token } = membership;
    const path = `/api/rooms/${code}`;
    let data;
    try {
      data = await request(`${path}/${action}`, payload, token);
    } catch (error) {
      if (screen !== "game" || error.code !== "stale_turn") throw error;
      showGameWarning(`${error.message} 최신 판을 불러오는 중이에요.`, trigger);
      try {
        applyRoom(await request(path, undefined, token));
      } catch {
        throw new RoomRequestError(`${error.message} 최신 판을 불러오지 못했어요. 연결을 확인해 주세요.`);
      }
      if (screen === "game") showGameWarning(`${error.message} 최신 판에서 다시 선택해 주세요.`, trigger);
      return;
    }
    if (action === "leave") {
      saveMembership(null);
      room = undefined;
      drawnRoom = undefined;
      showRooms();
    } else {
      applyRoom(data);
      if (action === "next" && room.stage === "question") challenge.focus();
      if (action === "answer" && room.gameId === GAME_ID && !room.submitted) {
        $("answer").select();
        challenge.focus();
      }
    }
  });
}

function displayNameLength() {
  $("name-count").textContent = `${$("player-name").value.length} / 16`;
}

$("player-name").addEventListener("input", () => {
  $("player-name").setCustomValidity("");
  displayNameLength();
});
$("identity-form").addEventListener("submit", event => {
  event.preventDefault();
  const input = $("player-name");
  const next = input.value.trim();
  if (!next || /\p{C}/u.test(next)) {
    input.setCustomValidity("아이디를 1~16자로 입력해 주세요.");
    input.reportValidity();
    return;
  }
  playerId = next;
  writeStorage("localStorage", profileKey, playerId);
  showNotice();
  showRooms();
});
$("player-menu").addEventListener("click", () => {
  $("player-name").value = playerId;
  displayNameLength();
  showNotice();
  showScreen("identity");
  $("player-name").focus();
});
const settingsForm = $("settings-form");
const pickerForm = $("picker-form");
const practiceBotDifficulty = $("practice-bot-difficulty");
practiceBotDifficulty.append(...BOT_LEVELS.map(({ id, label }) => new Option(label, id)));

for (const mode of MODES) {
  const card = document.createElement("button");
  card.type = "button";
  card.className = "frame mode-card";
  card.dataset.mode = mode.id;
  const name = cell(mode.name, "display-text");
  const strong = document.createElement("strong");
  strong.append(name);
  const text = document.createElement("small");
  text.textContent = mode.text;
  const seats = document.createElement("em");
  seats.textContent = mode.seats;
  card.append(fxSprite(mode.icon), strong, text, seats);
  card.addEventListener("click", () => {
    showNotice();
    if (mode.id === "practice") {
      perform(card, async () => {
        enterRoom(await request("/api/rooms", {
          name: playerId, title: "게임 연습", mode: "practice", botDifficulty: "normal", startingPieces: STARTING_PIECES,
        }));
      });
      return;
    }
    pendingMode = mode.id;
    $("settings-heading").textContent = `${mode.name} 방 만들기`;
    $("settings-mode-note").replaceChildren(fxSprite(mode.icon), cell(mode.text));
    $("room-name").value = mode.id === "tournament" ? `${playerId}님의 토너먼트` : `${playerId}님의 방`;
    showScreen("settings");
  });
  $("mode-grid").append(card);
}
settingsForm.addEventListener("submit", event => {
  event.preventDefault();
  perform(event.submitter, async () => {
    const result = await request("/api/rooms", {
      name: playerId, title: $("room-name").value, mode: pendingMode, botDifficulty: "normal", startingPieces: STARTING_PIECES,
    });
    enterRoom(result);
  });
});
$("close-picker").addEventListener("click", event => {
  showNotice();
  if (room.mode === "practice") {
    roomAction("leave", event.currentTarget);
    return;
  }
  renderLobby();
  showScreen("lobby");
});
pickerForm.addEventListener("change", renderPicker);
pickerForm.addEventListener("submit", event => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(pickerForm));
  if (!data.game) {
    showNotice("게임을 하나 골라 주세요.");
    return;
  }
  if (!data.matchVariant) delete data.matchVariant;
  roomAction("start", event.submitter, data);
});
$("bot-difficulty").addEventListener("change", event => {
  roomAction("bot-level", event.currentTarget, { difficulty: event.currentTarget.value });
});
$("room-list").addEventListener("click", event => {
  const button = event.target.closest("[data-join]");
  if (button) joinRoom(button.dataset.join, button);
});
$("join-invite").addEventListener("click", event => joinRoom(inviteCode, event.currentTarget));
for (const button of document.querySelectorAll("[data-back]")) button.addEventListener("click", () => {
  showNotice();
  showRooms();
});
for (const button of document.querySelectorAll("[data-leave]")) {
  button.addEventListener("click", () => roomAction("leave", button));
}
$("copy-room").addEventListener("click", async () => {
  const code = room.code;
  const invite = new URL("/", location.href);
  invite.searchParams.set("room", code);
  copiedRoomCode = code;
  try {
    await navigator.clipboard.writeText(invite.toString());
    if (room?.code === code) $("copy-room").textContent = "링크 복사 완료";
  } catch {
    const input = $("invite-link");
    input.value = invite.toString();
    input.hidden = false;
    input.select();
  }
});
$("start-game").addEventListener("click", event => {
  if (!room.openLobby || room.mode === "tournament") {
    roomAction("start", event.currentTarget);
    return;
  }
  openPicker();
});
$("settle-stage").addEventListener("click", event => roomAction("tournament", event.currentTarget, { type: "settle" }));
function showSound() {
  $("sound-toggle").textContent = soundOn() ? "소리 켜짐" : "소리 꺼짐";
  $("sound-toggle").setAttribute("aria-pressed", String(soundOn()));
}
// Standings and records that the screen put away open in the sheet, and go back to the status panel when it closes.
function showInfoSheet(open, title = "게임 정보") {
  const info = $("play-info");
  if (!open) return closeSheet(info);
  if (sheetShows(info)) return;
  $("info-toggle").setAttribute("aria-expanded", "true");
  // In the sheet nothing stays folded: what was asked for is all there. The level's values fold again in the panel.
  const level = $("game-level");
  const refold = !level.open;
  for (const fold of info.querySelectorAll("details")) fold.open = true;
  openSheet(title, info, () => {
    $("info-toggle").setAttribute("aria-expanded", "false");
    if (refold) level.open = false;
  });
}
// A table game ends on its table. Where the status is a single line, the winner and the standings would wait unseen
// behind "게임 정보", so the result is brought out once, after the table has had its moment.
let announcedResult, resultTimer;
function announceResult(key) {
  if (key === announcedResult) return;
  announcedResult = key;
  clearTimeout(resultTimer);
  if (!key) return;
  resultTimer = setTimeout(() => {
    const info = $("play-info");
    if (announcedResult !== key || screen !== "game" || $("winner").hidden || document.querySelector("dialog[open]")) return;
    if (info.isConnected && getComputedStyle(info).display === "none") showInfoSheet(true, "최종 결과");
  }, 1600);
}
$("info-toggle").addEventListener("click", () => showInfoSheet(true));
// Beside the table the status panel shows what fits; it offers the sheet only when something is cut off.
const measureInfo = () => $("play-info").classList.toggle("is-clipped", !sheetShows($("play-info")) && $("play-info").scrollHeight > $("play-info").clientHeight + 1);
new ResizeObserver(measureInfo).observe($("play-info"));
new MutationObserver(measureInfo).observe($("play-info"), { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["hidden"] });
// A picture table that stands taller than the stage is drawn smaller, the way a game scales its board to the screen,
// down to a size that still reads. Only below that does the stage scroll. A match fits itself (match-view.js).
const boardStage = $("board-stage");
const variantBoard = $("variant-board");
let stageFitFrame;
let fittedStageRect, fittedStageClientWidth, fittedStageClientHeight;

function fitStage() {
  let zoom = 1;
  const draw = () => {
    variantBoard.style.zoom = zoom === 1 ? "" : zoom;
    boardStage.style.setProperty("--stage-zoom", zoom);
  };
  draw();
  if (variantBoard.hidden || !$("game-layout").classList.contains("table-layout") || variantBoard.querySelector(".match-panel")) return;
  for (let step = 0; step < 4 && zoom > .72 && boardStage.scrollHeight > boardStage.clientHeight + 1; step += 1) {
    zoom = Math.max(.72, Math.floor(zoom * boardStage.clientHeight / boardStage.scrollHeight * 100 - 1) / 100);
    draw();
  }
}

function applyStageFit() {
  stageFitFrame = undefined;
  fitStage();
  fittedStageRect = boardStage.getBoundingClientRect();
  fittedStageClientWidth = boardStage.clientWidth;
  fittedStageClientHeight = boardStage.clientHeight;
}

function fitStageNow() {
  if (stageFitFrame !== undefined) cancelAnimationFrame(stageFitFrame);
  applyStageFit();
}

new ResizeObserver(() => {
  // The stage can cross a container query boundary even if its rounded client size stays the same.
  const { width, height } = boardStage.getBoundingClientRect();
  if (stageFitFrame !== undefined || width !== fittedStageRect?.width || height !== fittedStageRect?.height ||
      boardStage.clientWidth !== fittedStageClientWidth || boardStage.clientHeight !== fittedStageClientHeight) {
    fitStageNow();
  }
}).observe(boardStage);

new MutationObserver(records => {
  // Fit a newly mounted or emptied board immediately, including the first view after loading.
  if (records.some(record => record.target === variantBoard)) fitStageNow();
  else if (stageFitFrame === undefined) stageFitFrame = requestAnimationFrame(applyStageFit);
}).observe(variantBoard, { childList: true, subtree: true, characterData: true });
// The rules line of a picture table folds to two lines on a narrow screen; a tap on its heading opens it.
$("variant-board").addEventListener("click", event => event.target.closest(".auc-head")?.parentElement.classList.toggle("help-open"));

$("sound-toggle").addEventListener("click", () => {
  setSound(!soundOn());
  showSound();
});
showSound();
installEffects();
for (const button of document.querySelectorAll("[data-reserve-piece]")) {
  button.addEventListener("click", () => {
    const player = room.players.find(player => player.id === room.selfId);
    roomAction("pieces", button, { gameIndex: room.pieceTarget, use: !player.pieceReserved });
  });
}
function roundPosition() {
  return { round: room.round, gameIndex: room.gameIndex, matchId: room.matchId };
}

$("answer-form").addEventListener("submit", event => {
  event.preventDefault();
  const value = challenge.read();
  if (value === undefined) return;
  if (value === "") {
    const input = $("answer");
    input.value = "";
    input.reportValidity();
    return;
  }
  roomAction("answer", event.submitter, { ...roundPosition(), value });
});
$("reveal-now").addEventListener("click", event => roomAction("reveal", event.currentTarget, roundPosition()));
$("next-round").addEventListener("click", event => roomAction("next", event.currentTarget, roundPosition()));
$("rematch").addEventListener("click", event => roomAction("rematch", event.currentTarget));
$("replay-difficulty").addEventListener("change", () => renderReplayLevel(replayLevel));
$("replay").addEventListener("click", event => roomAction("replay", event.currentTarget, { difficulty: $("replay-difficulty").value }));

async function poll() {
  if (busy || polling || (!membership && screen !== "rooms")) return;
  // A hidden room list waits; inside a room the cadence stays, since turn sounds depend on it.
  if (!membership && document.hidden) return;
  polling = true;
  const version = revision;
  try {
    const next = membership
      ? await request(`/api/rooms/${membership.code}`, undefined, membership.token)
      : await request("/api/rooms");
    if (version !== revision) return;
    if (pollingError) {
      pollingError = false;
      showNotice();
    }
    if (gameConnectionLost) {
      gameConnectionLost = false;
      connectionDismissed = false;
      renderGameWarning();
    }
    if (membership) {
      applyRoom(next);
      clearScreenError();
    } else if (screen === "rooms") renderRoomList(next);
  } catch (error) {
    if (version !== revision) return;
    if (!(error instanceof RoomRequestError)) {
      // The room answered but its screen failed to draw: keep polling so the next answer draws it again.
      console.error("Unable to draw the room", error);
      showScreenError();
      if (drawFailures >= 2) reloadOnce();
    } else if (membership && [403, 404].includes(error.status) && error.code !== "connection") {
      // Only the room server's own answer closes the room; an error page in between keeps the seat.
      saveMembership(null);
      room = undefined;
      drawnRoom = undefined;
      showNotice("이전 방이 닫혔어요. 방 목록에서 다시 입장할 수 있어요.");
      showRooms();
    } else if (screen === "game") {
      gameConnectionLost = true;
      renderGameWarning();
    } else {
      pollingError = true;
      showNotice(membership ? "방 연결을 복구하는 중이에요." : "방 목록을 불러오는 중이에요.");
    }
  } finally {
    polling = false;
  }
}

if (playerId) showRooms();
else {
  saveMembership(null);
  showScreen("identity");
}
// A tab back from the background, from the back-forward cache or from a lost network catches up at once,
// and redraws an unchanged room so its clocks restart from the fresh server time.
function catchUp() {
  drawnRoom = undefined;
  poll();
}
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) catchUp();
});
window.addEventListener("pageshow", event => {
  if (event.persisted) catchUp();
});
window.addEventListener("online", catchUp);

async function schedulePoll() {
  try {
    await poll();
  } finally {
    setTimeout(schedulePoll, screen === "game" ? 400 : 1200);
  }
}
setTimeout(schedulePoll, 1200);
