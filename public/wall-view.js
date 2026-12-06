import { burst, sound } from "./effects.js";
import { arrive, carry, drop, gap, play, travel } from "./motion.js";
import { createInfo } from "./play-info.js";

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

const edgeName = (a, b) => a < b ? `${a}:${b}` : `${b}:${a}`;
const sides = [[1, 0], [0, 1], [-1, 0], [0, -1]];
const recapTime = 3800;

// Every walled-off area that holds one player's pieces only, with each cell's distance from those pieces.
function territories({ size, walls, pieces }) {
  const closed = new Set(walls);
  const near = cell => sides.flatMap(([dx, dy]) => {
    const x = cell % size + dx;
    const y = Math.floor(cell / size) + dy;
    const next = y * size + x;
    return x < 0 || y < 0 || x >= size || y >= size || closed.has(edgeName(cell, next)) ? [] : [next];
  });
  const spread = sources => {
    const far = new Map(sources.map(cell => [cell, 0]));
    const queue = [...sources];
    for (const cell of queue) {
      for (const next of near(cell)) {
        if (far.has(next)) continue;
        far.set(next, far.get(cell) + 1);
        queue.push(next);
      }
    }
    return far;
  };
  const lands = [];
  const seen = new Set();
  for (const piece of pieces) {
    if (seen.has(piece.cell)) continue;
    const area = spread([piece.cell]);
    const inside = pieces.filter(other => area.has(other.cell));
    for (const other of inside) seen.add(other.cell);
    if (inside.every(other => other.id === piece.id)) lands.push({ color: piece.color, far: spread(inside.map(other => other.cell)) });
  }
  return lands;
}

const kindName = kind => kind === "square" ? "네모 말" : "둥근 말";
const rules = [
  "네모 말은 상하좌우 한 방향으로 1~2칸 움직여요. 둥근 말은 1칸 움직이고, 원하면 왼쪽이나 오른쪽으로 꺾어 1칸 더 갈 수 있어요.",
  "다른 말이 있는 칸으로는 못 가고, 벽이 가로막은 쪽으로도 못 가요. 차례가 오면 말 하나를 꼭 옮겨야 해요.",
  "차례마다 90초 안에 말을 옮긴 뒤 그 말이 선 칸의 네 변 중 벽이 없는 한 곳에 벽을 세워요. 시간이 지나면 아무 변에나 벽이 세워져요.",
  "모든 사람의 말이 벽으로 서로 갈리면 그 자리에서 끝나요. 내 말이 들어 있는 영역의 칸 수를 더해 겨루고, 합이 같으면 가장 넓은 영역 하나를 비교해요.",
  "서로 다른 사람의 말이 같은 영역에 갇혀 아무도 움직일 수 없게 되면 더 나눌 수 없으니 그때도 끝나요. 그 영역은 누구의 땅도 아니에요.",
  "3인전에서는 네모 말과 둥근 말을 하나씩 쓰고, 한 사람당 한 번만 이동 경로의 벽 하나를 부수고 지나갈 수 있어요. 1등은 생존이 확정돼요.",
  "남은 두 사람은 네모 말 2개와 둥근 말 2개로 1대1을 해요. 둥근 말은 정해진 칸에서 시작하고, 3인전에서 더 넓었던 사람이 먼저 두며, 벽은 부술 수 없어요. 여기서 진 사람이 탈락해요.",
];

