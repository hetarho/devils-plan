import { GAME_BY_ID } from "./catalog.js";
import { createGameArt } from "./catalogue-view.js";
import { FX, animate, atlasSprite, banner, burst, flash, fxSprite, rain, sound } from "./effects.js";
import { places, resettle } from "./motion.js";

const KIND = { main: "메인 매치", prison: "감옥 매치", exile: "유배지 매치", "exile-final": "유배지 최종전", trial: "신의 시험", final: "결승" };
// The piece token of the gems atlas, as the piece count in the site bar (public/app.js).
const PIECE_ATLAS = "/assets/matches/gems-atlas.webp";
const PIECE_TOKEN = 8;
const KIND_ICON = { main: FX.laurel, prison: FX.prison, exile: FX.exile, "exile-final": FX.exile, trial: FX.key, final: FX.swords };

function make(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function createTournamentView(root, { onBegin, onToken, onTrial, onRematch }) {
  let drawnKey, room, clockTimer, announced, deadline;

  const name = id => {
    const player = room.players.find(entry => entry.id === id);
    return player ? player.name + (id === room.selfId ? " (나)" : player.bot ? " (봇)" : "") : "나간 참가자";
  };

  function chip(id, extra) {
    const player = room.players.find(entry => entry.id === id);
    const node = make("span", "tour-chip");
    if (id === room.selfId) node.dataset.self = "";
    if (player?.bot) node.dataset.bot = "";
    node.append(make("b", "", name(id)));
    if (extra) node.append(make("small", "", extra));
    else if (player) {
      const pieces = make("small", "tour-pieces");
      pieces.append(atlasSprite(PIECE_ATLAS, PIECE_TOKEN), `피스 ${player.pieces}`);
      node.append(pieces);
    }
    return node;
  }

  function stakes(game, stage) {
    const fate = game.exileOpen ? "유배지로 가요" : "탈락해요";
    const lines = [];
    if (stage.kind === "main" && game.lastDay) {
      lines.push("1위는 결승에 바로 올라가요.");
      if (stage.losers) lines.push(`최하위 ${stage.losers}명은 ${fate}.`);
      lines.push("나머지는 감옥 매치에서 남은 결승 한 자리를 다퉈요.");
    } else if (stage.kind === "main") {
      lines.push("상위권은 생활동으로, 나머지는 감옥 매치로 가요.");
      lines.push(`하위 ${stage.losers}명은 ${fate}.`);
      lines.push("1위는 감옥동으로 갈 한 명을 생활동으로 데려올 수 있는 연맹의 징표를 받아요.");
    } else if (stage.kind === "prison" && game.lastDay) {
      lines.push("1위만 결승에 올라가고 나머지는 탈락해요.");
    } else if (stage.kind === "prison") {
      lines.push(`하위 ${stage.losers}명은 ${fate}.`, "살아남으면 내일 메인 매치에 나가요.");
    } else if (stage.kind === "exile") {
      lines.push(stage.reason === "final" ? "유배지 최종전에 나갈 두 명을 가려요." : "유배지 정원은 4명이라 새로 올 사람의 자리를 비워야 해요.");
      lines.push(`하위 ${stage.losers}명은 완전히 탈락해요.`);
    } else if (stage.kind === "exile-final") {
      lines.push("이긴 사람은 본선에 복귀하고, 진 사람은 탈락해요.");
    } else if (stage.kind === "trial") {
      lines.push("성공하면 본선 복귀와 피스 10개, 실패하면 그대로 탈락이에요.");
    } else if (stage.kind === "final") {
      const wins = stage.participants.map(id => `${name(id)} ${game.finalWins[id] ?? 0}승`).join(" · ");
      lines.push("세 경기 중 두 경기를 먼저 이기면 우승이에요.", wins);
    }
    return lines;
  }

  function outcome(game, entry, id) {
    if (entry.returned?.includes(id)) return ["복귀", "good"];
    if (entry.eliminated?.includes(id)) return ["탈락", "bad"];
    if (entry.exiled?.includes(id)) return ["유배지행", "bad"];
    if (entry.kind === "final") return entry.winner === id ? ["승리", "good"] : ["패배", ""];
    if (entry.kind === "trial") return entry.passed ? ["통과", "good"] : ["실패", "bad"];
    if (entry.kind === "exile") return ["잔류", ""];
    if (game.lastDay && (entry.kind === "main" || entry.kind === "prison") && game.finalists.includes(id)) return ["결승 진출", "good"];
    if (entry.living?.includes(id)) return ["생활동", "good"];
    if (entry.prison?.includes(id)) return ["감옥동", "warn"];
    return ["생존", "good"];
  }

  function line(entry) {
    const game = GAME_BY_ID.get(entry.gameId);
    if (entry.kind === "token") return `${entry.day}일차 · 연맹의 징표로 ${name(entry.target)} 님이 생활동으로 옮겼어요.`;
    if (entry.kind === "promote") return `${entry.day}일차 · 감옥 매치 정원에 맞춰 ${entry.moved.map(name).join(", ")} 님이 생활동으로 옮겼어요.`;
    if (entry.kind === "return") return `${entry.day}일차 · ${entry.returned.map(name).join(", ")} 님이 유배지에서 돌아왔어요.`;
    const parts = [`${entry.day}일차 ${KIND[entry.kind]}${entry.round ? ` ${entry.round}차전` : ""} · ${game?.name ?? ""}`];
    if (entry.kind === "trial") parts.push(`${name(entry.ranking[0])} ${entry.passed ? "통과" : "실패"}`);
    else parts.push(`1위 ${name(entry.ranking[0])}`);
    if (entry.exiled?.length) parts.push(`유배지행 ${entry.exiled.map(name).join(", ")}`);
    if (entry.eliminated?.length && entry.kind !== "trial") parts.push(`탈락 ${entry.eliminated.map(name).join(", ")}`);
    if (entry.returned?.length && entry.kind !== "trial") parts.push(`복귀 ${entry.returned.map(name).join(", ")}`);
    return parts.join(" · ");
  }

  function status(game) {
    const id = room.selfId;
    if (game.champion === id) return ["우승", FX.crown];
    if (game.finalists.includes(id)) return ["결승 진출", FX.swords];
    if (game.out.some(entry => entry.id === id)) return ["탈락 · 관전 중", FX.cracked];
    if (game.exile.includes(id)) return ["유배지 대기", FX.exile];
    if (game.living.includes(id)) return ["생활동", FX.living];
    if (game.prison.includes(id)) return ["감옥동", FX.prison];
    return ["생존 중", FX.laurel];
  }

  function button(label, className, handler) {
    const node = make("button", "frame " + className, label);
    node.type = "button";
    node.addEventListener("click", () => handler(node));
    return node;
  }

  function stageCard(game) {
    const host = room.hostId === room.selfId;
    const card = make("div", "frame panel tour-stage");
    if (game.phase === "done") {
      card.classList.add("tour-champion");
      card.append(fxSprite(FX.trophy, "tour-trophy"), make("p", "tour-kind", "최종 우승"),
        make("h2", "display-text tour-champion-name", game.champion ? name(game.champion) : "우승자 없음"));
      const list = make("ol", "tour-standings");
      for (const [index, id] of game.standings.entries()) {
        const item = make("li");
        item.append(make("span", "tour-rank", `${index + 1}위`), chip(id));
        list.append(item);
      }
      card.append(list);
      if (host) card.append(button("대기실로 돌아가기", "primary full", onRematch));
      else card.append(make("p", "subtle", "방장이 대기실로 돌아갈 때까지 기다려 주세요."));
      return card;
    }
    if (game.token) {
      const mine = game.token.holder === room.selfId;
      card.classList.add("tour-token");
      card.append(fxSprite(FX.key, "tour-emblem"));
      const body = make("div", "tour-stage-body");
      body.append(make("p", "tour-kind", "연맹의 징표"),
        make("h2", "display-text", mine ? "누구를 생활동으로 데려올까요?" : `${name(game.token.holder)} 님이 고르는 중이에요`),
        make("p", "subtle", game.token.required ? "감옥 매치 자리가 모자라서 이번에는 한 명을 꼭 데려와야 해요." :
          "메인 매치 1위는 감옥동으로 갈 한 명을 생활동으로 옮길 수 있어요. 쓰지 않아도 괜찮아요."));
      const clock = make("p", "observation-clock tour-clock");
      clock.dataset.clock = "";
      body.append(clock);
      if (mine) {
        const list = make("div", "tour-choices");
        for (const id of game.token.candidates) list.append(button(name(id), "secondary", node => onToken(node, id)));
        if (!game.token.required) list.append(button("쓰지 않기", "secondary tour-skip", node => onToken(node, null)));
        body.append(list);
      }
      card.append(body);
      return card;
    }
    const stage = game.stage;
    if (!stage) return card;
    const info = GAME_BY_ID.get(stage.gameId);
    const bots = stage.participants.every(id => room.players.find(player => player.id === id)?.bot);
    card.append(createGameArt(info));
    const body = make("div", "tour-stage-body");
    const kind = make("p", "tour-kind");
    kind.append(fxSprite(KIND_ICON[stage.kind], "tour-kind-icon"), `${KIND[stage.kind]}${stage.round ? ` ${stage.round}차전` : ""}`);
    body.append(kind, make("h2", "display-text", info.name), make("p", "subtle", info.description));
    const rules = make("ul", "tour-stakes");
    for (const text of stakes(game, stage)) rules.append(make("li", "", text));
    body.append(rules);
    const seats = make("div", "tour-chips");
    seats.append(...stage.participants.map(id => chip(id)));
    body.append(make("p", "tour-caption", `출전 ${stage.participants.length}명`), seats);
    if (host) {
      const label = stage.kind === "trial" ? "신의 시험 시작" : bots ? "결과 보기" : "매치 시작";
      body.append(button(label, "primary full tour-begin", onBegin));
      if (bots) body.append(make("p", "subtle", "컴퓨터끼리 치르는 매치라 결과만 바로 보여 줘요."));
    } else body.append(make("p", "subtle", "방장이 매치를 시작하기를 기다리는 중이에요."));
    if (game.canTryTrial) {
      const trial = make("div", "frame tour-trial");
      trial.append(fxSprite(FX.key, "tour-trial-icon"), make("p", "", "유배지에 숨겨진 신의 시험에 도전할 수 있어요. 성공하면 피스 10개와 함께 복귀하고, 실패하면 탈락해요. 하루에 한 명만 도전할 수 있고, 토너먼트에서 단 한 명만 통과할 수 있어요."),
        button("신의 시험 도전", "secondary", onTrial));
      body.append(trial);
    }
    card.append(body);
    return card;
  }

  function resultCard(game) {
    const entry = game.lastResult;
    if (!entry?.ranking) return null;
    const info = GAME_BY_ID.get(entry.gameId);
    const card = make("div", "frame panel tour-result");
    card.append(make("h2", "", `${entry.day}일차 ${KIND[entry.kind]}${entry.round ? ` ${entry.round}차전` : ""} 결과 · ${info?.name ?? ""}`));
    if (entry.simulated) card.append(make("p", "subtle", "컴퓨터끼리 치른 매치예요."));
    const list = make("ol", "tour-ranking");
    for (const [index, id] of entry.ranking.entries()) {
      const item = make("li");
      const [label, tone] = outcome(game, entry, id);
      const badge = make("span", "tour-badge", label);
      if (tone) badge.dataset.tone = tone;
      const who = make("div", "tour-who");
      who.append(make("b", "", name(id)));
      if (entry.notes?.[id]) who.append(make("small", "", entry.notes[id]));
      if (id === room.selfId) item.dataset.self = "";
      item.style.animationDelay = `${Math.min(index, 10) * 70}ms`;
      item.append(make("span", "tour-rank", `${index + 1}`), who, badge);
      list.append(item);
    }
    card.append(list);
    return card;
  }

  function zones(game) {
    const list = [];
    const closing = ["final", "done"].includes(game.phase);
    if (game.finalists.length) list.push(["final", game.champion ? "우승" : "결승 진출", game.champion ? FX.crown : FX.swords, game.finalists]);
    if (!closing && (game.living.length || game.prison.length)) {
      // On the last day the main-match winner already stands under "결승 진출".
      const living = game.living.filter(id => !game.finalists.includes(id));
      if (living.length || !game.finalists.length) list.push(["living", "생활동", FX.living, living]);
      list.push(["prison", "감옥동", FX.prison, game.prison]);
    } else if (!closing && game.alive.length) list.push(["alive", "본선 참가자", FX.laurel, game.alive]);
    if (game.exileOpen || game.exile.length) list.push(["exile", `유배지 ${game.exile.length} / 4`, FX.exile, game.exile]);
    list.push(["out", "탈락", FX.cracked, [...game.out].reverse().map(entry => entry.id)]);
    const wrap = make("div", "tour-zones");
    for (const [key, title, icon, ids] of list) {
      const zone = make("section", "frame tour-zone");
      zone.dataset.zone = key;
      const head = make("h3", "tour-zone-title");
      head.append(fxSprite(icon, "tour-zone-icon"), title, make("small", "", `${ids.length}명`));
      const chips = make("div", "tour-chips");
      if (ids.length) chips.append(...ids.map(id => {
        const seat = chip(id);
        seat.dataset.seat = id;
        return seat;
      }));
      else chips.append(make("span", "subtle", key === "out" ? "아직 탈락자가 없어요." : "비어 있어요."));
      zone.append(head, chips);
      wrap.append(zone);
    }
    return wrap;
  }

  function announce(game, previous) {
    const self = room.selfId;
    if (!previous) {
      if (game.day === 1 && !game.log.length) {
        banner({ title: "토너먼트", detail: `${game.size}명 중 단 한 명만 살아남아요`, icon: FX.swords, sound: "drum", hold: 1500 });
      }
      return;
    }
    const entry = game.lastResult;
    if (entry?.ranking && JSON.stringify(entry) !== JSON.stringify(previous.lastResult)) {
      if (entry.eliminated?.includes(self)) {
        banner({ title: "탈락", detail: "여기까지예요. 남은 경기를 지켜볼 수 있어요.", icon: FX.cracked, tone: "red", sound: "out", effect: "shatter", hold: 1700 });
        flash("red");
      } else if (entry.exiled?.includes(self)) {
        banner({ title: "유배지행", detail: "아직 돌아올 기회가 남아 있어요.", icon: FX.exile, tone: "red", sound: "lose", hold: 1700 });
        flash("red");
      } else if (entry.returned?.includes(self)) {
        banner({ title: "본선 복귀", detail: "유배지에서 돌아왔어요!", icon: FX.key, tone: "green", sound: "win", effect: "confetti", hold: 1700 });
      } else if (entry.kind === "final" && entry.winner === self) {
        banner({ title: `결승 ${entry.round}차전 승리`, icon: FX.swords, sound: "good", effect: "sparkle" });
      } else if (entry.ranking.includes(self) && entry.living?.includes(self)) {
        banner({ title: game.finalists.includes(self) ? "결승 진출" : "생활동", detail: entry.ranking[0] === self ? "1위로 통과했어요!" : "편안한 밤을 보내요.",
          icon: game.finalists.includes(self) ? FX.swords : FX.living, sound: "good", effect: entry.ranking[0] === self ? "confetti" : "sparkle" });
      } else if (entry.ranking.includes(self) && entry.prison?.includes(self)) {
        banner({ title: game.finalists.includes(self) ? "결승 진출" : game.lastDay && entry.kind === "prison" ? "생존" : "감옥동",
          detail: entry.kind === "main" ? "감옥 매치에서 살아남아야 해요." : "살아남았어요!", icon: FX.prison,
          tone: entry.kind === "main" ? "red" : "green", sound: entry.kind === "main" ? "lose" : "good" });
      } else if (entry.ranking.includes(self)) {
        banner({ title: "생존", icon: FX.laurel, tone: "green", sound: "good", effect: "sparkle" });
      } else {
        const gone = [...(entry.eliminated ?? []), ...(entry.exiled ?? [])].map(name).join(", ");
        banner({ title: "결과 발표", detail: gone ? `${gone} ${entry.exiled?.length ? "유배지행" : "탈락"}` : KIND[entry.kind], icon: KIND_ICON[entry.kind], sound: "reveal" });
      }
    }
    if (game.champion && !previous.champion) {
      banner({ title: game.champion === self ? "우승!" : "우승자 탄생", detail: name(game.champion), icon: FX.crown, sound: "win", hold: 2200, fresh: true,
        effect: crest => { burst(crest, "crown"); rain(3.2, [FX.sparkle, FX.coin]); } });
    } else if (game.day !== previous.day) {
      banner({ title: `${game.day}일차`, detail: game.lastDay ? "결승 진출자 두 명을 가리는 마지막 날" : "새로운 하루가 시작됐어요", icon: FX.laurel, sound: "drum" });
    }
    if (game.token?.holder === self && !previous.token) {
      banner({ title: "연맹의 징표", detail: "한 명을 생활동으로 데려올 수 있어요", icon: FX.key, sound: "coin", effect: "coins" });
    }
  }

  function tick() {
    clearTimeout(clockTimer);
    const clock = root.querySelector("[data-clock]");
    if (!clock || deadline === undefined) return;
    const left = Math.max(0, Math.ceil((deadline - performance.now()) / 1000));
    clock.textContent = `${left}초 뒤에는 ${room.tournament.token?.required ? "가장 순위가 높은 사람이 자동으로 옮겨져요" : "쓰지 않은 것으로 처리돼요"}.`;
    if (left > 0) clockTimer = setTimeout(tick, 250);
  }

  return {
    update(next, serverTime) {
      room = next;
      const game = room.tournament;
      const key = JSON.stringify([game, room.hostId, room.players.map(player => [player.id, player.name, player.pieces])]);
      const due = game.tokenDueAt === undefined ? undefined : performance.now() + (game.tokenDueAt - serverTime);
      // Small differences in latency do not move the countdown, so its seconds never step back.
      if (due === undefined || deadline === undefined || Math.abs(due - deadline) > 500) deadline = due;
      // An unchanged state is not drawn again, but its countdown restarts from the fresh server time.
      if (key === drawnKey) return tick();
      const previous = announced;

      const [label, icon] = status(game);
      const heading = make("header", "tour-top");
      const day = make("div", "tour-day display-text", game.phase === "done" ? "종료" : ["final"].includes(game.phase) ? "결승" : `${game.day}일차`);
      const titles = make("div", "tour-titles");
      const stage = game.stage;
      const title = make("h1", "", game.phase === "done" ? "토너먼트 결과" : game.token ? "연맹의 징표" :
        stage ? `${KIND[stage.kind]} · ${GAME_BY_ID.get(stage.gameId).name}` : "토너먼트");
      title.id = "tournament-heading";
      title.tabIndex = -1;
      titles.append(title, make("p", "subtle", `${room.settings.title} · 참가 ${game.size}명 · 생존 ${game.size - game.out.length - game.exile.length}명`));
      const me = make("div", "frame tour-me");
      const mine = room.players.find(player => player.id === room.selfId);
      me.append(fxSprite(icon, "tour-me-icon"), make("b", "", label), make("small", "", `피스 ${mine?.pieces ?? 0}개`));
      heading.append(day, titles, me);

      const main = make("div", "tour-main");
      main.append(stageCard(game));
      const result = resultCard(game);
      if (result) main.append(result);
      const side = make("div", "tour-side");
      side.append(zones(game));
      const lines = game.log.filter(entry => entry.kind !== "trial" || entry.ranking).slice(-6).reverse();
      if (lines.length) {
        const log = make("section", "frame tour-log");
        log.append(make("h3", "tour-zone-title", "지난 기록"));
        const list = make("ul");
        for (const entry of lines) list.append(make("li", "", line(entry)));
        log.append(list);
        side.append(log);
      }
      const layout = make("div", "tour-layout");
      layout.append(main, side);
      const focused = root.contains(document.activeElement);
      // Players walk from one house to another when a day settles.
      const seatKey = node => node.dataset.seat;
      const was = places(root.querySelectorAll("[data-seat]"), seatKey);
      root.replaceChildren(heading, layout);
      // Only a finished draw counts: a draw that threw is tried again with the same state.
      drawnKey = key;
      announced = { code: room.code, game };
      try {
        announce(game, previous?.code === room.code ? previous.game : undefined);
      } catch (error) {
        console.error("Unable to announce the tournament change", error);
      }
      resettle(root.querySelectorAll("[data-seat]"), was, seatKey, { duration: 520 });
      if (focused) title.focus({ preventScroll: true });
      if (previous && previous.game?.day !== game.day) animate(day, "fx-pop");
      tick();
    },
    destroy() {
      clearTimeout(clockTimer);
      drawnKey = undefined;
      announced = undefined;
      root.replaceChildren();
    },
  };
}
