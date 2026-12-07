import { botLevel, botDueAt, levelTable, scheduleBots } from "../bot-level.mjs";
import { range, sum } from "../toolkit.mjs";
import { levelValues } from "../../public/game-levels.js";
import { engineGame, step, botDelay, seatFor, seatName, control, group, board, finish, validIndex } from "./private-common.mjs";

const suits = ["♠", "♥", "♣", "♦"];
const suitNames = { "♠": "스페이드", "♥": "하트", "♣": "클로버", "♦": "다이아몬드" };
const deck = suits.flatMap((suit, i) => range(13).map(offset => ({ suit, rank: offset + 2, tone: i % 2 ? "red" : "ink" })));
const printedRank = rank => ({ 11: "J", 12: "Q", 13: "K", 14: "A" })[rank] ?? String(rank);
const face = ({ suit, rank }) => `${suit} ${printedRank(rank)}`;
const pokerCard = ({ suit, rank, tone }, detail) => ({
  text: printedRank(rank), symbol: suit, tone, detail, appearance: "poker-face",
  ariaLabel: [suitNames[suit] + " " + printedRank(rank), detail].filter(Boolean).join(" · "),
});
// A board the decision in front of the player rests on: the table never puts it away (public/match-view.js `keep`).
const required = surface => ({ ...surface, keep: true });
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

const pokerEnlist = game => {
  for (const id of game.ladder.slice(-2)) {
    if (!game.seen.has(id)) { game.seen.add(id); game.queue.push(id); }
  }
};

function pokerFinish(game) {
  const order = [...game.ladder, ...game.gone];
  finish(game, Object.fromEntries(game.ladder.map((id, index) => [id, 1 - index / Math.max(1, order.length - 1)])),
    Object.fromEntries(game.ladder.map((id, index) => [id, `최종 ${index + 1}위`])));
  for (const id of game.gone) game.result.scores[id] = 0;
  game.result.ranking = order.filter(id => !game.seats.find(seat => seat.id === id)?.house);
  game.result.pieces = { ...game.pieces };
}

function pokerDeal(game, opponent, now) {
  game.duel = [game.challenger, opponent];
  const cards = game.random.shuffle(deck);
  game.open = cards.slice(0, 16);
  game.shared = cards.slice(16, 19);
  game.marks = Object.fromEntries(game.duel.map(id => [id, []]));
  game.locked = new Set();
  game.round += 1;
  step(game, "observe", now, levelValues("memory-hands", game.difficulty).observe * 1000);
}

// Seats the next challenger: the two lowest ranks first, then anyone pushed into them for the first time.
function pokerNext(game, now) {
  for (;;) {
    if (!game.challenger) {
      if (!game.queue.length || game.ladder.length < 2) return pokerFinish(game);
      game.challenger = game.queue.shift();
      game.set = 0;
    }
    const above = game.ladder.slice(0, Math.max(0, game.ladder.indexOf(game.challenger)));
    const open = game.mode === "stairs" ? above.slice(-1) : above.filter(id => !game.named[game.challenger]?.includes(id));
    if (!open.length) game.challenger = null;
    else if (game.mode === "stairs") return pokerDeal(game, open[0], now);
    else {
      game.options = open;
      return step(game, "pick", now, 30000, botDelay(game));
    }
  }
}

function pokerStart(game, now) {
  game.seen = new Set(game.ladder.slice(-2));
  game.queue = game.ladder.slice(-2);
  pokerNext(game, now);
}

function pokerMode(game, now) {
  const votes = game.seats.filter(seat => !seat.left).map(seat => game.votes[seat.id]);
  // Naming wins with at least half of the table, the staircase needs a clear majority.
  game.mode = votes.filter(vote => vote === "pick").length * 2 >= votes.length ? "pick" : "stairs";
  game.tally = [votes.filter(vote => vote === "pick").length, votes.filter(vote => vote !== "pick").length];
  pokerStart(game, now);
}

