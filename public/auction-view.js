import { createInfo } from "./play-info.js";
import { animate, atlasSprite, burst, sound } from "./effects.js";
import { places, resettle } from "./motion.js";

const ATLAS = "/assets/matches/auction-atlas.webp";
const SHAPES = ["원", "삼각", "별"];
const TOKEN = [0, 1, 2];
const BOX = [3, 4, 5];
const SLOT = [6, 7, 8];
const COIN = { 1: 9, 2: 10, 3: 11, 5: 12, 10: 13 };
const TICKET = 14;
const SEAL = 15;
// The second sheet: what I make my move with and the seats around the table.
const TABLE_ATLAS = "/assets/matches/auction-table-atlas.webp";
const TRAY = 0;
const PURSE = 1;
const PLAQUE = 2;
const FLAG = 3;
const PLATE = 4;
const PLATE_LIT = 5;
const ROUND = 6;
const ROUND_LIT = 7;
const ROUND_DONE = 8;
const PRICE_TAG = 9;
// Where a stretched picture's object sits in its cell (left, top, width, height as parts of the cell).
const BOUNDS = {
  [TRAY]: [.066, .352, .869, .305],
  [PLAQUE]: [.064, .361, .873, .285],
  [PLATE]: [.074, .359, .857, .291],
  [PLATE_LIT]: [.068, .346, .865, .313],
  [PRICE_TAG]: [.064, .318, .873, .371],
};
const LINES = [7, 56, 448, 73, 146, 292, 273, 84];
const PHASE = { tag: "이름표 넣기", auction: "비공개 입찰", announce: "낙찰가 공개", finished: "최종 결과" };

const sprite = (frame, className) => atlasSprite(ATLAS, frame, className);
const tableSprite = (frame, className) => atlasSprite(TABLE_ATLAS, frame, className);

// Lays one object of the second sheet over a whole element, its edges on the element's edges.
function wear(node, frame) {
  const [left, top, width, height] = BOUNDS[frame];
  node.style.backgroundImage = `url("${TABLE_ATLAS}")`;
  node.style.backgroundSize = `${400 / width}% ${400 / height}%`;
  node.style.backgroundPosition = `${100 * (frame % 4 + left) / (4 - width)}% ${100 * (Math.floor(frame / 4) + top) / (4 - height)}%`;
  node.style.backgroundRepeat = "no-repeat";
  return node;
}

