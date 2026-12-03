const shades = ["적색", "녹색", "청색", "무지개"];

function element(tag, classes, title = "") {
  const node = document.createElement(tag);
  node.className = classes;
  node.textContent = title;
  return node;
}

function button(classes, text, activate) {
  const node = element("button", classes, text);
  node.type = "button";
  if (activate) node.addEventListener("click", activate);
  return node;
}

export function createHeavyView(target, onPlay) {
  const table = element("div", "heavy-table");
  const turnLabel = element("p", "gomoku-message");
  turnLabel.setAttribute("role", "status");
  const racks = element("div", "heavy-racks");
  const seats = element("ol", "heavy-seats");
  seats.setAttribute("aria-label", "참가자와 배치 순서");
  const tray = element("div", "heavy-tray");
  const last = element("p", "heavy-last");
  last.setAttribute("aria-live", "polite");
  table.append(turnLabel, racks, seats, tray, last);
  target.replaceChildren(table);
  let view, self, weight, tint, lock, dragging, sending = false;

  function current() {
    return view.seats.find(seat => seat.id === self);
  }

  function syncChoice() {
    for (const control of tray.querySelectorAll("button[data-weight]")) control.setAttribute("aria-pressed", String(Number(control.dataset.weight) === weight));
    for (const control of tray.querySelectorAll("button[data-tint]")) control.setAttribute("aria-pressed", String(Number(control.dataset.tint) === tint));
    if (lock) lock.disabled = weight === undefined || tint === undefined || sending;
  }

  async function send(button, move) {
    if (sending) return;
    sending = true;
    try {
      await onPlay(button, view.turn, move);
    } finally {
      sending = false;
      syncChoice();
    }
  }

  function canPlace(index) {
    return view.phase === "place" && view.activeId === self && [index, 3].includes(current().choice.tint);
  }

  function showRacks() {
    racks.replaceChildren(...view.stacks.map((stack, index) => {
      const plate = button(`heavy-rack heavy-tint-${index}`, "", () => send(plate, { action: "place", stack: index }));
      plate.dataset.stack = index;
      plate.disabled = !canPlace(index);
      plate.setAttribute("aria-label", `${shades[index]} 받침대 · 무게 합 ${stack.reduce((total, stone) => total + stone, 0)}`);
      const blocks = element("span", "heavy-block-stack");
      const top = stack.slice(-8);
      if (stack.length > top.length) blocks.append(element("span", "heavy-more", "+" + (stack.length - top.length)));
      blocks.append(...top.map(rock => element("span", "heavy-rock", String(rock))));
      plate.append(blocks, element("span", "heavy-plinth", shades[index]), element("span", "heavy-weight", `합 ${stack.reduce((total, stone) => total + stone, 0)}`));
      return plate;
    }));
  }

  function showSeats() {
    const ordered = view.phase === "place" ? [...view.order, ...view.seats.filter(seat => !view.order.includes(seat.id)).map(seat => seat.id)] :
      view.seats.map(seat => seat.id);
    seats.replaceChildren(...ordered.map(id => {
      const seat = view.seats.find(member => member.id === id);
      const row = element("li", "");
      if (id === view.activeId) row.setAttribute("aria-current", "step");
      row.append(element("strong", "", seat.name + (id === self ? " (나)" : seat.bot ? " (봇)" : "")),
        element("span", "", `벌점 ${seat.penalty}`));
      if (seat.departed) row.append(element("span", "", "나감"));
      else if (view.phase === "select" && seat.locked) row.append(element("span", "", "선택 완료"));
      else if (view.phase === "place" && view.order.includes(seat.id)) {
        row.append(element("span", `heavy-chip heavy-tint-${seat.choice.tint}`, `${seat.choice.weight}`));
      }
      return row;
    }));
  }

  function showTray() {
    tray.replaceChildren();
    lock = undefined;
    const mine = current();
    if (view.phase === "finished") {
      tray.append(element("h3", "", "경기 종료"));
      return;
    }
    if (view.phase === "select") {
      tray.append(element("h3", "", "바위와 받침대 칩 고르기"));
      if (mine.locked) {
        tray.append(element("p", "", "다른 참가자가 칩을 고르고 있어요."));
        return;
      }
      const cards = element("div", "heavy-pieces");
      const chips = element("div", "heavy-pieces");
      for (const card of view.inventory.cards) {
        const tile = button("heavy-rock", String(card), () => { weight = card; syncChoice(); });
        tile.dataset.weight = card;
        tile.setAttribute("aria-label", `무게 ${card} 바위`);
        cards.append(tile);
      }
      for (const [color, count] of view.inventory.chips.entries()) {
        const chip = button(`heavy-chip heavy-tint-${color}`, `${shades[color]} ${count}개`, () => { tint = color; syncChoice(); });
        chip.dataset.tint = color;
        chip.disabled = count === 0;
        chips.append(chip);
      }
      lock = button("frame primary", "칩과 바위 뒤집어 놓기", () => send(lock, { action: "select", weight, tint }));
      tray.append(cards, chips, lock);
      syncChoice();
    } else if (view.activeId === self) {
      tray.append(element("h3", "", "받침대에 바위 올리기"),
        element("p", "", "바위를 판으로 끌거나 표시된 받침대를 누르세요. 합이 13 이상이면 앞서 쌓인 바위 수만큼 벌점이 붙어요."));
      const rock = button("heavy-rock heavy-lift", String(mine.choice.weight));
      rock.setAttribute("aria-label", `무게 ${mine.choice.weight} 바위 들기`);
      rock.addEventListener("pointerdown", event => {
        if (event.button !== 0) return;
        dragging = event.pointerId;
        rock.setPointerCapture(event.pointerId);
      });
      rock.addEventListener("pointerup", event => {
        if (event.pointerId !== dragging) return;
        dragging = undefined;
        const rack = document.elementFromPoint(event.clientX, event.clientY)?.closest("[data-stack]");
        if (rack && !rack.disabled) send(rack, { action: "place", stack: Number(rack.dataset.stack) });
      });
      rock.addEventListener("pointercancel", () => { dragging = undefined; });
      const pass = button("frame secondary", "한 번 패스", () => send(pass, { action: "pass" }));
      pass.disabled = mine.passed || view.order.length <= 1;
      tray.append(rock, pass);
    } else tray.append(element("p", "", "놓인 바위는 다음 차례에도 쌓여 있어요."));
  }

  return {
    update(next, selfId) {
      const changed = view?.turn !== next.turn;
      const mineChanged = view?.seats.find(seat => seat.id === selfId)?.locked !== next.seats.find(seat => seat.id === selfId)?.locked;
      view = next;
      self = selfId;
      if (changed) {
        weight = tint = dragging = undefined;
        showRacks();
      }
      if (changed || mineChanged) showTray();
      showSeats();
      const active = view.seats.find(seat => seat.id === view.activeId);
      turnLabel.textContent = view.phase === "finished" ? "벌점 정산" : `${view.round} / ${view.limit}라운드 · ${active ?
        active.id === self ? "내 차례" : active.name + " 차례" : "비공개 선택"}`;
      const event = view.placed.at(-1);
      if (event) {
        const player = view.seats.find(seat => seat.id === event.id);
        last.textContent = `${player.name} · ${shades[event.stack]}에 무게 ${event.weight}${event.penalty ? " · 벌점 +" + event.penalty : ""}`;
      }
    },
    destroy() { target.replaceChildren(); },
  };
}
