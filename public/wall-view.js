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
  frame.append(grid, wallLayer);
  stage.append(turn, roster, frame, tray);
  target.replaceChildren(stage);

  let view, self, selected, sending = false, drag, choices;
  const myTurn = () => view.activeId === self;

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
    if (view.phase === "setup") return send(button, { action: "setup", cell });
    if (view.phase !== "move") return;
    if (view.pieces.some(piece => piece.id === self && piece.cell === cell)) {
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
    const possible = new Set(view.moves.filter(move => move.from === selected).map(move => move.to));
    for (const [index, cell] of Array.from(grid.children).entries()) {
      cell.classList.toggle("selected", index === selected);
      cell.classList.toggle("reachable", possible.has(index));
    }
  }

  function showTray() {
    tray.replaceChildren();
    if (view.phase === "finished") {
      for (const score of view.result.scores) {
        const seat = view.seats.find(entry => entry.id === score.id);
        const survived = view.round === 2 && view.result.winners.includes(seat.id) ? " · 생존" : "";
        tray.append(item("span", "wall-score", `${seat.name} · ${score.points}칸 · 최대 연결 ${score.biggest}칸${survived}`));
      }
    } else if (view.survivor === self) tray.append(item("p", "", "첫 경기에서 생존을 확정했어요. 재대결을 보고 있어요."));
    else if (!myTurn()) tray.append(item("p", "", "공유 판에서 상대의 행동을 볼 수 있어요."));
    else if (view.phase === "setup") tray.append(item("p", "", `빈칸에 ${view.setupKind === "square" ? "네모" : "둥근"} 말을 놓으세요.`));
    else if (view.phase === "wall") tray.append(item("p", "", "방금 옮긴 말 옆의 표시된 변을 눌러 벽을 세우세요."));
    else if (!view.moves.length) {
      const pass = control("frame secondary", "차례 넘기기", () => send(pass, { action: "pass" }));
      tray.append(item("p", "", "이동할 수 있는 말이 없어요."), pass);
    } else if (choices?.length) {
      tray.append(item("p", "", "이동하면서 부술 벽을 고르세요."));
      for (const move of choices) {
        const cells = move.break.split(":").map(cell => label(Number(cell), view.size));
        const breakWall = control("frame secondary", cells.join(" · ") + " 사이 벽 부수고 이동", () => send(breakWall, { action: "move", ...move }));
        tray.append(breakWall);
      }
    } else tray.append(item("p", "", "내 말을 집어 끌거나, 말을 고른 뒤 이동할 칸을 누르세요."));
  }

  return {
    update(next, selfId) {
      if (view?.turn === next.turn && JSON.stringify(view.pieces) === JSON.stringify(next.pieces)) return;
      view = next;
      self = selfId;
      selected = undefined;
      choices = undefined;
      drag = null;
      const active = view.seats.find(seat => seat.id === view.activeId);
      turn.textContent = view.phase === "finished" ? "영역 정산" : myTurn() ? "내 차례" : `${active.name} 차례`;
      const pieces = new Map(view.pieces.map(piece => [piece.cell, piece]));
      grid.classList.toggle("can-move", myTurn() && view.phase === "move");
      grid.replaceChildren(...Array.from({ length: view.size ** 2 }, (_, cell) => {
        const piece = pieces.get(cell);
        const button = control("wall-cell", "", () => clickCell(cell, button));
        button.dataset.wallCell = cell;
        button.disabled = !myTurn() || !["move", "setup"].includes(view.phase);
        if (piece) button.append(item("span", `wall-pawn wall-color-${piece.color} ${piece.kind}`));
        if (piece?.id === self && myTurn() && view.phase === "move") button.classList.add("own-piece");
        const description = piece ? " · " + view.seats.find(seat => seat.id === piece.id).name + (piece.kind === "square" ? " 네모 말" : " 둥근 말") : "";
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
          (seat.left ? " · 나감" : seat.breaker ? " · 벽 부수기 1회" : "")));
        return name;
      }));
      showTray();
    },
    destroy() { target.replaceChildren(); },
  };
}