function pokerReveal(game, now) {
  const finalHands = game.duel.map(id => {
    const choices = game.marks[id];
    const hand = choices.map(index => game.open[index]);
    return { id, marks: [...choices], hand, rank: hand.length === 2 ? handRank(game.shared.concat(hand)) : { name: "미완성", value: -1 } };
  });
  const [challenger, defender] = finalHands;
  const diff = challenger.rank.value - defender.rank.value;
  const winner = challenger.rank.value < 0 || diff < 0 ? defender.id : diff > 0 ? challenger.id : null;
  game.set += 1;
  if (winner === challenger.id) {
    const { ladder } = game;
    const rank = ladder.indexOf(challenger.id);
    const fell = ladder.indexOf(defender.id);
    [ladder[rank - 1], ladder[rank]] = [ladder[rank], ladder[rank - 1]];
    // A named opponent also drops one step, unless trading places with the challenger already did that.
    const at = ladder.indexOf(defender.id);
    if (at === fell && at + 1 < ladder.length) [ladder[at], ladder[at + 1]] = [ladder[at + 1], ladder[at]];
  } else if (winner) {
    if (game.mode === "pick") game.pieces[defender.id] = (game.pieces[defender.id] ?? 0) + 1;
    game.challenger = null;
  }
  if (winner) {
    const loser = winner === challenger.id ? defender : challenger;
    game.log.push(`${seatName(game, winner)} 승 · ${seatName(game, loser.id)} 패` +
      (winner === defender.id && game.mode === "pick" ? " · 지목 방어 피스 1개" : ""));
  }
  game.last = { finalHands, winner };
  step(game, "reveal", now, 6500);
}

// Face-up positions a bot still recalls from the observation. Expert stops one short of the whole grid: two bots that
// recall all sixteen always mark the same best pair, and every tied duel is dealt again.
const pokerRecall = levelTable({ beginner: 2, easy: 4, normal: 6, hard: 14, expert: 15 });

function botPoker(game, id) {
  const candidate = game.random.shuffle(range(game.open.length));
  const likely = candidate.slice(0, pokerRecall[botLevel(seatFor(game, id), game.botDifficulty)]);
  const pairs = likely.flatMap((a, i) => likely.slice(i + 1).map(b => [a, b]));
  pairs.sort((a, b) => handRank(game.shared.concat(b.map(i => game.open[i]))).value -
    handRank(game.shared.concat(a.map(i => game.open[i]))).value);
  game.marks[id] = pairs[0];
  game.locked.add(id);
}

const pokerModes = [
  ["pick", "지목 방식", "탈락 후보가 자기보다 순위가 높은 사람 중 한 명을 지목해 대결해요. 지목당해 이기면 피스 1개를 받아요."],
  ["stairs", "계단 방식", "탈락 후보가 바로 윗 순위와 대결하고, 이기면 한 계단씩 올라가요."],
];

