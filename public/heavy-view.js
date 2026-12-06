import { animate, atlasSprite, banner, burst, flash, sound } from "./effects.js";
import { arrive, carry, drop, fly, play } from "./motion.js";
import { createInfo } from "./play-info.js";

const shades = ["적색", "녹색", "청색", "무지개"];
// The weight that topples a stand (games/heavy-table.mjs `capacity`). A stand this close to it carries a warning sign.
const LIMIT = 13;
const NEAR = 3;
// Round 8 starts the second set: everyone is dealt a new hand and the stands keep their rocks (games/heavy-table.mjs).
const SECOND_SET = 8;
const total = stack => stack.reduce((sum, stone) => sum + stone, 0);
// Frames of the heavy atlas: seven rocks (index = weight), three stands, four chips (index = tint), the first-player marker
// and the back of a rock card.
const ATLAS = "/assets/matches/heavy-atlas.webp";
const ROCK = 0, STAND = 7, CHIP = 10, FIRST = 14, CARD = 15;

const sprite = (frame, className) => atlasSprite(ATLAS, frame, className);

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

// A rock picture: the slab grows with its weight and the number is text over it. `--w` sizes the box to the slab.
function rockPicture(node, weight) {
  node.style.setProperty("--w", weight);
  node.prepend(sprite(ROCK + weight));
  return node;
}

