import { botLevel, botDueAt, scheduleBots } from "../bot-level.mjs";
import { range, sum } from "../toolkit.mjs";
import { engineGame, step, botDelay, seatFor, seatName, control, group, board, finish, validIndex } from "./private-common.mjs";

const suits = ["♠", "♥", "♣", "♦"];
const deck = suits.flatMap((suit, i) => range(13).map(offset => ({ suit, rank: offset + 2, tone: i % 2 ? "red" : "ink" })));
const face = ({ suit, rank }) => `${suit} ${({11:"J",12:"Q",13:"K",14:"A"})[rank] ?? rank}`;
const pokerNames = ["하이 카드", "원 페어", "투 페어", "트리플", "스트레이트", "플러시", "풀 하우스", "포 카드", "스트레이트 플러시"];

function handRank(cards) {
  const counts = new Map();
  for (const card of cards) counts.set(card.rank, (counts.get(card.rank) ?? 0) + 1);
  const groups = [...counts.entries()].sort(([a, n], [b, m]) => m - n || b - a);
  const rankValues = groups.map(([rank]) => rank);
  const [head, second, , , tail] = rankValues;
  const [count, next = 0] = groups.map(([, n]) => n);
  const straight = groups.length === 5 ? head - tail === 4 ? head : head === 14 && second === 5 && tail === 2 ? 5 : 0 : 0;
  const flush = cards.every(card => card.suit === cards[0].suit);
  const category = straight && flush ? 8 : count === 4 ? 7 : count === 3 && next === 2 ? 6 : flush ? 5 :
    straight ? 4 : count === 3 ? 3 : next === 2 ? 2 : count === 2 ? 1 : 0;
  const values = straight ? [straight] : rankValues;
  return { name: pokerNames[category], value: range(5).reduce((score, i) => score * 15 + (values[i] ?? 0), category) };
}

function pokerDeal(game, now) {
  if (!game.challenger) {
    game.challenger = game.ladder.slice(-2).find(id => !game.challenged.has(id) && game.ladder.indexOf(id) > 0);
  }
  if (!game.challenger) {
    finish(game, Object.fromEntries(game.ladder.map((id, index) => [id, 1 - index / Math.max(1, game.ladder.length - 1)])),
      Object.fromEntries(game.ladder.map((id, index) => [id, `사다리 ${index + 1}위`])));
    return;
  }
  const rank = game.ladder.indexOf(game.challenger);
  game.challenged.add(game.challenger);
  game.duel = [game.challenger, game.ladder[rank - 1]];
  const cards = game.random.shuffle(deck);
  game.open = cards.slice(0, 16);
  game.shared = cards.slice(16, 19);
  game.marks = Object.fromEntries(game.duel.map(id => [id, []]));
  game.locked = new Set();
  game.round += 1;
  step(game, "observe", now, game.difficulty === "easy" ? 24000 : game.difficulty === "hard" ? 14000 : 20000);
}

function pokerReveal(game, now) {
  const finalHands = game.duel.map(id => {
    const choices = game.marks[id];
    const hand = choices.map(index => game.open[index]);
    return { id, marks: [...choices], hand, rank: hand.length === 2 ? handRank(game.shared.concat(hand)) : { name: "미완성", value: -1 } };
  });
  const [challenger, defender] = finalHands;
  const diff = challenger.rank.value - defender.rank.value;
  const winner = diff > 0 ? challenger.id : diff < 0 ? defender.id : null;
  if (winner === challenger.id) {
    const index = game.ladder.indexOf(challenger.id);
    game.ladder.splice(index - 1, 2, challenger.id, defender.id);
    if (index === 1) game.challenger = null;
  } else if (winner === defender.id || challenger.rank.value < 0) game.challenger = null;
  game.last = { finalHands, winner };
  step(game, "reveal", now, 6500);
}

function botPoker(game, id) {
  const candidate = game.random.shuffle(range(game.open.length));
  const difficulty = botLevel(seatFor(game, id), game.botDifficulty);
  const likely = candidate.slice(0, difficulty === "easy" ? 4 : difficulty === "hard" ? 14 : 8);
  const pairs = likely.flatMap((a, i) => likely.slice(i + 1).map(b => [a, b]));
  pairs.sort((a, b) => handRank(game.shared.concat(b.map(i => game.open[i]))).value -
    handRank(game.shared.concat(a.map(i => game.open[i]))).value);
  game.marks[id] = pairs[0];
  game.locked.add(id);
}

