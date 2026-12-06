import { createInfo } from "./play-info.js";
import { FX, atlasSprite, burst, fxSprite, sound } from "./effects.js";
import { play } from "./motion.js";

// The roulette atlas is a 4x4 sheet of 512 px cells. The tiles and the hub are cut from it in style.css by the same
// frame numbers (tile-back 0, tile-safe 1, tile-penalty 2, dial-hub 3); the view places the rest.
const ATLAS = "/assets/matches/roulette-atlas.webp";
const TOOL_FRAME = Object.freeze({ public: 4, private: 5, rotate1: 6, rotate2: 7, swap: 8 });
const PENALTY_FRAME = 2;
const COIN_FRAME = 9;
const STACK_FRAME = 10;
const PLATE_FRAME = 14;
const SEALED_FRAME = 15;
// The nameplate is a wide plaque in a square cell: this is its box inside the cell, so it can be cut out and stretched.
const PLATE_BOX = Object.freeze({ left: 33, top: 179, width: 446, height: 164 });
const CELL = 512;
const SHEET = CELL * 4;
// Tiles sit on a circle at this share of the ring's width from its centre, as percentages of the ring.
const TILE_RADIUS = 34;

// What each board showed last, so the next drawing can turn the ring and open tiles from there.
const drawn = new WeakMap();
// The ending opens a tile every step, from a short start; a tile shows its face this long after it starts to turn.
// style.css paces the same animation with --open-step and --open-start.
const openingStep = 160;
const openingStart = 200;
const faceShows = 230;

function createElement(tag, text, className) {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  if (className) element.className = className;
  return element;
}

// What this viewer has seen: public checks, their own private checks, and the tiles they exchanged themselves.
// Another player's hidden exchange can make a record stale.
function records(view) {
  const known = new Map();
  for (const event of view.log) {
    for (const { tile, penalty } of event.tiles ?? []) known.set(tile, penalty);
    if (!event.pair) continue;
    const [first, second] = event.pair;
    const moved = [[first, known.get(second)], [second, known.get(first)]];
    for (const [tile, penalty] of moved) {
      if (penalty === undefined) known.delete(tile);
      else known.set(tile, penalty);
    }
  }
  return known;
}

function seatBoard(view, selfId, known) {
  const grid = createElement("ol", "", "roulette-seats");
  grid.setAttribute("aria-label", "시계 방향 참가자 자리");
  for (const seat of view.seats) {
    const item = createElement("li");
    const actor = seat.id === view.activeId;
    const result = view.result?.find(player => player.id === seat.id);
    if (actor) item.setAttribute("aria-current", "true");
    const name = seat.name + (seat.id === selfId ? " (나)" : seat.bot ? " (봇)" : "");
    item.append(createElement("strong", `${seat.position + 1}번 자리 · ${name}`));
    let status = "";
    if (result) status = result.survived ? " · 통과" : " · 벌점";
    else if (known.has(seat.tile)) status = known.get(seat.tile) ? " · 확인 기록 벌점" : " · 확인 기록 안전";
    const tile = createElement("span", seat.tile + "번 타일", "subtle");
    const verdict = createElement("span", status, "roulette-verdict");
    verdict.style.setProperty("--order", seat.tile - 1);
    tile.append(verdict);
    item.append(tile);
    if (actor) item.append(createElement("small", "현재 차례"));
    grid.append(item);
  }
  return grid;
}

// A place on the ring, counted clockwise from the top, as a point in percent of the ring.
function spot(index, count) {
  const radial = index * 2 * Math.PI / count - Math.PI / 2;
  const side = Math.cos(radial) > .2 ? "east" : Math.cos(radial) < -.2 ? "west" : "";
  return { x: 50 + Math.cos(radial) * TILE_RADIUS, y: 50 + Math.sin(radial) * TILE_RADIUS, upper: Math.sin(radial) < -.2, side };
}

// The plaque picture, cut out of its cell and stretched to the plate it backs.
function plateArt(node) {
  const column = PLATE_FRAME % 4, row = Math.floor(PLATE_FRAME / 4);
  node.style.backgroundImage = `url("${ATLAS}")`;
  node.style.backgroundSize = `${SHEET / PLATE_BOX.width * 100}% ${SHEET / PLATE_BOX.height * 100}%`;
  node.style.backgroundPosition = `${(column * CELL + PLATE_BOX.left) / (SHEET - PLATE_BOX.width) * 100}% ` +
    `${(row * CELL + PLATE_BOX.top) / (SHEET - PLATE_BOX.height) * 100}%`;
}

