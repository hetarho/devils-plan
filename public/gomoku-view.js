import { animate, atlasSprite, sound } from "./effects.js";
import { GOMOKU_FIELDS, GOMOKU_SIZE, gomokuField, gomokuSpan } from "./gomoku-rules.js";
import { createInfo } from "./play-info.js";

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

// Frames of the boards atlas (assets/matches/boards-atlas.json) this table draws as pictures of its own.
const BOARDS_ATLAS = "/assets/matches/boards-atlas.webp";
const BLACK_STONE = 0, IVORY_STONE = 1, CHIP_STACK = 3, TARGET_MARKER = 14;
// While I bid, my chips on a marked point stand beside it, across the line, so they never cover the next point of the line.
const across = { 1: [0, -1], [GOMOKU_SIZE]: [-1, 0], [GOMOKU_SIZE + 1]: [.72, -.72], [GOMOKU_SIZE - 1]: [-.72, -.72] };

const starLines = [3, (GOMOKU_SIZE - 1) / 2, GOMOKU_SIZE - 4];
const stars = new Set(starLines.flatMap(y => starLines.map(x => gomokuField(x, y))));
const reasons = {
  tie: "두 사람이 같은 수의 오목을 한꺼번에 만들어 비겼어요.",
  blocked: "나란히 비어 있는 세 지점이 더 없어 비겼어요.",
  left: "상대가 나가서 대국이 끝났어요.",
};
// The end named on the table, the way the caption words it: a five, a draw by equal fives or by no line left, a rival who left.
const outcomes = { five: "오목 완성", tie: "같은 수의 오목", blocked: "둘 곳 없음", left: "상대 퇴장" };
const rules = [
  "19×19 판에서 겨뤄요. 고르는 사람이 가로·세로·대각선 중 한 줄로 나란히 붙은 빈 지점 세 곳을 정하고, 다음 라운드에는 상대가 골라요.",
  "세 지점이 공개되면 두 사람이 지점마다 칩을 걸어요. 더 많이 건 사람의 돌이 놓이고, 같은 수를 걸면 고르지 않은 사람의 돌이 놓여요.",
  "라운드마다 칩 10개를 새로 받아요. 쓰지 않고 남긴 칩은 절반만(소수점 버림) 다음 라운드로 넘어가요.",
  "먼저 오목을 만든 사람이 이겨요. 같은 라운드에 둘 다 만들면 더 많이 만든 사람이 이겨요. 여섯 개 이상 이어진 줄은 오목으로 세지 않아요.",
];