// A chip picture of its colour. A number or a count is text over it.
function chipPicture(node, tint) {
  node.prepend(sprite(CHIP + tint));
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
  const log = element("ol", "heavy-log");
  log.setAttribute("aria-label", "이번 라운드 배치 기록");
  log.setAttribute("aria-live", "polite");
  const rules = element("details", "heavy-rules");
  rules.append(element("summary", "", "진행 규칙"),
    element("p", "", "모두 3분 안에 바위 카드 한 장과 색 칩 하나를 몰래 내요. 색 칩을 먼저 공개하고 이어서 바위 카드를 공개해요."),
    element("p", "", "무지개 칩을 낸 사람이 가장 먼저, 그다음은 무거운 바위부터 놓아요. 같은 조건이면 선 표식을 가진 자리부터 시계 방향이에요. 무지개 칩은 놓을 차례에 받침대를 골라요."),
    element("p", "", "라운드마다 내 바위가 놓일 차례에 한 번 패스할 수 있어요. 패스한 바위는 나머지가 모두 놓인 뒤에, 먼저 패스한 사람이 가장 나중에 놓여요."),
    element("p", "", "바위를 올려 합이 13 이상이 되면 그 전에 쌓여 있던 바위를 모두 거두고 그 개수만큼 벌점을 받아요. 방금 올린 바위는 남아요. 마지막으로 벌점을 받은 사람이 다음 라운드의 선이에요."),
    element("p", "", "7라운드가 끝나면 카드와 칩을 한 벌 새로 받고, 받침대는 그대로 둔 채 14라운드까지 해요. 벌점이 적을수록 순위가 높고, 벌점이 같으면 더 최근에 벌점을 받은 사람이 아래예요."));
  table.append(turnLabel, racks, seats, tray);
  const info = createInfo(table);
  info.append(log, rules);
  target.replaceChildren(table);
  let view, self, weight, tint, lock, dragging, sending = false;
  // Where my rock was when I let it go, so it reaches the pile from there.
  let letGo;
  // Rocks still flying off a stand that reached the limit, and the "+N" stamped over it.
  const flights = new Set();
  let stamp;
  // Ends every rock still flying from a collapse.
  const land = () => {
    for (const flight of flights) flight.cancel();
    flights.clear();
  };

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

  function place(plate) {
    letGo = tray.querySelector(".heavy-lift")?.getBoundingClientRect();
    return send(plate, { action: "place", stack: Number(plate.dataset.stack) });
  }

  function canPlace(index) {
    return view.phase === "place" && view.activeId === self && [index, 3].includes(current().choice.tint);
  }

  // The newest rock lies on top of its pile.
  function showRacks() {
    racks.replaceChildren(...view.stacks.map((stack, index) => {
      const plate = button(`heavy-rack heavy-tint-${index}`, "", () => place(plate));
      plate.dataset.stack = index;
      plate.disabled = !canPlace(index);
      const sum = total(stack);
      plate.setAttribute("aria-label", `${shades[index]} 받침대 · 무게 합 ${sum}`);
      const blocks = element("span", "heavy-block-stack");
      const top = stack.slice(-8).reverse();
      // Each rock lies over the ones beneath it, so a number is never covered by the rock under it.
      blocks.append(...top.map((weight, order) => {
        const picture = rockPicture(element("span", "heavy-rock", String(weight)), weight);
        picture.style.zIndex = top.length - order;
        return picture;
      }));
      if (stack.length > top.length) blocks.append(element("span", "heavy-more", "+" + (stack.length - top.length)));
      // The total against the limit is the stand's face; the colour and the rock count are its caption.
      const base = element("span", "heavy-base");
      const plinth = element("span", "heavy-plinth");
      const face = element("span", "heavy-total display-text");
      face.append(element("b", "", String(sum)), element("small", "", "/" + LIMIT));
      plinth.append(sprite(STAND + index), face);
      base.append(plinth);
      if (sum >= LIMIT - NEAR) {
        plate.classList.add("is-near");
        const warn = element("span", "heavy-warn", "!");
        warn.setAttribute("aria-hidden", "true");
        base.append(warn);
      }
      plate.append(blocks, base, element("span", "heavy-weight", `${shades[index]} · 바위 ${stack.length}개`));
      return plate;
    }));
    // A "+N" still showing stays over its stand when the table is drawn again.
    if (stamp) racks.children[stamp.stack]?.append(stamp.node);
  }

  // Plays the rock that was just set down: it falls onto its pile. A pile that reached the limit throws the rocks that
  // were on it to the player who pays for them.
  function showPlacement(before, pile) {
    const event = view.placed.at(-1);
    const from = letGo;
    letGo = undefined;
    if (!event || !before || JSON.stringify(before.placed.at(-1)) === JSON.stringify(event) && before.placed.length === view.placed.length) return;
    const plate = racks.children[event.stack];
    const rock = plate?.querySelector(".heavy-rock");
    if (!rock) return;
    if (!(event.id === self && arrive(rock, from, { duration: 260, scale: 1.15 }))) drop(rock, { height: 46 });
    if (event.penalty) {
      animate(plate, "fx-shake");
      burst(plate.querySelector(".heavy-block-stack"), "tap");
      showCollapse(event, plate, pile[event.stack] ?? []);
      if (event.id === self) flash("red");
    }
    sound(event.penalty ? "bad" : "place");
  }

  // The rocks that were on the stand tumble off and fly to the penalised seat, "+N" is stamped over the stand and the
  // seat's penalty number pops when they arrive. Nothing flies for viewers who asked for less motion.
  function showCollapse(event, plate, fallen) {
    const slot = [...seats.children].find(row => row.dataset.seat === event.id);
    const score = slot?.querySelector(".heavy-penalty b");
    const goal = (score ?? slot)?.getBoundingClientRect();
    if (goal) for (const [order, { node, box }] of fallen.entries()) {
      const delay = 120 + order * 40;
      const flight = fly(node, box, goal, { duration: 520, delay, arc: 80, lift: 1.1, fade: true });
      if (!flight) continue;
      flights.add(flight);
      const settle = () => flights.delete(flight);
      flight.finished.then(settle, settle);
      const tilt = order % 2 ? 1 : -1;
      flight.effect.target.animate([{ rotate: "0deg" }, { rotate: `${tilt * 18}deg`, offset: delay / (delay + 520) }, { rotate: `${tilt * 240}deg` }],
        { duration: delay + 520, easing: "ease-in" });
    }
    const mark = element("span", "heavy-stamp display-text", "+" + event.penalty);
    mark.setAttribute("aria-hidden", "true");
    plate.append(mark);
    stamp = { node: mark, stack: event.stack };
    play(mark, [{ scale: 2.6, opacity: 0, rotate: "-20deg" }, { scale: .9, opacity: 1, rotate: "-9deg", offset: .6 }, { scale: 1, opacity: 1, rotate: "-9deg" }],
      { duration: 320, delay: 60, easing: "cubic-bezier(.3, .7, .4, 1)", fill: "backwards" });
    play(mark, [{ opacity: 1 }, { opacity: 0, scale: 1.15 }], { duration: 300, delay: 1350, fill: "forwards" });
    setTimeout(() => {
      mark.remove();
      if (stamp?.node === mark) stamp = undefined;
    }, 1650);
    if (score) play(score, [{ scale: 1 }, { scale: 1.9, color: "#ffb39a", offset: .35 }, { scale: 1 }], { duration: 480, delay: 600, easing: "ease-out" });
  }

  // What a seat has bet this round, drawn as pieces: a face-down rock card once it has locked (my own rock face up), the
  // chip on it from the reveal, then the rock itself. Pictures only: the words stay in the seat's text.
  function betPieces(seat, mine) {
    const pieces = [];
    const faceUp = view.phase === "place" || mine && seat.choice;
    if (faceUp && seat.choice) {
      const rock = rockPicture(element("span", "heavy-rock", String(seat.choice.weight)), seat.choice.weight);
      rock.setAttribute("aria-hidden", "true");
      pieces.push(rock);
    } else if (seat.locked) pieces.push(sprite(CARD, "heavy-card"));
    const tint = seat.choice?.tint ?? seat.chip;
    if (tint !== undefined && (view.phase !== "select" || mine)) {
      const chip = chipPicture(element("span", "heavy-chip"), tint);
      chip.setAttribute("aria-hidden", "true");
      pieces.push(chip);
    }
    return pieces;
  }

  // Each seat is a slot at the table: its bet as pieces, the name on one line and the penalty total. A slot keeps its
  // place on the table for the whole game; the list is still read in placing order, and in rank order at the end.
  function showSeats(before) {
    const placing = view.phase === "place";
    const ranked = view.phase === "finished" ? view.result.ranking : undefined;
    const ordered = ranked ?? (placing ? [...view.order, ...view.seats.filter(seat => !view.order.includes(seat.id)).map(seat => seat.id)] :
      view.seats.map(seat => seat.id));
    // This round's placing order: who has placed, then who is still to place.
    const queue = placing ? [...view.placed.filter(event => event.round === view.round).map(event => event.id), ...view.order] : [];
    const turned = before?.phase === "reveal" && placing;
    seats.replaceChildren(...ordered.map((id, index) => {
      const seat = view.seats.find(member => member.id === id);
      const mine = id === self;
      const row = element("li", "heavy-slot");
      row.dataset.seat = id;
      if (!ranked) row.style.order = view.seats.indexOf(seat);
      if (mine) row.classList.add("is-me");
      if (id === view.activeId) row.setAttribute("aria-current", "step");
      const bet = element("span", "heavy-bet");
      // A long name is cut short; the seat number, "(나)" and the computer tag always show.
      const name = element("strong", "");
      name.append(element("small", "", `${view.seats.indexOf(seat) + 1}번`), " ", element("span", "heavy-name", seat.name),
        ...mine ? [element("small", "", " (나)")] : seat.bot ? [" ", element("small", "heavy-bot", "봇")] : []);
      const penalty = element("span", "heavy-penalty", "벌점 ");
      penalty.append(element("b", "display-text", String(seat.penalty)));
      row.append(bet, " ", name, " ", penalty);
      if (ranked) {
        bet.append(element("span", "heavy-mark display-text", view.result.winners.includes(id) ? "1위" : `${index + 1}위`));
        if (view.result.pieces[id]) row.append(" ", element("span", "heavy-note", `피스 +${view.result.pieces[id]}`));
      } else if (id === view.firstId) {
        const first = element("span", "heavy-first");
        first.setAttribute("role", "img");
        first.setAttribute("aria-label", "선");
        first.append(sprite(FIRST));
        row.append(first);
      }
      if (seat.departed) {
        row.classList.add("is-gone");
        row.append(" ", element("span", "heavy-note", "나감"));
      } else if (!ranked) {
        bet.append(...betPieces(seat, mine));
        if (!bet.children.length) bet.classList.add("is-empty");
        if (view.phase === "select") row.append(" ", element("span", "heavy-hint", seat.locked ? "제출 완료" : "고르는 중"));
        else if (view.phase === "reveal") row.append(" ", element("span", "heavy-hint", shades[seat.chip]));
        else if (placing) {
          row.append(" ", element("span", "heavy-note", `${queue.indexOf(id) + 1}번째`));
          if (view.order.includes(id)) {
            const chip = bet.querySelector(".heavy-chip");
            chip.removeAttribute("aria-hidden");
            chip.setAttribute("role", "img");
            chip.setAttribute("aria-label", `${shades[seat.choice.tint]} 칩 · 무게 ${seat.choice.weight}`);
            if (seat.passed) bet.append(element("span", "heavy-pass", "패스"));
          } else {
            bet.classList.add("is-done");
            row.append(" ", element("span", "heavy-hint", "배치 완료"));
          }
        }
      }
      return row;
    }));
    if (!before) return;
    // The chips are laid on the cards when the reveal begins, and the cards turn over into rocks when placing begins.
    if (before.phase !== view.phase && view.phase === "reveal") {
      for (const [order, chip] of [...seats.querySelectorAll(".heavy-bet .heavy-chip")].entries()) drop(chip, { height: 16, delay: order * 70 });
    }
    if (turned) for (const [order, rock] of [...seats.querySelectorAll(".heavy-bet .heavy-rock")].entries()) {
      rock.style.animationDelay = `${order * 60}ms`;
      rock.classList.add("heavy-flip");
    }
    // A seat that has just locked puts its card down.
    for (const row of seats.children) {
      const was = before.seats.find(seat => seat.id === row.dataset.seat);
      if (view.phase === "select" && was && !was.locked && view.seats.find(seat => seat.id === row.dataset.seat)?.locked) drop(row.querySelector(".heavy-bet > *"), { height: 18 });
    }
    // The final ranking comes in from the top, one slot after another.
    if (ranked && before.phase !== "finished") for (const [order, row] of [...seats.children].entries()) play(row, [{ opacity: 0, translate: "0 -10px" }, { opacity: 1, translate: "0 0" }], { duration: 320, delay: order * 80, fill: "backwards" });
  }

  function showLog() {
    const latest = view.placed.at(-1)?.round;
    const round = view.placed.filter(event => event.round === latest);
    log.replaceChildren(...(round.length ? [element("li", "", `${latest}라운드 배치 기록`)] : []), ...round.map((event, index) => {
      const player = view.seats.find(seat => seat.id === event.id);
      return element("li", "", `${index + 1}. ${player.name} · ${event.tint === 3 ? "무지개 칩으로 " : ""}${shades[event.stack]}에 무게 ${event.weight}` +
        (event.penalty ? ` · 바위 ${event.penalty}개 수거, 벌점 +${event.penalty}` : ""));
    }));
  }

  function showTray(redealt) {
    tray.replaceChildren();
    lock = undefined;
    const mine = current();
    if (view.phase === "finished") {
      tray.append(element("h3", "", "경기 종료"), element("p", "", "벌점이 적은 순서예요. 1위는 피스 4개를 받고, 공동 1위면 똑같이 나눠요."));
      return;
    }
    if (!mine || mine.departed) {
      tray.append(element("p", "", "관전 중이에요."));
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
        const tile = rockPicture(button("heavy-rock", String(card), () => { weight = card; syncChoice(); }), card);
        tile.dataset.weight = card;
        tile.setAttribute("aria-label", `무게 ${card} 바위`);
        cards.append(tile);
      }
      for (const [color, count] of view.inventory.chips.entries()) {
        const chip = chipPicture(button("heavy-chip", `×${count}`, () => { tint = color; syncChoice(); }), color);
        chip.dataset.tint = color;
        chip.setAttribute("aria-label", `${shades[color]} 칩 ${count}개`);
        chip.disabled = count === 0;
        chips.append(chip);
      }
      lock = button("frame primary", "칩과 바위 뒤집어 놓기", () => send(lock, { action: "select", weight, tint }));
      tray.append(cards, chips, lock);
      syncChoice();
      // A fresh set is dealt into the hand one piece after another. The pieces grow in place, so a press meant for one
      // still lands on it while they come in.
      if (redealt) for (const [order, piece] of [...cards.children, ...chips.children].entries()) {
        play(piece, [{ scale: .5, opacity: 0 }, { scale: 1.1, opacity: 1, offset: .6 }, { scale: 1 }], { duration: 380, delay: 120 + order * 50, fill: "backwards" });
      }
    } else if (view.phase === "reveal") {
      tray.append(element("h3", "", "색 칩 공개"), element("p", "", "모두가 낸 색 칩을 먼저 보여 드려요. 곧 바위 카드를 뒤집고 놓는 순서를 정해요."));
    } else if (view.activeId === self && view.forced) {
      tray.append(element("p", "", "더 고를 것이 없어서 내 바위를 바로 받침대에 올려요."));
    } else if (view.activeId === self) {
      tray.append(element("h3", "", "받침대에 바위 올리기"),
        element("p", "", "바위를 판으로 끌거나 표시된 받침대를 누르세요. 합이 13 이상이면 앞서 쌓인 바위 수만큼 벌점이 붙어요."));
      const rock = rockPicture(button("heavy-rock heavy-lift", String(mine.choice.weight)), mine.choice.weight);
      rock.setAttribute("aria-label", `무게 ${mine.choice.weight} 바위 들기`);
      let hold;
      rock.addEventListener("pointerdown", event => {
        if (event.button !== 0 || sending) return;
        dragging = event.pointerId;
        hold = carry(rock, event);
        rock.setPointerCapture(event.pointerId);
      });
      rock.addEventListener("pointermove", event => { if (event.pointerId === dragging) hold.move(event); });
      rock.addEventListener("pointerup", event => {
        if (event.pointerId !== dragging) return;
        dragging = undefined;
        const rack = document.elementFromPoint(event.clientX, event.clientY)?.closest("[data-stack]");
        if (!rack || rack.disabled) return hold.release();
        // The rock waits where it was let go until the table shows it on the pile.
        place(rack).finally(() => { if (rock.isConnected) hold.release(); });
      });
      rock.addEventListener("pointercancel", () => {
        dragging = undefined;
        hold?.release();
      });
      const pass = button("frame secondary", "한 번 패스", () => send(pass, { action: "pass" }));
      pass.disabled = mine.passed || view.order.length <= 1;
      tray.append(rock, pass);
    } else tray.append(element("p", "", "놓인 바위는 다음 차례에도 쌓여 있어요."));
  }

  return {
    update(next, selfId) {
      const changed = view?.turn !== next.turn;
      const mineChanged = view?.seats.find(seat => seat.id === selfId)?.locked !== next.seats.find(seat => seat.id === selfId)?.locked;
      const before = view;
      view = next;
      self = selfId;
      const redealt = Boolean(before && before.round < SECOND_SET && next.round === SECOND_SET && next.phase === "select");
      if (redealt) banner({ title: "2세트", detail: "바위와 칩을 새로 받았어요 · 받침대는 그대로", sound: "reveal", hold: 1250 });
      let pile = [];
      if (changed) {
        // A new state ends any flight still in the air. The rocks drawn now are where a collapse throws them from.
        land();
        pile = [...racks.children].map(plate => [...plate.querySelectorAll(".heavy-block-stack .heavy-rock")].map(node => ({ node, box: node.getBoundingClientRect() })));
        weight = tint = dragging = undefined;
        showRacks();
        showLog();
      }
      if (changed || mineChanged) showTray(redealt);
      showSeats(before);
      if (changed) showPlacement(before, pile);
      const active = view.seats.find(seat => seat.id === view.activeId);
      turnLabel.textContent = view.phase === "finished" ? "벌점 정산" : `${view.round} / ${view.limit}라운드 · ${active ?
        active.id === self ? "내 차례" : active.name + " 차례" : view.phase === "reveal" ? "색 칩 공개" : "비공개 선택"}`;
    },
    destroy() {
      land();
      info.remove();
      target.replaceChildren();
    },
  };
}