// The seat leading a round moves one place clockwise each round (games/roulette.mjs), and the rest follow in seat order.
function actingOrder(view, seat) {
  const count = view.seats.length;
  return (seat.position - (view.round - 1) % count + count) % count + 1;
}

// What the latest action looks like at its seat: the tool's picture and name, or for a rival's hidden action only
// a sealed card, so nothing tells a check from an exchange or a pass.
function actionChip(entry, fresh) {
  const frame = entry.tool === "pass" ? STACK_FRAME : TOOL_FRAME[entry.tool] ?? SEALED_FRAME;
  const chip = createElement("span", "", "roulette-chip");
  if (entry.tool === "pass") chip.classList.add("is-pass");
  chip.append(atlasSprite(ATLAS, frame, "roulette-chip-art"), createElement("span", entry.label, "roulette-chip-label"));
  if (fresh) {
    chip.classList.add("is-fresh");
    setTimeout(() => chip.classList.replace("is-fresh", "was-fresh"), 2200);
  }
  return chip;
}

// Each seat on the ring: its nameplate with its place in this round's order, the halo of the acting seat, the chip of
// the latest action and, at the end, the stamp of its result. It belongs to the seat and stays put when the tiles turn.
function seatMark(view, seat, selfId, place, latest, fresh) {
  const mark = createElement("div", "", "roulette-seat");
  mark.setAttribute("aria-hidden", "true");
  mark.style.left = `${place.x}%`;
  mark.style.top = `${place.y}%`;
  mark.style.setProperty("--order", seat.tile - 1);
  mark.classList.toggle("is-above", place.upper);
  if (place.side) mark.classList.add("is-" + place.side);
  const plate = createElement("span", "", "roulette-plate");
  plateArt(plate);
  if (!view.result) plate.append(createElement("b", String(actingOrder(view, seat)), "roulette-order"));
  plate.append(createElement("span", seat.id === selfId ? "내 자리" : seat.name, "roulette-plate-name"));
  if (latest?.actor === seat.id) plate.append(actionChip(latest, fresh));
  mark.append(plate);
  if (seat.id === view.activeId) {
    mark.classList.add("is-acting");
    mark.prepend(createElement("i", "", "roulette-halo"));
  }
  const result = view.result?.find(player => player.id === seat.id);
  if (result) mark.prepend(fxSprite(result.survived ? FX.laurel : FX.prison, "roulette-stamp " + (result.survived ? "is-pass" : "is-caught")));
  return mark;
}

// While a rotation is chosen, an arrow runs from each tile to the place it will land. Arrows that would overlap run on
// separate lanes inside and outside the tiles; the one landing on my seat is drawn brighter.
function drawArrows(layer, count, steps, mine) {
  const ns = "http://www.w3.org/2000/svg";
  layer.replaceChildren();
  if (!steps || steps % count === 0) return;
  const defs = document.createElementNS(ns, "defs");
  const marker = document.createElementNS(ns, "marker");
  Object.entries({ id: "roulette-arrow-head", viewBox: "0 0 10 10", refX: "6", refY: "5", markerWidth: "3.2", markerHeight: "3.2", orient: "auto" })
    .forEach(([key, value]) => marker.setAttribute(key, value));
  const head = document.createElementNS(ns, "path");
  head.setAttribute("d", "M0 0 L10 5 L0 10 z");
  marker.append(head);
  defs.append(marker);
  layer.append(defs);
  const step = 360 / count;
  const lanes = steps === 1 ? [TILE_RADIUS] : [24, 44, TILE_RADIUS];
  const taken = lanes.map(() => []);
  const clash = ([a, b], [c, d]) => [-360, 0, 360].some(shift => a < d + shift - .01 && c + shift < b - .01);
  for (let index = 0; index < count; index += 1) {
    const span = [index * step, (index + steps) * step];
    const lane = taken.findIndex(arcs => arcs.every(arc => !clash(arc, span)));
    taken[lane].push(span);
    const radius = lanes[lane];
    // On the tiles' own circle the arc starts and ends at the tile edges; on the side lanes beside the tiles.
    const trim = radius === TILE_RADIUS ? 17 : 5;
    const from = span[0] + trim, to = span[1] - trim - (radius === TILE_RADIUS ? 0 : 3);
    const point = angle => {
      const radial = (angle - 90) * Math.PI / 180;
      return `${(50 + Math.cos(radial) * radius).toFixed(2)} ${(50 + Math.sin(radial) * radius).toFixed(2)}`;
    };
    const arc = document.createElementNS(ns, "path");
    arc.setAttribute("d", `M ${point(from)} A ${radius} ${radius} 0 ${to - from > 180 ? 1 : 0} 1 ${point(to)}`);
    arc.setAttribute("marker-end", "url(#roulette-arrow-head)");
    if ((index + steps) % count === mine) arc.classList.add("is-mine");
    layer.append(arc);
    if (radius !== TILE_RADIUS) {
      // Beside the tiles an arrow starts at a dot by the tile it carries.
      const [x, y] = point(from).split(" ");
      const dot = document.createElementNS(ns, "circle");
      Object.entries({ cx: x, cy: y, r: "1.3", class: "roulette-arrow-start" }).forEach(([key, value]) => dot.setAttribute(key, value));
      layer.append(dot);
    }
  }
}