const poker = {
  minimumPlayers: 2,
  create(options) {
    const game = engineGame(options, true);
    const ids = game.seats.map(seat => seat.id);
    const initial = Array.isArray(options.initialLadder) ? options.initialLadder : [];
    game.ladder = initial.length && initial.every(id => ids.includes(id)) && new Set(initial).size === initial.length ?
      [...initial, ...ids.filter(id => !initial.includes(id))] : game.random.shuffle(ids);
    game.challenged = new Set();
    pokerDeal(game, options.now);
    return game;
  },
  view(game, id) {
    const showCards = game.phase === "observe";
    const eligible = game.phase === "mark" && game.duel.includes(id) && !game.locked.has(id);
    const marks = game.marks?.[id] ?? [];
    const revealed = ["reveal", "finished"].includes(game.phase) && game.last;
    const faces = board("16장 테이블", 4, game.open.map((card, index) => ({
      text: showCards ? face(card) : marks.includes(index) ? `${index + 1} · 마커` : index + 1,
      tone: showCards ? card.tone : marks.includes(index) ? "gold" : "card-back",
      ...(eligible && { action: { type: "mark", index }, drop: { index } }),
    })), "card-board");
    const ladder = board("사다리 순위", Math.min(4, game.ladder.length), game.ladder.map((playerId, index) => ({
      text: `${index + 1}위 ${seatName(game, playerId)}`, detail: game.duel.includes(playerId) ? "대결석" : "관전석",
    })));
    return {
      title: showCards ? "카드 위치를 기억하세요" : game.phase === "mark" ? "뒤집힌 카드에 마커 놓기" : "포커 대결 결과",
      phase: game.phase, dueAt: game.dueAt,
      help: `${game.duel.map(playerId => seatName(game, playerId)).join(" ↔ ")}. 게임 중에는 상대의 마커가 비공개입니다.`,
      boards: [ladder, faces, ...(!showCards ? [board("공용 카드", 3, game.shared.map(card => ({ text: face(card), tone: card.tone })), "card-board")] : []),
        ...(revealed ? [board(revealed.winner ? `${seatName(game, revealed.winner)} 승` : "동률 · 다시 섞습니다", 2,
          revealed.finalHands.map(entry => ({ text: `${seatName(game, entry.id)} · ${entry.rank.name}`, detail: entry.hand.map(face).join("  ") })))] : [])],
      groups: eligible ? [group(`내 마커 · ${2 - marks.length}개 남음`, marks.length === 2 ?
        [control("두 장 고정", { type: "lock" }, "gold")] :
        [{ label: "마커", detail: "뒤집힌 카드 위에 놓기", tone: "gold", drag: { type: "mark" } }])] : [],
    };
  },
  act(game, id, value, now) {
    if (!value || !game.duel.includes(id) || game.phase !== "mark" || game.locked.has(id)) return false;
    const marked = game.marks[id];
    if (value.type === "mark" && validIndex(value.index, game.open.length)) {
      const index = marked.indexOf(value.index);
      if (index >= 0) marked.splice(index, 1);
      else if (marked.length < 2) marked.push(value.index);
      else return false;
      return true;
    }
    if (value.type !== "lock" || marked.length !== 2) return false;
    game.locked.add(id);
    if (game.locked.size === 2) pokerReveal(game, now);
    return true;
  },
  advance(game, now) {
    if (game.phase === "observe" && now >= game.dueAt) step(game, "mark", now, 60000, botDelay(game));
    if (game.phase === "mark") {
      for (const id of game.duel) if (seatFor(game, id)?.bot && now >= botDueAt(game, seatFor(game, id)) && !game.locked.has(id)) botPoker(game, id);
    }
    if (game.phase === "mark" && (now >= game.dueAt || game.locked.size === 2)) pokerReveal(game, now);
    if (game.phase === "reveal" && now >= game.dueAt) pokerDeal(game, now);
  },
  leave(game, id, now) {
    const seat = seatFor(game, id);
    if (!seat) return;
    seat.left = true;
    game.ladder = game.ladder.filter(value => value !== id);
    if (game.ladder.length < 2) {
      finish(game, Object.fromEntries(game.ladder.map(value => [value, 1])));
    } else if (game.duel.includes(id)) {
      game.challenger = null;
      pokerDeal(game, now);
    }
  },
};

const forms = ["◆", "●", "▲", "■", "⬟"];
const colors = ["amber", "purple", "mint", "blue", "red"];
const colorNames = ["황동색", "보라색", "청록색", "파란색", "붉은색"];

