import { createMatchView } from "./match-view.js";
import { GARDEN_COLORS } from "./garden-rules.js";
import { createHeavyView } from "./heavy-view.js";
import { createWallView } from "./wall-view.js";
import { createGomokuView } from "./gomoku-view.js";
import { createGardenView } from "./garden-view.js";
import { renderRoulette } from "./roulette-view.js";
import { createBoard } from "./board.js";
import { DIFFICULTIES, GAME_ID } from "./puzzles.js";
import { GAME_BY_ID, GARDEN_ID, GOMOKU_ID, HEAVY_ID, ROULETTE_ID, WALL_ID, gameOrigin } from "./catalog.js";
import { createCatalogue } from "./catalogue-view.js";
import { createChallengeView } from "./challenge-view.js";
import { PIECE_BONUS, STARTING_PIECES } from "./pieces.js";

const $ = id => document.getElementById(id);
const screens = ["identity", "rooms", "settings", "lobby", "picker", "game"];
const fixedMatchDifficulty = new Set([GARDEN_ID, GOMOKU_ID, ROULETTE_ID, WALL_ID]);
const tabletopViews = {
  [GOMOKU_ID]: createGomokuView,
  [WALL_ID]: createWallView,
  [HEAVY_ID]: createHeavyView,
};
const board = createBoard($("board"));
const catalogue = createCatalogue($("game-catalogue"), $("catalogue-filters"));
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
let tabletop;
let lobbySeatsKey;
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
    tabletop?.destroy();
    tabletop = undefined;
    activeBoard = undefined;
  }
  if (next === "rooms") renderedRooms = undefined;
  $(next + "-heading").focus({ preventScroll: true });
}