export function createGomokuView(target, onPlay) {
  const table = node("div", "gomoku-table");
  const head = node("div", "gomoku-head");
  const message = node("p", "gomoku-message");
  message.setAttribute("role", "status");
  // Who took the points of the last round, until the next bids resolve.
  const last = node("p", "gomoku-last");
  head.append(message, last);
  const seats = node("div", "gomoku-seats");
  const grid = node("div", "gomoku-grid");
  grid.style.setProperty("--gomoku-size", GOMOKU_SIZE);
  grid.tabIndex = 0;
  grid.setAttribute("aria-label", "오목판. 방향키로 이동하고 Enter로 지점을 골라요.");
  const tray = node("div", "gomoku-tray");
  const title = node("h3", "gomoku-title");
  const instructions = node("p", "gomoku-instructions");
  const controls = node("div", "gomoku-controls");
  const guide = node("details", "gomoku-rules");
  guide.append(node("summary", "", "규칙 보기"), ...rules.map(line => node("p", "", line)));
  tray.append(title, instructions, controls);
  // The board takes whatever room the table has left, so it sits in a box that measures that room.
  const fit = node("div", "board-fit");
  fit.append(grid);
  table.append(head, seats, fit, tray);
  const info = createInfo(table);
  info.append(guide);
  target.replaceChildren(table);

  let game, self, focus, anchor, selected, adjusted;
  let coins = [1, 1, 1];
  let sending = false;
  let confirm;
  const fields = Array.from({ length: GOMOKU_FIELDS }, (_, index) => {
    const button = action("", () => pick(index));
    button.className = stars.has(index) ? "gomoku-cell star" : "gomoku-cell";
    button.tabIndex = -1;
    button.setAttribute("aria-label", location(index));
    grid.append(button);
    return button;
  });
  const isSelector = () => game?.phase === "target" && game.activeId === self;
  const nameOf = id => game.seats.find(seat => seat.id === id)?.name ?? "";

  function pick(index) {
    if (!isSelector() || game.board[index] !== null || sending) return;
    focus = index;
    const line = anchor === undefined || anchor === index ? null : gomokuSpan(game.board, anchor, index);
    if (line) selected = line;
    else {
      anchor = index;
      selected = undefined;
    }
    updateFields();
    instructions.textContent = selected ? selected.map(location).join(" · ") + "을 골랐어요. 다른 지점을 누르면 다시 고를 수 있어요." :
      "같은 줄에서 바로 옆이나 한 칸 건너의 빈 지점을 눌러 세 지점을 정하세요.";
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

  function hints() {
    const cells = new Set();
    if (!isSelector() || anchor === undefined || selected) return cells;
    const x = anchor % GOMOKU_SIZE;
    const y = Math.floor(anchor / GOMOKU_SIZE);
    for (let dy = -2; dy <= 2; dy += 1) {
      for (let dx = -2; dx <= 2; dx += 1) {
        const cell = gomokuField(x + dx, y + dy);
        if (cell >= 0 && cell !== anchor && gomokuSpan(game.board, anchor, cell)) cells.add(cell);
      }
    }
    return cells;
  }

  // While the chips are bid, each marked point carries its number in the line and my chips on it: the stepper's count
  // while I choose, my sent bid once it is locked. Only my own bid is in the view.
  function stakes() {
    const mine = game.seats.find(seat => seat.id === self);
    if (game.phase !== "bid" || !mine) return [];
    return game.marks.map((cell, index) => mine.locked ? game.bid?.[index] : coins[index]);
  }

  function placeStakes() {
    let [dx, dy] = across[game.marks[1] - game.marks[0]] ?? [0, -1];
    const off = cell => {
      const x = cell % GOMOKU_SIZE + Math.sign(dx), y = Math.floor(cell / GOMOKU_SIZE) + Math.sign(dy);
      return x < 0 || y < 0 || x >= GOMOKU_SIZE || y >= GOMOKU_SIZE;
    };
    if (game.marks.some(off)) [dx, dy] = [-dx, -dy];
    grid.style.setProperty("--stake-x", dx);
    grid.style.setProperty("--stake-y", dy);
  }

  function updateFields() {
    const preview = new Set([...(selected ?? game.marks), anchor]);
    const recent = new Set(game.last?.cells);
    const won = new Set(game.result?.lines.flat());
    const next = hints();
    const order = game.phase === "bid" ? game.marks : [];
    const staked = stakes();
    if (order.length) placeStakes();
    for (const [index, field] of fields.entries()) {
      const color = game.board[index];
      const labels = [];
      field.classList.toggle("black", color === 0);
      field.classList.toggle("ivory", color === 1);
      field.classList.toggle("marked", preview.has(index));
      field.classList.toggle("hint", next.has(index));
      field.classList.toggle("recent", recent.has(index));
      field.classList.toggle("five", won.has(index));
      field.classList.toggle("cursor", focus === index);
      field.classList.toggle("pickable", color === null && isSelector());
      const place = order.indexOf(index);
      if (place < 0) delete field.dataset.order;
      else field.dataset.order = place + 1;
      if (place < 0 || staked[place] === undefined) delete field.dataset.stake;
      else field.dataset.stake = staked[place];
      if (color === 0) labels.push("흑돌");
      if (color === 1) labels.push("백돌");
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

  const spent = bid => bid.reduce((total, coin) => total + coin, 0);

  // My purse beside the steppers: the chips still to place over the round's total, and what the rest carries over.
  function purse(left, note) {
    const box = node("div", "gomoku-purse");
    const count = node("p", "gomoku-left");
    count.append(node("strong", "", String(left)), node("span", "", ` / ${game.coins}`));
    box.classList.toggle("is-spent", left < 1);
    box.append(atlasSprite(BOARDS_ATLAS, CHIP_STACK, "gomoku-stack"), node("span", "gomoku-purse-label", left < 1 ? "다 걸었어요" : "남은 칩"), count);
    return [box, node("p", "gomoku-note", note)];
  }

  // One row per marked point, numbered as on the board: the point's number, then my chips on it.
  function pointRow(index, offset, coin) {
    const group = node("div", "gomoku-vote");
    const total = node("span", "gomoku-coin", String(coin));
    group.append(node("span", "gomoku-order", String(offset + 1)), node("strong", "gomoku-where", location(index)), total);
    return { group, total };
  }

  function drawBid() {
    const remaining = game.coins - spent(coins);
    const tie = game.seats.length === 1 ? "혼자라 모두 내 돌이에요." : game.selectorId === self ? "같은 수면 상대 돌이에요." : "같은 수면 내 돌이에요.";
    for (const [index, group] of adjusted.entries()) {
      group.total.textContent = String(coins[index]);
      group.less.disabled = coins[index] <= 1;
      group.more.disabled = remaining < 1;
    }
    wallet.replaceChildren(...purse(remaining, `이대로 걸면 다음 라운드는 ${10 + Math.floor(remaining / 2)}개로 시작해요. ${tie}`));
    updateFields();
  }

  let wallet;
  function drawTray() {
    const mine = game.seats.find(seat => seat.id === self);
    controls.replaceChildren();
    confirm = undefined;
    adjusted = undefined;
    const betting = game.phase === "bid" && mine;
    title.hidden = instructions.hidden = Boolean(betting);
    tray.classList.toggle("is-betting", Boolean(betting));
    if (game.phase === "target") {
      title.textContent = "세 지점 고르기";
      instructions.textContent = isSelector() ? "한 줄로 나란히 붙은 빈 지점 세 곳을 골라요. 먼저 한 지점을 누르세요." :
        `${nameOf(game.activeId)} 님이 세 지점을 고르고 있어요. 공개되면 지점마다 칩을 걸어요.`;
      if (isSelector()) {
        confirm = action("이 세 지점으로 진행", () => send(confirm, { action: "target", start: selected[0], end: selected[2] }));
        controls.append(confirm);
      }
    } else if (game.phase === "bid") {
      title.textContent = "비공개로 칩 걸기";
      if (!mine) {
        instructions.textContent = "두 사람이 세 지점에 칩을 걸고 있어요.";
        return;
      }
      const votes = node("div", "gomoku-votes");
      wallet = node("div", "gomoku-wallet");
      controls.append(votes, wallet);
      if (mine.locked) {
        const bid = game.bid ?? [];
        votes.append(...game.marks.map((index, offset) => pointRow(index, offset, bid[offset] ?? "?").group));
        wallet.replaceChildren(...purse(game.coins - spent(bid), "이대로 걸었어요. 돌이 놓일 때까지 기다려 주세요."));
        return;
      }
      adjusted = game.marks.map((index, offset) => {
        const { group, total } = pointRow(index, offset, coins[offset]);
        const less = action("−", () => { coins[offset] -= 1; drawBid(); });
        const more = action("+", () => { coins[offset] += 1; drawBid(); });
        less.setAttribute("aria-label", location(index) + " 칩 빼기");
        more.setAttribute("aria-label", location(index) + " 칩 더하기");
        total.before(less);
        total.after(more);
        votes.append(group);
        return { less, total, more };
      });
      confirm = action("이대로 칩 걸기", () => send(confirm, { action: "bid", coins }));
      confirm.className = "frame primary gomoku-confirm";
      controls.append(confirm);
      drawBid();
    } else {
      const { winners, reason } = game.result;
      title.textContent = "대국 종료";
      instructions.textContent = reasons[reason] ?? `${nameOf(winners[0])} 님이 오목을 완성했어요. 판에서 완성한 줄을 확인할 수 있어요.`;
    }
  }

  // A seat is its stone, its name, and the marks of the round: the marker of the one who chose the points and a badge
  // once the bid is sent. The words read as before: "이름 (나) · 고르는 사람 · 완료".
  function seatTag(seat) {
    const tag = node("span", `gomoku-seat ${seat.color ? "gomoku-white-label" : "gomoku-black-label"}`);
    tag.append(atlasSprite(BOARDS_ATLAS, seat.color ? IVORY_STONE : BLACK_STONE, "gomoku-seat-stone"),
      node("span", "gomoku-seat-name", `${seat.name}${seat.id === self ? " (나)" : seat.bot ? " (봇)" : ""}`));
    if (seat.id === game.selectorId) {
      const role = node("span", "gomoku-seat-role");
      role.append(node("span", "gomoku-gap", " · "), atlasSprite(BOARDS_ATLAS, TARGET_MARKER, "gomoku-seat-marker"), "고르는 사람");
      tag.append(role);
    }
    if (seat.locked && game.phase === "bid") {
      const done = node("span", "gomoku-seat-done");
      done.append(node("span", "gomoku-gap", " · "), node("span", "gomoku-badge", "완료"));
      tag.append(done);
    }
    return tag;
  }

  function ending() {
    const { winners, reason } = game.result;
    if (winners.length !== 1 || reason === "tie" || reason === "blocked") return `무승부 · ${outcomes[reason] ?? "대국 종료"}`;
    return `${nameOf(winners[0])} 승리 · ${outcomes[reason] ?? "대국 종료"}`;
  }

  // How many of the last round's three points each colour took, counted from the stones on its cells. Only stones:
  // no chip count of either bid is known here or shown.
  function drawLast(fresh) {
    const cells = game.last?.cells ?? [];
    if (!cells.length) return last.replaceChildren();
    const mine = game.seats.find(seat => seat.id === self);
    const count = color => cells.filter(cell => game.board[cell] === color).length;
    const part = (color, words) => {
      const span = node("span", "gomoku-last-part");
      span.append(node("span", "gomoku-dot", " · "), atlasSprite(BOARDS_ATLAS, color ? IVORY_STONE : BLACK_STONE, "gomoku-last-stone"), `${words} ${count(color)}`);
      return span;
    };
    const parts = mine ? [part(mine.color, "내 돌")] : [part(0, "흑돌"), part(1, "백돌")];
    if (mine && game.seats.length > 1) parts.push(part(1 - mine.color, "상대 돌"));
    last.replaceChildren("지난 라운드", ...parts);
    if (fresh) animate(last, "fx-rise");
  }

  return {
    update(next, selfId) {
      const changed = game?.turn !== next.turn;
      const locked = game?.seats.find(seat => seat.id === selfId)?.locked !== next.seats.find(seat => seat.id === selfId)?.locked;
      // Stones won in a round are set down one after another.
      const placed = game ? next.board.flatMap((color, index) => color !== null && game.board[index] === null ? [index] : []) : [];
      // The board keeps the size it had during the game where the shell's end row leaves the stage too short (play.css).
      if (game && game.phase !== "finished" && next.phase === "finished") table.style.setProperty("--gomoku-held", `${grid.getBoundingClientRect().width}px`);
      game = next;
      self = selfId;
      if (changed) {
        focus = anchor = selected = undefined;
        coins = [1,1,1];
      }
      if (changed || locked) drawTray();
      table.classList.toggle("is-over", game.phase === "finished");
      const selector = game.seats.find(seat => seat.id === game.activeId);
      message.textContent = game.phase === "finished" ? ending() : game.phase === "bid" ? `${game.round}라운드 · 비공개로 칩 걸기` :
        `${game.round}라운드 · ${selector.id === self ? "내가 고를 차례" : selector.name + " 님이 고를 차례"}`;
      message.classList.toggle("is-result", game.phase === "finished");
      seats.replaceChildren(...game.seats.map(seatTag));
      drawLast(placed.length > 0);
      updateFields();
      for (const [order, index] of placed.entries()) {
        fields[index].style.setProperty("--order", order);
        animate(fields[index], "gomoku-landed");
        setTimeout(() => sound("place"), order * 140 + 180);
      }
    },
    destroy() { info.remove(); target.replaceChildren(); },
  };
}
