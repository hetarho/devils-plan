import { createInfo } from "./play-info.js";
import {
  GARDEN_COLORS, GARDEN_TILES, PARK_HEIGHT, PARK_WIDTH, gardenChoices, gardenFeatureAllowed, gardenPlacement,
  gardenTerrain, tileContact, tileFootprint, validGardenTrim,
} from "./garden-rules.js";

// Choices 6-8 are made by everyone at once on their own screen.
const together = new Set(["stance", "alliance", "pairing", "equipment"]);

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
  rules.append(
    element("summary", "", "플레이 방법"),
    element("p", "", "승점이 낮은 사람부터 타일 하나를 공개로 골라요. 동점이면 우선권 순위가 높은 사람이 먼저예요. 같은 타일을 여러 명이 골라도 되고, 한 번 고르면 바꿀 수 없어요."),
    element("p", "", "배치는 번호가 작은 타일부터, 번호가 같으면 우선권 순으로 해요. 타일은 돌릴 수 있지만 뒤집을 수 없고, 공원 밖으로 나가거나 다른 타일과 겹칠 수 없어요."),
    element("p", "", "놓으면 타일 번호만큼 승점을 얻고, 놓지 못하면 승점이 없어요. 가로수 위에는 구멍 뚫린 칸만 올 수 있고, 잔디로 맨홀을 덮으면 표시된 만큼 승점이 바뀌어요."),
  );
  layout.append(bar, order, stage, tray, status);
  const info = createInfo(layout);
  info.append(rules, brief);
  target.replaceChildren(layout);

  let renderer;
  let game;
  let me;
  let terrain;
  let choices = gardenChoices();
  let lastView, lastTray;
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

  const myTurn = () => Boolean(me?.id) && game?.activeId === me.id;
  const partnerPiece = () => me?.partner && game.placements.find(piece => piece.id === me.partner);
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
      preview = { ...placement, valid: legalTrim && placement.valid, x, y };
      const points = me.tile * (me.stance === "attack" ? 2 : 1) + placement.bonus;
      const contact = tileContact({ tile: me.tile, rotation, x, y, trim }, partnerPiece());
      setStatus(preview.valid ? `${cursor.y + 1}행 ${cursor.x + 1}열 · 놓으면 ${points}점${contact ? ` · 상생 ${contact}변` : ""}${selectionHint}` :
        legalTrim ? "타일이 다른 조각이나 가로수와 겹치거나 공원을 벗어났어요." : "붙어 있는 칸만 자를 수 있고, 잔디가 한 덩어리로 남으며 가운데에 빈칸이 생기면 안 돼요.", !preview.valid);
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
    const group = together.has(game.phase);
    const scroll = order.scrollLeft;
    order.replaceChildren(...game.order.map((id, index) => {
      const seat = seats.get(id);
      const now = group ? game.pending.includes(id) : id === game.activeId;
      const item = element("li", now ? "is-current" : "");
      const color = element("span", "garden-seat-dot");
      color.style.backgroundColor = GARDEN_COLORS[seat.color];
      if (now) item.setAttribute("aria-current", "step");
      const turn = element("span", "garden-position", String(index + 1));
      const name = element("strong", "", seat.name + (id === me?.id ? " (나)" : seat.bot ? " (봇)" : ""));
      const result = seat.left ? "나감" : [
        seat.status === "placed" ? `${seat.points}점` : seat.status === "passed" ? `배치 실패 ${seat.points}점` : seat.tile ? `${seat.tile}번` : `우선권 ${seat.priority}`,
        group && (now ? "고르는 중" : "선택 완료"), seat.partner && `상생 ${seats.get(seat.partner)?.name ?? ""}`,
      ].filter(Boolean).join(" · ");
      item.append(turn, color, name, element("span", "garden-order-result", result));
      return item;
    }));
    const current = order.querySelector(".is-current");
    order.scrollLeft = group || !current ? scroll : current.offsetLeft - order.offsetLeft - 8;
  }

  let cuts;
  function refreshCuts() {
    if (!cuts?.isConnected) return;
    const cells = tileFootprint(me.tile, rotation);
    cuts.style.setProperty("--cols", Math.max(...cells.map(cell => cell.x)) + 1);
    const nodes = cells.map(({ x, y, mark, index }) => {
      const square = mark !== "@" ? button(mark === "o" ? "○" : "", "garden-cut-cell", () => {
        if (trim.includes(index)) trim = trim.filter(selected => selected !== index);
        else if (trim.length < 2) trim = [...trim, index];
        refreshCuts();
        cuts.querySelector(`[data-cut="${index}"]`)?.focus();
        redraw();
      }) : element("span", "garden-cut-fixed", String(me.tile));
      if (mark !== "@") {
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

  function showActive() {
    const current = game.seats.find(seat => seat.id === game.activeId);
    active.textContent = game.phase === "finished" ? "모든 차례가 끝났어요" :
      together.has(game.phase) ? (myTurn() ? "내 선택을 기다리고 있어요" : `선택 중 · ${game.pending.length}명 남음`) :
        myTurn() ? "내 차례" : `${current?.name ?? ""} 차례`;
  }

  function showTray() {
    const choosing = game.phase === "choose";
    const finished = game.phase === "finished";
    const isMine = myTurn();
    const decision = choices[game.phase];
    const group = together.has(game.phase);
    const pairing = game.phase === "pairing";
    const mine = decision?.options.find(({ value }) => value === me?.[game.phase]);
    canvas.classList.toggle("can-place", boardTurn());
    trayTitle.textContent = finished ? "배치 완료" : choosing ? "타일 고르기" :
      decision ? `선택 ${decision.number} · ${decision.title}` : pairing ? "선택 7 · 상생 짝 정하기" : game.phase === "install" ? `${game.featureName} 놓기` :
        game.phase === "share" ? "상생 승점 나누기" : "타일 놓기";
    trayInfo.textContent = finished ? `${game.placements.length}명이 배치에 성공했어요.${game.rivalBonus ? " 견제를 고르고 배치한 사람은 5점을 더 받았어요." : ""}` : choosing ?
      "번호가 작을수록 먼저 놓아요. 번호가 곧 배치 승점이에요." :
      pairing ? (me?.partner ? "짝이 정해졌어요. 다른 사람을 기다리고 있어요." : me?.alliance === "pair" ? "서로를 고르면 2인 팀이 돼요. 시간이 끝나면 남은 사람끼리 배치 순서대로 짝이 돼요." : "상생을 고른 사람들이 짝을 정하고 있어요.") :
      decision ? (isMine ? "내 화면에서만 보여요. 모두 고르면 다음으로 넘어가요." : mine ? `내 선택 · ${mine.label}` : "다른 사람의 선택을 기다리고 있어요.") :
      game.phase === "install" ? "맨홀을 모두 놓은 뒤 가로수를 놓아요. 이미 무언가 놓인 칸에는 놓을 수 없어요." :
      game.phase === "share" ? `두 타일이 맞닿은 변으로 ${game.share.points}점을 얻었어요.` :
      isMine ? "판에서 칸을 선택한 뒤 배치 버튼을 누르거나, 타일을 판으로 끌어 놓으세요." : "놓인 타일은 다음 차례에도 판에 남아요.";
    tiles.className = choosing ? "garden-tiles" : "garden-placement-tools";
    tiles.replaceChildren();
    cuts = undefined;
    brief.hidden = !me?.informed || !(choosing || group);
    brief.replaceChildren(element("summary", "", "미리 본 선택 6·7·8"),
      ...Object.values(choices).flatMap(({ number, options }) => options.map(({ label, detail }) => element("p", "", `선택 ${number} · ${label} · ${detail}`))));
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
      for (const { value, label, detail } of decision.options) {
        const pick = button(label, "garden-action garden-choice", () => send(pick, { action: "decide", value }));
        if (detail) pick.append(element("small", "", detail));
        tiles.append(pick);
      }
    } else if (isMine && pairing) {
      for (const seat of game.seats.filter(seat => seat.pairing && !seat.partner && !seat.left && seat.id !== me.id)) {
        const pick = button(seat.asksMe ? `${seat.name}의 제안 받기` : `${seat.name}에게 제안`, "garden-action garden-choice",
          () => send(pick, { action: "propose", target: seat.id }));
        pick.setAttribute("aria-pressed", String(me.proposal === seat.id));
        pick.append(element("small", "", `${seat.tile}번 타일${me.proposal === seat.id ? " · 내가 제안함" : seat.asksMe ? " · 나에게 제안함" : ""}`));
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
        const pass = button("배치 포기", "garden-action", () => {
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
      const { dueAt, events, ...shown } = view;
      const content = JSON.stringify(shown);
      if (content === lastView) return;
      lastView = content;
      const fresh = game?.turn !== view.turn;
      game = view;
      me = game.seats.find(seat => seat.id === selfId);
      choices = gardenChoices(game.rivalLimit);
      if (fresh) {
        terrain = gardenTerrain(game.features, game.placements);
        renderer?.setBoard(game.features, game.placements);
        choice = undefined;
        rotation = 0;
        trim = [];
        selectedCell = null;
        hoverCell = null;
        held = null;
      }
      showOrder();
      showActive();
      // While others seal their choices only my own controls matter, so the tray is rebuilt just when they change.
      const tray = JSON.stringify([game.turn, game.activeId, me && [me.stance, me.alliance, me.equipment, me.proposal, me.partner],
        game.phase === "pairing" && game.seats.map(seat => [seat.partner, seat.asksMe, seat.left])]);
      if (tray !== lastTray) {
        lastTray = tray;
        showTray();
      }
      redraw();
    },
    destroy() {
      destroyed = true;
      info.remove();
      renderer?.destroy();
      document.removeEventListener("keydown", onKey);
      target.replaceChildren();
    },
  };
}