function make(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function coinStack(amount) {
  const stack = make("span", "auc-stack");
  let rest = amount;
  for (const value of [10, 5, 3, 2, 1]) {
    while (rest >= value && stack.childElementCount < 6) {
      stack.append(sprite(COIN[value]));
      rest -= value;
    }
  }
  return stack;
}

function bingoBoard(card, mask, small) {
  const grid = make("div", small ? "auc-bingo auc-bingo-small" : "auc-bingo");
  const lit = LINES.filter(line => (mask & line) === line).reduce((all, line) => all | line, 0);
  for (const [index, shape] of card.entries()) {
    const filled = Boolean(mask & (1 << index));
    const slot = make("div", "auc-slot");
    slot.append(sprite(SLOT[shape]));
    if (filled) slot.append(sprite(TOKEN[shape], "auc-token"));
    if (lit & (1 << index)) slot.dataset.line = "";
    slot.setAttribute("role", "img");
    slot.setAttribute("aria-label", `${SHAPES[shape]}${filled ? " 채움" : " 빈칸"}`);
    slot.style.animationDelay = `${index * 45}ms`;
    grid.append(slot);
  }
  return grid;
}

export function createAuctionView(target, onPlay) {
  const root = make("section", "auc");
  target.replaceChildren(root);
  const info = createInfo(root);
  let current, drawn, working = false;

  async function send(trigger, action) {
    if (working || current.phase === "finished") return;
    working = true;
    try {
      await onPlay(trigger, current.turn, action);
    } finally {
      working = false;
    }
  }

  function button(className, label, action, cue) {
    const node = make("button", className);
    node.type = "button";
    if (label) node.setAttribute("aria-label", label);
    node.addEventListener("click", () => {
      if (cue) sound(cue);
      void send(node, action);
    });
    return node;
  }

  function boxes(view, table) {
    const row = make("div", "auc-boxes");
    const hidden = view.phase === "tag";
    const lots = view.phase === "announce" || view.phase === "finished" ? table.record.at(-1)?.lots : null;
    // While I name a lot and bid, the lots keep what the round before posted; the record is the history.
    const last = view.phase === "tag" || view.phase === "auction" ? table.record.at(-1)?.lots : null;
    for (const [shape, name] of SHAPES.entries()) {
      const pickers = table.seats.filter(seat => seat.shape === shape && !hidden);
      const mine = table.me?.shape === shape;
      const box = table.me?.canTag ? button("auc-box", `${name} 상자에 이름표 넣기`, { type: "tag", shape }, "place") : make("div", "auc-box");
      if (mine) box.dataset.mine = "";
      box.dataset.shape = shape;
      box.append(sprite(BOX[shape], "auc-box-art"));
      const label = make("strong", "auc-box-name display-text");
      label.append(sprite(TOKEN[shape]), name);
      box.append(label);
      if (table.me?.canTag) box.append(make("span", "auc-hint", "이름표 넣기"));
      else if (hidden) box.append(make("span", "auc-hint", mine ? "내 이름표를 넣었어요" : "봉인됨"));
      else {
        const lot = make("div", "auc-lot");
        for (let count = 0; count < pickers.length; count += 1) lot.append(sprite(TOKEN[shape]));
        if (pickers.length) {
          const count = make("b", "auc-count display-text", `×${pickers.length}`);
          count.setAttribute("aria-hidden", "true");
          lot.append(count);
        }
        box.append(lot, make("span", pickers.length ? "auc-hint auc-pays" : "auc-hint", pickers.length ? `낙찰하면 ${name} ${pickers.length}개` : "이름표 없음"));
        // More than four tags on one lot: the lot takes a wider column and its tags stand two to a line.
        if (pickers.length > 4) box.dataset.crowd = "";
        const tickets = make("div", "auc-tickets");
        for (const seat of pickers) {
          const ticket = make("span", "auc-ticket");
          ticket.append(sprite(TICKET), make("b", "", seat.name));
          if (seat.id === view.selfId) ticket.dataset.self = "";
          tickets.append(ticket);
        }
        box.append(tickets);
      }
      if (lots && view.phase !== "finished") {
        const price = make("div", "auc-price");
        const lotInfo = lots[shape];
        if (!lotInfo.count) price.append(make("span", "", "경매 없음"));
        else if (lotInfo.secret) price.append(sprite(SEAL), make("span", "", "최고가 · 비공개"));
        else if (lotInfo.cost === null) price.append(make("span", "", "입찰 없음"));
        else price.append(coinStack(lotInfo.cost), make("span", "", `낙찰가 ${lotInfo.cost}원`));
        box.append(price);
      }
      if (last) box.append(lastPrice(last[shape]));
      row.append(box);
    }
    return row;
  }

  // Only what that round's record holds: no winner's name, and no amount for a secret price.
  function lastPrice(lotInfo) {
    const price = wear(make("span", "auc-price auc-last"), PRICE_TAG);
    price.append(make("small", "", "지난 라운드"));
    if (!lotInfo.count) price.append(make("span", "", "경매 없음"));
    else if (lotInfo.secret) price.append(sprite(SEAL), make("span", "", "비공개"));
    else if (lotInfo.cost === null) price.append(make("span", "", "입찰 없음"));
    else price.append(coinStack(lotInfo.cost), make("span", "", `${lotInfo.cost}원`));
    return price;
  }

  function desk(view, table) {
    const me = table.me;
    const wrap = make("div", "auc-desk");
    const purse = make("div", "auc-purse");
    const held = me.coins.filter(coin => !coin.loaded);
    const loaded = me.coins.filter(coin => coin.loaded);
    const total = list => list.reduce((sum, coin) => sum + coin.value, 0);
    const caption = make("h3", "auc-caption");
    caption.append(tableSprite(PURSE, "auc-pouch"), `내 동전 ${total(held)}원 · ${held.length}개`);
    purse.append(caption);
    const coins = make("div", "auc-coins");
    for (const coin of [...held].sort((a, b) => a.value - b.value)) {
      const node = me.bidding ? button("auc-coin", `${coin.value}원 동전을 입찰함에 넣기`, { type: "coin", coin: coin.id }, "coin") : make("span", "auc-coin");
      node.dataset.coin = coin.id;
      node.append(sprite(COIN[coin.value]));
      coins.append(node);
    }
    if (!held.length) coins.append(make("span", "auc-hint", "남은 동전이 없어요."));
    purse.append(coins);
    wrap.append(purse);
    // The limit every bid rests on stays beside my bid while I name a lot and while I bid; the count includes this round.
    if (view.phase === "tag" || view.phase === "auction") {
      wrap.append(make("p", "auc-rule", `매 라운드 1원 이상 · 이번 포함 ${table.limit - table.round + 1}라운드`));
    }
    if (me.bidding) {
      const tray = make("div", "auc-tray");
      tray.append(make("h3", "auc-caption", `입찰함 · ${total(loaded)}원`));
      const inside = make("div", "auc-coins");
      for (const coin of loaded) {
        const node = button("auc-coin", `${coin.value}원 동전을 주머니로 되돌리기`, { type: "coin", coin: coin.id }, "tap");
        node.dataset.coin = coin.id;
        node.append(sprite(COIN[coin.value]));
        inside.append(node);
      }
      if (!me.coins.length) inside.append(make("span", "auc-hint", me.pieces ? "동전이 없어 봉인할 수 없어요. 피스를 1원으로 바꾸거나 입찰을 포기하세요." : "동전이 없어 봉인할 수 없어요. 입찰을 포기하세요."));
      else if (!loaded.length) inside.append(make("span", "auc-hint", "낼 동전을 눌러 담으세요. 낸 동전은 돌려받지 못해요."));
      // My loaded coins lie on the tray picture.
      const bed = wear(make("div", "auc-tray-bed"), TRAY);
      bed.append(inside);
      tray.append(bed);
      const actions = make("div", "auc-actions");
      // With no coin at all there is nothing to seal: the hint on the tray says why, and the exchange and giving up stay.
      if (me.coins.length) {
        const seal = button("frame primary auc-seal", "", { type: "bid" }, "place");
        seal.append(sprite(SEAL), `${total(loaded)}원으로 봉인`);
        seal.disabled = !loaded.length;
        actions.append(seal);
      }
      if (me.pieces) {
        // The plaque shows the piece, the arrow and the coin on its left; the words stand on its dark field.
        const redeem = wear(button("auc-plaque", "", { type: "redeem" }, "coin"), PLAQUE);
        redeem.append(make("span", "", "피스 1개 → 1원"), " ", make("small", "", `(남은 피스 ${me.pieces}개)`));
        actions.append(redeem);
      }
      if (!me.coins.length) {
        const pass = button("frame secondary auc-pass", "", { type: "pass" });
        pass.append(tableSprite(FLAG), make("span", "", "입찰 포기"), " ", make("small", "", "(바로 최하위)"));
        actions.append(pass);
      }
      tray.append(actions);
      wrap.append(tray);
    } else if (view.phase === "auction" && me.bid !== null) {
      const sealed = make("div", "auc-tray auc-sealed");
      sealed.append(sprite(SEAL), make("p", "", `${me.bid}원으로 봉인했어요. 다른 참가자를 기다리는 중이에요.`));
      wrap.append(sealed);
    } else {
      // An empty place where my bid stands while bidding, so the table keeps one height and the lots one place.
      const space = make("div", "auc-tray-space");
      space.setAttribute("aria-hidden", "true");
      wrap.append(space);
    }
    return wrap;
  }

  function seats(view, table) {
    const list = make("ul", "auc-seats");
    for (const seat of table.seats) {
      const item = wear(make("li", "auc-seat"), seat.id === view.selfId ? PLATE_LIT : PLATE);
      if (seat.id === view.selfId) item.dataset.self = "";
      if (seat.dropped || seat.left) item.dataset.out = "";
      const state = seat.left ? "퇴장" : seat.dropped ? "입찰 실패 · 최하위" :
        view.phase === "tag" ? seat.tagged ? "이름표 넣음" : "고르는 중" :
          view.phase === "auction" ? seat.sealed ? "입찰 봉인" : "입찰 중" : SHAPES[seat.shape] ?? "";
      const done = view.phase === "tag" ? seat.tagged : view.phase === "auction" ? seat.sealed : false;
      item.append(sprite(done ? SEAL : TICKET), make("b", "", seat.name), make("small", "", state));
      if (done) item.dataset.done = "";
      list.append(item);
    }
    return list;
  }

  function record(view, table) {
    const wrap = make("div", "auc-record");
    wrap.append(make("h3", "auc-caption", "경매 공시"));
    const grid = make("div", "auc-record-grid");
    for (const [shape, name] of SHAPES.entries()) {
      const head = make("span", "auc-record-head");
      head.append(sprite(TOKEN[shape]), name);
      grid.append(head);
    }
    // One row a round: the round and my bid on a line across the shapes, then one cell a shape.
    for (const [index, entry] of table.record.entries()) {
      const round = make("span", "auc-record-round");
      round.append(make("b", "", `${index + 1}라운드`));
      if (entry.mine) {
        const mine = make("small");
        mine.append("내 입찰 ", sprite(TOKEN[entry.mine.shape]), `${entry.mine.bid}원`);
        round.append(mine);
      }
      grid.append(round);
      for (const lot of entry.lots) {
        const cell = make("span", "auc-record-cell");
        if (!lot.count) cell.append(make("small", "", "—"));
        else {
          const price = make("b");
          if (lot.secret) price.append(sprite(SEAL), "비공개");
          else if (lot.cost === null) price.append("입찰 없음");
          else price.append(sprite(COIN[[10, 5, 3, 2, 1].find(value => value <= lot.cost) ?? 1]), `${lot.cost}원`);
          // Each name is its own piece with its comma: the list breaks only between names, and a name wider than its
          // cell is cut there.
          const names = make("small", "", `${lot.count}개 · `);
          for (const [index, name] of lot.names.entries()) {
            const entry = make("span", "auc-record-entry");
            entry.append(make("span", "auc-record-name", name), index < lot.names.length - 1 ? "," : "");
            names.append(index ? " " : "", entry);
          }
          cell.append(price, names);
          if (lot.secret) cell.dataset.secret = "";
        }
        grid.append(cell);
      }
    }
    wrap.append(grid);
    return wrap;
  }

  function finals(view, table) {
    const list = make("ol", "auc-final");
    const order = [...table.seats].sort((a, b) => a.final.place - b.final.place);
    for (const seat of order) {
      const item = make("li", "auc-final-row");
      if (seat.id === view.selfId) item.dataset.self = "";
      const text = make("div", "auc-final-text");
      text.append(make("b", "display-text", `${seat.dropped || seat.left ? "최하위" : seat.final.place + "위"} · ${seat.name}`));
      const haul = make("small");
      for (const [shape] of SHAPES.entries()) haul.append(sprite(TOKEN[shape]), `${seat.final.stock[shape]} `);
      haul.append(`· ${seat.final.lines}줄 빙고 · ${seat.final.cells}칸 · 남은 동전 ${seat.final.coins}원`);
      text.append(haul);
      item.append(bingoBoard(table.card, seat.final.mask, true), text);
      list.append(item);
    }
    return list;
  }

  function update(view, selfId) {
    const next = { ...view, selfId };
    const key = JSON.stringify(next);
    if (key === drawn) return;
    drawn = key;
    const previous = current;
    current = next;
    const table = view.table;
    const head = make("header", "auc-head");
    const title = make("h2", "auc-title display-text", "경매 빙고");
    const rounds = make("div", "auc-rounds");
    rounds.setAttribute("aria-label", `${table.round} / ${table.limit} 라운드`);
    const track = make("span", "auc-track");
    for (let round = 1; round <= table.limit; round += 1) {
      const state = round < table.round || view.phase === "finished" ? "past" : round === table.round ? "now" : "";
      const token = tableSprite(state === "past" ? ROUND_DONE : state === "now" ? ROUND_LIT : ROUND, "auc-round-token");
      if (state) token.dataset.state = state;
      track.append(token);
    }
    rounds.append(track, make("b", "auc-round-text display-text", `${table.round} / ${table.limit}`));
    const phase = make("p", "auc-phase", PHASE[view.phase] ?? "");
    head.append(title, rounds, phase, make("p", "auc-help", Array.isArray(view.help) ? view.help.join(" ") : view.help ?? ""));

    root.style.setProperty("--seats", table.seats.length);
    root.dataset.seats = table.seats.length;
    root.dataset.phase = view.phase;
    // The board slots and the lot tokens rise in on the first draw and when the phase changes, not on every coin tap.
    root.classList.toggle("auc-arrive", !previous || previous.phase !== view.phase);
    const nodes = [head];
    if (view.phase === "finished") nodes.push(finals(next, table));
    else {
      const floor = make("div", "auc-floor");
      const mine = make("div", "auc-mine");
      mine.append(make("h3", "auc-caption", "빙고판 · 모두 같은 판이에요"), bingoBoard(table.card, 0, false));
      floor.append(boxes(next, table), mine);
      nodes.push(floor);
      if (table.me && !table.me.dropped) nodes.push(desk(next, table));
      nodes.push(seats(next, table));
    }
    // Coins slide between the purse and the bid box instead of swapping places at once.
    const coinKey = node => node.dataset.coin;
    const was = places(root.querySelectorAll("[data-coin]"), coinKey);
    root.replaceChildren(...nodes);
    info.replaceChildren(...(table.record.length ? [record(next, table)] : []));
    resettle(root.querySelectorAll("[data-coin]"), was, coinKey, { duration: 280 });
    for (const node of root.querySelectorAll("[data-coin]")) node.classList.toggle("auc-fresh", !was.has(coinKey(node)));

    if (previous && previous.phase !== view.phase) {
      animate(phase, "fx-swap");
      if (view.phase === "auction") {
        sound("flip");
        for (const box of root.querySelectorAll(".auc-box")) animate(box, "fx-pop");
      } else if (view.phase === "announce") {
        sound("reveal");
        for (const price of root.querySelectorAll(".auc-price")) {
          animate(price, "fx-drop");
          burst(price, "sparkle");
        }
      } else if (view.phase === "tag") sound("turn");
    } else if (!previous) for (const node of nodes) node.classList.add("match-enter");
  }

  return { update, destroy() { info.remove(); target.replaceChildren(); } };
}
