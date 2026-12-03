import { createQuiz, ROUND_COUNT } from "./puzzles.js";
import { createBoard } from "./board.js";

const $ = id => document.getElementById(id);
const match = $("match");
const roomDialog = $("room-dialog");
const roomContent = $("room-content");
const initialCode = new URL(location.href).searchParams.get("room");
const seed = () => crypto.getRandomValues(new Uint32Array(1))[0];
const storageKey = "archive-room-membership";

function newSolo(demo = false) {
  return { quiz: createQuiz(seed(), { demo }), round: 0, score: 0, stage: "question", choice: null };
}

let solo = newSolo(true);
let membership;
try { membership = JSON.parse(sessionStorage.getItem(storageKey)); } catch { membership = null; }
let room = null;
let entryMode = initialCode ? "join" : "create";
let selection = null;
let busy = false;
let lastPollFailed = false;
let polling = false;
let pollVersion = 0;
let lastBoardKey = "";

const board = createBoard($("board"), angle => {
  $("view-count").replaceChildren(document.createElement("span"), `시점 ${angle + 1} / 4`);
});
$("rotate-left").addEventListener("click", () => board.rotate(-1));
$("rotate-right").addEventListener("click", () => board.rotate(1));
$("floor-view").addEventListener("change", event => {
  const floor = event.target.value;
  board.showFloor(floor === "all" ? null : Number(floor));
});
$("rules-open").addEventListener("click", () => $("rules-dialog").showModal());

function setError(id, message = "") {
  $(id).textContent = message;
  $(id).hidden = !message;
}

function updateMembership(next) {
  membership = next;
  try {
    if (next) sessionStorage.setItem(storageKey, JSON.stringify(next));
    else sessionStorage.removeItem(storageKey);
  } catch { /* The session remains available in this tab. */ }
}

async function send(path, payload, token) {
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
  return data;
}

function status() {
  if (room && room.stage !== "lobby") {
    return {
      ...room,
      score: room.players.find(player => player.id === room.selfId)?.score ?? 0,
      isHost: room.hostId === room.selfId,
    };
  }
  return { ...solo, puzzle: solo.quiz[solo.round], totalRounds: ROUND_COUNT };
}

function button(action, label, disabled = false) {
  return `<button class="primary full" type="button" data-action="${action}" ${disabled ? "disabled" : ""}>${label}</button>`;
}

function playerList(target, state, ranks = false) {
  const list = document.createElement("ul");
  list.className = "players";
  const players = [...state.players];
  if (ranks) players.sort((a, b) => b.score - a.score);
  players.forEach((player, index) => {
    const item = document.createElement("li");
    const name = document.createElement("span");
    const detail = document.createElement("span");
    const rank = players.findIndex(candidate => candidate.score === player.score) + 1;
    name.textContent = `${ranks ? rank + "위 · " : ""}${player.name}${player.id === state.selfId ? " (나)" : ""}`;
    detail.textContent = ranks ? `${player.score}점` : player.id === state.hostId ? "방장" : `${index + 1}번 참가자`;
    item.append(name, detail);
    list.append(item);
  });
  target.replaceChildren(list);
}

