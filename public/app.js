import { renderRoulette } from "./roulette-view.js";
import { createBoard } from "./board.js";
import { DIFFICULTIES } from "./puzzles.js";
import { GAME_BY_ID, ROULETTE_ID, gameOrigin } from "./catalog.js";
import { createCatalogue } from "./catalogue-view.js";
import { createChallengeView } from "./challenge-view.js";
import { MAX_STARTING_PIECES, PIECE_BONUS, PIECE_REWARDS, STARTING_PIECES } from "./pieces.js";

const $ = id => document.getElementById(id);
const screens = ["identity", "rooms", "settings", "lobby", "game"];
const board = createBoard($("board"));
const catalogue = createCatalogue($("game-catalogue"), $("catalogue-filters"), $("game-order"), $("selection-count"));
const challenge = createChallengeView($("variant-board"), $("answer-controls"), $("answer-form"), $("question-help"));
const profileKey = "brain-games-id";
const membershipKey = "brain-games-room";
const invited = new URL(location.href).searchParams.get("room");
let inviteCode = /^\d{6}$/.test(invited || "") ? invited : null;
let playerId = readStorage("localStorage", profileKey) || "";
let membership = readMembership();
let room;
let screen;
let busy = false;
let polling = false;
let revision = 0;
let renderedRooms;
let activeBoard;
let copiedRoomCode;
let pollingError = false;

function readStorage(storage, key) {
  try { return window[storage].getItem(key); } catch { return null; }
}

