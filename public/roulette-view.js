import { createInfo } from "./play-info.js";
import { atlasSprite, sound } from "./effects.js";
import { play } from "./motion.js";

// The roulette atlas is a 4x4 sheet of 512 px cells. The tiles and the hub are cut from it in style.css by the same
// frame numbers (tile-back 0, tile-safe 1, tile-penalty 2, dial-hub 3); the view places the rest.
const ATLAS = "/assets/matches/roulette-atlas.webp";
const TOOL_FRAME = Object.freeze({ public: 4, private: 5, rotate1: 6, rotate2: 7, swap: 8 });
const PENALTY_FRAME = 2;
const COIN_FRAME = 9;
const STACK_FRAME = 10;

// What each board showed last, so the next drawing can turn the ring and open tiles from there.
const drawn = new WeakMap();
const openingStep = 420;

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

// The hub holds the two numbers every spend is weighed against: how many penalty tiles hide in the ring, and how many
// players running out of credits ends the game. The round is in the status line.
function hubFacts(view) {
  const hub = createElement("div", "", "roulette-hub");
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

function tabletop(view, selfId, onPlay, known) {
  const table = createElement("div", "", "roulette-table");
  const ring = createElement("div", "", "roulette-ring");
  const hub = hubFacts(view);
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

  for (let index = 0; index < view.tileCount; index += 1) {
    const position = view.positions[index];
    const seat = view.seats.find(entry => entry.position === index);
    const radial = index * 2 * Math.PI / view.tileCount - Math.PI / 2;
    const token = createElement("button", position, "roulette-token");
    token.type = "button";
    token.dataset.tile = position;
    token.style.setProperty("--order", position - 1);
    token.style.left = `calc(50% + ${Math.cos(radial) * 34}%)`;
    token.style.top = `calc(50% + ${Math.sin(radial) * 34}%)`;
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
    token.setAttribute("aria-label", `${position}번 신호 타일 · ${name}${position === 1 ? " · 공개 시작" : ""}`);
    if (seat) token.append(createElement("span", name, "roulette-token-seat"));
    if (seat?.id === selfId) token.classList.add("is-mine");
    if (position === 1) token.classList.add("is-start");
    token.addEventListener("click", () => {
      tile = position - 1;
      update();
    });
    ring.append(token);
    tiles.push({ token, position });
  }
  ring.append(hub);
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
  controls.append(toolTray, act, foot);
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

  const content = [tabletop(view, selfId, onPlay, known)];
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
  const before = drawn.get(board);
  board.replaceChildren(...content);
  info.replaceChildren(...notes);
  drawn.set(board, { positions: view.positions, known, opened: Boolean(view.opened), turns: view.log.length, seats: view.seats.map(seat => seat.id).join() });
  // A drawing of another game, or of this one from further back, is nothing to move on from.
  if (!before || before.seats !== view.seats.map(seat => seat.id).join() || before.turns > view.log.length) return;
  const ring = board.querySelector(".roulette-ring");
  const count = view.tileCount;
  const turned = Array.from({ length: count - 1 }, (_, index) => index + 1)
    .find(steps => view.positions.every((tile, index) => before.positions[(index - steps + count) % count] === tile));
  if (turned && before.positions.length === count) {
    // Each tile rides round the ring to its new place. The name under it belongs to the seat and stays put.
    const reach = ring.clientWidth * .34;
    for (const [index, token] of [...ring.querySelectorAll(".roulette-token")].entries()) {
      const end = index * 2 * Math.PI / count - Math.PI / 2;
      const arc = Array.from({ length: 13 }, (_, step) => {
        const angle = end - (1 - step / 12) * turned * 2 * Math.PI / count;
        return { x: reach * (Math.cos(angle) - Math.cos(end)), y: reach * (Math.sin(angle) - Math.sin(end)) };
      });
      const timing = { duration: 380 + turned * 190, easing: "ease-in-out" };
      play(token, arc.map(({ x, y }) => ({ translate: `calc(-50% + ${x}px) calc(-50% + ${y}px)` })), timing);
      play(token.querySelector(".roulette-token-seat"), arc.map(({ x, y }) => ({ translate: `calc(-50% - ${x}px) ${4 - y}px` })), timing);
    }
    sound("turn");
  }
  if (view.opened && !before.opened) {
    // The ending opens one tile at a time from tile 1. Tiles this viewer had already checked only light up.
    board.classList.add("roulette-opening");
    info.classList.add("roulette-opening");
    for (const token of ring.querySelectorAll(".roulette-token")) token.classList.toggle("was-known", before.known.has(Number(token.dataset.tile)));
    for (const { tile, penalty } of view.opened) setTimeout(() => sound(penalty ? "bad" : "flip"), (tile - 1) * openingStep + 500);
    setTimeout(() => { board.classList.remove("roulette-opening"); info.classList.remove("roulette-opening"); }, count * openingStep + 1200);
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
