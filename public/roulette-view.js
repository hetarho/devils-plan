function createElement(tag, text, className) {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function seatBoard(view, selfId) {
  const grid = createElement("ol", "", "roulette-seats");
  grid.setAttribute("aria-label", "시계 방향 참가자 자리");
  const known = new Map();
  for (const event of view.log) {
    for (const { tile, penalty } of event.tiles ?? []) known.set(tile, penalty);
  }
  for (const seat of view.seats) {
    const item = createElement("li");
    const actor = seat.id === view.activeId;
    const result = view.result?.find(player => player.id === seat.id);
    if (actor) item.setAttribute("aria-current", "true");
    const name = seat.name + (seat.id === selfId ? " (나)" : seat.bot ? " (봇)" : "");
    item.append(createElement("strong", name));
    let status = "";
    if (result) status = result.survived ? " · 통과" : " · 벌점";
    else if (known.has(seat.tile)) status = known.get(seat.tile) ? " · 확인 기록 벌점" : " · 확인 기록 안전";
    const tile = createElement("span", seat.tile + "번 타일" + status, "subtle");
    item.append(tile);
    if (actor) item.append(createElement("small", "현재 차례"));
    grid.append(item);
  }
  return grid;
}

function tabletop(view, selfId, onPlay) {
  const table = createElement("div", "", "roulette-table");
  const ring = createElement("div", "", "roulette-ring");
  const hub = createElement("strong", "라운드 " + view.round, "roulette-hub");
  const active = view.activeId === selfId;
  const controls = createElement("div", "", "roulette-tools");
  const toolTray = createElement("div", "", "roulette-tool-tray");
  toolTray.setAttribute("role", "group");
  toolTray.setAttribute("aria-label", "사용할 도구");
  const tokens = createElement("div", "", "roulette-amount");
  tokens.setAttribute("role", "group");
  tokens.setAttribute("aria-label", "적립 크레딧");
  const hint = createElement("p", "", "roulette-hint");
  hint.setAttribute("role", "status");
  const apply = createElement("button", "도구 사용", "frame primary");
  apply.type = "button";

  let tool, tile;
  let amount = 1;
  const tiles = [];
  const toolButtons = new Map();
  const coinButtons = [];
  const known = new Map();
  for (const event of view.log) for (const { tile, penalty } of event.tiles ?? []) known.set(tile, penalty);

  for (let index = 0; index < view.tileCount; index += 1) {
    const position = view.positions[index];
    const seat = view.seats.find(entry => entry.position === index);
    const radial = index * 2 * Math.PI / view.tileCount - Math.PI / 2;
    const token = createElement("button", position, "roulette-token");
    token.type = "button";
    token.style.left = `calc(50% + ${Math.cos(radial) * 34}%)`;
    token.style.top = `calc(50% + ${Math.sin(radial) * 34}%)`;
    const observed = known.get(position);
    const result = view.result?.find(entry => entry.id === seat?.id);
    if (result || observed !== undefined) {
      token.classList.toggle("is-penalty", result ? !result.survived : observed);
      token.classList.toggle("is-safe", result ? result.survived : !observed);
    }
    const name = seat ? (seat.id === selfId ? "내 자리" : seat.name) : "빈자리";
    token.setAttribute("aria-label", `${position}번 신호 타일 · ${name}`);
    if (seat) token.append(createElement("span", name, "roulette-token-seat"));
    if (seat?.id === selfId) token.classList.add("is-mine");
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
    const control = createElement("button", item.label, "roulette-tool");
    control.type = "button";
    control.disabled = (item.cost ?? 1) > view.credits;
    control.append(createElement("small", (item.cost ?? "1~3") + " 크레딧"));
    control.addEventListener("click", () => {
      tool = id;
      tile = undefined;
      update();
    });
    toolTray.append(control);
    toolButtons.set(id, control);
  }
  for (let count = 1; count <= Math.min(view.credits, 3); count += 1) {
    const coin = createElement("button", String(count), "roulette-coin");
    coin.type = "button";
    coin.setAttribute("aria-label", `크레딧 ${count}개 적립`);
    coin.addEventListener("click", () => { amount = count; update(); });
    coinButtons.push(coin);
    tokens.append(coin);
  }
  apply.addEventListener("click", () => onPlay(apply, { tool, tile, amount }));

  function update() {
    for (const [id, control] of toolButtons) control.setAttribute("aria-pressed", String(id === tool));
    for (const [index, coin] of coinButtons.entries()) coin.setAttribute("aria-pressed", String(amount === index + 1));
    const action = view.tools[tool];
    const next = tile === undefined ? undefined : (tile + 1) % view.tileCount;
    for (const { token, position } of tiles) {
      token.disabled = !active || !action?.pair;
      token.classList.toggle("is-preview", Boolean(action?.pair && (position - 1 === tile || position - 1 === next)));
    }
    tokens.hidden = tool !== "swap";
    apply.disabled = !action || (action.pair && tile === undefined);
    hint.textContent = !action ? "사용할 도구를 고르세요." : action.pair ?
      tile === undefined ? "판에서 이어진 두 타일의 시작점을 고르세요." : `${tile + 1}번과 ${next + 1}번 타일` :
      `신호판을 시계 방향으로 ${action.steps}칸 돌려요.`;
  }

  if (active) {
    controls.append(toolTray, tokens, hint, apply);
    table.append(controls);
  }
  update();
  return table;
}

function eventText(event) {
  const details = [];
  if (event.amount) details.push(event.amount + " 크레딧");
  if (event.tool === "swap") details.push(event.swapped ? "교환 완료" : "적립 완료");
  if (event.tiles) {
    details.push(event.tiles.map(({ tile, penalty }) => tile + "번 " + (penalty ? "벌점" : "안전")).join(", "));
  }
  if (event.timedOut) details.push("시간 종료");
  return event.label + (details.length ? " · " + details.join(" · ") : "");
}

export function renderRoulette(board, view, selfId, onPlay) {
  const rules = createElement("details", "", "roulette-rules");
  rules.open = board.querySelector(".roulette-rules")?.open ?? false;
  rules.append(
    createElement("summary", "진행 규칙"),
    createElement("p", `내 자리에 숨은 벌점 타일이 오지 않도록 도구를 쓰세요. 한 바퀴가 끝날 때마다 다음 자리부터 시작해요. 비공개 교환은 우리가 적립한 크레딧이 6에 도달하면 선택한 타일 두 개를 바꿉니다. ${view.exhaustionLimit}명이 크레딧을 다 쓰면 결과를 공개합니다.`),
  );

  const content = [
    createElement("p", "내 크레딧 " + view.credits + "개", "roulette-credits"),
    tabletop(view, selfId, onPlay),
    seatBoard(view, selfId),
  ];
  const heading = createElement("h3", "행동 기록");
  const history = createElement("ol", "", "roulette-history");
  for (const event of [...view.log].reverse()) {
    const item = createElement("li");
    item.append(createElement("strong", event.name), createElement("span", eventText(event)));
    history.append(item);
  }
  if (!history.children.length) history.append(createElement("li", "첫 행동을 기다리는 중이에요."));
  content.push(rules, heading, history);
  board.replaceChildren(...content);
}