const poker = {
  minimumPlayers: 2,
  create(options) {
    const game = engineGame(options, true);
    const ids = game.seats.map(seat => seat.id);
    const initial = Array.isArray(options.initialLadder) ? options.initialLadder : [];
    game.ladder = initial.length && initial.every(id => ids.includes(id)) && new Set(initial).size === initial.length ?
      [...initial, ...ids.filter(id => !initial.includes(id))] : game.random.shuffle(ids);
    Object.assign(game, { gone: [], named: {}, pieces: {}, log: [], votes: {}, challenger: null, set: 0,
      mode: ["pick", "stairs"].includes(options.ladderMode) ? options.ladderMode : null });
    if (game.mode) pokerStart(game, options.now);
    else step(game, "mode", options.now, 45000, botDelay(game));
    return game;
  },
  view(game, id) {
    const seat = seatFor(game, id);
    const name = playerId => seatName(game, playerId);
    const bottom = game.ladder.slice(-2);
    const dueling = ["observe", "mark", "reveal"].includes(game.phase);
    const ladder = board("순위 사다리", Math.min(4, game.ladder.length), game.ladder.map((playerId, index) => ({
      text: `${index + 1}위 ${name(playerId)}`, tone: playerId === game.challenger ? "gold" : dueling && game.duel[1] === playerId ? "blue" : undefined,
      detail: [playerId === game.challenger ? "도전 중" : dueling && game.duel[1] === playerId ? "상대" : bottom.includes(playerId) ? "탈락 후보" : "",
        game.pieces[playerId] ? `피스 +${game.pieces[playerId]}` : ""].filter(Boolean).join(" · "),
    })));
    // The opponent is chosen by rank, so the live ranking stays on the table while the vote and the naming are made.
    const standing = required(ladder);
    const rule = game.mode === "pick" ? "지목 방식" : "계단 방식";
    const results = [...(game.tally ? [`지목 ${game.tally[0]}명 · 계단 ${game.tally[1]}명 → ${rule}`] : []), ...game.log.slice(-5)];
    if (game.phase === "mode") return {
      title: "기억 포커 · 대결 방식 고르기", phase: game.phase, dueAt: game.dueAt, boards: [standing],
      help: "맨 아래 두 순위가 탈락 후보예요. 절반 이상이 지목 방식을 고르면 지목, 과반이 계단 방식을 고르면 계단으로 진행해요.",
      groups: seat && !game.votes[id] ? [group("대결 방식", pokerModes.map(([value, label, detail], index) =>
        control(label, { type: "mode", value }, index ? "mint" : "gold", detail)))] : [],
      results: game.seats.filter(player => game.votes[player.id]).map(player => `${player.name} · 선택 완료`),
    };
    if (game.phase === "pick") return {
      title: `기억 포커 · ${name(game.challenger)}의 지목`, phase: game.phase, dueAt: game.dueAt, boards: [standing],
      help: "탈락 후보가 자기보다 순위가 높은 사람 중 아직 지목하지 않은 한 명을 골라요.",
      groups: seat && id === game.challenger ? [group("대결할 상대", game.options.map(playerId =>
        control(`${game.ladder.indexOf(playerId) + 1}위 ${name(playerId)}`, { type: "name", target: playerId }, "gold")))] : [],
      results,
    };
    if (game.phase === "finished" && !game.open) return { title: "기억 포커 결과", phase: game.phase, boards: [ladder], results };
    const showCards = game.phase === "observe";
    const eligible = Boolean(seat) && game.phase === "mark" && game.duel.includes(id) && !game.locked.has(id);
    const marks = seat ? game.marks?.[id] ?? [] : [];
    const revealed = ["reveal", "finished"].includes(game.phase) && game.last;
    const place = index => String.fromCharCode(65 + index);
    const faces = board("16장 게임판", 4, game.open.map((card, index) => {
      const pickers = revealed ? revealed.finalHands.filter(entry => entry.marks.includes(index)).map(entry => name(entry.id)) : [];
      const marked = marks.includes(index);
      return {
        ...(showCards || revealed
          ? pokerCard(card, [place(index), ...pickers].join(" · "))
          : { text: marked ? `${place(index)} · 내 말` : place(index), symbol: marked ? "marker" : undefined,
            appearance: "poker-back", tone: "card-back" }),
        ...(eligible && (marks.length < 2 || marked) && { action: { type: "mark", index }, drop: { index } }),
      };
    }), "poker-board");
    return {
      layout: "poker",
      title: showCards ? "기억 포커 · 카드 위치를 기억하세요" : game.phase === "mark" ? "기억 포커 · 고를 카드 두 장에 말 놓기" : "기억 포커 · 대결 결과",
      phase: game.phase, dueAt: game.dueAt,
      help: `${rule} · ${game.duel.map(name).join(" ↔ ")} · ${game.set + (revealed ? 0 : 1)}세트. 공유 카드 3장과 합쳐 가장 높은 족보가 되는 두 장을 고르세요. 상대의 말은 공개 전까지 보이지 않아요.`,
      boards: [ladder, faces, ...(!showCards ? [required(board("공유 카드", 3, game.shared.map(card => pokerCard(card)), "poker-shared"))] : []),
        ...(revealed ? [board(revealed.winner ? `${name(revealed.winner)} 승` : "무승부 · 새 카드로 다시 대결해요", 2,
          revealed.finalHands.map(entry => ({ text: `${name(entry.id)} · ${entry.rank.name}`, detail: entry.hand.map(face).join("  ") })))] : [])],
      groups: eligible ? [group(`내 말 · ${2 - marks.length}개 남음`, marks.length === 2 ?
        [control("두 장 확정", { type: "lock" }, "gold")] :
        [{ label: "말", detail: "가려진 카드 위에 놓기", symbol: "marker", appearance: "poker-marker", tone: "gold", drag: { type: "mark" } }])] : [],
      results,
    };
  },
  act(game, id, value, now, reject = () => false) {
    const seat = seatFor(game, id);
    if (!value || !seat) return false;
    if (game.phase === "mode") {
      if (game.votes[id]) return reject("이미 대결 방식을 골랐어요.");
      if (value.type !== "mode" || !["pick", "stairs"].includes(value.value)) return reject("표시된 대결 방식 중 하나를 골라 주세요.");
      game.votes[id] = value.value;
      if (game.seats.every(player => player.left || game.votes[player.id])) pokerMode(game, now);
      return true;
    }
    if (game.phase === "pick") {
      if (id !== game.challenger) return reject("도전자를 기다려 주세요.");
      if (value.type !== "name" || !game.options.includes(value.target)) return reject("도전할 수 있는 참가자 중에서 골라 주세요.");
      (game.named[id] ??= []).push(value.target);
      pokerDeal(game, value.target, now);
      return true;
    }
    if (!game.duel?.includes(id) || game.phase !== "mark" || game.locked.has(id)) return false;
    const marked = game.marks[id];
    if (value.type === "mark" && validIndex(value.index, game.open.length)) {
      const index = marked.indexOf(value.index);
      if (index >= 0) marked.splice(index, 1);
      else if (marked.length < 2) marked.push(value.index);
      else return reject("이미 카드 두 장을 골랐어요. 하나를 빼고 다시 골라 주세요.");
      return true;
    }
    if (value.type === "lock" && marked.length !== 2) return reject("카드 두 장을 고른 뒤 확정해 주세요.");
    if (value.type !== "lock") return reject("표시된 카드 중에서 다시 골라 주세요.");
    game.locked.add(id);
    if (game.locked.size === 2) pokerReveal(game, now);
    return true;
  },
  advance(game, now) {
    for (let guard = 0; guard < 60 && game.phase !== "finished"; guard += 1) {
      const turn = game.turn;
      if (game.phase === "mode") {
        for (const seat of game.seats) {
          if (game.phase === "mode" && seat.bot && !seat.left && !game.votes[seat.id] && now >= botDueAt(game, seat)) {
            // Bots near the bottom would rather choose their opponent; the rest avoid being named.
            const low = game.ladder.indexOf(seat.id) >= game.ladder.length - Math.max(2, Math.ceil(game.ladder.length / 3));
            poker.act(game, seat.id, { type: "mode", value: game.random.int(1, 10) <= (low ? 7 : 3) ? "pick" : "stairs" }, now);
          }
        }
        if (game.phase === "mode" && now >= game.dueAt) pokerMode(game, now);
      } else if (game.phase === "pick") {
        const seat = seatFor(game, game.challenger);
        if (seat?.bot ? now >= botDueAt(game, seat) : now >= game.dueAt) {
          poker.act(game, game.challenger, { type: "name", target: seat?.bot ? game.random.pick(game.options) : game.options.at(-1) }, now);
        }
      } else if (game.phase === "observe") {
        if (now >= game.dueAt) step(game, "mark", now, 60000, botDelay(game));
      } else if (game.phase === "mark") {
        for (const id of game.duel) if (seatFor(game, id)?.bot && now >= botDueAt(game, seatFor(game, id)) && !game.locked.has(id)) botPoker(game, id);
        if (now >= game.dueAt || game.locked.size === 2) pokerReveal(game, now);
      } else if (game.phase === "reveal" && now >= game.dueAt) {
        if (game.last.winner) {
          pokerEnlist(game);
          pokerNext(game, now);
        } else pokerDeal(game, game.duel[1], now);
      }
      if (game.turn === turn) break;
    }
  },
  leave(game, id, now) {
    const seat = seatFor(game, id);
    if (!seat || game.phase === "finished") return;
    seat.left = true;
    const dueling = ["pick", "observe", "mark", "reveal"].includes(game.phase) && (game.challenger === id || game.duel?.includes(id));
    game.ladder = game.ladder.filter(value => value !== id);
    game.gone.unshift(id);
    if (game.ladder.length < 2) return pokerFinish(game);
    if (game.phase === "mode") {
      if (game.seats.every(player => player.left || game.votes[player.id])) pokerMode(game, now);
      return;
    }
    if (game.challenger === id) game.challenger = null;
    pokerEnlist(game);
    if (dueling || game.phase === "pick") pokerNext(game, now);
  },
};