function writeStorage(storage, key, value) {
  try {
    if (value) window[storage].setItem(key, value);
    else window[storage].removeItem(key);
  } catch { /* The current tab can still play. */ }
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

function showScreen(next) {
  if (screen === next) return;
  screen = next;
  for (const id of screens) $(id).hidden = id !== next;
  $("player-label").textContent = playerId;
  $("player-menu").hidden = !playerId || !["rooms", "settings"].includes(next);
  if (next !== "game") {
    board.clear();
    challenge.clear();
    activeBoard = undefined;
  }
  if (next === "rooms") renderedRooms = undefined;
  $(next + "-heading").focus({ preventScroll: true });
}

async function request(path, payload, token) {
  const response = await fetch(path, {
    method: payload === undefined ? "GET" : "POST",
    headers: {
      ...(payload !== undefined && { "Content-Type": "application/json" }),
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    body: payload === undefined ? undefined : JSON.stringify(payload),
    signal: AbortSignal.timeout(6500),
  });
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.message);
    error.status = response.status;
    throw error;
  }
  if (path === "/api/rooms" && payload === undefined) {
    const hasSeriesSettings = response.headers.has("X-Room-Series");
    const random = $("settings-form").querySelector('[value="random"]');
    random.hidden = random.disabled = !hasSeriesSettings;
    $("starting-pieces-field").hidden = !hasSeriesSettings;
    $("starting-pieces").disabled = !hasSeriesSettings;
    $("piece-rules").hidden = !hasSeriesSettings;
  }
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
  target.hidden = player.pieces === undefined;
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

function renderPlayers(target, players) {
  target.replaceChildren(...players.map((player, index) => {
    const item = document.createElement("li");
    const name = playerName(player);
    const info = player.id === room.hostId ? "방장" : `${index + 1}번 참가자`;
    item.append(cell(name), cell(player.pieces === undefined ? info : `${info} · 피스 ${player.pieces}개`));
    return item;
  }));
}

function renderStandings(players, games) {
  const sorted = [...players].sort((a, b) => b.totalScore - a.totalScore);
  const winners = sorted.filter(player => player.totalScore === sorted[0].totalScore);
  $("winner").textContent = `${winners.length > 1 ? "공동 우승" : "우승"} · ${winners.map(playerName).join(", ")}`;
  $("standings").replaceChildren(...sorted.map(player => {
    const rank = sorted.findIndex(other => other.totalScore === player.totalScore) + 1;
    const item = document.createElement("li");
    const row = document.createElement("div");
    row.className = "standing-row";
    row.append(cell(`${rank}위 · ${playerName(player)}`), cell(`${player.totalScore}점`));
    item.append(row);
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

function usesBots(games, fillBots, capacity) {
  return (fillBots && capacity > 1) || games.includes(ROULETTE_ID);
}

function difficultyLabel(difficulty) {
  return difficulty === "random" ? "게임마다 랜덤" : DIFFICULTIES[difficulty].label;
}

function settingsText(settings, difficulty = settings.difficulty) {
  const parts = [`게임 난이도 ${difficultyLabel(difficulty)}`];
  if (usesBots(settings.games, settings.fillBots, settings.capacity)) {
    parts.push(`봇 난이도 ${difficultyLabel(settings.botDifficulty ?? difficulty)}`);
  }
  if (settings.games.includes(ROULETTE_ID)) parts.push("룰렛 한 판");
  if (settings.games.some(game => game !== ROULETTE_ID)) parts.push(`문제 게임 ${settings.rounds}라운드`);
  return [...parts, `최대 ${settings.capacity}명`].join(" · ");
}

function renderLobby() {
  const host = room.hostId === room.selfId;
  const canStart = room.settings.fillBots || room.players.length >= Math.min(2, room.settings.capacity);
  $("lobby-heading").textContent = room.settings.title;
  const bots = room.settings.fillBots && room.settings.capacity > 1 ? " · 시작할 때 빈자리 봇 채움" : "";
  $("lobby-settings").textContent = `게임 ${room.settings.games.length}개 · ${settingsText(room.settings)}${bots}`;
  $("lobby-games").replaceChildren(...room.settings.games.map(id => {
    const item = document.createElement("li");
    item.textContent = GAME_BY_ID.get(id).name;
    return item;
  }));
  $("lobby-code").textContent = room.code;
  $("players-heading").textContent = `참가자 ${room.players.length} / ${room.settings.capacity}명`;
  $("start-game").hidden = !host;
  $("start-game").disabled = !canStart;
  $("lobby-status").textContent = host ? canStart ? "" : "두 명 이상 모이면 시작할 수 있어요." : "방장이 게임을 시작하기를 기다리는 중이에요.";
  if (copiedRoomCode !== room.code) {
    $("invite-link").hidden = true;
    $("copy-room").textContent = "초대 링크";
  }
  renderPlayers($("lobby-players"), room.players);
  renderPieces($("lobby-pieces"), room.players.find(player => player.id === room.selfId));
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
    countdown.textContent = String(Math.max(1, Math.ceil(timeLeft / 1000)));
    if (timeLeft > 0) countdownTimer = setTimeout(tick, Math.min(100, timeLeft));
    else poll();
  }
  tick();
}

let answerClockTimer;
let pendingDraft = Promise.resolve();

function renderAnswerClock(remaining) {
  clearTimeout(answerClockTimer);
  const clock = $("answer-clock");
  clock.hidden = remaining === undefined;
  if (remaining === undefined) return;
  const deadline = performance.now() + remaining;
  function tick() {
    const left = deadline - performance.now();
    clock.textContent = Math.max(0, Math.ceil(left / 1000)) + "초 남음";
    if (left > 0) answerClockTimer = setTimeout(tick, Math.min(left, 200));
    else poll();
  }
  tick();
}

function flagDraftWriter() {
  const { code, token } = membership;
  const position = roundPosition();
  const startedAt = room.startedAt;
  return value => {
    pendingDraft = pendingDraft.then(async () => {
      if (membership?.token !== token || room?.startedAt !== startedAt || room.submitted) return;
      await request("/api/rooms/" + code + "/draft", { ...position, value }, token);
    }).catch(() => {});
  };
}

function renderGame(oldRoom, serverTime) {
  const { stage, players, selfId, hostId, puzzle, roulette, round, roundLimit, nextAt, answerUntil, gameId, gameIndex, gameDifficulty, settings } = room;
  const elapsed = serverTime - room.startedAt;
  const host = selfId === hostId;
  const finished = stage === "finished";
  const revealed = stage === "reveal";
  const waiting = stage === "question" && room.submitted;
  const isCube = Boolean(puzzle?.board);
  const countdown = stage === "countdown";
  const choosingFlags = stage === "question" && Boolean(answerUntil) && puzzle?.phase === "choose";
  const key = `${room.code}/${gameIndex}/${round}/${room.startedAt}/${puzzle?.phase ?? ""}/${roulette?.turn ?? ""}/${roulette?.result ? "result" : ""}`;

  if (!finished && activeBoard !== key) {
    activeBoard = key;
    $("board").hidden = !isCube;
    $("variant-board").hidden = isCube;
    $("board-stage").classList.toggle("is-puzzle", !isCube);
    if (isCube) board.set(puzzle.board, elapsed);
    else board.clear();
    if (roulette) {
      challenge.clear();
      renderRoulette($("variant-board"), roulette, selfId, (trigger, value) => {
        roomAction("turn", trigger, { gameIndex, turn: roulette.turn, value });
      });
    } else challenge.mount(puzzle, elapsed, choosingFlags ? flagDraftWriter() : undefined);
  } else if (finished && activeBoard) {
    activeBoard = undefined;
    board.clear();
    challenge.clear();
  }
  challenge.enable(Boolean(puzzle && stage === "question" && !waiting && puzzle.phase !== "observe"));
  renderRoundProgress(!roulette && !finished && (isCube || players.length > 1), players, isCube, countdown ? Math.max(0, nextAt - serverTime) : undefined);
  const deadline = choosingFlags && !waiting ? answerUntil : roulette?.activeId === selfId ? roulette.dueAt : undefined;
  renderAnswerClock(deadline === undefined ? undefined : deadline - serverTime);

  const player = players.find(player => player.id === selfId);
  const game = GAME_BY_ID.get(gameId);
  $("game-heading").textContent = finished ? "최종 결과" : game.name;
  $("game-origin").hidden = finished;
  $("game-origin").textContent = finished ? "" : gameOrigin(game);
  $("game-settings").textContent = `${settings.title} · ${settingsText(settings, finished ? undefined : gameDifficulty)}`;
  $("game-layout").classList.toggle("finished-layout", finished);
  $("board-panel").hidden = finished;
  $("round-label").textContent = finished ? `게임 ${settings.games.length}개 완료` :
    `게임 ${gameIndex + 1}/${settings.games.length} · ${roulette ? `${roulette.round ?? 1}라운드 · ${roulette.turn}번째 턴` : `문제 ${round + 1}/${roundLimit}`}`;
  $("score-label").textContent = !finished && settings.games.length > 1 ?
    `현재 ${player.gameScores[gameIndex]}점 · 합계 ${player.totalScore}점` : `${player.totalScore}점`;
  $("progress").hidden = finished || Boolean(roulette);
  $("progress").replaceChildren(...Array.from({ length: roundLimit }, (_, index) => {
    const bar = document.createElement("i");
    bar.className = index < round ? "past" : index === round ? "active" : "";
    return bar;
  }));

  const activeSeat = roulette?.seats.find(seat => seat.id === roulette.activeId);
  const roulettePrompt = revealed ? "타일 공개" : roulette?.activeId === selfId ? "내 차례예요" : activeSeat?.name + " 차례";
  $("question").textContent = finished ? "순위" : puzzle?.prompt ?? roulettePrompt;
  const submitted = players.filter(player => player.submitted).length;
  let status = waiting ? `답안 제출 완료 · ${submitted} / ${players.length}명` : "";
  if (isCube && stage === "question" && room.feedback) status = room.feedback.message;
  if (countdown) status = "모두 맞혔어요.";
  if (revealed && !host) status = "방장이 다음 단계를 열 때까지 기다려 주세요.";
  if (finished && !host) status = "방장이 다시 게임을 열 수 있어요.";
  $("answer-status").hidden = !status;
  $("answer-status").textContent = status;

  $("result").hidden = !revealed && !countdown;
  if (countdown || (revealed && isCube)) {
    $("result").replaceChildren(cell(`전체 큐브 ${puzzle.answer}개`, "answer-total"));
  } else if (revealed) {
    const { points, message } = room.feedback;
    const label = room.choice === null ? "" : points === 1 ? "이번 문제 만점" : points ? `이번 문제 점수 ${Math.round(points * 100)}%` : "이번 문제 0점";
    const lines = label ? [cell(label, points === 1 ? "success" : "")] : [];
    $("result").replaceChildren(...lines, cell(message, isCube ? "answer-total" : ""));
  }

  $("reveal-now").hidden = !host || !waiting || isCube || Boolean(answerUntil);
  $("next-round").hidden = !host || !revealed;
  $("next-round").textContent = round + 1 < roundLimit ? "다음 문제" :
    gameIndex + 1 < settings.games.length ? "다음 게임" : "최종 결과 보기";
  $("rematch").hidden = !host || !finished;
  $("rematch").textContent = settings.capacity === 1 ? "다시 연습" : "다시 대결";
  $("winner").hidden = !finished;
  $("standings").hidden = !finished;
  if (finished) renderStandings(players, settings.games);
  renderPieces($("game-pieces"), player);
  if (oldRoom?.stage === "question" && !oldRoom.submitted && waiting && document.activeElement === document.body) {
    $("answer-status").setAttribute("tabindex", "-1");
    $("answer-status").focus({ preventScroll: true });
  }
}

function applyRoom(data) {
  const { serverTime, ...state } = data;
  if (JSON.stringify(room) === JSON.stringify(state)) return;
  const oldRoom = room;
  room = state;
  if (room.stage === "lobby") {
    renderLobby();
    showScreen("lobby");
  } else {
    showScreen("game");
    renderGame(oldRoom, serverTime);
  }
}

function showRooms() {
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
  if (trigger) trigger.disabled = true;
  try {
    await operation();
  } catch (error) {
    showNotice(error.status ? error.message : "서버에 연결할 수 없어요. 다시 시도해 주세요.");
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
  perform(trigger, async () => {
    const data = await request(`/api/rooms/${membership.code}/${action}`, payload, membership.token);
    if (action === "leave") {
      saveMembership(null);
      room = undefined;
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
const startingPieces = $("starting-pieces");
startingPieces.min = 0;
startingPieces.max = MAX_STARTING_PIECES;
startingPieces.defaultValue = STARTING_PIECES;
$("piece-rules").textContent = `게임 1위 ${PIECE_REWARDS[0]}개, 2위 ${PIECE_REWARDS[1]}개 지급 · 피스 1개로 게임 점수 ${PIECE_BONUS}점 추가 (최대 100점)`;

const settingsForm = $("settings-form");

function syncBotDifficulty() {
  const { fillBots, capacity } = settingsForm.elements;
  const disabled = !usesBots(catalogue.selected(), fillBots.checked, Number(capacity.value));
  $("bot-difficulty-field").hidden = disabled;
  $("bot-difficulty").disabled = disabled;
}

settingsForm.addEventListener("change", syncBotDifficulty);
$("create-room").addEventListener("click", () => {
  showNotice();
  settingsForm.reset();
  catalogue.reset();
  syncBotDifficulty();
  $("room-name").value = `${playerId}님의 방`;
  showScreen("settings");
});
settingsForm.addEventListener("submit", event => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(event.target));
  const games = catalogue.selected();
  if (!games.length) {
    showNotice("게임을 하나 이상 선택해 주세요.");
    $("catalogue-filters").firstElementChild.focus();
    return;
  }
  perform(event.submitter, async () => {
    const result = await request("/api/rooms", {
      ...data,
      games,
      rounds: Number(data.rounds),
      capacity: Number(data.capacity),
      fillBots: data.fillBots === "on",
      ...(data.startingPieces !== undefined && { startingPieces: Number(data.startingPieces) }),
      name: playerId,
    });
    enterRoom(result);
  });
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
$("start-game").addEventListener("click", event => roomAction("start", event.currentTarget));
for (const button of document.querySelectorAll("[data-reserve-piece]")) {
  button.addEventListener("click", () => {
    const player = room.players.find(player => player.id === room.selfId);
    roomAction("pieces", button, { gameIndex: room.pieceTarget, use: !player.pieceReserved });
  });
}
function roundPosition() {
  return { round: room.round, gameIndex: room.gameIndex };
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

async function poll() {
  if (busy || polling || (!membership && screen !== "rooms")) return;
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
    if (membership) applyRoom(next);
    else if (screen === "rooms") renderRoomList(next);
  } catch (error) {
    if (version !== revision) return;
    if (membership && [403, 404].includes(error.status)) {
      saveMembership(null);
      room = undefined;
      showNotice("이전 방이 닫혔어요. 방 목록에서 다시 입장할 수 있어요.");
      showRooms();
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
async function schedulePoll() {
  await poll();
  setTimeout(schedulePoll, screen === "game" ? 400 : 1200);
}
setTimeout(schedulePoll, 1200);