class RoomRequestError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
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
    throw new RoomRequestError("서버에 연결할 수 없어요. 다시 시도해 주세요.");
  }
  let data;
  try {
    data = await response.json();
  } catch {
    throw new RoomRequestError("서버 응답을 읽을 수 없어요. 다시 시도해 주세요.", response.status);
  }
  if (!response.ok) throw new RoomRequestError(data.message || "요청을 처리할 수 없어요.", response.status);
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
  lobbySeatsKey = key;
  const target = $("lobby-players");
  const occupied = new Map(players.map(player => [player.slot, player]));
  target.replaceChildren(...Array.from({ length: settings.capacity }, (_, index) => {
    const slot = index + 1;
    const player = occupied.get(slot);
    const item = document.createElement("li");
    item.classList.toggle("vacant", !player);
    item.append(cell(String(slot).padStart(2, "0"), "seat-number"), cell(player ? playerName(player) : "빈자리", "seat-name"));
    if (player?.id === room.hostId) item.append(cell("방장", "subtle"));
    if (player?.bot && !host) item.append(cell(difficultyLabel(player.botDifficulty ?? baseline), "subtle"));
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
        difficulty.append(new Option(`기본 · ${difficultyLabel(baseline)}`, ""));
        for (const level of Object.keys(DIFFICULTIES)) difficulty.append(new Option(difficultyLabel(level), level));
        difficulty.value = player.botDifficulty ?? "";
        difficulty.addEventListener("change", () => roomAction("bot-level", difficulty, { slot, difficulty: difficulty.value || null }));
        actions.append(difficulty, button);
        item.append(actions);
      } else item.append(button);
    }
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

function difficultyLabel(difficulty) {
  return difficulty === "random" ? "게임마다 랜덤" : DIFFICULTIES[difficulty].label;
}

function settingsText(settings, difficulty = settings.difficulty) {
  const parts = fixedMatchDifficulty.has(room.gameId) ? [] : [`게임 난이도 ${difficultyLabel(difficulty)}`];
  const levels = new Set(room.players.filter(player => player.bot).map(player => player.botDifficulty ?? settings.botDifficulty ?? difficulty));
  if (levels.size) parts.push(levels.size === 1 ? `봇 난이도 ${difficultyLabel([...levels][0])}` : "봇 난이도 개별 설정");
  return parts.join(" · ");
}

function renderLobby() {
  const host = room.hostId === room.selfId;
  $("lobby-heading").textContent = room.settings.title;
  $("lobby-settings").textContent = host ? "참가자가 모이면 할 게임을 골라 시작하세요." : "방장이 고른 게임을 함께 시작해요.";
  $("lobby-code").textContent = room.code;
  $("players-heading").textContent = `참가자 ${room.players.length} / ${room.settings.capacity}명`;
  $("start-game").hidden = !host;
  $("bot-difficulty-field").hidden = !host;
  $("bot-difficulty").value = room.settings.botDifficulty ?? "normal";
  $("lobby-status").textContent = host ? "" : "방장이 게임을 고르기를 기다리는 중이에요.";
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

function renderPicker() {
  const count = room.players.length;
  $("picker-count").textContent = `현재 참가자 ${count}명 · 수용 인원에 맞는 게임을 고르세요.`;
  catalogue.setParticipants(count);
  const selected = $("picker-form").elements.game.value;
  $("match-difficulty-setting").hidden = selected === GARDEN_ID;
  const variant = $("picker-form").elements.matchVariant;
  $("match-variant-setting").hidden = selected !== "rect-sum";
  variant.disabled = selected !== "rect-sum";
  variant.options[1].disabled = count < 2 || count > 3;
  if (variant.options[1].disabled) variant.value = "";
  $("match-format").textContent = !variant.disabled && variant.value === "exile" ?
    "한 번 맞히면 생존 · 마지막 한 명이 남으면 종료" : GAME_BY_ID.get(selected)?.format ?? "";
  $("match-format").hidden = !selected;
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
  const { stage, players, selfId, hostId, puzzle, roulette, gomoku, wall, heavy, match, round, roundLimit, nextAt, answerUntil, gameId, gameIndex, gameDifficulty, settings } = room;
  const garden = room.garden ?? match?.garden;
  const embeddedGarden = Boolean(match?.garden);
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
  const showBoard = !finished || Boolean(tabletopState || roulette);
  const key = `${room.code}/${room.matchId}/${gameIndex}/${round}/${room.startedAt}/${puzzle?.phase ?? ""}/${roulette?.turn ?? ""}/${roulette?.result ? "result" : ""}/${embeddedGarden ? "garden" : ""}`;

  if (showBoard && activeBoard !== key) {
    activeBoard = key;
    $("board").hidden = !isCube;
    $("variant-board").hidden = isCube;
    $("board-stage").classList.toggle("is-puzzle", !isCube);
    $("board-stage").classList.toggle("is-garden", Boolean(garden));
    tabletop?.destroy();
    tabletop = undefined;
    if (isCube) board.set(puzzle.board, elapsed);
    else board.clear();
    if (tabletopState) {
      challenge.clear();
      const matchId = room.matchId;
      const createTable = garden ? createGardenView : tabletopViews[gameId] ?? createMatchView;
      tabletop = createTable($("variant-board"), (trigger, turn, value) => {
        if (embeddedGarden) {
          if (room.matchId !== matchId || room.match?.garden?.turn !== turn) return;
          return roomAction("turn", trigger, { gameIndex, matchId, turn: room.match.turn, value: { type: "garden", gardenTurn: turn, move: value } });
        }
        return roomAction("turn", trigger, { gameIndex, matchId, turn, value });
      });
    } else if (roulette) {
      challenge.clear();
      renderRoulette($("variant-board"), roulette, selfId, (trigger, value) => {
        roomAction("turn", trigger, { gameIndex, matchId: room.matchId, turn: roulette.turn, value });
      });
    } else challenge.mount(puzzle, elapsed, choosingFlags ? flagDraftWriter() : undefined);
  } else if (!showBoard && activeBoard) {
    activeBoard = undefined;
    board.clear();
    challenge.clear();
  }
  if (tabletopState) tabletop?.update(tabletopState, selfId);
  const answerButton = $("answer-form").querySelector('button[type="submit"]');
  answerButton.textContent = isCube ? "개수 맞히기" : "고른 국기 확정";
  challenge.enable(Boolean(puzzle && stage === "question" && !waiting && !watchingFlags && puzzle.phase !== "observe"));
  renderRoundProgress(!tabletopState && !roulette && !finished && (isCube || players.length > 1), players, isCube, countdown ? Math.max(0, nextAt - serverTime) : undefined);
  const clockedGame = tabletopState ?? roulette;
  const myBid = gomoku?.phase === "bid" && !gomoku.seats.find(seat => seat.id === selfId)?.locked;
  const deadline = choosingFlags && !waiting ? answerUntil : clockedGame?.activeId === selfId || (match && !embeddedGarden) || myBid || (heavy?.phase === "select" && !heavy.seats.find(seat => seat.id === selfId)?.locked) ? clockedGame.dueAt : undefined;
  renderAnswerClock(deadline === undefined ? undefined : deadline - serverTime);

  const player = players.find(player => player.id === selfId);
  const game = GAME_BY_ID.get(gameId);
  $("game-heading").textContent = finished && !tabletopState && !roulette ? "최종 결과" : game.name;
  $("game-origin").hidden = finished;
  $("game-origin").textContent = finished ? "" : gameOrigin(game);
  $("game-settings").textContent = [settings.title, settingsText(settings, finished ? undefined : gameDifficulty)].filter(Boolean).join(" · ");
  $("game-layout").classList.toggle("finished-layout", !showBoard);
  $("game-layout").classList.toggle("garden-layout", Boolean(tabletopState));
  $("board-panel").hidden = !showBoard;
  $("round-label").textContent = finished ? `게임 ${settings.games.length}개 완료` :
    garden ? `배치 ${garden.placements.length}개 · ${garden.seats.length}명` : tabletopState ? `${tabletopState.round}라운드` :
      room.flagTiebreak ? "만국기 동점 결정전" : isCube ? "큐브 세기" :
        roulette ? `${roulette.round ?? 1}라운드 · ${roulette.turn}번째 턴` : `${round + 1}라운드 / ${room.openLobby ? 3 : roundLimit}`;
  const gardenScore = seat => seat.points + (embeddedGarden ? seat.seriesScore : 0);
  $("score-label").textContent = garden ? `내 점수 ${gardenScore(garden.seats.find(seat => seat.id === selfId))}점` : gomoku ? `내 칩 ${gomoku.coins}개` : heavy ? `내 벌점 ${heavy.seats.find(seat => seat.id === selfId).penalty}점` : !finished && settings.games.length > 1 ?
    `현재 ${player.gameScores[gameIndex]}점 · 합계 ${player.totalScore}점` : `${player.flagHits ?? player.totalScore}점`;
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
      row.append(dot, cell(playerName(seat)), cell(embeddedGarden || seat.status ? gardenScore(seat) + "점" : "대기", "subtle"));
      return row;
    }));
  }
  const submitted = players.filter(player => player.submitted).length;
  let status = waiting ? `답안 제출 완료 · ${submitted} / ${players.length}명` : "";
  if (watchingFlags && stage === "question") status = "최하위 동점자끼리 진행 중이에요.";
  if (room.flagTiebreak === "playing" && waiting) status = "국기 선택을 마쳤어요.";
  if (revealed && player.flagRoundHits !== undefined) {
    status = players.filter(seat => seat.flagRoundHits !== undefined)
      .map(seat => `${playerName(seat)} ${seat.flagRoundHits}점`).join(" · ");
  }
  if (isCube && stage === "question" && room.feedback) status = room.feedback.message;
  if (countdown) status = "모두 맞혔어요.";
  if (revealed && !host && !status) status = "방장이 다음 단계를 열 때까지 기다려 주세요.";
  if (finished && !host) status = room.openLobby ? "방장이 대기실로 돌아갈 때까지 기다려 주세요." : "방장이 다시 게임을 열 수 있어요.";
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
  $("rematch").hidden = !host || !finished;
  $("rematch").textContent = room.openLobby ? "대기실로 돌아가기" : settings.capacity === 1 ? "다시 연습" : "다시 대결";
  $("winner").hidden = !finished;
  $("standings").hidden = !finished || Boolean(garden || heavy);
  if (finished && garden) {
    const seats = garden.seats.filter(seat => !seat.left);
    const high = Math.max(...seats.map(seat => seat.points));
    const names = seats.filter(seat => seat.points === high).map(playerName);
    $("winner").textContent = `${names.length === 1 ? "우승" : "공동 우승"} · ${names.join(", ")}`;
  } else if (finished && heavy) {
    const names = heavy.result.winners.map(id => heavy.seats.find(seat => seat.id === id)).map(playerName);
    $("winner").textContent = `${names.length === 1 ? "우승" : "공동 우승"} · ${names.join(", ")}`;
  } else if (finished) renderStandings(players, settings.games);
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
    if (screen === "picker" && room.hostId === room.selfId) renderPicker();
    else {
      renderLobby();
      showScreen("lobby");
    }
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
  if (screen === "lobby") disableLobbyControls(true);
  try {
    await operation();
  } catch (error) {
    if (error instanceof RoomRequestError) showNotice(error.message);
    else {
      console.error("Unable to update the game screen", error);
      showNotice("게임 화면을 처리하는 중 오류가 났어요. 새로고침 후 다시 시도해 주세요.");
    }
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
const settingsForm = $("settings-form");
const pickerForm = $("picker-form");

$("create-room").addEventListener("click", () => {
  showNotice();
  $("room-name").value = `${playerId}님의 방`;
  showScreen("settings");
});
settingsForm.addEventListener("submit", event => {
  event.preventDefault();
  perform(event.submitter, async () => {
    const result = await request("/api/rooms", {
      name: playerId, title: $("room-name").value, botDifficulty: "normal", startingPieces: STARTING_PIECES,
    });
    enterRoom(result);
  });
});
$("close-picker").addEventListener("click", () => {
  showNotice();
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
  if (!room.openLobby) {
    roomAction("start", event.currentTarget);
    return;
  }
  showNotice();
  catalogue.reset();
  pickerForm.reset();
  renderPicker();
  showScreen("picker");
});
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