const forms = ["◆", "●", "▲", "■", "⬟"];
const formShapes = ["diamond", "circle", "triangle", "square", "pentagon"];
const formNames = ["마름모", "원", "삼각형", "정사각형", "오각형"];
const colors = ["amber", "purple", "mint", "blue", "red"];
const colorNames = ["황동색", "보라색", "청록색", "파란색", "붉은색"];
const codeCard = card => ({
  text: card.id, detail: String(card.number), tone: colors[card.color], symbol: formShapes[card.form], appearance: "code-card",
  ariaLabel: `${card.id} · ${card.number}번 · ${colorNames[card.color]} ${formNames[card.form]}`,
});

function makeCode(game) {
  const size = 26;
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
  // Difficulty changes only which conditions appear (shared level table, GAMES-21): hard withholds one sum and gives the
  // colour and shape clues first, easy adds the lowest number as a starting point.
  const { basic, lowestNumber, shapeFirst } = levelValues("secret-code", game.difficulty);
  const rules = clues.slice(0, basic).map(([label, evaluate]) => ({ label, evaluate, value: evaluate(chosen) }));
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
  const exact = rule => Number(rule.label.endsWith("번호"));
  if (shapeFirst) positional.sort((a, b) => exact(a) - exact(b));
  for (const rule of positional) {
    if (solutions.length === 1) break;
    const narrowed = solutions.filter(cards => rule.evaluate(cards) === rule.value);
    if (narrowed.length < solutions.length) rules.push(rule);
    solutions = narrowed;
  }
  if (lowestNumber && !rules.includes(positional[2])) rules.push(positional[2]);
  return { deck, solution: solutions[0].map(card => card.id).sort().join(""), rules };
}