// The hub holds the two numbers every spend is weighed against: how many penalty tiles hide in the ring, and how many
// players running out of credits ends the game. The round is in the status line.
function hubFacts(view, selfId) {
  const hub = createElement("div", "", "roulette-hub");
  if (view.result) {
    // At the end the hub tells me my own result, the moment my tile is opened.
    const mine = view.result.find(player => player.id === selfId);
    const seat = view.seats.find(entry => entry.id === selfId);
    hub.classList.add("is-result");
    if (seat) hub.style.setProperty("--order", seat.tile - 1);
    hub.append(createElement("span", mine ? "내 결과" : "결과", "roulette-hub-end"),
      createElement("b", mine ? (mine.survived ? "통과" : "벌점") : "공개", "roulette-hub-result"));
    return hub;
  }
  const count = createElement("span", "", "roulette-hub-count");
  for (let index = 0; index < view.penaltyCount; index += 1) count.append(atlasSprite(ATLAS, PENALTY_FRAME, "roulette-hub-tile"));
  count.append(createElement("span", "벌점 타일", "roulette-hub-word"), createElement("b", String(view.penaltyCount)));
  hub.append(count, createElement("span", `${view.exhaustionLimit}명\u00a0소진\u00a0시 공개`, "roulette-hub-end"));
  return hub;
}

// My purse stands over the tools it pays for. Only my own credits are shown: a rival's are private.
function purse(view, seated) {
  const credits = createElement("p", "", "roulette-credits");
  if (!seated) {
    credits.textContent = "관전 중이에요.";
    return credits;
  }
  credits.append(atlasSprite(ATLAS, STACK_FRAME, "roulette-credits-art"), createElement("span", "내 크레딧", "roulette-credits-word"),
    createElement("b", String(view.credits)), "개");
  return credits;
}

// A cost is drawn as that many coins with the number beside them; a tool I cannot pay for says so.
function costMark(item, credits) {
  const cost = createElement("span", "", "roulette-cost");
  const coins = createElement("span", "", "roulette-cost-coins");
  for (let index = 0; index < (item.cost ?? item.min); index += 1) coins.append(atlasSprite(ATLAS, COIN_FRAME, "roulette-cost-coin"));
  cost.append(coins, createElement("b", String(item.cost ?? `${item.min}~${item.max}`)));
  if ((item.cost ?? item.min) > credits) cost.append(createElement("em", "부족"));
  return cost;
}

