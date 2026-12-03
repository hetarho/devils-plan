import {
  GARDEN_CHOICES, GARDEN_COLORS, GARDEN_TILES, PARK_HEIGHT, PARK_WIDTH, gardenFeatureAllowed, gardenPlacement,
  gardenTerrain, tileFootprint, validGardenTrim,
} from "./garden-rules.js";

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

function tileModel(value, rotation = 0, trim = []) {
  const cells = tileFootprint(value, rotation, trim);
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
  canvas.setAttribute("aria-label", "공원 판. 방향키로 이동, 타일은 R로 회전, Enter로 놓기");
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
  const brief = element("details", "garden-rules");
  brief.hidden = true;
  brief.append(element("summary", "", "딜러룸 정보"),
    ...Object.values(GARDEN_CHOICES).flatMap(({ options }) => options.map(({ label, detail }) => element("p", "", `${label} · ${detail}`))));
  rules.append(
    element("summary", "", "플레이 방법"),
    element("p", "", "선택한 타일은 바꿀 수 없고 같은 타일을 여러 명이 고를 수 있어요. 배치는 낮은 번호부터 하며 번호가 같으면 우선권 순으로 놓아요."),
    element("p", "", "다른 잔디나 가로수를 덮을 수 없어요. 구멍으로 가로수를 비켜 놓을 수 있고, 맨홀을 덮으면 표시된 만큼 점수가 바뀌어요."),
  );
  layout.append(bar, order, stage, tray, status, rules, brief);
  target.replaceChildren(layout);

  let renderer;
  let game;
  let me;
  let terrain;
  let choice;
  let selectedCell = null;
  let hoverCell = null;
  let rotation = 0;
  let trim = [];
  let preview = null;
  let held = null;
  let destroyed = false;
  let working = false;
  let rotateBtn, placeBtn, lift;

  const myTurn = () => game?.activeId === me?.id && Boolean(me?.id);
  const boardTurn = () => myTurn() && (game.phase === "place" || game.phase === "install");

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
    const cursor = held ? hoverCell : selectedCell ?? hoverCell;
    const selectionHint = !held && !selectedCell && cursor ? " · 클릭해 위치 선택" : "";
    preview = null;
    if (myTurn() && game.phase === "install" && cursor) {
      const valid = gardenFeatureAllowed(cursor.x, cursor.y, terrain);
      preview = { feature: game.feature, valid, cells: [{ ...cursor, mark: "#", blocked: !valid }], ...cursor };
      setStatus(`${cursor.y + 1}행 ${cursor.x + 1}열 · ${valid ? game.featureName + selectionHint : "이미 차 있거나 공원 밖이에요."}`, !valid);
    } else if (myTurn() && game.phase === "place" && cursor) {
      const grip = tileFootprint(me.tile, rotation).find(cell => cell.mark === "@");
      const x = cursor.x - grip.x;
      const y = cursor.y - grip.y;
      const placement = gardenPlacement(me.tile, rotation, x, y, terrain, trim);
      const legalTrim = validGardenTrim(me.tile, trim);
      preview = { ...placement, valid: legalTrim && placement.valid && x >= 0 && y >= 0, x, y };
      const points = me.tile * (me.stance === "attack" ? 2 : 1) + placement.bonus;
      setStatus(preview.valid ? `${cursor.y + 1}행 ${cursor.x + 1}열 · 놓으면 ${points}점${selectionHint}` :
        legalTrim ? "타일이 다른 조각과 겹치거나 공원을 벗어났어요." : "서로 붙은 칸을 골라 잔디가 한 덩어리로 남게 자르세요.", !preview.valid);
    } else if (myTurn() && game.phase === "place") setStatus("타일을 끌어 놓거나 판에서 위치를 탭하세요.");
    else if (myTurn() && game.phase === "install") setStatus("판에서 설치할 자리를 고르세요.");
    else setStatus("");
    renderer?.setPreview(preview, me?.color, me?.tile);
    if (placeBtn?.isConnected) placeBtn.disabled = !selectedCell || !preview?.valid || working || Boolean(held);
    if (lift?.isConnected) {
      lift.classList.toggle("is-held", Boolean(held));
      if (game.phase === "place") lift.replaceChildren(tileModel(me.tile, rotation, trim));
    }
  }

  function rotate() {
    if (!myTurn() || game.phase !== "place") return;
    rotation = (rotation + 1) % 4;
    if (rotateBtn) rotateBtn.setAttribute("aria-label", `90도 돌리기 · 현재 ${rotation * 90}도`);
    refreshCuts();
    redraw();
  }

  function commit(trigger) {
    if (!selectedCell || held || !preview?.valid) return;
    const { x, y } = preview;
    return send(trigger, game.phase === "install" ? { action: "install", x, y } : { action: "place", x, y, rotation, trim });
  }

  function startHold(event) {
    if (!boardTurn() || working || !event.isPrimary || event.button !== 0) return;
    const source = event.currentTarget;
    if (source === lift) event.preventDefault();
    source.setPointerCapture(event.pointerId);
    held = { pointer: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
    hoverCell = renderer?.pick(event.clientX, event.clientY) ?? null;
    redraw();
  }

  function moveHold(event) {
    if (!boardTurn() || (!held && (selectedCell || event.pointerType === "touch"))) return;
    if (held && held.pointer !== event.pointerId) return;
    if (held) held.moved ||= Math.hypot(event.clientX - held.x, event.clientY - held.y) > 5;
    const cell = renderer?.pick(event.clientX, event.clientY) ?? null;
    if (cell?.x === hoverCell?.x && cell?.y === hoverCell?.y) return;
    hoverCell = cell;
    redraw();
  }

  function endHold(event) {
    if (held?.pointer !== event.pointerId) return;
    const drag = held.moved;
    held = null;
    hoverCell = null;
    const targetCell = renderer?.pick(event.clientX, event.clientY);
    if (targetCell) selectedCell = targetCell;
    redraw();
    if (drag && targetCell) commit(placeBtn);
  }

  function cancelHold() {
    held = null;
    hoverCell = null;
    redraw();
  }

  function addPointerHandlers(node) {
    node.addEventListener("pointerdown", startHold);
    node.addEventListener("pointermove", moveHold);
    node.addEventListener("pointerup", endHold);
    node.addEventListener("pointercancel", cancelHold);
    node.addEventListener("lostpointercapture", event => {
      if (held?.pointer === event.pointerId) cancelHold();
    });
    node.addEventListener("pointerleave", () => {
      if (!held && hoverCell) cancelHold();
    });
  }
  addPointerHandlers(canvas);
  function onKey(event) {
    if ((!held && !layout.contains(event.target)) || !boardTurn()) return;
    if (game.phase === "place" && event.key.toLowerCase() === "r") {
      event.preventDefault();
      rotate();
    } else if (event.target === canvas) {
      const offset = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[event.key];
      if (offset) {
        event.preventDefault();
        const { x, y } = selectedCell ?? hoverCell ?? { x: Math.floor(PARK_WIDTH / 2), y: Math.floor(PARK_HEIGHT / 2) };
        selectedCell = { x: Math.max(0, Math.min(PARK_WIDTH - 1, x + offset[0])), y: Math.max(0, Math.min(PARK_HEIGHT - 1, y + offset[1])) };
        hoverCell = null;
        redraw();
      } else if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        commit(placeBtn);
      } else if (event.key === "Escape") {
        selectedCell = null;
        cancelHold();
      }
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

  let cuts;
  function refreshCuts() {
    if (!cuts?.isConnected) return;
    const cells = tileFootprint(me.tile, rotation);
    cuts.style.setProperty("--cols", Math.max(...cells.map(cell => cell.x)) + 1);
    const nodes = cells.map(({ x, y, mark, index }) => {
      const square = mark === "#" ? button("", "garden-cut-cell", () => {
        if (trim.includes(index)) trim = trim.filter(selected => selected !== index);
        else if (trim.length < 2) trim = [...trim, index];
        refreshCuts();
        cuts.querySelector(`[data-cut="${index}"]`)?.focus();
        redraw();
      }) : element("span", "garden-cut-fixed", mark === "@" ? String(me.tile) : "○");
      if (mark === "#") {
        square.dataset.cut = index;
        square.setAttribute("aria-label", `타일 ${y + 1}행 ${x + 1}열 자르기`);
        square.setAttribute("aria-pressed", String(trim.includes(index)));
        square.disabled = trim.length === 2 && !trim.includes(index);
      }
      square.style.gridColumn = x + 1;
      square.style.gridRow = y + 1;
      return square;
    });
    cuts.replaceChildren(...nodes);
  }

  function showTray() {
    const choosing = game.phase === "choose";
    const finished = game.phase === "finished";
    const current = game.seats.find(seat => seat.id === game.activeId);
    const isMine = myTurn();
    const decision = GARDEN_CHOICES[game.phase];
    canvas.classList.toggle("can-place", boardTurn());
    active.textContent = finished ? "모든 차례가 끝났어요" : isMine ? "내 차례" : `${current?.name ?? ""} 차례`;
    trayTitle.textContent = finished ? "배치 완료" : choosing ? "타일 고르기" :
      decision ? `선택 ${decision.number} · ${decision.title}` : game.phase === "install" ? `${game.featureName} 놓기` :
        game.phase === "share" ? "상생 점수 나누기" : "타일 놓기";
    trayInfo.textContent = finished ? `${game.placements.length}개 타일을 놓았어요.` : choosing ?
      "번호가 낮을수록 먼저 놓아요. 번호는 기본 점수예요." :
      game.phase === "alliance" ? "서로 고른 두 사람이 한 팀이 됩니다. 짝이 성사되지 않으면 견제로 진행해요." :
      decision ? "선택은 내 화면에서만 할 수 있어요." :
      game.phase === "install" ? "맨홀을 놓은 뒤 가로수를 놓습니다. 판의 빈 칸을 직접 고르세요." :
      game.phase === "share" ? `공유한 변으로 ${game.share.points}점을 얻었어요.` :
      isMine ? "판에서 칸을 선택한 뒤 배치 버튼을 누르거나, 타일을 판으로 끌어 놓으세요." : "놓인 타일은 다음 차례에도 판에 남아요.";
    tiles.className = choosing ? "garden-tiles" : "garden-placement-tools";
    tiles.replaceChildren();
    cuts = undefined;
    brief.hidden = !me.informed || finished;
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
    } else if (isMine && decision) {
      const options = game.phase === "alliance" ?
        [...game.seats.filter(seat => seat.id !== me.id && !seat.left).map(seat => ({ value: seat.id, label: `${seat.name}와 상생` })), decision.options[1]] :
        decision.options;
      for (const { value, label, detail } of options) {
        const pick = button(label, "garden-action garden-choice", () => send(pick, { action: "decide", value }));
        if (detail) pick.append(element("small", "", detail));
        tiles.append(pick);
      }
    } else if (isMine && game.phase === "share") {
      if (game.share.proposer === me.id) {
        const points = element("select", "garden-share-select");
        points.setAttribute("aria-label", "상대에게 나눠 줄 점수");
        for (let i = 0; i <= game.share.points; i += 1) points.add(new Option(`상대 ${i}점 · 나 ${game.share.points - i}점`, i));
        points.value = Math.ceil(game.share.points / 2);
        const offer = button("배분 제안", "garden-action garden-confirm",
          () => send(offer, { action: "share-offer", points: Number(points.value) }));
        tiles.append(points, offer);
      } else {
        const accept = button(`제안 수락 · 내 몫 ${game.share.offer ?? Math.ceil(game.share.points / 2)}점`, "garden-action garden-confirm",
          () => send(accept, { action: "share-accept" }));
        const even = button("가능한 한 반씩 나누기", "garden-action", () => send(even, { action: "share-even" }));
        tiles.append(accept, even);
      }
    } else if (boardTurn()) {
      const placingTile = game.phase === "place";
      lift = button(placingTile ? "" : game.featureName, "garden-tile-choice garden-lift", () => {
        canvas.focus({ preventScroll: true });
        selectedCell ??= { x: Math.floor(PARK_WIDTH / 2), y: Math.floor(PARK_HEIGHT / 2) };
        redraw();
      });
      lift.title = "판으로 끌어서 놓기";
      lift.setAttribute("aria-label", placingTile ? `${me.tile}번 타일 들기` : `${game.featureName} 들기`);
      addPointerHandlers(lift);
      placeBtn = button(placingTile ? "여기에 놓기" : `${game.featureName} 놓기`, "garden-action garden-confirm", () => commit(placeBtn));
      tiles.append(lift);
      if (placingTile) {
        rotateBtn = button("↻ 90° 회전", "garden-action", rotate);
        rotateBtn.setAttribute("aria-label", "90도 돌리기 · 현재 0도");
        tiles.append(rotateBtn);
      }
      tiles.append(placeBtn);
      if (placingTile) {
        const pass = button("패스", "garden-action", () => {
          if (pass.dataset.confirm) send(pass, { action: "pass" });
          else {
            pass.dataset.confirm = "true";
            pass.textContent = me.stance === "attack" ? "−4점으로 넘기기" : "0점으로 넘기기";
          }
        });
        tiles.append(pass);
        if (me.stance === "defend") {
          cuts = element("div", "garden-cut-grid");
          cuts.setAttribute("aria-label", "잔디 자르기 · 최대 두 칸");
          const panel = element("div", "garden-cut-panel");
          panel.append(element("p", "", "잔디 자르기 · 최대 두 칸"), cuts);
          tiles.append(panel);
          refreshCuts();
        }
      }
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
      trim = [];
      selectedCell = null;
      hoverCell = null;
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
