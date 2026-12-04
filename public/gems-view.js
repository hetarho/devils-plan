import { createInfo } from "./play-info.js";
import { animate, atlasSprite, burst, sound } from "./effects.js";
import { arrive } from "./motion.js";
import { openSheet } from "./sheet.js";

const ATLAS = "/assets/matches/gems-atlas.webp";
const KINDS = ["다이아", "금", "은", "동", "폭탄"];
const BACK = 5;
const TRAY = 6;
const BIN = 7;
const PIECE = 8;
const MASK = 9;
const LEAD = 10;
const PAWN = 11;
const PEEK = 12;
const SWAP = 13;
const SCORE = 14;
const POUCH = 15;

const sprite = (frame, className) => atlasSprite(ATLAS, frame, className);

function make(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// A card picture with its number in the corner medallion. A missing card is shown face down.
function cardFace(card, className = "") {
  const node = make("span", ("gem-card " + className).trim());
  node.append(sprite(card ? card.kind : BACK));
  if (card) {
    node.append(make("b", "gem-card-value", String(card.value)));
    node.dataset.kind = card.kind;
    node.setAttribute("role", "img");
    node.setAttribute("aria-label", `${KINDS[card.kind]} ${card.value}`);
  } else {
    node.setAttribute("role", "img");
    node.setAttribute("aria-label", "뒷면 카드");
  }
  return node;
}

export function createGemsView(target, onPlay) {
  const root = make("section", "gem");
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

  function button(className, action, cue = "place") {
    const node = make("button", className);
    node.type = "button";
    node.addEventListener("click", () => {
      sound(cue);
      void send(node, action);
    });
    return node;
  }

  const nameOf = (table, id) => table.seats.find(seat => seat.id === id)?.name ?? "";

  function bidding(view, table) {
    const wrap = make("div", "gem-bid");
    wrap.append(sprite(POUCH, "gem-pouch"));
    const body = make("div", "gem-bid-body");
    body.append(make("h3", "gem-caption", "1라운드 선 플레이어 · 비공개 피스 경매"));
    const me = table.me;
    if (me?.canBid) {
      body.append(make("p", "gem-hint", `가장 많이 건 사람만 피스를 내고 선이 돼요. 내 피스 ${me.pieces}개`));
      const row = make("div", "gem-bid-choices");
      for (let amount = 0; amount <= me.pieces; amount += 1) {
        const choice = button("gem-bid-choice", { type: "bid", amount }, "coin");
        choice.setAttribute("aria-label", `피스 ${amount}개 걸기`);
        if (!amount) choice.append(make("span", "gem-bid-zero", "걸지 않기"));
        else {
          const pile = make("span", "gem-pile");
          for (let count = 0; count < Math.min(amount, 5); count += 1) pile.append(sprite(PIECE));
          choice.append(pile, make("b", "", `${amount}개`));
        }
        row.append(choice);
      }
      body.append(row);
    } else body.append(make("p", "gem-hint", me ? "입찰을 봉인했어요. 다른 참가자를 기다리는 중이에요." : "참가자들이 비공개로 입찰하고 있어요."));
    wrap.append(body);
    return wrap;
  }

  function market(view, table) {
    const me = table.me;
    const row = make("div", "gem-market");
    for (const [position, slot] of table.market.entries()) {
      const buyer = position < 3;
      const place = make("div", buyer ? "gem-place" : "gem-place gem-place-bin");
      place.append(sprite(buyer ? TRAY : BIN, "gem-place-art"));
      const swap = me?.isTurn && me.canMarket;
      const card = swap ? button("gem-slot", { type: "trade-market", position }) : make("div", "gem-slot");
      if (swap) card.setAttribute("aria-label", `${buyer ? `구매자 ${position + 1}` : "휴지통"} 카드와 교환`);
      card.dataset.place = position;
      card.append(cardFace(slot.card));
      if (swap) card.append(make("span", "gem-swap-tag", "교환"));
      place.append(card, make("strong", "gem-place-name", buyer ? `구매자 ${position + 1}` : "휴지통"));
      if (!buyer) place.append(make("small", "gem-hint", "점수에 반영 안 됨"));
      if (me?.canInspect) {
        const peek = button("gem-peek", { type: "inspect", position }, "flip");
        // The short word stays when a narrow table has no room for the whole label.
        peek.append(sprite(PEEK), make("span", "gem-peek-cost", "피스 1개로 "), "보기");
        peek.setAttribute("aria-label", `피스 1개로 ${buyer ? `구매자 ${position + 1}` : "휴지통"} 카드 몰래 보기`);
        place.append(peek);
      }
      row.append(place);
    }
    return row;
  }

  function seats(view, table) {
    const me = table.me;
    const list = make("div", "gem-seats");
    for (const seat of table.seats) {
      const item = make("div", "gem-seat");
      if (seat.id === view.selfId) item.dataset.self = "";
      if (seat.id === table.turnOf) item.dataset.turn = "";
      if (seat.left) item.dataset.left = "";
      const head = make("div", "gem-seat-head");
      head.append(sprite(seat.lead ? LEAD : PAWN, "gem-pawn"));
      const text = make("div", "gem-seat-text");
      text.append(make("b", "", `${seat.order}. ${seat.name}`));
      const stats = make("small");
      stats.append(sprite(SCORE), `${seat.points}점 `, sprite(PIECE), `${seat.pieces}`);
      text.append(stats);
      head.append(text);
      item.append(head);
      if (view.phase === "bid") {
        item.append(make("span", "gem-seat-state", !seat.bidder ? "재경매 대상 아님" : seat.sealed ? "입찰 봉인" : "입찰 중"));
      } else {
        const own = seat.id === view.selfId;
        const shown = seat.card ?? (own ? me?.card : null);
        const swap = me?.isTurn && !own && !seat.left;
        const card = swap ? button("gem-slot", { type: "trade-seat", target: seat.id }) : make("div", "gem-slot");
        if (swap) card.setAttribute("aria-label", `${seat.name} 님 카드와 교환`);
        card.dataset.seat = seat.id;
        card.append(cardFace(shown));
        if (swap) card.append(make("span", "gem-swap-tag", "교환"));
        item.append(card);
        const state = seat.left ? "자리 비움" : seat.id === table.turnOf ? "교환 차례" : seat.lead ? "선 플레이어" : "";
        if (state) item.append(make("span", "gem-seat-state", state));
        if (seat.earn !== undefined && seat.earn !== null) {
          const gain = seat.earn + (seat.bonus ?? 0);
          const earned = make("span", "gem-earn", `${gain > 0 ? "+" : ""}${gain}점`);
          earned.dataset.tone = gain > 0 ? "good" : gain < 0 ? "bad" : "";
          if (seat.piece) earned.append(sprite(PIECE), "+1");
          item.append(earned);
          if (seat.bonus) item.append(make("small", "gem-hint", `폭탄을 남이 가져가 +${seat.bonus}`));
        }
      }
      list.append(item);
    }
    return list;
  }

  function mine(view, table) {
    const me = table.me;
    const wrap = make("div", "gem-mine");
    if (view.phase !== "bid") {
      const hand = make("div", "gem-hand");
      hand.append(make("h3", "gem-caption", "내 카드"), cardFace(me.card, "gem-card-large"));
      hand.append(make("p", "gem-hint", me.card ? me.isTurn ? me.canMarket ? "다른 참가자, 구매자 칸, 휴지통 중 한 장과 꼭 교환해야 해요." :
        "폭탄은 다른 참가자의 카드와만 교환할 수 있어요." : "모든 카드를 공개했어요." : "내 카드는 내 차례에만 확인할 수 있어요."));
      wrap.append(hand);
    }
    const side = make("div", "gem-side");
    if (me.buddy) {
      const manito = make("div", "gem-manito");
      manito.append(sprite(MASK), make("p", "", `내 승점은 ${me.buddy} 님의 최종 승점에 곱해져요. 내 승점에 누구의 점수가 곱해지는지는 끝날 때 공개돼요.`));
      side.append(manito);
    }
    if (me.notes?.length) {
      // The table shows the latest lines of my notebook. The whole notebook opens in the sheet; it never scrolls here.
      const notes = make("div", "gem-notes");
      const listing = lines => {
        const list = make("ul");
        for (const text of lines) list.append(make("li", "", text));
        return list;
      };
      const caption = make("h3", "gem-caption", "내 수첩 · 내가 직접 본 카드");
      const recent = 3;
      if (me.notes.length > recent) {
        const all = make("button", "gem-notes-all", `전체 ${me.notes.length}줄`);
        all.type = "button";
        const lines = [...me.notes];
        all.addEventListener("click", () => {
          const book = make("div", "gem-notes gem-notes-book");
          book.append(listing(lines));
          openSheet("내 수첩 · 내가 직접 본 카드", book);
        });
        caption.append(all);
      }
      notes.append(caption, listing(me.notes.slice(-recent)));
      side.append(notes);
    }
    if (view.phase === "round-end" && !me.confirmed) {
      const confirm = button("frame primary full gem-confirm", { type: "confirm" });
      confirm.textContent = table.round >= table.limit ? "최종 결과 보기" : "다음 라운드로";
      side.append(confirm);
    }
    wrap.append(side);
    return wrap;
  }

  function history(table) {
    const wrap = make("div", "gem-history");
    wrap.append(make("h3", "gem-caption", "이번 라운드 교환 기록"));
    const list = make("ol");
    for (const entry of table.history) {
      const item = make("li");
      item.append(sprite(SWAP), make("span", "", entry.text), make("small", "", entry.pass ? "2차 · 역순" : "1차 · 정순"));
      list.append(item);
    }
    wrap.append(list);
    return wrap;
  }

  function deck(table) {
    const wrap = make("div", "gem-deck");
    wrap.append(make("h3", "gem-caption", `이번 판 카드 ${table.deck.flat().length}장`));
    const row = make("div", "gem-deck-row");
    for (const [kind, values] of table.deck.entries()) {
      if (!values.length) continue;
      const item = make("div", "gem-deck-kind");
      item.append(sprite(kind), make("b", "", KINDS[kind]), make("small", "", values.join(" · ") + (kind === 0 ? " · 득점하면 피스 +1" : "")));
      row.append(item);
    }
    wrap.append(row);
    return wrap;
  }

  function finals(view, table) {
    const list = make("ol", "gem-final");
    for (const [index, row] of table.finals.entries()) {
      const item = make("li", "gem-final-row");
      if (row.id === view.selfId) item.dataset.self = "";
      item.append(make("span", "gem-final-rank display-text", `${index + 1}위`));
      const text = make("div", "gem-final-text");
      text.append(make("b", "display-text", nameOf(table, row.id)));
      const sum = make("small");
      if (row.left) sum.append("자리 비움");
      else sum.append(sprite(SCORE), `${row.points}점 × `, sprite(MASK), `${nameOf(table, row.source)} ${row.sourcePoints}점`);
      text.append(sum);
      item.append(text, make("strong", "gem-final-total", row.left ? "—" : `${row.total}점`));
      list.append(item);
    }
    return list;
  }

  // The two cards of an exchange cross the table to each other's place.
  function showTrade({ actor, target, position }) {
    const slots = [...root.querySelectorAll(".gem-slot")];
    const ends = [slots.find(slot => slot.dataset.seat === actor),
      slots.find(slot => target === undefined ? slot.dataset.place === String(position) : slot.dataset.seat === target)];
    if (!ends[0] || !ends[1]) return;
    const cards = ends.map(slot => slot.querySelector(".gem-card"));
    const boxes = cards.map(card => card.getBoundingClientRect());
    for (const [index, card] of cards.entries()) {
      const flight = arrive(card, boxes[1 - index], { duration: 560, easing: "cubic-bezier(.4, 0, .2, 1)" });
      if (!flight) continue;
      ends[index].classList.add("gem-crossing");
      const settle = () => ends[index].classList.remove("gem-crossing");
      flight.finished.then(settle, settle);
    }
    sound("flip");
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
    const rounds = make("div", "auc-rounds");
    for (let round = 1; round <= table.limit; round += 1) {
      const pip = make("i", "auc-pip");
      if (round < table.round || view.phase === "finished") pip.dataset.state = "past";
      else if (round === table.round && view.phase !== "bid") pip.dataset.state = "now";
      rounds.append(pip);
    }
    const label = view.phase === "bid" ? `선 플레이어 경매${table.auction > 1 ? ` · 재경매 ${table.auction - 1}회차` : ""}` :
      view.phase === "trade" ? `${table.round}라운드 · ${table.pass ? "2차 교환 (역순)" : "1차 교환 (정순)"} · ${nameOf(table, table.turnOf)} 님 차례` :
        view.phase === "round-end" ? `${table.round}라운드 정산` : "최종 결과";
    const phase = make("p", "auc-phase", label);
    head.append(make("h2", "auc-title display-text", "보석 암시장"), rounds, phase,
      make("p", "auc-help", Array.isArray(view.help) ? view.help.join("\n") : view.help ?? ""));

    const nodes = [head];
    if (view.phase === "finished" && table.finals) nodes.push(finals(next, table));
    if (view.phase === "bid") nodes.push(bidding(next, table));
    if (table.market.length) nodes.push(market(next, table));
    nodes.push(seats(next, table));
    if (table.me && view.phase !== "finished") nodes.push(mine(next, table));
    const notes = [];
    if (table.history?.length) notes.push(history(table));
    if (table.deck) notes.push(deck(table));
    root.replaceChildren(...nodes);
    info.replaceChildren(...notes);

    const phaseChanged = previous && (previous.phase !== view.phase || previous.table.round !== table.round);
    if (!previous) for (const node of nodes) node.classList.add("match-enter");
    else if (phaseChanged) {
      animate(phase, "fx-swap");
      if (view.phase === "round-end") {
        sound("reveal");
        for (const card of root.querySelectorAll(".gem-card")) animate(card, "gem-flip");
        const earned = root.querySelector('.gem-seat[data-self] .gem-earn[data-tone="good"]');
        if (earned) burst(earned, "coins");
      } else if (view.phase === "trade") {
        sound("flip");
        for (const card of root.querySelectorAll(".gem-card")) animate(card, "fx-drop");
      }
    } else if (view.phase === "trade") {
      const turnChanged = previous.table.turnOf !== table.turnOf || previous.table.history?.length !== table.history?.length;
      if (table.history?.length > (previous.table.history?.length ?? 0)) showTrade(table.history.at(-1));
      if (turnChanged) {
        const moved = info.querySelector(".gem-history li:last-child");
        if (moved) animate(moved, "fx-pop");
        if (table.me?.isTurn) animate(root.querySelector(".gem-card-large"), "gem-flip");
      }
      if (table.me?.notes?.length > (previous.table.me?.notes?.length ?? 0)) animate(root.querySelector(".gem-notes li:last-child"), "fx-glow");
    }
  }

  return { update, destroy() { info.remove(); target.replaceChildren(); } };
}
