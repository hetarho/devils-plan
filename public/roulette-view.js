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

function actions(view, onPlay) {
  const form = createElement("form", "", "roulette-tools form");
  const tool = createElement("select");
  const pair = createElement("select");
  const amount = createElement("select");
  const toolLabel = createElement("label", "도구");
  const pairLabel = createElement("label", "인접 타일");
  const amountLabel = createElement("label", "적립할 크레딧");
  for (const [id, action] of Object.entries(view.tools)) {
    const option = new Option(action.label + " · " + (action.cost ?? "1~3") + " 크레딧", id);
    option.disabled = (action.cost ?? 1) > view.credits;
    tool.add(option);
  }
  for (let tile = 0; tile < view.seats.length; tile += 1) {
    const second = (tile + 1) % view.seats.length;
    pair.add(new Option((tile + 1) + "번 + " + (second + 1) + "번", tile));
  }
  for (let credits = 1; credits <= Math.min(3, view.credits); credits += 1) amount.add(new Option(String(credits), credits));
  toolLabel.append(tool);
  pairLabel.append(pair);
  amountLabel.append(amount);
  const submit = createElement("button", "도구 사용", "frame primary");
  submit.type = "submit";
  function update() {
    pairLabel.hidden = !view.tools[tool.value].pair;
    amountLabel.hidden = tool.value !== "swap";
  }
  tool.addEventListener("change", update);
  form.addEventListener("submit", event => {
    event.preventDefault();
    onPlay(event.submitter, { tool: tool.value, tile: Number(pair.value), amount: Number(amount.value) });
  });
  update();
  form.append(toolLabel, pairLabel, amountLabel, submit);
  return form;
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
    createElement("p", "내 자리에 숨은 벌점 타일이 오지 않도록 도구를 쓰세요. 한 바퀴가 끝날 때마다 다음 자리부터 시작해요. 비공개 교환은 우리 모두가 적립한 크레딧이 6에 도달하면 선택한 타일 두 개를 바꿉니다. 세 명이 크레딧을 다 쓰면 결과를 공개합니다."),
  );

  const content = [
    seatBoard(view, selfId),
    createElement("p", "내 크레딧 " + view.credits + "개", "roulette-credits"),
  ];
  if (view.activeId === selfId) content.push(actions(view, onPlay));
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