export function createWallView(target, onPlay) {
  const stage = item("div", "wall-table");
  const turn = item("p", "gomoku-message wall-turn");
  turn.setAttribute("role", "status");
  const tray = item("div", "wall-tray");
  const roster = item("div", "wall-roster");
  const frame = item("div", "wall-frame");
  const grid = item("div", "wall-grid");
  grid.setAttribute("aria-label", "벽바둑 판");
  const wallLayer = item("div", "wall-layer");
  const guide = item("details", "wall-rules");
  guide.append(item("summary", "", "규칙 보기"), ...rules.map(line => item("p", "", line)));
  // The areas of a settled round are a record: they are kept with the game information, not on the table.
  const record = item("p", "wall-note");
  frame.append(grid, wallLayer);
  // The board takes whatever room the table has left, so it sits in a box that measures that room.
  const fit = item("div", "board-fit");
  fit.append(frame);
  stage.append(turn, roster, fit, tray);
  const info = createInfo(stage);
  info.append(record, guide);
  target.replaceChildren(stage);

  let view, self, selected, sending = false, drag, choices, kind;
  // Where my own pawn was let go, and the newest state held back while the first round's areas are on show.
  let letGo, waiting, recapTimer;
  const myTurn = () => view.activeId === self;
  const nameOf = id => view.seats.find(seat => seat.id === id)?.name ?? "";

  // Who plays in what order: the drawn seat order, and in the one-on-one after the first round the challenger with more
  // land first. The survivor watching the one-on-one and a seat that left take no place.
  function playOrder() {
    const ids = view.duel && view.standings ? view.standings.slice(1).map(entry => entry.id) : view.seats.map(seat => seat.id);
    return ids.filter(id => id !== view.survivor && !view.seats.find(seat => seat.id === id)?.left);
  }
  // The pawns are placed in that order and then in reverse: the seat placing now has already placed one on the way back.
  const returning = () => view.pieces.some(piece => piece.id === view.activeId && !(view.duel && piece.kind === "circle"));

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
    button.classList.add("wall-lifted");
    drag = { cell, button, x: event.clientX, y: event.clientY, hold: carry(button.firstElementChild, event) };
    selected = cell;
    choices = undefined;
    highlight();
    showTray();
    grid.setPointerCapture(event.pointerId);
  }

  function settle({ button, hold }) {
    hold.release();
    button.classList.remove("wall-lifted");
  }

  function end(event) {
    if (!drag) return;
    const held = drag;
    const dragged = Math.hypot(event.clientX - held.x, event.clientY - held.y) >= 5;
    drag = null;
    const cell = dragged && document.elementFromPoint(event.clientX, event.clientY)?.closest("[data-wall-cell]");
    const sent = cell && Number(cell.dataset.wallCell) !== held.cell && clickCell(Number(cell.dataset.wallCell), cell);
    if (!sent) return settle(held);
    // The pawn stays where it was let go until the board is drawn again with the move made.
    letGo = { cell: Number(cell.dataset.wallCell), box: held.button.firstElementChild.getBoundingClientRect() };
    sent.finally(() => {
      if (!held.button.isConnected) return;
      letGo = undefined;
      settle(held);
    });
  }

  grid.addEventListener("pointerdown", start);
  grid.addEventListener("pointermove", event => drag?.hold.move(event));
  grid.addEventListener("pointerup", end);
  grid.addEventListener("pointercancel", () => {
    if (drag) settle(drag);
    drag = null;
  });

  // Answers with the request in flight when the press made a move.
  function clickCell(cell, button) {
    if (!myTurn() || sending) return;
    const piece = view.pieces.find(entry => entry.cell === cell);
    if (view.phase === "setup") return piece ? undefined : send(button, { action: "setup", cell, kind });
    if (view.phase !== "move") return;
    if (piece?.id === self) {
      selected = cell;
      choices = undefined;
      highlight();
      showTray();
      return;
    }
    const options = view.moves.filter(move => move.from === selected && move.to === cell);
    const free = options.find(option => !option.break);
    if (free) return send(button, { action: "move", ...free });
    if (options.length) {
      choices = [...new Map(options.map(move => [move.break, move])).values()];
      showTray();
    }
  }

  function highlight() {
    const routes = view.moves.filter(move => move.from === selected);
    const possible = new Set(routes.map(move => move.to));
    const open = new Set(routes.filter(move => !move.break).map(move => move.to));
    for (const [index, cell] of Array.from(grid.children).entries()) {
      cell.classList.toggle("selected", index === selected);
      cell.classList.toggle("reachable", possible.has(index));
      cell.classList.toggle("breaking", possible.has(index) && !open.has(index));
    }
  }

  // One row for a seat when a round is settled. The largest area only decides between equal areas, so it shows then.
  function score(seat, index, entry, entries, outcome, from = "") {
    const line = item("span", "wall-score");
    const tied = entries.some(other => other !== entry && other.points === entry.points);
    line.append(item("b", "", `${index + 1}위`), item("i", `wall-color-${seat.color}`), item("span", "wall-score-name", seat.name));
    if (!seat.left || entry.points) line.append(item("span", "wall-score-area", `${from}${entry.points}칸`));
    if (tied) line.append(item("span", "wall-score-top", `· 최대 ${entry.biggest}칸`));
    line.append(item("strong", "", outcome));
    return line;
  }
  const areas = entries => entries.map(entry => `${nameOf(entry.id)} ${entry.points}칸(가장 넓은 영역 ${entry.biggest}칸)`).join(" · ");

  function showResult() {
    const { scores, winners } = view.result;
    const trio = view.seats.length === 3;
    for (const [index, entry] of scores.entries()) {
      const seat = view.seats.find(player => player.id === entry.id);
      const won = winners.includes(seat.id);
      const outcome = seat.left ? "나감" : view.seats.length === 1 ? "연습 끝" :
        trio ? (won ? "생존 · 피스 1개" : "탈락") : won ? (winners.length > 1 ? "무승부" : "승리") : "패배";
      tray.append(score(seat, index, entry, scores, outcome, trio && seat.id === view.survivor && view.round === 2 ? "1라운드 " : ""));
    }
  }

  function showRecap() {
    for (const [index, entry] of view.standings.entries()) {
      const seat = view.seats.find(player => player.id === entry.id);
      tray.append(score(seat, index, entry, view.standings, index ? "1대1 진출" : "생존 확정"));
    }
  }

  function showSetup() {
    if (view.setupKinds.length < 2) {
      tray.append(item("p", "", view.duel ? "둥근 말 두 개는 정해진 칸에서 시작해요. 네모 말을 놓을 빈칸을 누르세요." :
        `남은 ${kindName(view.setupKinds[0])}을 놓을 빈칸을 누르세요.`));
      return;
    }
    tray.append(item("p", "", "먼저 놓을 말을 고르고 빈칸을 누르세요. 남은 말은 반대 순서로 돌아올 때 놓아요."));
    const color = view.seats.find(seat => seat.id === self)?.color;
    for (const option of view.setupKinds) {
      const pick = control("frame secondary wall-kind", kindName(option), () => {
        kind = option;
        showTray();
      });
      pick.setAttribute("aria-pressed", String(kind === option));
      // My own pawn of that kind, as it will stand on the board.
      const pawn = item("span", `wall-kind-pawn wall-color-${color} ${option}`);
      pawn.setAttribute("aria-hidden", "true");
      pick.prepend(pawn);
      tray.append(pick);
    }
  }

  // The walls in the way of the square I chose stand out on the board; pressing one breaks it and makes the move.
  function showBreaks() {
    grid.children[choices[0].to].classList.add("wall-goal");
    for (const move of choices) {
      const cells = move.break.split(":").map(cell => label(Number(cell), view.size));
      const mark = control("wall-edge wall-break", "", () => send(mark, { action: "move", ...move }));
      mark.setAttribute("aria-label", cells.join(" · ") + " 사이 벽 부수고 이동");
      edgePosition(mark, move.break, view.size);
      // The mark is pressed on the side of the wall away from the pawn that would move, so a press on that pawn
      // always chooses it or lets it go and never spends the break.
      const [a] = move.break.split(":").map(Number);
      const across = mark.classList.contains("vertical") ? cell => cell % view.size : cell => Math.floor(cell / view.size);
      mark.classList.add(across(move.from) <= across(a) ? "wall-away-after" : "wall-away-before");
      wallLayer.append(mark);
    }
  }

  function showTray() {
    tray.replaceChildren();
    for (const mark of wallLayer.querySelectorAll(".wall-break")) mark.remove();
    grid.querySelector(".wall-goal")?.classList.remove("wall-goal");
    if (view.phase === "finished") return showResult();
    if (view.phase === "recap") return showRecap();
    if (view.skipped?.length) tray.append(item("p", "wall-note wall-skip", `움직일 말이 없어 차례를 건너뜀: ${view.skipped.map(nameOf).join(", ")}`));
    if (view.survivor === self) tray.append(item("p", "", "1라운드에서 생존을 확정했어요. 남은 두 사람의 1대1을 지켜보세요."));
    else if (!myTurn()) tray.append(item("p", "", "공유 판에서 상대의 행동을 볼 수 있어요."));
    else if (view.phase === "setup") showSetup();
    else if (view.phase === "wall") tray.append(item("p", "", "방금 옮긴 말 옆에 표시된 변을 눌러 벽을 세우세요. 시간이 지나면 아무 변에나 세워져요."));
    else if (choices?.length) {
      tray.append(item("p", "", "판에서 붉게 깜빡이는 벽을 누르면 그 벽을 부수고 이동해요. 벽 부수기는 이번 라운드에 한 번만 쓸 수 있어요."));
      showBreaks();
    } else {
      const breaker = view.seats.find(seat => seat.id === self)?.breaker;
      tray.append(item("p", "", "내 말을 끌거나, 말을 고른 뒤 이동할 칸을 누르세요." +
        (breaker ? " 붉은 칸은 벽 하나를 부숴야 갈 수 있어요." : "")));
    }
  }

  // Tints each player's walled-off land, spreading out from their pieces when the round has just closed.
  function showLands(spreading) {
    for (const { color, far } of territories(view)) {
      for (const [cell, steps] of far) {
        const square = grid.children[cell];
        square.classList.add("wall-land", `wall-color-${color}`);
        if (spreading) {
          square.classList.add("wall-claimed");
          square.style.setProperty("--wave", steps);
        }
      }
    }
  }

  // The corner a round pawn turns at, when it did not travel in a straight line.
  function corner(from, to) {
    const size = view.size;
    if (from % size === to % size || Math.floor(from / size) === Math.floor(to / size)) return [];
    const walls = new Set(view.walls);
    const taken = new Set(view.pieces.map(piece => piece.cell));
    const turns = [Math.floor(from / size) * size + to % size, Math.floor(to / size) * size + from % size];
    const clear = cell => !taken.has(cell) && !walls.has(edgeName(from, cell)) && !walls.has(edgeName(cell, to));
    return [turns.find(clear) ?? turns[0]];
  }

  // Plays what changed since the last drawing: a pawn sliding or dropping in, walls rising and breaking.
  function showChanges(before, released) {
    const same = (a, b) => a && b && a.id === b.id && a.kind === b.kind;
    const had = new Map(before.pieces.map(piece => [piece.cell, piece]));
    const has = new Map(view.pieces.map(piece => [piece.cell, piece]));
    const gone = before.pieces.filter(piece => !same(piece, has.get(piece.cell)));
    const come = view.pieces.filter(piece => !same(piece, had.get(piece.cell)));
    const pawn = cell => grid.children[cell].firstElementChild;
    let cue;
    if (gone.length === 1 && come.length === 1 && same(gone[0], come[0])) {
      const [from, to] = [gone[0].cell, come[0].cell];
      const square = grid.children[to];
      const box = square.getBoundingClientRect();
      const slide = released?.cell === to ? arrive(pawn(to), released.box, { scale: 1.16, duration: 190, easing: "ease-out" }) :
        travel(pawn(to), [from, ...corner(from, to)].map(cell => gap(grid.children[cell].getBoundingClientRect(), box)));
      if (slide) {
        square.classList.add("wall-lifted");
        slide.finished.then(() => square.classList.remove("wall-lifted"), () => {});
      }
      cue = "place";
    } else {
      for (const [index, piece] of come.entries()) drop(pawn(piece.cell), { delay: index * 90 });
      if (come.length) cue = "place";
    }
    const old = new Set(before.walls);
    const kept = new Set(view.walls);
    for (const rail of wallLayer.querySelectorAll("[data-edge]")) {
      if (old.has(rail.dataset.edge)) continue;
      rail.classList.add("wall-built");
      cue = "place";
    }
    for (const name of before.walls) {
      if (kept.has(name)) continue;
      const rubble = item("span", "wall-edge wall-broken");
      edgePosition(rubble, name, view.size);
      rubble.addEventListener("animationend", () => rubble.remove());
      wallLayer.append(rubble);
      burst(rubble, "tap");
      cue = "drum";
    }
    if (cue) sound(cue);
  }

  function draw(next, selfId, before) {
    const released = letGo;
    letGo = undefined;
    view = next;
    self = selfId;
    selected = undefined;
    choices = undefined;
    drag = null;
    kind = view.setupKinds?.[0];
    const closed = view.phase === "finished" || view.phase === "recap";
    stage.classList.toggle("wall-over", view.phase === "finished");
    const active = view.seats.find(seat => seat.id === view.activeId);
    const stageName = view.seats.length === 1 ? "연습" : view.seats.length === 3 ? (view.duel ? "2라운드 1대1" : "1라운드 3인전") : "1대1";
    const step = view.phase === "setup" ? "말 놓기" : view.phase === "wall" ? "벽 세우기" : "말 이동";
    // The line never needs a second one: the stage gives way first, then a long name. The step and whose turn it is stay.
    turn.replaceChildren(item("span", "wall-stage", view.phase === "recap" ? "1라운드 영역 정산 · 곧 1대1을 시작해요" : closed ? "영역 정산" : stageName));
    if (!closed) {
      turn.append("·", item("span", "wall-step", step), "·");
      if (myTurn()) turn.append(item("strong", "wall-whose", "내 차례"));
      else turn.append(item("span", "wall-who", active.name), item("span", "", " 차례"));
    }
    const pieces = new Map(view.pieces.map(piece => [piece.cell, piece]));
    grid.classList.toggle("can-move", myTurn() && view.phase === "move");
    grid.classList.toggle("wall-closed", closed);
    grid.replaceChildren(...Array.from({ length: view.size ** 2 }, (_, cell) => {
      const piece = pieces.get(cell);
      const button = control("wall-cell", "", () => clickCell(cell, button));
      button.dataset.wallCell = cell;
      button.disabled = !myTurn() || !["move", "setup"].includes(view.phase);
      if (piece) button.append(item("span", `wall-pawn wall-color-${piece.color} ${piece.kind}`));
      if (piece?.id === self && myTurn() && view.phase === "move") button.classList.add("own-piece");
      const description = piece ? " · " + nameOf(piece.id) + " " + kindName(piece.kind) : "";
      button.setAttribute("aria-label", label(cell, view.size) + description);
      return button;
    }));
    wallLayer.replaceChildren(...view.walls.map(wall => {
      const rail = item("span", "wall-edge");
      rail.dataset.edge = wall;
      edgePosition(rail, wall, view.size);
      return rail;
    }), ...view.borders.map(link => {
      const rail = control("wall-edge wall-target", "", () => send(rail, { action: "wall", edge: link.edge }));
      rail.setAttribute("aria-label", label(link.from, view.size) + " · " + label(link.to, view.size) + " 사이 벽 세우기");
      edgePosition(rail, link.edge, view.size);
      return rail;
    }));
    // Every seat is a tag of one height, with one line for its note, so the roster never moves the board. Its mark carries
    // its place in the order of play, and the tags stand in that order with arrows the way the pawns are being placed.
    const order = closed ? [] : playOrder();
    const place = seat => order.includes(seat.id) ? order.indexOf(seat.id) : order.length;
    roster.className = "wall-roster" + (view.phase === "setup" && order.length > 1 ? ` wall-pass-${returning() ? "back" : "on"}` : "");
    roster.replaceChildren(...view.seats.slice().sort((a, b) => place(a) - place(b)).map(seat => {
      const tag = item("span", seat.id === view.activeId ? "wall-seat active" : "wall-seat");
      const first = closed ? undefined : view.standings?.find(entry => entry.id === seat.id);
      if (place(seat) < order.length - 1) tag.classList.add("wall-then");
      const breaking = !seat.left && !(seat.id === view.survivor && view.phase !== "finished") && seat.breaker;
      const note = seat.left ? "나감" : seat.id === view.survivor && view.phase !== "finished" ? "생존 확정" :
        breaking ? "벽 부수기 1회" : first ? `1라운드 ${first.points}칸` : "";
      // A break still in hand shows the rubble it leaves beside its count.
      tag.append(item("i", `wall-color-${seat.color}`, place(seat) < order.length ? String(place(seat) + 1) : ""),
        item("b", "", seat.name), item("em", "", seat.id === self ? "나" : seat.bot ? "봇" : ""), item("small", breaking ? "wall-breaker" : "", note));
      return tag;
    }));
    record.textContent = view.phase === "finished" ? "영역 정산: " + areas(view.result.scores) :
      view.standings ? "1라운드 결과: " + areas(view.standings) : "";
    record.hidden = !record.textContent;
    showTray();
    if (before) showChanges(before, released);
    else play(frame, [{ opacity: .35 }, { opacity: 1 }], { duration: 260, easing: "ease-out" });
    if (closed) showLands(Boolean(before) && before.phase !== view.phase);
  }

  // The first round's last wall is never on screen otherwise: the board is laid out again for the one-on-one at once.
  function recap(next, selfId) {
    const before = view;
    draw({ ...before, ...next.closing, phase: "recap", activeId: null, moves: [], borders: [], skipped: [],
      standings: next.standings, survivor: next.survivor }, selfId, before);
    waiting = [next, selfId];
    recapTimer = setTimeout(() => {
      recapTimer = undefined;
      draw(...waiting);
    }, recapTime);
  }

  return {
    update(next, selfId) {
      if (recapTimer) {
        waiting = [next, selfId];
        return;
      }
      if (view?.turn === next.turn && JSON.stringify(view.pieces) === JSON.stringify(next.pieces)) return;
      if (view?.round === 1 && next.round === 2 && next.closing) recap(next, selfId);
      else draw(next, selfId, view?.round === next.round ? view : undefined);
    },
    destroy() {
      clearTimeout(recapTimer);
      info.remove();
      target.replaceChildren();
    },
  };
}