function renderMatch(focus = false) {
  const state = status();
  const { puzzle, round, totalRounds, stage, choice, score, isHost } = state;
  const liveRoom = Boolean(state.players);
  const finished = stage === "finished";
  const revealed = stage === "reveal";
  const locked = liveRoom && state.submitted;
  const chosen = state.choice ?? selection;
  const openHint = match.querySelector("details")?.open;
  const focused = match.contains(document.activeElement) ? document.activeElement : null;
  const progress = Array.from({ length: totalRounds }, (_, i) => `<i class="${finished || i < round ? "past" : i === round ? "active" : ""}"></i>`).join("");
  const boardKey = JSON.stringify(puzzle.board);
  if (lastBoardKey !== boardKey) {
    lastBoardKey = boardKey;
    $("floor-view").value = "all";
    board.set(puzzle.board);
  }
  $("room-open-label").textContent = room ? "대결방" : "친구와 대결";
  match.classList.toggle("finish", finished);

  const header = `<div class="round-row"><span class="round-label">${liveRoom ? "대결" : "연습"} · 라운드 ${round + 1} / ${totalRounds}</span><span class="score-label"><b>${score}</b>점</span></div>
    <div class="progress" aria-hidden="true">${progress}</div>`;

  if (finished) {
    match.innerHTML = `${header}<h2 id="question" tabindex="-1">${liveRoom ? "대결 결과" : "연습 결과"}</h2>
      ${liveRoom ? '<div id="standings"></div>' : `<p class="final-score">${score}<small> / ${totalRounds}</small></p><p class="subtle">${totalRounds}문제 중 ${score}문제를 맞혔어요.</p>`}
      <div class="game-action">${!liveRoom ? button("restart", "다시 플레이") : isHost ? button("rematch", "다시 대결", busy) : '<p class="status-text">방장이 다시 대결을 열 수 있어요.</p>'}</div>`;
    if (liveRoom) playerList($("standings"), room, true);
  } else {
    const options = puzzle.options.map((value, index) => {
      const appearance = revealed ? value === puzzle.answer ? " correct" : value === choice ? " incorrect" : "" : "";
      return `<button type="button" class="option${appearance}" data-option="${value}" aria-pressed="${chosen === value}" ${revealed || locked || busy ? "disabled" : ""}><small aria-hidden="true">${"ABCD"[index]}</small>${value}</button>`;
    }).join("");
    const readyCount = room?.players.filter(player => player.submitted).length ?? 0;
    let action;
    if (revealed) action = !liveRoom || isHost ? button("next", round + 1 === totalRounds ? "결과 보기" : "다음 문제", busy) : '<p class="status-text">방장이 다음 문제를 열 때까지 기다려 주세요.</p>';
    else if (!locked) action = button("submit", "답 제출하기", selection === null || busy);
    else if (isHost) action = button("reveal", "지금 채점하기", busy);
    else action = "";

    const feedback = choice === puzzle.answer ? "정답이에요!" : choice === null ? "답을 제출하지 않았어요" : "아쉬워요";
    match.innerHTML = `${header}
      <h2 id="question" tabindex="-1">${puzzle.prompt}</h2>
      <div class="options" role="group" aria-label="답안 보기">${options}</div>
      ${revealed ? `<div class="reveal-box" role="status"><strong class="${choice === puzzle.answer ? "success" : ""}">${feedback} · 정답 ${puzzle.answer}</strong>${puzzle.explanation}</div>` : ""}
      ${locked && !revealed ? `<p class="status-text" role="status">답안 제출 완료 · ${readyCount} / ${room.players.length}명</p>` : ""}
      ${action ? `<div class="game-action">${action}</div>` : ""}
      ${!revealed && !locked ? `<details class="hint" ${openHint ? "open" : ""}><summary>힌트 보기</summary><p>${puzzle.hint}</p></details>` : ""}`;
  }

  if (focus) $("question").focus({ preventScroll: true });
  else if (focused?.dataset.option) match.querySelector(`[data-option="${focused.dataset.option}"]`)?.focus({ preventScroll: true });
  else if (focused?.dataset.action) match.querySelector(`[data-action="${focused.dataset.action}"]`)?.focus({ preventScroll: true });
  else if (focused?.tagName === "SUMMARY") match.querySelector("summary")?.focus({ preventScroll: true });
}

function renderRoom() {
  if (!room) {
    $("room-title").textContent = "친구와 대결";
    roomContent.replaceChildren($("entry-template").content.cloneNode(true));
    $("player-name").value = sessionStorage.getItem("archive-room-name") || "";
    $("join-code").value = /^\d{6}$/.test(initialCode || "") ? initialCode : "";
    updateEntry();
    return;
  }
  const isHost = room.selfId === room.hostId;
  const lobby = room.stage === "lobby";
  $("room-title").textContent = lobby ? "대기실" : "대결방";
  roomContent.innerHTML = `<div class="room-code"><div><span class="subtle">방 코드</span><strong>${room.code}</strong></div><button class="secondary" id="copy-room" type="button">초대 링크 복사</button></div>
    <p class="subtle">${room.players.length} / 6명</p><div id="room-players"></div>
    <div class="room-actions">
      <button class="secondary" type="button" data-room="leave">방 나가기</button>
      ${lobby && isHost ? `<button class="primary" type="button" data-room="start" ${room.players.length < 2 || busy ? "disabled" : ""}>대결 시작</button>` : ""}
      ${!lobby ? '<button class="primary" type="button" data-room="back">게임으로 돌아가기</button>' : ""}
    </div>
    ${lobby ? `<p class="status-text">${isHost ? "두 명 이상 모이면 대결을 시작할 수 있어요." : "방장이 게임을 시작하기를 기다리는 중이에요."}</p>` : ""}`;
  playerList($("room-players"), room);
}

function updateEntry() {
  $("mode-create").setAttribute("aria-pressed", String(entryMode === "create"));
  $("mode-join").setAttribute("aria-pressed", String(entryMode === "join"));
  $("join-field").hidden = entryMode !== "join";
  $("join-code").disabled = entryMode !== "join";
  $("join-code").required = entryMode === "join";
  $("room-submit").textContent = entryMode === "join" ? "입장하기" : "방 만들기";
}

function updateRoom(next, { joined = false } = {}) {
  const previous = room;
  if (JSON.stringify(previous) === JSON.stringify(next)) return;
  const newRound = !previous || previous.stage === "lobby" || previous.round !== next.round || next.stage === "lobby";
  const movedOn = previous && previous.stage !== next.stage;
  room = next;
  if (newRound) selection = null;
  if (room.stage === "lobby") {
    if (joined || movedOn || !previous) {
      solo = newSolo(true);
      if (!roomDialog.open) roomDialog.showModal();
    }
  } else if (newRound && roomDialog.open) roomDialog.close();
  renderMatch(Boolean(movedOn && !roomDialog.open));
  if (roomDialog.open) {
    const activeId = roomDialog.contains(document.activeElement) ? document.activeElement.id : "";
    renderRoom();
    if (activeId) $(activeId)?.focus();
  }
}