function tabletop(view, selfId, onPlay, known, fresh) {
  const table = createElement("div", "", "roulette-table");
  const ring = createElement("div", "", "roulette-ring");
  const hub = hubFacts(view, selfId);
  const arrows = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  arrows.setAttribute("class", "roulette-arrows");
  arrows.setAttribute("viewBox", "0 0 100 100");
  arrows.setAttribute("aria-hidden", "true");
  ring.append(arrows);
  const latest = view.log.at(-1);
  const mySeat = view.seats.find(seat => seat.id === selfId);
  const active = view.activeId === selfId;
  const seated = view.seats.some(seat => seat.id === selfId);
  // The tool area is always there, so the ring keeps its place when the turn changes hands.
  const controls = createElement("div", "", "roulette-tools");
  const toolTray = createElement("div", "", "roulette-tool-tray");
  toolTray.setAttribute("role", "group");
  toolTray.setAttribute("aria-label", "사용할 도구");
  const tokens = createElement("div", "", "roulette-amount");
  tokens.setAttribute("role", "group");
  tokens.setAttribute("aria-label", "적립 크레딧");
  const act = createElement("div", "", "roulette-act");
  const foot = createElement("div", "", "roulette-foot");
  const hint = createElement("p", "", "roulette-hint");
  hint.setAttribute("role", "status");
  const apply = createElement("button", view.choosing ? "두 타일 맞바꾸기" : "도구 사용", "frame primary");
  apply.type = "button";
  // The button keeps its name; what it leaves in my purse is said on it and read as its description.
  const left = createElement("small", "", "roulette-left");
  left.id = "roulette-left";
  if (!view.choosing) {
    apply.setAttribute("aria-label", apply.textContent);
    apply.setAttribute("aria-describedby", left.id);
    apply.append(left);
  }

  let tool = view.choosing ? "swap" : undefined;
  let tile;
  let amount = 1;
  const tiles = [];
  const toolButtons = new Map();
  const coinButtons = [];
  const seatMarks = [];

  for (let index = 0; index < view.tileCount; index += 1) {
    const position = view.positions[index];
    const seat = view.seats.find(entry => entry.position === index);
    const place = spot(index, view.tileCount);
    const token = createElement("button", position, "roulette-token");
    token.type = "button";
    token.dataset.tile = position;
    token.style.setProperty("--order", position - 1);
    token.style.left = `${place.x}%`;
    token.style.top = `${place.y}%`;
    const observed = known.get(position);
    const opened = view.opened?.find(entry => entry.tile === position);
    if (opened || observed !== undefined) {
      const penalty = opened ? opened.penalty : observed;
      token.classList.toggle("is-penalty", penalty);
      token.classList.toggle("is-safe", !penalty);
      // The picture shows the face by colour; the mark tells safe from penalty by shape too. It appears with the face.
      const mark = createElement("span", penalty ? "✕" : "✓", "roulette-token-mark");
      mark.setAttribute("aria-hidden", "true");
      token.append(mark);
    }
    const name = seat ? (seat.id === selfId ? "내 자리" : seat.name) : "빈자리";
    const acting = seat && seat.id === view.activeId ? " · 현재 차례" : "";
    token.setAttribute("aria-label", `${position}번 신호 타일 · ${name}${acting}${position === 1 ? " · 공개 시작" : ""}`);
    if (seat) seatMarks.push(seatMark(view, seat, selfId, place, latest, fresh));
    if (seat?.id === selfId) token.classList.add("is-mine");
    if (position === 1) token.classList.add("is-start");
    token.addEventListener("click", () => {
      tile = position - 1;
      update();
    });
    ring.append(token);
    tiles.push({ token, position });
  }
  ring.append(hub, ...seatMarks);
  table.append(ring);

  for (const [id, item] of Object.entries(view.tools)) {
    const control = createElement("button", "", "roulette-tool");
    control.type = "button";
    control.disabled = (item.cost ?? item.min) > view.credits;
    control.setAttribute("aria-label", `${item.label} ${item.cost ?? `${item.min}~${item.max}`} 크레딧${control.disabled ? " · 크레딧 부족" : ""}`);
    control.append(atlasSprite(ATLAS, TOOL_FRAME[id], "roulette-tool-icon"), createElement("span", item.label, "roulette-tool-name"),
      costMark(item, view.credits));
    control.addEventListener("click", () => {
      tool = id;
      tile = undefined;
      update();
    });
    toolTray.append(control);
    toolButtons.set(id, control);
  }
  for (let count = 1; count <= Math.min(view.credits ?? 0, view.tools.swap.max); count += 1) {
    const coin = createElement("button", String(count), "roulette-coin");
    coin.type = "button";
    coin.setAttribute("aria-label", `크레딧 ${count}개 적립`);
    coin.prepend(atlasSprite(ATLAS, COIN_FRAME, "roulette-coin-art"));
    coin.addEventListener("click", () => { amount = count; update(); });
    coinButtons.push(coin);
    tokens.append(coin);
  }
  apply.addEventListener("click", () => onPlay(apply, view.choosing ? { tool, tile } : tool === "swap" ? { tool, amount } : { tool, tile }));

  function update() {
    for (const [id, control] of toolButtons) control.setAttribute("aria-pressed", String(id === tool));
    for (const [index, coin] of coinButtons.entries()) coin.setAttribute("aria-pressed", String(amount === index + 1));
    const action = view.tools[tool];
    const picking = Boolean(action) && (action.pair || view.choosing);
    const next = tile === undefined ? undefined : (tile + 1) % view.tileCount;
    for (const { token, position } of tiles) {
      token.disabled = !active || !picking;
      token.classList.toggle("is-preview", picking && (position - 1 === tile || position - 1 === next));
    }
    tokens.hidden = tool !== "swap" || view.choosing;
    drawArrows(arrows, view.tileCount, active && !view.choosing ? action?.steps : undefined, mySeat?.position);
    apply.disabled = !action || (picking && tile === undefined);
    const spend = !action ? undefined : action.cost ?? amount;
    left.textContent = spend === undefined ? "도구를 고르세요" : `남는 크레딧 ${view.credits - spend}`;
    const chosen = tile === undefined ? "판에서 이어진 두 타일의 시작점을 고르세요." : `${tile + 1}번과 ${next + 1}번 타일`;
    hint.textContent = view.choosing ? `교환권을 얻었어요. ${chosen}` :
      !action ? "사용할 도구를 고르세요." : action.pair ? chosen : action.steps ?
        `신호판을 시계 방향으로 ${action.steps}칸 돌려요.` :
        "합이 6에 닿으면 내가 두 타일을 맞바꿔요.";
  }

  // Off my turn, and while I name the two tiles of an exchange, the tools stay in their place but out of reach,
  // and the line under them says whose move the table is waiting for. My purse sits beside the move it pays for.
  if (!active || view.choosing) toolTray.inert = true;
  foot.append(purse(view, seated));
  if (active) {
    if (!view.choosing) act.append(tokens);
    act.append(hint);
    foot.append(apply);
  } else {
    const actor = view.seats.find(seat => seat.id === view.activeId);
    const waiting = createElement("p", "", "roulette-waiting");
    waiting.setAttribute("role", "status");
    if (view.result) waiting.append(createElement("b", "타일 공개"), createElement("span", "게임이 끝났어요"));
    else waiting.append(createElement("b", actor ? actor.name : "다음 차례"), createElement("span", "차례 · 대기"));
    act.append(waiting);
  }
  // When the game is over there is nothing left to choose: the tools give their room to the outcome.
  controls.append(...view.result ? [] : [toolTray], act, foot);
  table.append(controls);
  update();
  return table;
}

