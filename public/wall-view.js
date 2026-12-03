function item(tag, className, text = "") {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function control(className, text, run) {
  const button = item("button", className, text);
  button.type = "button";
  button.addEventListener("click", run);
  return button;
}

function label(cell, size) {
  return `${Math.floor(cell / size) + 1}행 ${cell % size + 1}열`;
}

function edgePosition(rail, name, size) {
  const [a, b] = name.split(":").map(Number);
  const vertical = b - a === 1;
  rail.classList.toggle("vertical", vertical);
  rail.style.left = ((a % size + b % size + 1) / 2 / size * 100) + "%";
  rail.style.top = ((Math.floor(a / size) + Math.floor(b / size) + 1) / 2 / size * 100) + "%";
}

const kindName = kind => kind === "square" ? "네모 말" : "둥근 말";
const rules = [
  "네모 말은 상하좌우 한 방향으로 1~2칸 움직여요. 둥근 말은 1칸 움직이고, 원하면 왼쪽이나 오른쪽으로 꺾어 1칸 더 갈 수 있어요.",
  "다른 말이 있는 칸으로는 못 가고, 벽이 가로막은 쪽으로도 못 가요. 차례가 오면 말 하나를 꼭 옮겨야 해요.",
  "차례마다 90초 안에 말을 옮긴 뒤 그 말이 선 칸의 네 변 중 벽이 없는 한 곳에 벽을 세워요. 시간이 지나면 아무 변에나 벽이 세워져요.",
  "모든 사람의 말이 벽으로 서로 갈리면 그 자리에서 끝나요. 내 말이 들어 있는 영역의 칸 수를 더해 겨루고, 합이 같으면 가장 넓은 영역 하나를 비교해요.",
  "3인전에서는 네모 말과 둥근 말을 하나씩 쓰고, 한 사람당 한 번만 이동 경로의 벽 하나를 부수고 지나갈 수 있어요. 1등은 생존이 확정돼요.",
  "남은 두 사람은 네모 말 2개와 둥근 말 2개로 1대1을 해요. 둥근 말은 정해진 칸에서 시작하고, 3인전에서 더 넓었던 사람이 먼저 두며, 벽은 부술 수 없어요. 여기서 진 사람이 탈락해요.",
];

export function createWallView(target, onPlay) {
  const stage = item("div", "wall-table");
  const turn = item("p", "gomoku-message");
  turn.setAttribute("role", "status");
  const tray = item("div", "wall-tray");
  const roster = item("div", "wall-roster");
  const frame = item("div", "wall-frame");
  const grid = item("div", "wall-grid");
  grid.setAttribute("aria-label", "벽바둑 판");
  const wallLayer = item("div", "wall-layer");
  const guide = item("details", "wall-rules");
  guide.append(item("summary", "", "규칙 보기"), ...rules.map(line => item("p", "", line)));
  frame.append(grid, wallLayer);
  stage.append(turn, roster, frame, tray, guide);
  target.replaceChildren(stage);

  let view, self, selected, sending = false, drag, choices, kind;
  const myTurn = () => view.activeId === self;
  const nameOf = id => view.seats.find(seat => seat.id === id)?.name ?? "";

  async function send(button, move) {
    if (sending || !myTurn()) return;
    sending = true;
    try {
      await onPlay(button, view.turn, move);
    } finally {
      sending = false;
    }
  }

  function start(event) {
    const button = event.target.closest("[data-wall-cell]");
    if (!button || !myTurn() || view.phase !== "move" || event.button !== 0 || sending) return;
    const cell = Number(button.dataset.wallCell);
    if (!view.pieces.some(piece => piece.cell === cell && piece.id === self)) return;
    drag = { cell, x: event.clientX, y: event.clientY };
    selected = cell;
    choices = undefined;
    highlight();
    showTray();
    grid.setPointerCapture(event.pointerId);
  }

  function end(event) {
    if (!drag) return;
    const from = drag.cell;
    const dragged = Math.hypot(event.clientX - drag.x, event.clientY - drag.y) >= 5;
    drag = null;
    if (!dragged) return;
    const cell = document.elementFromPoint(event.clientX, event.clientY)?.closest("[data-wall-cell]");
    if (cell && Number(cell.dataset.wallCell) !== from) clickCell(Number(cell.dataset.wallCell), cell);
  }

  grid.addEventListener("pointerdown", start);
  grid.addEventListener("pointerup", end);
  grid.addEventListener("pointercancel", () => { drag = null; });

  function clickCell(cell, button) {
    if (!myTurn() || sending) return;
    const piece = view.pieces.find(entry => entry.cell === cell);
    if (view.phase === "setup") return piece ? undefined : send(button, { action: "setup", cell, kind });
    if (view.phase !== "move") return;
    if (piece?.id === self) {
      selected = cell;
      choices = undefined;
      highlight();
      showTray();
      return;
    }
    const options = view.moves.filter(move => move.from === selected && move.to === cell);
    const free = options.find(option => !option.break);
    if (free) send(button, { action: "move", ...free });
    else if (options.length) {
      choices = [...new Map(options.map(move => [move.break, move])).values()];
      showTray();
    }
  }

  function highlight() {
    const routes = view.moves.filter(move => move.from === selected);
    const possible = new Set(routes.map(move => move.to));
    const open = new Set(routes.filter(move => !move.break).map(move => move.to));
    for (const [index, cell] of Array.from(grid.children).entries()) {
      cell.classList.toggle("selected", index === selected);
      cell.classList.toggle("reachable", possible.has(index));
      cell.classList.toggle("breaking", possible.has(index) && !open.has(index));
    }
  }

  function showResult() {
    const { scores, winners } = view.result;
    const trio = view.seats.length === 3;
    for (const [index, score] of scores.entries()) {
      const seat = view.seats.find(entry => entry.id === score.id);
      const won = winners.includes(seat.id);
      const outcome = seat.left ? "나감" : view.seats.length === 1 ? "연습 끝" :
        trio ? (won ? "생존 · 피스 1개" : "탈락") : won ? (winners.length > 1 ? "무승부" : "승리") : "패배";
      const area = seat.left && !score.points ? "" : ` · ${trio && seat.id === view.survivor && view.round === 2 ? "1라운드 " : ""}${score.points}칸 · 가장 넓은 영역 ${score.biggest}칸`;
      tray.append(item("span", "wall-score", `${index + 1}위 ${seat.name}${area} · ${outcome}`));
    }
  }

  function showSetup() {
    if (view.setupKinds.length < 2) {
      tray.append(item("p", "", view.duel ? "둥근 말 두 개는 정해진 칸에서 시작해요. 네모 말을 놓을 빈칸을 누르세요." :
        `남은 ${kindName(view.setupKinds[0])}을 놓을 빈칸을 누르세요.`));
      return;
    }
    tray.append(item("p", "", "먼저 놓을 말을 고르고 빈칸을 누르세요. 남은 말은 반대 순서로 돌아올 때 놓아요."));
    for (const option of view.setupKinds) {
      const pick = control("frame secondary wall-kind", kindName(option), () => {
        kind = option;
        showTray();
      });
      pick.setAttribute("aria-pressed", String(kind === option));
      tray.append(pick);
    }
  }

  function showTray() {
    tray.replaceChildren();
    if (view.phase === "finished") return showResult();
    if (view.skipped?.length) tray.append(item("p", "wall-note", `${view.skipped.map(nameOf).join(", ")} 님은 움직일 수 있는 말이 없어 차례를 건너뛰었어요.`));
    if (view.survivor === self) tray.append(item("p", "", "1라운드에서 생존을 확정했어요. 남은 두 사람의 1대1을 지켜보세요."));
    else if (!myTurn()) tray.append(item("p", "", "공유 판에서 상대의 행동을 볼 수 있어요."));
    else if (view.phase === "setup") showSetup();
    else if (view.phase === "wall") tray.append(item("p", "", "방금 옮긴 말 옆의 표시된 변을 눌러 벽을 세우세요. 남은 시간 안에 세우지 않으면 아무 변에나 세워져요."));
    else if (choices?.length) {
      tray.append(item("p", "", "이동하면서 부술 벽을 고르세요. 벽 부수기는 이번 라운드에 한 번만 쓸 수 있어요."));
      for (const move of choices) {
        const cells = move.break.split(":").map(cell => label(Number(cell), view.size));
        const breakWall = control("frame secondary", cells.join(" · ") + " 사이 벽 부수고 이동", () => send(breakWall, { action: "move", ...move }));
        tray.append(breakWall);
      }
    } else {
      const breaker = view.seats.find(seat => seat.id === self)?.breaker;
      tray.append(item("p", "", "내 말을 집어 끌거나, 말을 고른 뒤 이동할 칸을 누르세요." +
        (breaker ? " 붉게 표시된 칸은 벽 하나를 부숴야 갈 수 있어요." : "")));
    }
  }

  return {
    update(next, selfId) {
      if (view?.turn === next.turn && JSON.stringify(view.pieces) === JSON.stringify(next.pieces)) return;
      view = next;
      self = selfId;
      selected = undefined;
      choices = undefined;
      drag = null;
      kind = view.setupKinds?.[0];
      const active = view.seats.find(seat => seat.id === view.activeId);
      const stageName = view.seats.length === 1 ? "연습" : view.seats.length === 3 ? (view.duel ? "2라운드 1대1" : "1라운드 3인전") : "1대1";
      const step = view.phase === "setup" ? "말 놓기" : view.phase === "wall" ? "벽 세우기" : "말 이동";
      turn.textContent = view.phase === "finished" ? "영역 정산" : `${stageName} · ${step} · ${myTurn() ? "내 차례" : active.name + " 차례"}`;
      const pieces = new Map(view.pieces.map(piece => [piece.cell, piece]));
      grid.classList.toggle("can-move", myTurn() && view.phase === "move");
      grid.replaceChildren(...Array.from({ length: view.size ** 2 }, (_, cell) => {
        const piece = pieces.get(cell);
        const button = control("wall-cell", "", () => clickCell(cell, button));
        button.dataset.wallCell = cell;
        button.disabled = !myTurn() || !["move", "setup"].includes(view.phase);
        if (piece) button.append(item("span", `wall-pawn wall-color-${piece.color} ${piece.kind}`));
        if (piece?.id === self && myTurn() && view.phase === "move") button.classList.add("own-piece");
        const description = piece ? " · " + nameOf(piece.id) + " " + kindName(piece.kind) : "";
        button.setAttribute("aria-label", label(cell, view.size) + description);
        return button;
      }));
      wallLayer.replaceChildren(...view.walls.map(wall => {
        const rail = item("span", "wall-edge");
        edgePosition(rail, wall, view.size);
        return rail;
      }), ...view.borders.map(link => {
        const rail = control("wall-edge wall-target", "", () => send(rail, { action: "wall", edge: link.edge }));
        rail.setAttribute("aria-label", label(link.from, view.size) + " · " + label(link.to, view.size) + " 사이 벽 세우기");
        edgePosition(rail, link.edge, view.size);
        return rail;
      }));
      roster.replaceChildren(...view.seats.map(seat => {
        const name = item("span", "wall-seat");
        const badge = item("span", `wall-color-${seat.color}`);
        name.append(badge, document.createTextNode(seat.name + (seat.id === self ? " (나)" : seat.bot ? " (봇)" : "") +
          (seat.left ? " · 나감" : seat.id === view.survivor && view.phase !== "finished" ? " · 생존 확정" : seat.breaker ? " · 벽 부수기 1회" : "")));
        return name;
      }));
      if (view.standings && view.phase !== "finished") {
        roster.append(item("p", "wall-note", "1라운드 결과: " + view.standings.map(entry => `${nameOf(entry.id)} ${entry.points}칸`).join(" · ")));
      }
      showTray();
    },
    destroy() { target.replaceChildren(); },
  };
}