function openRoom() {
  setError("room-error");
  renderRoom();
  if (!roomDialog.open) roomDialog.showModal();
}
$("room-open").addEventListener("click", openRoom);

function leaveLocal() {
  updateMembership(null);
  room = null;
  solo = newSolo(true);
  selection = null;
  if (roomDialog.open) roomDialog.close();
  const url = new URL(location.href);
  url.searchParams.delete("room");
  history.replaceState(null, "", url);
  renderMatch(true);
}

async function roomAction(action, payload = {}) {
  if (!membership || busy) return;
  busy = true;
  pollVersion += 1;
  const onDialog = roomDialog.open;
  const errorTarget = onDialog ? "room-error" : "game-error";
  setError(errorTarget);
  try {
    const data = await send(`/api/rooms/${membership.code}/${action}`, payload, membership.token);
    busy = false;
    if (action === "leave") leaveLocal();
    else updateRoom(data);
  } catch (error) {
    busy = false;
    setError(errorTarget, error.message || "서버에 연결되지 않았어요.");
  }
}

match.addEventListener("click", event => {
  const element = event.target.closest("button");
  if (!element || busy) return;
  if (element.dataset.option) {
    selection = Number(element.dataset.option);
    renderMatch();
    return;
  }

  const action = element.dataset.action;
  const liveRoom = room?.stage !== "lobby" && room;
  if (liveRoom) {
    if (action === "submit") roomAction("answer", { round: room.round, value: selection });
    else if (action) roomAction(action, { round: room.round });
    return;
  }
  if (action === "submit" && selection !== null) {
    solo.choice = selection;
    solo.score += Number(selection === solo.quiz[solo.round].answer);
    solo.stage = "reveal";
  }
  if (action === "next") {
    if (solo.round + 1 === ROUND_COUNT) solo.stage = "finished";
    else {
      solo.round += 1;
      solo.stage = "question";
      solo.choice = null;
      selection = null;
    }
  }
  if (action === "restart") {
    solo = newSolo();
    selection = null;
  }
  renderMatch(true);
});

roomContent.addEventListener("click", async event => {
  const element = event.target.closest("button");
  if (!element || busy) return;
  if (element.id === "mode-create" || element.id === "mode-join") {
    entryMode = element.id === "mode-join" ? "join" : "create";
    updateEntry();
  }
  if (element.id === "copy-room") {
    const invite = new URL("/", location.href);
    invite.searchParams.set("room", room.code);
    try {
      await navigator.clipboard.writeText(invite.toString());
      element.textContent = "링크 복사 완료";
    } catch {
      setError("room-error", `초대 링크 ${invite}`);
    }
  }
  if (element.dataset.room === "back") roomDialog.close();
  else if (element.dataset.room) roomAction(element.dataset.room);
});

roomContent.addEventListener("submit", async event => {
  event.preventDefault();
  if (busy) return;
  const input = new FormData(event.target);
  const name = input.get("name");
  const code = input.get("code");
  const submit = $("room-submit");
  busy = true;
  submit.disabled = true;
  setError("room-error");
  try {
    const data = await send(entryMode === "join" ? `/api/rooms/${code}/join` : "/api/rooms", { name });
    try { sessionStorage.setItem("archive-room-name", name); } catch { /* Nickname persistence is optional. */ }
    updateMembership({ code: data.state.code, token: data.token });
    busy = false;
    updateRoom(data.state, { joined: true });
    $("room-title").setAttribute("tabindex", "-1");
    $("room-title").focus();
  } catch (error) {
    setError("room-error", error.message || "서버에 연결되지 않았어요.");
  } finally {
    busy = false;
    submit.disabled = false;
  }
});

async function poll() {
  if (!membership || busy || polling) return;
  polling = true;
  const version = ++pollVersion;
  try {
    const next = await send(`/api/rooms/${membership.code}`, undefined, membership.token);
    if (version !== pollVersion) return;
    if (lastPollFailed) {
      lastPollFailed = false;
      setError("game-error");
      setError("room-error");
    }
    updateRoom(next);
  } catch (error) {
    if (version !== pollVersion) return;
    if ([403, 404].includes(error.status)) {
      leaveLocal();
      setError("game-error", "이전 대결방이 닫혔어요. 새 방을 만들거나 코드로 다시 입장할 수 있어요.");
    } else {
      lastPollFailed = true;
      setError(roomDialog.open ? "room-error" : "game-error", "대결방 연결을 복구하는 중이에요.");
    }
  } finally {
    polling = false;
  }
}

renderMatch();
if (membership) poll();
else if (/^\d{6}$/.test(initialCode || "")) openRoom();
setInterval(poll, 900);