function eventText(event) {
  const details = [];
  if (event.amount) details.push(event.amount + " 크레딧");
  if (event.tool === "swap") {
    details.push(event.swapped ? `${event.pair[0]}번과 ${event.pair[1]}번 교환 완료` : event.forfeited ?
      "교환권을 쓰지 못했어요" : "적립 완료 · 아직 교환할 수 없어요");
  }
  if (event.tiles) {
    details.push(event.tiles.map(({ tile, penalty }) => tile + "번 " + (penalty ? "벌점" : "안전")).join(", "));
  }
  if (event.timedOut) details.push("시간 종료");
  return event.label + (details.length ? " · " + details.join(" · ") : "");
}

function openedList(view, selfId) {
  const list = createElement("ol", "", "roulette-history roulette-opened");
  list.setAttribute("aria-label", "타일 공개 순서");
  for (const { tile, id, penalty } of view.opened) {
    const seat = view.seats.find(entry => entry.id === id);
    const item = createElement("li");
    item.style.setProperty("--order", tile - 1);
    item.append(createElement("strong", `${tile}번 타일 · ${seat ? seat.name + (id === selfId ? " (나)" : "") : "빈자리"}`),
      createElement("span", penalty ? "벌점 타일" : "안전"));
    list.append(item);
  }
  return list;
}