function makeCode(game) {
  const size = game.difficulty === "easy" ? 20 : 26;
  const deck = game.random.shuffle(range(size).map(i => i + 1)).map((number, i) => ({
    id: String.fromCharCode(65 + i), number, color: game.random.int(0, 4), form: game.random.int(0, 4),
  }));
  const ordered = [...deck].sort((a, b) => a.number - b.number);
  const chosen = game.random.shuffle(ordered).slice(0, 4).sort((a, b) => a.number - b.number);
  const clues = [
    ["번호 합", cards => sum(cards.map(card => card.number))],
    ["가장 큰 번호와 가장 작은 번호의 차", cards => cards[3].number - cards[0].number],
    ["홀수 카드 수", cards => cards.filter(card => card.number % 2).length],
    ["서로 다른 색 수", cards => new Set(cards.map(card => card.color)).size],
    ["서로 다른 도형 수", cards => new Set(cards.map(card => card.form)).size],
    ["가운데 두 번호의 합", cards => cards[1].number + cards[2].number],
  ];
  const rules = clues.map(([label, evaluate]) => ({ label, evaluate, value: evaluate(chosen) }));
  let solutions = [];
  for (let a = 0; a < size - 3; a += 1) for (let b = a + 1; b < size - 2; b += 1) {
    for (let c = b + 1; c < size - 1; c += 1) for (let d = c + 1; d < size; d += 1) {
      const cards = [ordered[a], ordered[b], ordered[c], ordered[d]];
      if (rules.every(rule => rule.evaluate(cards) === rule.value)) solutions.push(cards);
    }
  }
  const positional = chosen.flatMap(({ color, form, number }, index) => [
    { label: `번호가 작은 순서 ${index + 1}번째 색`, evaluate: cards => colorNames[cards[index].color], value: colorNames[color] },
    { label: `번호가 작은 순서 ${index + 1}번째 모양`, evaluate: cards => forms[cards[index].form], value: forms[form] },
    { label: `번호가 작은 순서 ${index + 1}번째 번호`, evaluate: cards => cards[index].number, value: number },
  ]);
  for (const rule of positional) {
    if (solutions.length === 1) break;
    const narrowed = solutions.filter(cards => rule.evaluate(cards) === rule.value);
    if (narrowed.length < solutions.length) rules.push(rule);
    solutions = narrowed;
  }
  return { deck, solution: solutions[0].map(card => card.id).sort().join(""), rules };
}

function codeRound(game, now) {
  const eligible = game.seats.filter(seat => !seat.left && !seat.solved);
  if (!eligible.length || (game.seats.length > 1 && eligible.length === 1) || game.round >= game.limit) {
    finish(game, Object.fromEntries(game.seats.map(seat => [
      seat.id, seat.solved ? (game.qualified.length ? 1 - game.qualified.indexOf(seat.id) / (game.seats.length * 2) : 1) : 0,
    ])));
    return;
  }
  game.round += 1;
  game.layout = makeCode(game);
  game.buzz = null;
  game.waiting = new Set();
  game.marks = Object.fromEntries(eligible.map(seat => [seat.id, Array(4).fill(null)]));
  step(game, "deduce", now, 180000, botDelay(game) * 4);
}

function checkCode(game, id, now) {
  const marks = game.marks[id];
  const correct = marks.every(Boolean) && marks.join("") === game.layout.solution;
  const seat = seatFor(game, id);
  game.activity = { player: seat.name, code: marks.filter(Boolean).join(" · "), correct };
  game.buzz = null;
  if (correct) {
    seat.solved = true;
    game.qualified.push(id);
    step(game, "pause", now, 4700);
  } else {
    game.waiting.add(id);
    const remaining = game.seats.some(player => !player.left && !player.solved && !game.waiting.has(player.id));
    if (remaining) {
      game.phase = "deduce";
      game.turn += 1;
      scheduleBots(game, now, 4000);
      game.dueAt = Math.max(now + 15000, game.roundDue);
    } else step(game, "pause", now, 4200);
  }
}