// Best to worst: solvers in the order they answered, the players still unsolved, then whoever left (latest first).
function codeEnd(game) {
  const present = game.seats.filter(seat => !seat.left);
  const solvers = game.qualified.filter(id => seatFor(game, id));
  const unsolved = present.filter(seat => !seat.solved).map(seat => seat.id);
  const gone = game.seats.filter(seat => seat.left).sort((a, b) => b.left - a.left).map(seat => seat.id);
  finish(game, Object.fromEntries(game.seats.map(seat => [
    seat.id, seat.solved ? 1 - solvers.indexOf(seat.id) / (game.seats.length * 2) : Number(present.length === 1 && gone.length > 0),
  ])), Object.fromEntries(game.seats.map(seat => [
    seat.id, seat.solved ? `${solvers.indexOf(seat.id) + 1}번째로 코드를 맞혀 생존했어요.` : "끝까지 코드를 맞히지 못했어요.",
  ])));
  game.result.ranking = [...solvers, ...unsolved, ...gone];
}

// Multiples of the room's private-match delay a bot takes to work out a new problem (GAMES-20 calibration: normal
// answers sooner than the other levels' 15, at their accuracy below).
const codeThink = levelTable({ beginner: 15, easy: 15, normal: 10, hard: 15, expert: 15 });

// A round lasts until somebody answers correctly; a problem nobody can still answer is replaced inside the same round.
function codeRound(game, now) {
  const eligible = game.seats.filter(seat => !seat.left && !seat.solved);
  if ((eligible.length < 2 && (game.seats.length > 1 || !eligible.length)) || (game.cleared && game.round >= game.limit)) {
    codeEnd(game);
    return;
  }
  if (game.cleared) game.round += 1;
  game.problem = game.cleared ? 1 : game.problem + 1;
  game.cleared = false;
  game.layout = makeCode(game);
  game.buzz = null;
  game.waiting = new Set();
  game.skips = new Set();
  game.marks = Object.fromEntries(eligible.map(seat => [seat.id, Array(4).fill(null)]));
  step(game, "deduce", now, 300000, botDelay(game) * codeThink[botLevel(undefined, game.botDifficulty)] + game.random.int(0, 12000));
}

function checkCode(game, id, now) {
  const marks = game.marks[id];
  const correct = marks.every(Boolean) && marks.join("") === game.layout.solution;
  const seat = seatFor(game, id);
  game.activity = { player: seat.name, code: marks.filter(Boolean).join(" · "), correct };
  game.buzz = null;
  if (correct) {
    seat.solved = true;
    game.cleared = true;
    game.qualified.push(id);
    step(game, "pause", now, 4700);
  } else {
    game.waiting.add(id);
    codeResume(game, now);
  }
}