export function renderRoulette(board, view, selfId, onPlay) {
  const known = records(view);
  const rules = createElement("details", "", "roulette-rules");
  // The seats, the record and the rules are things to consult: they go to the side panel, and the ring keeps the table.
  const info = document.querySelector("#table-info > .roulette-info") ?? createInfo(board);
  info.classList.add("roulette-info");
  rules.open = info.querySelector(".roulette-rules")?.open ?? false;
  rules.append(
    createElement("summary", "진행 규칙"),
    createElement("p", `타일 ${view.tileCount}개 가운데 ${view.penaltyCount}개가 숨은 벌점 타일이에요. 내 차례에는 도구 하나를 꼭 써야 하고, 크레딧이 없으면 자동으로 넘어가요. 1번 자리부터 시작해 한 바퀴가 끝날 때마다 시작 자리가 시계 방향으로 한 칸 옮겨 가요.`),
    createElement("p", `교환은 한 번에 1~3 크레딧을 몰래 적립해요. 모두가 적립한 합이 6에 닿는 순간 그 크레딧을 낸 사람이 이어진 두 타일의 내용을 맞바꾸고, 6을 넘긴 크레딧은 사라져요. 남의 비공개 확인과 교환 적립은 구분되지 않아요.`),
    createElement("p", `${view.exhaustionLimit}명이 크레딧을 다 쓰면 바로 끝나요. 1번 타일 자리부터 시계 방향으로 타일을 열고, 벌점 타일이 놓인 자리가 탈락이에요.${view.seats.length === 1 ? " 혼자 연습할 때는 여섯 칸 신호판에서 빈자리로 벌점 타일을 보내면 돼요." : ""}`),
  );

  const before = drawn.get(board);
  const seatIds = view.seats.map(seat => seat.id).join();
  // A drawing of another game, or of this one from further back, is nothing to move on from.
  const continues = Boolean(before) && before.seats === seatIds && before.turns <= view.log.length;
  // A new action pops its chip at the actor's seat; at the end the outcome has the ring to itself.
  const content = [tabletop(view, selfId, onPlay, known, continues && !view.result && view.log.length > before.turns)];
  const notes = [seatBoard(view, selfId, known)];
  if (view.opened) notes.push(createElement("h3", "타일 공개"), openedList(view, selfId));
  const heading = createElement("h3", "행동 기록");
  const history = createElement("ol", "", "roulette-history");
  for (const event of [...view.log].reverse()) {
    const item = createElement("li");
    item.append(createElement("strong", event.name), createElement("span", eventText(event)));
    history.append(item);
  }
  if (!history.children.length) history.append(createElement("li", "첫 행동을 기다리는 중이에요."));
  notes.push(rules, heading, history);
  board.replaceChildren(...content);
  info.replaceChildren(...notes);
  drawn.set(board, { positions: view.positions, known, opened: Boolean(view.opened), turns: view.log.length, seats: seatIds });
  if (!continues) return;
  const ring = board.querySelector(".roulette-ring");
  const count = view.tileCount;
  const turned = Array.from({ length: count - 1 }, (_, index) => index + 1)
    .find(steps => view.positions.every((tile, index) => before.positions[(index - steps + count) % count] === tile));
  if (turned && before.positions.length === count) {
    // Each tile rides round the ring to its new place. The nameplates belong to the seats and stay put.
    const reach = ring.clientWidth * .34;
    for (const [index, token] of [...ring.querySelectorAll(".roulette-token")].entries()) {
      const end = index * 2 * Math.PI / count - Math.PI / 2;
      const arc = Array.from({ length: 13 }, (_, step) => {
        const angle = end - (1 - step / 12) * turned * 2 * Math.PI / count;
        return { x: reach * (Math.cos(angle) - Math.cos(end)), y: reach * (Math.sin(angle) - Math.sin(end)) };
      });
      const timing = { duration: 380 + turned * 190, easing: "ease-in-out" };
      play(token, arc.map(({ x, y }) => ({ translate: `calc(-50% + ${x}px) calc(-50% + ${y}px)` })), timing);
    }
    sound("turn");
  }
  if (view.opened && !before.opened) {
    // The ending opens one tile at a time from tile 1. Tiles this viewer had already checked only light up.
    board.classList.add("roulette-opening");
    info.classList.add("roulette-opening");
    for (const token of ring.querySelectorAll(".roulette-token")) token.classList.toggle("was-known", before.known.has(Number(token.dataset.tile)));
    for (const { tile, penalty } of view.opened) setTimeout(() => sound(penalty ? "bad" : "flip"), (tile - 1) * openingStep + openingStart + faceShows);
    // My own seat bursts as its stamp lands.
    const mine = view.seats.find(seat => seat.id === selfId);
    const result = view.result?.find(player => player.id === selfId);
    const myToken = mine && ring.querySelector(`.roulette-token[data-tile="${mine.tile}"]`);
    if (myToken && result) setTimeout(() => burst(myToken, result.survived ? "sparkle" : "shatter"), (mine.tile - 1) * openingStep + openingStart + faceShows);
    setTimeout(() => { board.classList.remove("roulette-opening"); info.classList.remove("roulette-opening"); }, count * openingStep + openingStart + 1000);
    return;
  }
  board.classList.remove("roulette-opening");
  info.classList.remove("roulette-opening");
  for (const token of ring.querySelectorAll(".roulette-token")) {
    const tile = Number(token.dataset.tile);
    if (!known.has(tile) || before.known.get(tile) === known.get(tile)) continue;
    token.classList.add("roulette-flip");
    sound("flip");
  }
}
