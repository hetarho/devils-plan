import { GOMOKU_FIELDS, GOMOKU_SIZE, gomokuLine } from "./gomoku-rules.js";

function node(tag, className, text = "") {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
}

function action(text, run) {
  const button = node("button", "frame secondary", text);
  button.type = "button";
  button.addEventListener("click", run);
  return button;
}

function location(index) {
  return `${Math.floor(index / GOMOKU_SIZE) + 1}행 ${index % GOMOKU_SIZE + 1}열`;
}

export function createGomokuView(target, onPlay) {
  const table = node("div", "gomoku-table");
  const message = node("p", "gomoku-message");
  message.setAttribute("role", "status");
  const seats = node("div", "gomoku-seats");
  const grid = node("div", "gomoku-grid");
  grid.tabIndex = 0;
  grid.setAttribute("aria-label", "오목판. 방향키로 이동하고 Enter로 지점을 골라요.");
  const tray = node("div", "gomoku-tray");
  const title = node("h3", "gomoku-title");
  const instructions = node("p", "gomoku-instructions");
  const controls = node("div", "gomoku-controls");
  tray.append(title, instructions, controls);
  table.append(message, seats, grid, tray);
  target.replaceChildren(table);

  let game, self, focus, anchor, selected, adjusted;
  let coins = [1, 1, 1];
  let sending = false;
  let confirm;
  const fields = Array.from({ length: GOMOKU_FIELDS }, (_, index) => {
    const button = action("", () => pick(index));
    button.className = "gomoku-cell";
    button.tabIndex = -1;
    button.setAttribute("aria-label", location(index));
    grid.append(button);
    return button;
  });
  const isSelector = () => game?.phase === "target" && game.activeId === self;

  function pick(index) {
    if (!isSelector() || game.board[index] !== null || sending) return;
    focus = index;
    const line = anchor === undefined ? null : gomokuLine(game.board, anchor, index);
    if (line) selected = line;
    else {
      anchor = index;
      selected = undefined;
    }
    updateFields();
    instructions.textContent = selected ? selected.map(location).join(" · ") : "같은 줄에 두 칸 떨어진 점을 고르세요.";
  }

  grid.addEventListener("keydown", event => {
    if (!isSelector()) return;
    const direction = { ArrowLeft: [-1,0], ArrowRight: [1,0], ArrowUp: [0,-1], ArrowDown: [0,1] }[event.key];
    if (direction) {
      event.preventDefault();
      const index = focus ?? Math.floor(GOMOKU_FIELDS / 2);
      const x = Math.max(0, Math.min(GOMOKU_SIZE - 1, index % GOMOKU_SIZE + direction[0]));
      const y = Math.max(0, Math.min(GOMOKU_SIZE - 1, Math.floor(index / GOMOKU_SIZE) + direction[1]));
      focus = y * GOMOKU_SIZE + x;
      updateFields();
    } else if (event.key === "Enter" && focus !== undefined) {
      event.preventDefault();
      pick(focus);
    }
  });

  function updateFields() {
    const preview = new Set([...(selected ?? game.marks), anchor]);
    const recent = new Set(game.last?.cells);
    const won = new Set(game.result?.lines.flat());
    for (const [index, field] of fields.entries()) {
      const color = game.board[index];
      const labels = [];
      field.classList.toggle("black", color === 0);
      field.classList.toggle("ivory", color === 1);
      field.classList.toggle("blocked", color === -1);
      field.classList.toggle("marked", preview.has(index));
      field.classList.toggle("recent", recent.has(index));
      field.classList.toggle("five", won.has(index));
      field.classList.toggle("cursor", focus === index);
      field.classList.toggle("pickable", color === null && isSelector());
      if (color === 0) labels.push("흑돌");
      if (color === 1) labels.push("백돌");
      if (color === -1) labels.push("막힌 자리");
      if (preview.has(index)) labels.push("선택");
      field.setAttribute("aria-label", [location(index), ...labels].join(" · "));
    }
    if (isSelector() && confirm) confirm.disabled = !selected || sending;
  }

  async function send(button, value) {
    if (sending) return;
    sending = true;
    try {
      await onPlay(button, game.turn, value);
    } finally {
      sending = false;
      updateFields();
    }
  }

  function drawBid() {
    const remaining = game.coins - coins.reduce((total, coin) => total + coin, 0);
    instructions.textContent = `남은 칩 ${remaining}개. 지점마다 최소 1개를 걸어요.`;
    for (const [index, group] of adjusted.entries()) {
      group.total.textContent = String(coins[index]);
      group.less.disabled = coins[index] <= 1;
      group.more.disabled = remaining < 1;
    }
  }

  function drawTray() {
    const mine = game.seats.find(seat => seat.id === self);
    controls.replaceChildren();
    confirm = undefined;
    if (game.phase === "target") {
      title.textContent = "세 지점 고르기";
      instructions.textContent = isSelector() ? "연속한 세 지점의 양 끝을 고르세요." : "상대가 고른 지점에 각자 칩을 걸어요.";
      if (isSelector()) {
        confirm = action("이 세 지점으로 진행", () => send(confirm, { action: "target", start: selected[0], end: selected[2] }));
        controls.append(confirm);
      }
    } else if (game.phase === "bid") {
      title.textContent = "비공개로 칩 걸기";
      if (mine.locked) {
        instructions.textContent = "칩을 걸었어요. 돌이 놓일 때까지 기다려 주세요.";
        return;
      }
      adjusted = game.marks.map((index, offset) => {
        const group = node("div", "gomoku-vote");
        const name = node("strong", "", location(index));
        const total = node("span", "gomoku-coin");
        const less = action("−", () => { coins[offset] -= 1; drawBid(); });
        const more = action("+", () => { coins[offset] += 1; drawBid(); });
        less.setAttribute("aria-label", location(index) + " 칩 빼기");
        more.setAttribute("aria-label", location(index) + " 칩 더하기");
        group.append(name, less, total, more);
        controls.append(group);
        return { less, total, more };
      });
      confirm = action("이대로 칩 걸기", () => send(confirm, { action: "bid", coins }));
      controls.append(confirm);
      drawBid();
    } else {
      title.textContent = "대국 종료";
      instructions.textContent = game.result.lines.length ? "완성한 오목을 판에서 확인할 수 있어요." : "최종 결과를 확인하세요.";
    }
  }

  return {
    update(next, selfId) {
      const changed = game?.turn !== next.turn;
      const locked = game?.seats.find(seat => seat.id === selfId)?.locked !== next.seats.find(seat => seat.id === selfId)?.locked;
      game = next;
      self = selfId;
      if (changed) {
        focus = anchor = selected = undefined;
        coins = [1,1,1];
      }
      if (changed || locked) drawTray();
      const selector = game.seats.find(seat => seat.id === game.activeId);
      message.textContent = game.phase === "finished" ? "대국 종료" : game.phase === "bid" ? `${game.round}라운드 · 칩 걸기` :
        `${game.round}라운드 · ${selector.id === self ? "내 차례" : selector.name + " 차례"}`;
      seats.replaceChildren(...game.seats.map(seat => node("span", seat.color ? "gomoku-white-label" : "gomoku-black-label",
        `${seat.name}${seat.id === self ? " (나)" : seat.bot ? " (봇)" : ""}${seat.locked && game.phase === "bid" ? " · 완료" : ""}`)));
      updateFields();
    },
    destroy() { target.replaceChildren(); },
  };
}