const code = {
  create(options) {
    const game = engineGame(options);
    game.limit = 3;
    game.qualified = [];
    codeRound(game, options.now);
    return game;
  },
  view(game, id) {
    const marks = game.marks?.[id] ?? [];
    const seat = seatFor(game, id);
    const canMark = seat && !seat.solved && !game.waiting.has(id) && (game.phase === "deduce" || game.buzz === id);
    const activity = game.activity;
    const boards = [
      board("단서 카드", 3, game.layout.rules.map(rule => ({ text: rule.label, detail: String(rule.value), tone: "blue" }))),
      board("공개 카드", 7, game.layout.deck.map(card => ({
        text: `${card.id}   ${forms[card.form]}`, detail: String(card.number), tone: colors[card.color],
        ...(canMark && { drag: { type: "place", card: card.id }, action: { type: "pick", card: card.id } }),
      })), "card-board"),
      ...(marks.length ? [board("내 등록대 · 알파벳순", 4, marks.map((mark, index) => ({
        text: mark ?? "빈 슬롯", tone: mark ? "gold" : "empty",
        ...(canMark && { drop: { index }, ...(mark && { action: { type: "remove", index } }) }),
      })), "card-board")] : []),
      board("생존 확정 · 잠금", Math.min(4, game.seats.length), game.seats.map(player => ({
        text: player.name, detail: player.solved ? "생존 확정" : game.waiting?.has(player.id) ? "다음 라운드 대기" : "추리 중",
      }))),
      ...(activity ? [board("최근 공개 기록", 1, [{ text: activity.player + (activity.correct ? " 성공" : " 실패"), detail: activity.code }])] : []),
    ];
    return {
      title: game.phase === "buzz" ? `${seatName(game, game.buzz)}의 등록 시간` : game.phase === "pause" ? "공개 판정" : "카드 단서를 맞춰 버저를 누르세요",
      phase: game.phase, dueAt: game.dueAt, help: "공개 카드를 골라 네 칸 등록대에 놓으세요. 버저를 누르면 10초 안에 등록할 수 있습니다.",
      boards, groups: canMark && game.phase === "deduce" ? [group("버저", [control("버저 누르기", { type: "buzz" }, "gold")])] :
        game.buzz === id && marks.every(Boolean) ? [group("등록", [control("코드 카드 네 장 등록", { type: "lock" }, "gold")])] : [],
    };
  },
  act(game, id, move, now) {
    const player = seatFor(game, id);
    if (!move || !player || player.solved || game.waiting.has(id) ||
        (game.phase !== "deduce" && !(game.phase === "buzz" && game.buzz === id))) return false;
    const marks = game.marks[id];
    if (move.type === "buzz" && game.phase === "deduce") {
      game.buzz = id;
      game.roundDue = game.dueAt;
      step(game, "buzz", now, 10000);
      return true;
    }
    if (move.type === "lock" && game.buzz === id && marks.every(Boolean)) {
      checkCode(game, id, now);
      return true;
    }
    if (move.type === "remove" && validIndex(move.index, marks.length) && marks[move.index]) {
      marks[move.index] = null;
      return true;
    }
    if (!["pick", "place"].includes(move.type) || !game.layout.deck.some(card => card.id === move.card)) return false;
    const existing = marks.indexOf(move.card);
    if (move.type === "pick" && existing >= 0) {
      marks[existing] = null;
      return true;
    }
    const index = move.type === "place" ? move.index : marks.indexOf(null);
    if (!validIndex(index, marks.length)) return false;
    if (existing >= 0) marks[existing] = null;
    marks[index] = move.card;
    return true;
  },
  advance(game, now) {
    if (game.phase === "buzz" && now >= game.dueAt) {
      game.marks[game.buzz].fill(null);
      checkCode(game, game.buzz, now);
    }
    if (game.phase === "deduce" && now < game.dueAt) {
      const bot = game.seats.find(seat => seat.bot && !seat.solved && !seat.left && !game.waiting.has(seat.id) && now >= botDueAt(game, seat));
      if (bot) {
        code.act(game, bot.id, { type: "buzz" }, now);
        const difficulty = botLevel(bot, game.botDifficulty);
        const best = difficulty === "hard" || game.random.int(1, 4) <= (difficulty === "easy" ? 1 : 3);
        game.marks[bot.id] = best ? [...game.layout.solution] : game.random.shuffle(game.layout.deck).slice(0, 4).map(card => card.id).sort();
        checkCode(game, bot.id, now);
      }
    }
    if (game.phase === "deduce" && now >= game.dueAt) step(game, "pause", now, 4500);
    if (game.phase === "pause" && now >= game.dueAt) codeRound(game, now);
  },
  leave(game, id, now) {
    const player = seatFor(game, id);
    if (!player) return;
    player.left = true;
    if (game.buzz === id) {
      game.buzz = null;
      step(game, "deduce", now, 10000);
    }
  },
};

export const cardMatches = { "memory-hands": poker, "secret-code": code };
