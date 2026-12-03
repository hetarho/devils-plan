import { GARDEN_COLORS, GARDEN_TILES, PARK_HEIGHT, PARK_WIDTH, gardenPlacement, gardenTerrain, tileFootprint } from "./garden-rules.js";

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function button(label, className, onClick) {
  const node = element("button", className, label);
  node.type = "button";
  node.addEventListener("click", onClick);
  return node;
}

function tileModel(value, rotation = 0) {
  const cells = tileFootprint(value, rotation);
  const model = element("span", "garden-mini-tile");
  model.setAttribute("aria-hidden", "true");
  model.style.setProperty("--cols", Math.max(...cells.map(cell => cell.x)) + 1);
  model.style.setProperty("--rows", Math.max(...cells.map(cell => cell.y)) + 1);
  for (const { x, y, mark } of cells) {
    const cell = element("span", mark === "o" ? "garden-mini-hole" : "garden-mini-grass", mark === "@" ? String(value) : "");
    cell.style.gridColumn = x + 1;
    cell.style.gridRow = y + 1;
    model.append(cell);
  }
  return model;
}

export function createGardenView(target, onPlay) {
  const layout = element("div", "garden-table");
  const bar = element("div", "garden-bar");
  const active = element("p", "garden-turn");
  active.setAttribute("aria-live", "polite");
  const angle = button("위에서 보기", "garden-action garden-angle", () => {
    if (!renderer?.toggleAngle) return;
    const flat = renderer.toggleAngle();
    angle.textContent = flat ? "입체로 보기" : "위에서 보기";
    angle.setAttribute("aria-pressed", String(flat));
    redraw();
  });
  angle.hidden = true;
  angle.setAttribute("aria-pressed", "false");
  bar.append(active, angle);

  const stage = element("div", "garden-stage");
  let canvas = element("canvas", "garden-canvas");
  canvas.tabIndex = 0;
  canvas.setAttribute("aria-label", "공원 판. 방향키로 이동, R로 회전, Enter로 놓기");
  canvas.setAttribute("aria-describedby", "garden-preview-status");
  stage.append(canvas);
  const tray = element("div", "garden-tray");
  const trayHead = element("div", "garden-tray-heading");
  const trayTitle = element("h3", "");
  const trayInfo = element("p", "");
  trayHead.append(trayTitle, trayInfo);
  const tiles = element("div", "garden-tiles");
  tray.append(trayHead, tiles);
  const order = element("ol", "garden-order");
  order.setAttribute("aria-label", "차례 순서");
  const status = element("p", "garden-preview-status");
  status.id = "garden-preview-status";
  status.setAttribute("role", "status");
  const rules = element("details", "garden-rules");
  rules.append(
    element("summary", "", "플레이 방법"),
    element("p", "", "선택한 타일은 바꿀 수 없고 같은 타일을 여러 명이 고를 수 있어요. 배치는 낮은 번호부터 하며 번호가 같으면 우선권 순으로 놓아요."),
    element("p", "", "다른 잔디나 가로수를 덮을 수 없어요. 구멍으로 가로수를 비켜 놓을 수 있고, 맨홀을 덮으면 표시된 만큼 점수가 바뀌어요."),
  );
  layout.append(bar, order, stage, tray, status, rules);
  target.replaceChildren(layout);

  let renderer;
  let game;
  let me;
  let terrain;
  let choice;
  let cursor = null;
  let rotation = 0;
  let preview = null;
  let held = null;
  let destroyed = false;
  let working = false;
  let rotateBtn, placeBtn, lift;

  const myTurn = () => game?.activeId === me?.id && Boolean(me?.id);

  function setStatus(text, invalid = false) {
    if (status.textContent !== text) status.textContent = text;
    status.classList.toggle("invalid", invalid);
  }

  async function send(trigger, value) {
    if (!myTurn() || working) return;
    working = true;
    try {
      await onPlay(trigger, game.turn, value);
    } finally {
      working = false;
      redraw();
    }
  }

  function redraw() {
    if (!game) return;
    preview = null;
    if (myTurn() && game.phase === "place" && cursor) {
      const grip = tileFootprint(me.tile, rotation).find(cell => cell.mark === "@");
      const x = cursor.x - grip.x;
      const y = cursor.y - grip.y;
      preview = { ...gardenPlacement(me.tile, rotation, x, y, terrain), x, y };
      setStatus(preview.valid ? `${cursor.y + 1}행 ${cursor.x + 1}열 · 놓으면 ${preview.points}점` :
        `${cursor.y + 1}행 ${cursor.x + 1}열 · 타일이 겹치거나 공원을 벗어났어요.`, !preview.valid);
    } else if (myTurn() && game.phase === "place") setStatus("타일을 끌어 놓거나 판에서 위치를 탭하세요.");
    else setStatus("");
    renderer?.setPreview(preview, me?.color, me?.tile);
    if (placeBtn?.isConnected) placeBtn.disabled = !preview?.valid || working;
    if (lift?.isConnected) {
      lift.classList.toggle("is-held", Boolean(held));
      lift.replaceChildren(tileModel(me.tile, rotation));
    }
  }

  function rotate() {
    if (!myTurn() || game.phase !== "place") return;
    rotation = (rotation + 1) % 4;
    if (rotateBtn) rotateBtn.setAttribute("aria-label", `90도 돌리기 · 현재 ${rotation * 90}도`);
    redraw();
  }

  function commit(trigger) {
    if (preview?.valid) return send(trigger, { action: "place", x: preview.x, y: preview.y, rotation });
  }

  function startHold(event) {
    if (!myTurn() || working || !event.isPrimary || event.button !== 0) return;
    const source = event.currentTarget;
    if (source === lift) event.preventDefault();
    source.setPointerCapture(event.pointerId);
    held = { pointer: event.pointerId, source, x: event.clientX, y: event.clientY, moved: false };
    const cell = renderer?.pick(event.clientX, event.clientY);
    if (cell) cursor = cell;
    redraw();
  }

  function moveHold(event) {
    if (!myTurn() || event.pointerType === "touch" && !held) return;
    if (held?.pointer === event.pointerId) held.moved ||= Math.hypot(event.clientX - held.x, event.clientY - held.y) > 5;
    if (held && held.pointer !== event.pointerId) return;
    cursor = renderer?.pick(event.clientX, event.clientY) ?? null;
    redraw();
  }

  function endHold(event) {
    if (held?.pointer !== event.pointerId) return;
    const drag = held.moved;
    held = null;
    cursor = renderer?.pick(event.clientX, event.clientY) ?? null;
    redraw();
    if (drag) commit(placeBtn);
  }

  function cancelHold() {
    held = null;
    cursor = null;
    redraw();
  }

  function addPointerHandlers(node) {
    node.addEventListener("pointerdown", startHold);
    node.addEventListener("pointermove", moveHold);
    node.addEventListener("pointerup", endHold);
    node.addEventListener("pointercancel", cancelHold);
  }
  addPointerHandlers(canvas);
  function onKey(event) {
    if ((!held && !layout.contains(event.target)) || !myTurn() || game.phase !== "place") return;
    if (event.key.toLowerCase() === "r") {
      event.preventDefault();
      rotate();
    } else if (event.target === canvas) {
      const offset = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[event.key];
      if (offset) {
        event.preventDefault();
        const { x, y } = cursor ?? { x: Math.floor(PARK_WIDTH / 2), y: Math.floor(PARK_HEIGHT / 2) };
        cursor = { x: Math.max(0, Math.min(PARK_WIDTH - 1, x + offset[0])), y: Math.max(0, Math.min(PARK_HEIGHT - 1, y + offset[1])) };
        redraw();
      } else if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        commit(placeBtn);
      } else if (event.key === "Escape") cancelHold();
    }
  }
  document.addEventListener("keydown", onKey);

  function showOrder() {
    const seats = new Map(game.seats.map(seat => [seat.id, seat]));
    order.replaceChildren(...game.order.map((id, index) => {
      const seat = seats.get(id);
      const item = element("li", id === game.activeId ? "is-current" : "");
      const color = element("span", "garden-seat-dot");
      color.style.backgroundColor = GARDEN_COLORS[seat.color];
      if (id === game.activeId) item.setAttribute("aria-current", "step");
      const turn = element("span", "garden-position", String(index + 1));
      const name = element("strong", "", seat.name + (id === me.id ? " (나)" : seat.bot ? " (봇)" : ""));
      const result = seat.left ? "나감" : seat.status === "placed" ? `${seat.points}점` : seat.status === "passed" ? "패스" : seat.tile ? `${seat.tile}번` : `우선권 ${seat.priority}`;
      item.append(turn, color, name, element("span", "garden-order-result", result));
      return item;
    }));
    const current = order.querySelector(".is-current");
    if (current) order.scrollLeft = current.offsetLeft - order.offsetLeft - 8;
  }

  function showTray() {
    const choosing = game.phase === "choose";
    const finished = game.phase === "finished";
    const current = game.seats.find(seat => seat.id === game.activeId);
    const isMine = myTurn();
    canvas.classList.toggle("can-place", isMine && !choosing && !finished);
    active.textContent = finished ? "모든 차례가 끝났어요" : isMine ? "내 차례" : `${current?.name ?? ""} 차례`;
    trayTitle.textContent = finished ? "배치 완료" : choosing ? "타일 고르기" : "타일 놓기";
    trayInfo.textContent = finished ? `${game.placements.length}개 타일을 놓았어요.` : choosing ?
      "번호가 낮을수록 먼저 놓아요. 번호는 기본 점수예요." :
      isMine ? "카드에서 타일을 집어 끌거나, 판을 탭해 위치를 고르세요." : "놓인 타일은 다음 차례에도 판에 남아요.";
    tiles.className = choosing ? "garden-tiles" : "garden-placement-tools";
    tiles.replaceChildren();
    if (choosing) {
      for (const { value } of GARDEN_TILES) {
        const pick = button("", "garden-tile-choice", () => {
          choice = value;
          for (const entry of tiles.querySelectorAll(".garden-tile-choice")) entry.setAttribute("aria-pressed", String(entry === pick));
          lock.disabled = false;
        });
        pick.setAttribute("aria-label", `${value}번 타일`);
        pick.setAttribute("aria-pressed", "false");
        pick.disabled = !isMine;
        pick.append(tileModel(value));
        tiles.append(pick);
      }
      const lock = button("이 타일 고르기", "garden-action garden-confirm", () => send(lock, { action: "choose", tile: choice }));
      lock.hidden = !isMine;
      lock.disabled = true;
      tiles.append(lock);
    } else if (!finished && isMine) {
      lift = button("", "garden-tile-choice garden-lift", () => {
        canvas.focus({ preventScroll: true });
        cursor ??= { x: Math.floor(PARK_WIDTH / 2), y: Math.floor(PARK_HEIGHT / 2) };
        redraw();
      });
      lift.title = "판으로 끌어서 놓기";
      lift.setAttribute("aria-label", `${me.tile}번 타일 들기`);
      addPointerHandlers(lift);
      rotateBtn = button("↻ 90° 회전", "garden-action", rotate);
      rotateBtn.setAttribute("aria-label", "90도 돌리기 · 현재 0도");
      placeBtn = button("여기에 놓기", "garden-action garden-confirm", () => commit(placeBtn));
      const pass = button("패스", "garden-action", () => {
        if (pass.dataset.confirm) send(pass, { action: "pass" });
        else {
          pass.dataset.confirm = "true";
          pass.textContent = "0점으로 넘기기";
        }
      });
      tiles.append(lift, rotateBtn, placeBtn, pass);
    }
  }

  async function loadRenderer() {
    try {
      const { createGarden3D } = await import("./garden-3d.js");
      if (destroyed) return;
      renderer = createGarden3D(canvas);
      canvas.dataset.renderer = "webgl";
      angle.hidden = false;
    } catch {
      const { createGardenFlat } = await import("./garden-flat.js");
      if (destroyed) return;
      const existing = canvas.getContext("2d");
      if (!existing) {
        const replacement = canvas.cloneNode();
        canvas.replaceWith(replacement);
        canvas = replacement;
        addPointerHandlers(canvas);
      }
      renderer = createGardenFlat(canvas);
      canvas.dataset.renderer = "flat";
    }
    if (game) {
      renderer.setBoard(game.features, game.placements);
      redraw();
    }
  }
  void loadRenderer();

  return {
    update(view, selfId) {
      if (game?.turn === view.turn) {
        if (game.seats.some((seat, index) => seat.left !== view.seats[index].left)) {
          game = view;
          showOrder();
        }
        return;
      }
      game = view;
      me = game.seats.find(seat => seat.id === selfId);
      terrain = gardenTerrain(game.features, game.placements);
      renderer?.setBoard(game.features, game.placements);
      choice = undefined;
      rotation = 0;
      cursor = null;
      held = null;
      showOrder();
      showTray();
      redraw();
    },
    destroy() {
      destroyed = true;
      renderer?.destroy();
      document.removeEventListener("keydown", onKey);
      target.replaceChildren();
    },
  };
}