// Back to the open problem, or on to a fresh one once every remaining player is locked out or asked to skip it.
function codeResume(game, now) {
  const open = game.seats.filter(player => !player.left && !player.solved && !game.waiting.has(player.id));
  if (open.length && !open.every(player => game.skips.has(player.id))) {
    game.phase = "deduce";
    game.turn += 1;
    scheduleBots(game, now, botDelay(game) * 3);
    game.dueAt = Math.max(now + 15000, game.roundDue ?? game.dueAt);
  } else step(game, "pause", now, 4200);
}

// Chance in 20 that a buzzing bot locks the right four cards; hard already never misses, so expert keeps that rule.
const codeBest = levelTable({ beginner: 2, easy: 5, normal: 15, hard: 20, expert: 20 });

const code = {
  create(options) {
    const game = engineGame(options);
    // Three rounds for the broadcast's four players: one survivor per round until a single player is left.
    game.limit = Math.max(1, game.seats.length - 1);
    game.qualified = [];
    game.cleared = true;
    game.departed = 0;
    codeRound(game, options.now);
    return game;
  },
  view(game, id) {
    const seat = seatFor(game, id);
    const marks = (seat && game.marks?.[id]) ?? [];
    const canMark = seat && !seat.solved && !game.waiting.has(id) && (game.phase === "deduce" || game.buzz === id);
    const answering = seat && game.phase === "buzz" && game.buzz === id;
    const activity = game.activity;
    const discarded = game.phase === "pause" && !game.cleared;
    const boards = [
      // The dealt clues stay with the deck while a player can still deduce or lock a set.
      (canMark ? required : surface => surface)(board("단서 카드", 3, game.layout.rules.map(rule => {
        const form = forms.indexOf(rule.value);
        return {
          text: rule.label, detail: form === -1 ? String(rule.value) : formNames[form],
          appearance: "code-clue", symbol: formShapes[form],
        };
      }), "code-clues")),
      board("공개 카드", 7, game.layout.deck.map(card => ({
        ...codeCard(card),
        ...(canMark && { drag: { type: "place", card: card.id }, action: { type: "pick", card: card.id } }),
      })), "code-deck"),
      ...(marks.length ? [board("내 등록대 · 알파벳순", 4, marks.map((mark, index) => ({
        ...(mark ? codeCard(game.layout.deck[mark.charCodeAt(0) - 65]) : { text: "빈 슬롯", appearance: "code-empty" }),
        ...(canMark && { drop: { index }, ...(mark && { action: { type: "remove", index } }) }),
      })), "code-rack")] : []),
      board("생존 확정 · 잠금", Math.min(4, game.seats.length), game.seats.map(player => ({
        text: player.name, tone: player.solved ? "mint" : undefined,
        detail: player.left ? "자리 비움" : player.solved ? `${game.qualified.indexOf(player.id) + 1}번째 생존 확정` :
          game.result ? "끝까지 못 맞힘" : game.waiting?.has(player.id) ? "오답 · 이 문제 잠금" : game.skips?.has(player.id) ? "넘기기 신청" : "추리 중",
      }))),
      ...(activity ? [board("최근 공개 기록", 1, [{ text: activity.player + (activity.correct ? " 성공" : " 실패"), detail: activity.code || "시간 안에 말하지 못함" }])] : []),
      ...(discarded ? [board("풀지 못한 문제의 코드", 1, [{ text: game.layout.solution, detail: "같은 라운드에서 새 문제가 나와요" }])] : []),
    ];
    return {
      layout: "code",
      title: game.phase === "buzz" ? `${seatName(game, game.buzz)}의 대답 시간 · 10초` : game.phase === "pause" ? "공개 판정" :
        game.phase === "finished" ? "비밀 코드 결과" : `${game.round}라운드 · 조건에 맞는 카드 네 장을 찾으면 버저`,
      phase: game.phase, dueAt: game.dueAt,
      help: "조건을 모두 만족하는 카드 네 장의 알파벳을 순서대로 늘어놓으면 코드예요. 버저를 누르고 10초 안에 코드를 말해요. 틀리면 이 문제에는 다시 답할 수 없고, 맞히면 바로 생존이 확정돼요.",
      boards, groups: canMark && game.phase === "deduce" ? [group("버저", [control("버저 누르기", { type: "buzz" }, "gold"), game.skips.has(id) ?
        { label: "넘기기 신청함", detail: "남은 사람이 모두 신청하면 새 문제", disabled: true } :
        control("이 문제 넘기기", { type: "skip" }, "muted", "남은 사람이 모두 신청하면 새 문제")])] :
        answering && marks.every(Boolean) ? [group("등록", [control("코드 카드 네 장 등록", { type: "lock" }, "gold")])] : [],
      entry: answering ? { label: "코드 네 글자 · 알파벳 순서", type: "text", action: { type: "say" }, field: "value", submitLabel: "코드 말하기", maxLength: 4 } : undefined,
    };
  },
  act(game, id, move, now, reject = () => false) {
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
    if (move.type === "say" && game.buzz === id && typeof move.value === "string" && /^[a-z]{4}$/i.test(move.value.trim())) {
      game.marks[id] = [...move.value.trim().toUpperCase()];
      checkCode(game, id, now);
      return true;
    }
    if (move.type === "skip" && game.phase === "deduce" && !game.skips.has(id)) {
      game.skips.add(id);
      if (game.seats.every(seat => seat.left || seat.solved || game.waiting.has(seat.id) || game.skips.has(seat.id))) step(game, "pause", now, 4200);
      return true;
    }
    if (move.type === "remove" && validIndex(move.index, marks.length) && marks[move.index]) {
      marks[move.index] = null;
      return true;
    }
    if (move.type === "lock" && game.buzz === id) return reject("비밀번호 네 칸을 모두 채운 뒤 제출해 주세요.");
    if (move.type === "say" && game.buzz === id) return reject("비밀번호는 알파벳 네 글자로 입력해 주세요.");
    if (!["pick", "place"].includes(move.type) || !game.layout.deck.some(card => card.id === move.card)) return reject("현재 판에 있는 글자 카드를 골라 주세요.");
    const existing = marks.indexOf(move.card);
    if (move.type === "pick" && existing >= 0) {
      marks[existing] = null;
      return true;
    }
    const index = move.type === "place" ? move.index : marks.indexOf(null);
    if (!validIndex(index, marks.length)) return reject("글자를 놓을 자리가 없어요. 빈 칸을 만들거나 놓을 자리를 골라 주세요.");
    if (existing >= 0) marks[existing] = null;
    marks[index] = move.card;
    return true;
  },
  advance(game, now) {
    if (game.phase === "buzz" && now >= game.dueAt) {
      game.marks[game.buzz].fill(null);
      checkCode(game, game.buzz, now);
    }
    if (game.phase === "deduce") {
      const ready = game.seats.filter(seat => seat.bot && !seat.solved && !seat.left && !game.waiting.has(seat.id) && now >= botDueAt(game, seat));
      const bot = ready.length ? game.random.pick(ready) : null;
      if (bot) {
        code.act(game, bot.id, { type: "buzz" }, now);
        const odds = codeBest[botLevel(bot, game.botDifficulty)];
        const best = odds >= 20 || game.random.int(1, 20) <= odds;
        game.marks[bot.id] = best ? [...game.layout.solution] : game.random.shuffle(game.layout.deck).slice(0, 4).map(card => card.id).sort();
        checkCode(game, bot.id, now);
      }
    }
    if (game.phase === "deduce" && now >= game.dueAt) step(game, "pause", now, 4500);
    if (game.phase === "pause" && now >= game.dueAt) codeRound(game, now);
  },
  leave(game, id, now) {
    const player = seatFor(game, id);
    if (!player || game.result) return;
    player.left = game.departed += 1;
    const eligible = game.seats.filter(seat => !seat.left && !seat.solved);
    if (eligible.length < 2 && (game.seats.length > 1 || !eligible.length)) codeEnd(game);
    else if (game.buzz === id) {
      game.buzz = null;
      codeResume(game, now);
    } else if (game.phase === "deduce" && eligible.every(seat => game.waiting.has(seat.id) || game.skips.has(seat.id))) step(game, "pause", now, 4200);
  },
};

export const cardMatches = { "memory-hands": poker, "secret-code": code };
