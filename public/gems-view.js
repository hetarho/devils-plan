import { createInfo } from "./play-info.js";
import { animate, atlasSprite, burst, sound } from "./effects.js";
import { arrive, fly, still } from "./motion.js";
import { openSheet } from "./sheet.js";

const ATLAS = "/assets/matches/gems-atlas.webp";
// The second sheet of table props: the catalogue plaque, memo tags, the order arrow, seals and the notebook page.
const TABLE_ATLAS = "/assets/matches/gems-table-atlas.webp";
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
const MEMO = 1;
const MEMO_STALE = 2;
const ARROW = 3;
const DONE = 4;
const SOLD = 5;
const BLAST = 6;
const NOTEBOOK = 7;
const BUYERS = 3;

const sprite = (frame, className) => atlasSprite(ATLAS, frame, className);
const prop = (frame, className) => atlasSprite(TABLE_ATLAS, frame, className);

// This round's exchange order: the base seat order from the round's lead, as economy-gems.mjs deal() builds it.
// The second pass runs the same order backwards, so every seat exchanges twice a round.
function roundOrder(table) {
  const start = Math.max(0, table.seats.findIndex(seat => seat.lead));
  return [...table.seats.slice(start), ...table.seats.slice(0, start)];
}

// What I saw, one pin per place: the latest sighting of each market position and seat. `after` is how many exchanges the
// public record held when I saw it (a peek and the look at my own card come before that turn's exchange). The pin goes
// stale once the record shows an exchange at that place after the sighting. It never follows the card.
function sightings(table) {
  const pins = new Map();
  for (const row of table.me?.seen ?? []) {
    const key = row.position !== undefined ? "p" + row.position : "s" + row.seat;
    const after = row.how === "peek" || row.how === "turn" ? row.step - 1 : row.step;
    const before = pins.get(key);
    if (!before || after >= before.after) pins.set(key, { ...row, after });
  }
  for (const pin of pins.values()) {
    pin.stale = table.history.slice(pin.after).some(entry => pin.position !== undefined ? entry.position === pin.position :
      entry.actor === pin.seat || entry.target === pin.seat);
  }
  return pins;
}

// Who leads the next round, as settleRound() in economy-gems.mjs picks it from the open cards: the seat holding the -6
// trap, else the one holding the -4 trap, else the lead stays.
function nextLead(table) {
  const holder = value => table.seats.find(seat => seat.card?.kind === 4 && seat.card.value === value);
  return holder(-6) ?? holder(-4) ?? table.seats.find(seat => seat.lead);
}

// How a seat scored at the round end, from the open cards: the number times the buyers of the same kind; a trap costs
// its number. Answers null when that does not give the score the server counted.
function product(table, seat) {
  if (!seat.card) return null;
  if (seat.card.kind === 4) return seat.earn === seat.card.value ? { trap: true, buyers: [] } : null;
  const buyers = table.market.slice(0, BUYERS).flatMap((slot, position) => slot.card?.kind === seat.card.kind ? [position] : []);
  return seat.earn === seat.card.value * buyers.length ? { trap: false, buyers } : null;
}

const minus = value => String(value).replace("-", "−");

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

  // A card I saw, pinned to the slot or seat where I saw it: a small face-up card and a parchment tag saying when.
  // A stale pin is a faded, torn tag that says the place has exchanged since.
  function pin(slot, row, place) {
    const node = make("span", "gem-pin");
    node.id = "gem-pin-" + (row.position !== undefined ? "p" + row.position : "s" + row.seat);
    if (row.stale) node.dataset.stale = "";
    const when = row.step ? `${row.step}번째 교환 때` : "처음 받을 때";
    node.setAttribute("role", "img");
    node.setAttribute("aria-label", `${place} · ${when} 본 카드: ${KINDS[row.kind]} ${row.value}${row.stale ? " · 그 뒤 교환됨" : ""}`);
    const face = cardFace(row, "gem-pin-card");
    face.removeAttribute("role");
    face.removeAttribute("aria-label");
    const tag = make("span", "gem-pin-tag");
    tag.dataset.frame = row.stale ? MEMO_STALE : MEMO;
    tag.append(make("b", "", row.step ? `${row.step}번째` : "처음"), make("span", "", row.step ? "교환 때" : "받을 때"));
    if (row.stale) tag.append(make("small", "", "그 뒤 교환"));
    node.append(face, tag);
    slot.append(node);
    if (slot.tagName === "BUTTON") slot.setAttribute("aria-describedby", node.id);
    return node;
  }

  // The word on a slot I can exchange with. Under a pin the word would sit on the tag, so a pinned slot carries the
  // exchange icon in its free lower corner instead; the button's name says the same in both cases.
  function swapTag(slot, pinned) {
    if (!pinned) return slot.append(make("span", "gem-swap-tag", "교환"));
    const tag = make("span", "gem-swap-tag gem-swap-mini");
    tag.append(sprite(SWAP));
    slot.append(tag);
  }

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

  // The cards in play and how one scores, on a plaque over the market: a decision on the table rests on them.
  function catalogue(table) {
    const wrap = make("div", "gem-catalogue");
    // The brass plaque is cut in three so its ends keep their shape on a strip of any length.
    const plaque = make("span", "gem-catalogue-plaque");
    plaque.setAttribute("aria-hidden", "true");
    plaque.append(make("i"), make("i"), make("i"));
    wrap.append(plaque);
    const kinds = make("ul", "gem-catalogue-kinds");
    kinds.setAttribute("aria-label", `이번 판 카드 ${table.deck.flat().length}장`);
    for (const [kind, values] of table.deck.entries()) {
      if (!values.length) continue;
      const item = make("li", "gem-catalogue-kind");
      item.dataset.kind = kind;
      item.setAttribute("aria-label", `${KINDS[kind]} ${values.join(", ")}${kind === 0 ? ", 득점하면 피스 +1" : ""}`);
      item.append(sprite(kind, "gem-catalogue-card"), make("b", "", values.join("·").replaceAll("-", "−")));
      if (kind === 0) {
        const bonus = make("small", "gem-catalogue-piece");
        bonus.append(sprite(PIECE), "+1");
        item.append(bonus);
      }
      kinds.append(item);
    }
    // One line in pictures: my card's number times the buyer trays holding the same kind; the bin does not count.
    const rule = make("p", "gem-catalogue-rule");
    rule.setAttribute("role", "img");
    rule.setAttribute("aria-label", "득점은 내 카드 숫자 × 같은 종류 카드가 놓인 구매자 칸 수예요. 휴지통은 세지 않아요.");
    const card = make("span", "gem-catalogue-mine");
    card.append(sprite(BACK), make("b", "", "n"));
    const bin = make("span", "gem-catalogue-bin");
    bin.append(sprite(BIN));
    rule.append(card, make("span", "", "숫자 ×"), sprite(TRAY, "gem-catalogue-tray"), make("span", "", "같은 종류 수"), bin, make("span", "", "제외"));
    wrap.append(kinds, rule);
    return wrap;
  }

  function market(view, table, pins, sold) {
    const me = table.me;
    const row = make("div", "gem-market");
    // On my turn with a bomb in hand the market is out of reach: its slots fade beside the ones I can use.
    if (me?.isTurn && !me.canMarket && view.phase === "trade") row.dataset.locked = "";
    for (const [position, slot] of table.market.entries()) {
      const buyer = position < 3;
      const place = make("div", buyer ? "gem-place" : "gem-place gem-place-bin");
      place.append(sprite(buyer ? TRAY : BIN, "gem-place-art"));
      const swap = me?.isTurn && me.canMarket;
      const card = swap ? button("gem-slot", { type: "trade-market", position }) : make("div", "gem-slot");
      if (swap) card.setAttribute("aria-label", `${buyer ? `구매자 ${position + 1}` : "휴지통"} 카드와 교환`);
      card.dataset.place = position;
      card.append(cardFace(slot.card));
      const seen = view.phase === "trade" && pins.get("p" + position);
      if (seen) pin(card, seen, buyer ? `구매자 ${position + 1}` : "휴지통");
      if (swap) swapTag(card, seen);
      // At the round end a buyer that some seat scored from wears a wax stamp.
      if (buyer && view.phase === "round-end" && sold.has(position)) {
        place.dataset.sold = "";
        place.append(prop(SOLD, "gem-sold"));
      }
      place.append(card, make("strong", "gem-place-name", buyer ? `구매자 ${position + 1}` : "휴지통"));
      if (!buyer) place.append(make("small", "gem-hint gem-bin-note", "점수에 반영 안 됨"));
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

  // The seats stand in this round's exchange order once the cards are dealt, numbered from the lead.
  function seats(view, table, pins) {
    const me = table.me;
    const list = make("div", "gem-seats");
    const dealt = view.phase !== "bid";
    const settling = view.phase === "round-end";
    // At the round end the first-player marker moves to the next round's lead once the open cards decide it.
    const crown = settling && table.round < table.limit ? nextLead(table)?.id : table.seats.find(seat => seat.lead)?.id;
    for (const [index, seat] of (dealt ? roundOrder(table) : table.seats).entries()) {
      const own = seat.id === view.selfId;
      // On my turn the whole tile of a seat I can exchange with is the button, so a full table on a phone still gives
      // a target the size of the tile. Its parts are spans, as a button holds.
      const swap = dealt && me?.isTurn && !own && !seat.left;
      const item = swap ? button("gem-seat", { type: "trade-seat", target: seat.id }) : make("div", "gem-seat");
      if (swap) item.setAttribute("aria-label", `${seat.name} 님 카드와 교환`);
      if (seat.id === view.selfId) item.dataset.self = "";
      if (seat.id === table.turnOf) item.dataset.turn = "";
      if (seat.left) item.dataset.left = "";
      const head = make("span", "gem-seat-head");
      head.append(sprite(dealt && seat.id === crown ? LEAD : PAWN, "gem-pawn"));
      if (settling && seat.id === crown && !seat.lead) head.dataset.crowned = "";
      const text = make("span", "gem-seat-text");
      text.append(make("b", "", `${dealt ? index + 1 : seat.order}. ${seat.name}`));
      // Points and pieces are two pieces of one line: a narrow seat puts the pieces under the points.
      const stats = make("small");
      const points = make("span", "gem-stat");
      points.append(sprite(SCORE), `${seat.points}점`);
      const pieces = make("span", "gem-stat");
      pieces.append(sprite(PIECE), `${seat.pieces}`);
      stats.append(points, " ", pieces);
      text.append(stats);
      head.append(text);
      item.append(head);
      if (view.phase === "bid") {
        item.append(make("span", "gem-seat-state", !seat.bidder ? "재경매 대상 아님" : seat.sealed ? "입찰 봉인" : "입찰 중"));
      } else {
        const shown = seat.card ?? (own ? me?.card : null);
        const card = make("span", "gem-slot");
        card.dataset.seat = seat.id;
        card.append(cardFace(shown));
        const seen = view.phase === "trade" && !(own && me?.isTurn) && pins.get("s" + seat.id);
        if (seen) {
          const node = pin(card, seen, own ? "내 자리" : seat.name);
          if (swap) item.setAttribute("aria-describedby", node.id);
        }
        if (swap) swapTag(card, seen);
        item.append(card);
        // Whose final score my points multiply never changes: a mask chip on my seat, the sentence stays in the help.
        // While cards are exchanged my seat carries a pin, so the chip stands under the card instead of on it.
        if (own && me?.buddy) {
          const manito = make("span", "gem-mask-chip");
          manito.setAttribute("role", "img");
          manito.setAttribute("aria-label", `내 승점은 ${me.buddy} 님의 최종 승점에 곱해져요`);
          manito.title = `내 승점은 ${me.buddy} 님의 최종 승점에 곱해져요. 내 승점에 누구의 점수가 곱해지는지는 끝날 때 공개돼요.`;
          manito.append(sprite(MASK), make("b", "", `× ${me.buddy}`));
          if (view.phase === "trade") {
            manito.dataset.under = "";
            item.append(manito);
          } else card.append(manito);
        }
        const state = seat.left ? "자리 비움" : seat.id === table.turnOf ? "교환 차례" : seat.lead ? "선 플레이어" : "";
        if (state) {
          const note = make("span", "gem-seat-state", state);
          // On a narrow table the track carries the lead and the acting seat, so only an empty seat keeps its line.
          if (seat.left) note.dataset.left = "";
          item.append(note);
        }
        if (seat.earn !== undefined && seat.earn !== null) {
          // The settlement: how the card scored under it, then what the round brought.
          const how = product(table, seat);
          if (how) {
            const line = make("b", "gem-product display-text", how.trap ? minus(seat.card.value) : `${seat.card.value} × ${how.buyers.length}`);
            line.dataset.buyers = how.buyers.join(" ");
            if (how.trap) line.dataset.trap = "";
            line.setAttribute("aria-label", how.trap ? `폭탄 ${seat.card.value}점` : `${KINDS[seat.card.kind]} ${seat.card.value} × 같은 종류 구매자 ${how.buyers.length}장`);
            item.append(line);
          }
          const gain = seat.earn + (seat.bonus ?? 0);
          const result = make("span", "gem-result");
          const earned = make("span", "gem-earn", `${gain > 0 ? "+" : ""}${minus(gain)}점`);
          earned.dataset.tone = gain > 0 ? "good" : gain < 0 ? "bad" : "";
          result.append(earned);
          // The piece and the bomb bonus are tokens of their own, so a narrow seat drops them under the points.
          if (seat.piece) {
            const piece = make("span", "gem-bonus gem-bonus-piece");
            piece.setAttribute("role", "img");
            piece.setAttribute("aria-label", "피스 +1");
            piece.append(sprite(PIECE), "+1");
            result.append(piece);
          }
          if (seat.bonus) {
            const bonus = make("span", "gem-bonus");
            bonus.setAttribute("role", "img");
            bonus.setAttribute("aria-label", `폭탄을 남이 가져가 +${seat.bonus}`);
            bonus.title = `폭탄을 남이 가져가 +${seat.bonus}`;
            bonus.append(sprite(4), `+${seat.bonus}`);
            result.append(bonus);
          }
          item.append(result);
        }
      }
      list.append(item);
    }
    // A full table of up to nine traders draws its seats smaller so the market and my move stay in view.
    if (table.seats.length > 6) list.dataset.crowd = "";
    return list;
  }

  // This round's exchange order as pawns: the lead crowned, the arrows in the pass's direction, the acting seat lit,
  // the seats done in this pass sealed, who moves next and how many exchanges remain.
  function track(view, table) {
    const order = roundOrder(table);
    const count = order.length;
    const total = count * 2;
    const done = Math.min(table.history.length, total);
    const trading = view.phase === "trade";
    const run = [...order, ...[...order].reverse()];
    const reverse = trading ? Boolean(table.pass) : false;
    const inPass = trading ? done - (reverse ? count : 0) : count;
    const wrap = make("div", "gem-track");
    wrap.dataset.pass = reverse ? "reverse" : "forward";
    wrap.dataset.step = trading ? done + 1 : total;
    wrap.dataset.total = total;
    wrap.style.setProperty("--seats", count);
    const pawns = make("ol", "gem-track-pawns");
    pawns.setAttribute("aria-label", `이번 라운드 교환 순서 · ${reverse ? "2차 역순" : "1차 정순"}`);
    for (const [index, seat] of order.entries()) {
      if (index) {
        const arrow = make("li", "gem-track-arrow");
        arrow.setAttribute("aria-hidden", "true");
        arrow.append(prop(ARROW));
        pawns.append(arrow);
      }
      const at = reverse ? count - 1 - index : index;
      const now = trading && seat.id === table.turnOf;
      const item = make("li", "gem-track-pawn");
      item.dataset.seat = seat.id;
      if (now) item.dataset.state = "now";
      else if (at < inPass) item.dataset.state = "done";
      if (seat.id === view.selfId) item.dataset.self = "";
      item.setAttribute("aria-label", `${index + 1}번 ${seat.name}${seat.lead ? " · 선" : ""}${now ? " · 교환 중" : at < inPass ? " · 이번 차례 끝" : ""}`);
      item.append(sprite(seat.lead ? LEAD : PAWN, "gem-track-piece"), make("b", "", String(index + 1)));
      if (item.dataset.state === "done") item.append(prop(DONE, "gem-track-seal"));
      pawns.append(item);
    }
    const counter = make("p", "gem-track-count");
    const next = trading ? run[done + 1] : null;
    if (!trading) counter.append(make("b", "display-text", "교환 끝"));
    else if (done + 1 >= total) counter.append(make("b", "display-text", "마지막 교환"), make("small", "", `${total}/${total}`));
    else counter.append(make("b", "display-text", `${done + 1}/${total}`), make("small", "", "번째 교환"));
    const after = make("p", "gem-track-next");
    if (next) {
      after.append(make("small", "", done + 1 === count ? "다음 · 2차 시작" : "다음"), make("b", "", next.id === view.selfId ? "나" : next.name));
      if (next.id === view.selfId) after.dataset.self = "";
    } else if (trading) after.append(make("small", "", "끝나면"), make("b", "", "정산"));
    else if (table.round < table.limit) {
      const lead = nextLead(table);
      after.append(make("small", "", "다음 라운드 선"), make("b", "", lead?.id === view.selfId ? "나" : lead?.name ?? ""));
      after.prepend(sprite(LEAD, "gem-track-crown"));
      after.dataset.lead = "";
    } else after.append(make("small", "", "마지막 라운드"), make("b", "", "최종 결과로"));
    wrap.append(pawns, counter, after);
    return wrap;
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
    // During the bid there is no seat card to carry the mask chip, so the sentence stays here.
    if (me.buddy && view.phase === "bid") {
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
      const caption = make("h3", "gem-caption");
      // "내 수첩" never shortens; the rest of the caption gives way first on a narrow column.
      const title = make("span", "gem-notes-title");
      title.append(prop(NOTEBOOK, "gem-notes-icon"), make("b", "", "내 수첩"), make("span", "", " · 내가 직접 본 카드"));
      caption.append(title);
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

  // A peek turns the slot's card face up for a moment, with a sound and a sparkle, then settles into its pin.
  function reveal(row) {
    const slot = root.querySelector(`.gem-slot[data-place="${row.position}"]`);
    const pinned = slot?.querySelector(".gem-pin");
    if (!pinned || still()) return;
    const face = cardFace(row, "gem-reveal");
    face.removeAttribute("role");
    face.removeAttribute("aria-label");
    face.setAttribute("aria-hidden", "true");
    slot.append(face);
    pinned.classList.add("gem-pin-waiting");
    animate(face, "gem-flip");
    sound("reveal");
    burst(slot, "sparkle");
    setTimeout(() => {
      const from = face.getBoundingClientRect();
      face.remove();
      pinned.classList.remove("gem-pin-waiting");
      const small = pinned.querySelector(".gem-pin-card");
      if (!small?.isConnected) return;
      arrive(small, from, { scale: from.width / Math.max(1, small.getBoundingClientRect().width), duration: 420 });
      animate(pinned.querySelector(".gem-pin-tag"), "fx-pop");
    }, 1000);
  }

  // The round-end settlement, seat by seat in this round's order: the buyer trays that match light, take their stamp
  // and send a score gem to the seat; the product and the result come up under the card; a trap shakes and bursts.
  // It ends well inside the review time, and nothing of it plays under reduced motion.
  let settleRun = 0;
  function settle() {
    const run = ++settleRun;
    if (still()) return;
    const rows = [...root.querySelectorAll(".gem-seat")].filter(item => item.querySelector(".gem-result"));
    const places = [...root.querySelectorAll(".gem-market > .gem-place")];
    const step = Math.min(650, 7000 / Math.max(1, rows.length));
    const point = (box, size) => new DOMRect(box.left + box.width / 2 - size / 2, box.top + box.height / 2 - size / 2, size, size);
    root.classList.add("gem-settling");
    rows.forEach((item, index) => setTimeout(() => {
      if (run !== settleRun || !item.isConnected) return;
      const line = item.querySelector(".gem-product");
      const card = item.querySelector(".gem-slot .gem-card");
      const buyers = line?.dataset.buyers ? line.dataset.buyers.split(" ").map(Number) : [];
      const target = card.getBoundingClientRect();
      for (const position of buyers) {
        const place = places[position];
        if (!place) continue;
        place.classList.add("gem-stamped");
        animate(place, "gem-lit");
        fly(sprite(SCORE, "gem-flying"), point(place.querySelector(".gem-card").getBoundingClientRect(), 30), point(target, 30),
          { duration: 520, arc: 46 });
      }
      item.classList.add("gem-settled");
      if (line?.dataset.trap !== undefined) {
        const blast = prop(BLAST, "gem-blast");
        card.parentElement.append(blast);
        blast.addEventListener("animationend", () => blast.remove());
        animate(card, "fx-shake");
        burst(card, "shatter");
        sound("bad");
      } else sound(buyers.length ? "coin" : "tap");
      const earned = item.querySelector('.gem-earn[data-tone="good"]');
      if (earned && item.dataset.self !== undefined) burst(earned, "coins");
    }, 500 + index * step));
    setTimeout(() => {
      if (run !== settleRun) return;
      root.classList.remove("gem-settling");
      // The first-player marker lands on the next round's lead.
      animate(root.querySelector("[data-crowned] .gem-pawn"), "fx-pop");
      animate(root.querySelector(".gem-track-crown"), "fx-pop");
    }, 500 + rows.length * step + 400);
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

    const pins = sightings(table);
    const sold = new Set(view.phase === "round-end" ? table.seats.flatMap(seat => product(table, seat)?.buyers ?? []) : []);
    const nodes = [head];
    if (view.phase === "finished" && table.finals) nodes.push(finals(next, table));
    if (view.phase === "bid") nodes.push(bidding(next, table));
    // The plaque of the cards in play stands over the market; a wide stage moves it over the exchange order.
    if (table.market.length && table.deck && view.phase !== "finished") nodes.push(catalogue(table));
    if (table.market.length) nodes.push(market(next, table, pins, sold));
    if (view.phase === "trade" || view.phase === "round-end") nodes.push(track(next, table));
    nodes.push(seats(next, table, pins));
    if (table.me && view.phase !== "finished") nodes.push(mine(next, table));
    const notes = [];
    if (table.history?.length) notes.push(history(table));
    if (table.deck) notes.push(deck(table));
    // Any later drawing shows the settlement as it ends; only the change into the round end plays it.
    settleRun += 1;
    root.classList.remove("gem-settling");
    root.replaceChildren(...nodes);
    info.replaceChildren(...notes);

    const phaseChanged = previous && (previous.phase !== view.phase || previous.table.round !== table.round);
    if (!previous) for (const node of nodes) node.classList.add("match-enter");
    else if (phaseChanged) {
      animate(phase, "fx-swap");
      if (view.phase === "round-end") {
        sound("reveal");
        for (const card of root.querySelectorAll(".gem-card")) animate(card, "gem-flip");
        settle();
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
        animate(root.querySelector('.gem-track-pawn[data-state="now"]'), "fx-pop");
        animate(root.querySelector(".gem-track-count"), "fx-pop");
        if (table.me?.isTurn) animate(root.querySelector(".gem-card-large"), "gem-flip");
      }
      if (table.me?.notes?.length > (previous.table.me?.notes?.length ?? 0)) animate(root.querySelector(".gem-notes li:last-child"), "fx-glow");
      for (const row of (table.me?.seen ?? []).slice(previous.table.me?.seen?.length ?? 0)) {
        if (row.how === "peek") reveal(row);
        else animate(root.querySelector(`#gem-pin-${row.position !== undefined ? "p" + row.position : "s" + row.seat}`), "fx-pop");
      }
    }
  }

  return { update, destroy() { info.remove(); target.replaceChildren(); } };
}
