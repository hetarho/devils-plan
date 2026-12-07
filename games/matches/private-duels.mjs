import { atLeast, atMost, botLevel, botDueAt, levelTable } from "../bot-level.mjs";
import { range, sum } from "../toolkit.mjs";
import {
  engineGame, step, botDelay, seatFor, seatName, control, group, board, textEntry, validIndex,
} from "./private-common.mjs";

const level = (game, seat) => botLevel(seat, game.botDifficulty);
const chance = (game, odds) => game.random.int(1, 1000) <= odds * 1000;

// Finish with a strict best-to-worst order. Seats that left go last, the latest leaver first among them.
export function settle(game, order, score, messages, pieces) {
  const seats = game.seats.filter(seat => !seat.house);
  const stay = order.filter(id => seats.some(seat => seat.id === id && !seat.left));
  const gone = seats.filter(seat => !stay.includes(seat.id)).sort((a, b) => (b.leftAt ?? 0) - (a.leftAt ?? 0));
  game.phase = "finished";
  game.turn += 1;
  game.dueAt = undefined;
  game.result = {
    scores: Object.fromEntries([...stay.map(id => [id, score(id)]), ...gone.map(seat => [seat.id, 0])]),
    ranking: [...stay, ...gone.map(seat => seat.id)], messages, ...(pieces && { pieces }),
  };
}

function depart(game, id) {
  const seat = seatFor(game, id);
  if (!seat || game.result) return undefined;
  seat.left = true;
  seat.leftAt = game.exits = (game.exits ?? 0) + 1;
  return seat;
}

// Gradation. Seven tubes, darkest at both ends: the rival only ever sees the colour of a submitted tube.
const shades = ["먹빛", "짙은 회색", "밝은 회색", "백색", "밝은 회색", "짙은 회색", "먹빛"];
const cupTone = ["dark", "stone", "muted", "paper", "muted", "stone", "dark"];
const shadeOf = index => Math.min(index, 6 - index);
// Broadcast values: 5 minutes to distribute, 7 rounds, total 30 or less, two straight duel wins.
const arrangeTime = 5 * 60000, cupRounds = 7, cupTotal = 30, streakGoal = 2;
// The rule card sets no limit for submitting a tube; the site caps it so an idle seat cannot stall the duel.
const cupTime = 50000, cupReveal = 5500;
const copies = (tray, value) => tray.filter(used => used === value).length;

function cupsBegin(game, now, pair) {
  game.duel = pair;
  game.entries = Object.fromEntries(pair.map(id => [id, { tray: [], locked: false, used: new Set(), captures: 0 }]));
  game.round += 1;
  game.samples = [];
  game.leading = pair[0];
  game.actor = pair[0];
  game.shown = [];
  step(game, "set-cups", now, arrangeTime, botDelay(game));
}

function cupsTurn(game, now) {
  game.shown = [];
  game.actor = game.leading;
  step(game, "play-cup", now, cupTime, botDelay(game));
}

function cupsChoose(game, id, index, now) {
  const player = game.entries[id];
  player.used.add(index);
  game.shown.push({ id, index, value: player.tray[index] });
  if (game.shown.length === 1) {
    game.actor = game.duel.find(other => other !== id);
    step(game, "play-cup", now, cupTime, botDelay(game));
  } else {
    const [first, last] = game.shown;
    const winner = first.value > last.value ? first.id : last.value > first.value ? last.id : null;
    if (winner) game.entries[winner].captures += 1;
    game.leading = winner ?? game.leading;
    game.samples.push({ play: [...game.shown], winner });
    step(game, "reveal-cups", now, cupReveal);
  }
}

// The duel winner stays and meets whoever waited longest; with two seats that is the same rival again.
function cupsWon(game, now, winner, loser) {
  for (const seat of game.seats) seat.streak = seat.id === winner ? seat.streak + 1 : 0;
  const champion = game.seats.find(seat => seat.id === winner);
  champion.points += 1;
  game.queue = game.queue.filter(id => seatFor(game, id));
  if (seatFor(game, loser)) game.queue.push(loser);
  if (champion.streak >= streakGoal || !game.queue.length) {
    settle(game, [winner, ...game.seats.map(seat => seat.id).filter(id => id !== winner)], id => Number(id === winner),
      Object.fromEntries(game.seats.map(seat => [seat.id, seat.id === winner ? `${champion.streak}연승 · 승리` : "탈락"])));
    return;
  }
  cupsBegin(game, now, [winner, game.queue.shift()]);
}

function cupsNext(game, now) {
  if (game.samples.length < cupRounds) {
    cupsTurn(game, now);
    return;
  }
  const [a, b] = game.duel;
  const totals = [a, b].map(id => game.entries[id].captures);
  const winner = totals[0] === totals[1] ? null : totals[0] > totals[1] ? a : b;
  game.log.push({ names: [a, b].map(id => seatName(game, id)), totals, winner: winner && seatName(game, winner) });
  // A drawn duel is replayed from a new distribution; the current lead keeps the first submission.
  if (!winner) cupsBegin(game, now, [game.leading, game.duel.find(id => id !== game.leading)]);
  else cupsWon(game, now, winner, winner === a ? b : a);
}

function canAdd(tray, value) {
  if (!Number.isInteger(value) || value < 0 || value > 9 || tray.length >= 7 || copies(tray, value) >= 2) return false;
  const next = [...tray, value];
  const spare = range(10).flatMap(cube => Array(2 - copies(next, cube)).fill(cube));
  return sum(next) + sum(spare.slice(0, 7 - next.length)) <= cupTotal;
}

let trayPool;
function trays() {
  if (trayPool) return trayPool;
  trayPool = [];
  const build = (tray, from) => {
    if (sum(tray) > cupTotal) return;
    if (tray.length === 7) trayPool.push(tray);
    else for (let value = from; value <= 9; value += 1) if (copies(tray, value) < 2) build([...tray, value], value);
  };
  build([], 0);
  return trayPool;
}

// Total a bot may leave unspent when it fills its tray: normal up to 3, easy up to 5, beginner up to 10 (normal calibrated,
// GAMES-20).
const traySlack = levelTable({ beginner: 10, easy: 5, normal: 3, hard: 0, expert: 0 });

// Completes a tray around the cubes already placed. Hard and expert bots spend the whole total.
function fillTray(game, seat, placed) {
  const fits = trays().filter(tray => {
    const rest = [...tray];
    return placed.every(value => rest.includes(value) && rest.splice(rest.indexOf(value), 1));
  });
  const best = Math.max(...fits.map(sum));
  const floor = seat?.bot ? Math.min(best, cupTotal - traySlack[level(game, seat)]) : best;
  return [...game.random.pick(fits.filter(tray => sum(tray) >= floor))];
}

// How likely each number is under a face-down tube of this colour, from the colours and numbers the rival has shown.
function rivalOdds(game, rival, shade) {
  const seen = range(4).map(() => []);
  for (const { play } of game.samples) for (const cup of play) if (cup.id === rival) seen[shadeOf(cup.index)].push(cup.value);
  const odds = Array(10).fill(0);
  for (const tray of trays()) {
    const hidden = range(4).map(tone => tone === 3 ? [tray[3]] : [tray[tone], tray[6 - tone]]);
    if (!seen.every((values, tone) => values.every(value => hidden[tone].includes(value) && hidden[tone].splice(hidden[tone].indexOf(value), 1)))) continue;
    for (const value of hidden[shade]) odds[value] += (sum(tray) >= cupTotal - 1 ? 4 : 1) / hidden[shade].length;
  }
  return odds;
}

function pickCup(game, seat) {
  const slot = game.entries[game.actor];
  const open = range(7).filter(index => !slot.used.has(index)).sort((a, b) => slot.tray[a] - slot.tray[b]);
  const skill = seat?.bot ? level(game, seat) : "easy";
  if (atMost(skill, "easy")) return game.random.pick(open);
  if (!game.shown.length) {
    // Leading shows a colour first, so a low cube is the cheap way to hand the lead over.
    if (chance(game, atLeast(skill, "hard") ? .6 : .35)) return open[0];
    return atLeast(skill, "hard") && chance(game, .3) ? open.at(-1) : game.random.pick(open);
  }
  const odds = rivalOdds(game, game.shown[0].id, shadeOf(game.shown[0].index));
  const all = sum(odds) || 1;
  // A tie captures nothing, so only a larger cube counts as a win. Counting a tie as half a win made expert weaker than
  // hard against the calibration reference (GAMES-20), so expert follows as hard does.
  const wins = index => sum(odds.slice(0, slot.tray[index])) / all;
  return open.find(index => wins(index) >= (atLeast(skill, "hard") ? .6 : .5)) ?? open[0];
}

// A board the decision in front of the player rests on: the table never puts it away (public/match-view.js `keep`).
const required = (surface, on = true) => on ? { ...surface, keep: true } : surface;

const gradation = {
  minimumPlayers: 2,
  create(options) {
    const game = engineGame(options, true);
    for (const seat of game.seats) seat.streak = 0;
    game.log = [];
    const drawn = game.random.shuffle(game.seats).map(seat => seat.id);
    game.queue = drawn.slice(2);
    cupsBegin(game, options.now, drawn.slice(0, 2));
    return game;
  },
  view(game, id) {
    const mine = game.entries[id];
    const seated = Boolean(seatFor(game, id));
    const arrange = game.phase === "set-cups" && seated && mine && !mine.locked;
    const play = game.phase === "play-cup" && seated && game.actor === id;
    const reveal = game.phase === "reveal-cups" || game.phase === "finished";
    const seatsBoard = board("참가자", Math.min(4, game.seats.length), game.seats.map(seat => ({
      text: seat.name, tone: seat.left ? "empty" : seat.streak ? "gold" : "blue",
      detail: seat.left ? "자리 비움" : `${seat.points}승 · ${seat.streak}연승${game.duel.includes(seat.id) ? "" : " · 대기"}`,
    })));
    const out = board(`${game.round}번째 대결 · ${game.phase === "set-cups" ? "큐브 배열" :
      `${game.samples.length + Number(!reveal)}/${cupRounds} 라운드`}`, 2, game.duel.map(playerId => ({
      text: `${seatName(game, playerId)}${game.leading === playerId ? " · 선" : ""}`,
      detail: game.phase === "set-cups" ? (game.entries[playerId].locked ? "배열 완료" : "배열 중") : `승점 ${game.entries[playerId].captures}점`,
    })));
    // The cup is chosen by the colours still left, so they stay on the table during the choice.
    const left = game.phase === "set-cups" ? undefined : required(board("남은 컵 색", 4, game.duel.flatMap(playerId => range(4).map(tone => ({
      text: `${shades[tone]} ${range(7).filter(index => shadeOf(index) === tone && !game.entries[playerId].used.has(index)).length}개`,
      detail: seatName(game, playerId), tone: cupTone[tone],
    })))), play);
    const tray = mine && board(`내 가림막 · 7칸, 합 ${sum(mine.tray)}/${cupTotal}`, 7, shades.map((shade, index) => ({
      text: mine.used.has(index) ? "비움" : (mine.tray[index] ?? "빈 컵"), detail: shade, tone: cupTone[index],
      ...(arrange && index < mine.tray.length && { action: { type: "remove", index } }),
      ...(arrange && mine.tray.length < 7 && { drop: { place: index } }),
      ...(play && !mine.used.has(index) && { action: { type: "cup", index }, drag: { type: "cup", index } }),
    })), "card-board");
    // The cups on the stand are the showdown of the round and what the next cup is chosen against.
    const current = required(board("공개 대결 받침", 2, game.shown.map(cup => ({
      text: reveal || id === cup.id ? String(cup.value) : shades[cup.index],
      detail: seatName(game, cup.id), tone: cupTone[cup.index],
    })).concat(game.shown.length < 2 && play ? [{ text: "컵 놓는 곳", tone: "empty", drop: { slot: "table" } }] : [])), play || game.phase === "reveal-cups");
    const history = board("공개 컵 기록", 2, game.samples.flatMap((sample, round) => sample.play.map(cup => ({
      text: `${seatName(game, cup.id)} · ${cup.value}`, tone: cupTone[cup.index],
      detail: `${round + 1}라운드 · ${shades[cup.index]}${sample.winner === cup.id ? " · 승" : sample.winner ? "" : " · 비김"}`,
    }))));
    const past = board("지난 대결", 1, game.log.map(duel => ({
      text: `${duel.names[0]} ${duel.totals[0]} : ${duel.totals[1]} ${duel.names[1]}`,
      detail: duel.winner ? `${duel.winner} 승` : "동점 · 재대결",
    })));
    return {
      title: game.phase === "finished" ? "그라데이션 결과" : game.phase === "set-cups" ? "숫자 큐브를 컵에 숨겨 배열하기" :
        game.phase === "play-cup" ? `${seatName(game, game.actor)}의 컵` : "공개 판정",
      phase: game.phase, dueAt: game.dueAt,
      help: "큐브 20개(0~9 두 개씩) 중 7개를 컵에 하나씩 담아요. 작은 수부터 왼쪽 컵에 놓이고 합은 30 이하여야 해요. " +
        "선이 먼저 컵을 내면 상대는 색만 보고 자기 컵을 내요. 큰 수가 승점 1점을 얻고 다음 선이 되며, 비기면 선이 그대로예요. " +
        "7라운드 승점이 높으면 1승, 같으면 재대결해요. 이긴 사람이 다음 상대와 이어서 겨루고 2연승하면 승리해요." +
        (arrange ? "\n큐브를 고른 뒤 컵에 놓아요. 담긴 컵을 누르면 그 큐브를 다시 빼요." : ""),
      boards: [seatsBoard, out, ...(left ? [left] : []), ...(tray ? [tray] : []), current,
        ...(history.cells.length ? [history] : []), ...(past.cells.length ? [past] : [])],
      groups: arrange ? [group("내 숫자 큐브", range(10).map(value => canAdd(mine.tray, value) ?
        { ...control(String(value), { type: "add", value }, "blue", `남은 ${2 - copies(mine.tray, value)}개`), drag: { type: "add", value } } :
        { ...control(String(value), undefined, "muted", `남은 ${2 - copies(mine.tray, value)}개`), disabled: true })),
        group(`배열 합 ${sum(mine.tray)}`, [
          ...(mine.tray.length ? [control("오른쪽 끝 큐브 빼기", { type: "remove" })] : []),
          ...(mine.tray.length === 7 ? [control("가림막 닫기", { type: "lock" }, "gold")] : []),
        ])] : [],
    };
  },
  act(game, id, action, now, reject = () => false) {
    const slot = game.entries[id];
    if (!seatFor(game, id) || !slot || !action) return false;
    if (game.phase === "set-cups" && !slot.locked) {
      if (action.type === "add" && canAdd(slot.tray, action.value)) slot.tray = [...slot.tray, action.value].sort((a, b) => a - b);
      else if (action.type === "remove" && slot.tray.length && (action.index === undefined || validIndex(action.index, slot.tray.length))) {
        slot.tray.splice(action.index ?? slot.tray.length - 1, 1);
      } else if (action.type === "lock" && slot.tray.length === 7) {
        slot.locked = true;
        if (game.duel.every(other => game.entries[other].locked)) cupsTurn(game, now);
      } else if (action.type === "add") return reject("컵은 최대 일곱 개, 같은 숫자는 두 개까지 담을 수 있어요.");
      else if (action.type === "lock") return reject("컵 일곱 개를 담은 뒤 확정해 주세요.");
      else return reject("빼려는 컵을 다시 선택해 주세요.");
      return true;
    }
    if (game.phase !== "play-cup" || game.actor !== id) return reject("내 차례가 되면 컵을 고를 수 있어요.");
    if (action.type !== "cup" || !validIndex(action.index, slot.tray.length) || slot.used.has(action.index)) {
      return reject("아직 사용하지 않은 컵을 골라 주세요.");
    }
    cupsChoose(game, id, action.index, now);
    return true;
  },
  advance(game, now) {
    if (game.phase === "set-cups") {
      for (const id of game.duel) {
        const slot = game.entries[id];
        const participant = seatFor(game, id);
        if (!slot.locked && (now >= game.dueAt || (participant?.bot && now >= botDueAt(game, participant)))) {
          if (slot.tray.length < 7) slot.tray = fillTray(game, participant, slot.tray);
          gradation.act(game, id, { type: "lock" }, now);
        }
      }
    } else if (game.phase === "play-cup") {
      const participant = seatFor(game, game.actor);
      if (now >= game.dueAt || (participant?.bot && now >= botDueAt(game, participant))) {
        gradation.act(game, game.actor, { type: "cup", index: pickCup(game, participant) }, now);
      }
    } else if (game.phase === "reveal-cups" && now >= game.dueAt) cupsNext(game, now);
  },
  // Leaving forfeits the duel in progress; the rival takes the win and the rotation carries on.
  leave(game, id, now) {
    if (!depart(game, id)) return;
    const remaining = game.seats.filter(seat => !seat.left).map(seat => seat.id);
    if (remaining.length <= 1) settle(game, remaining, () => 1);
    else if (game.duel.includes(id)) cupsWon(game, now, game.duel.find(other => other !== id), id);
  },
};

// Equation traffic lights. Broadcast values: nine cells, 5 minutes to seal and 5 minutes for every guess.
const symbols = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "+", "-", "*", "/", "^", "="];
const cells = 9, sealTime = 5 * 60000, guessTime = 5 * 60000, rematchPause = 6000;
const digit = char => char >= "0" && char <= "9";
const print = value => value.replaceAll("*", "×").replaceAll("/", "÷").replaceAll("-", "−");
const standard = value => typeof value === "string" ? value.normalize("NFKC").replaceAll("×", "*").replaceAll("÷", "/")
  .replaceAll("−", "-").replace(/[xX]/g, "*").replace(/\s+/g, "") : "";

function compute(raw) {
  const atoms = raw.match(/\d+|[+*/^-]/g) ?? [];
  if (atoms.join("") !== raw || !atoms.length || atoms.length % 2 === 0) return NaN;
  const numbers = atoms.filter((_, index) => index % 2 === 0);
  if (numbers.some(value => !/^\d+$/.test(value) || (value.length > 1 && value.startsWith("0")))) return NaN;
  const values = numbers.map(Number);
  const ops = atoms.filter((_, index) => index % 2);
  if (ops.some(op => !"+-*/^".includes(op))) return NaN;
  for (let i = ops.length - 1; i >= 0; i -= 1) {
    if (ops[i] !== "^") continue;
    const next = values[i] ** values[i + 1];
    if (!Number.isFinite(next) || next > 1e12) return NaN;
    values.splice(i, 2, next);
    ops.splice(i, 1);
  }
  for (let i = 0; i < ops.length;) {
    const op = ops[i];
    if (op === "*" || op === "/") {
      const next = op === "*" ? values[i] * values[i + 1] : values[i] / values[i + 1];
      if (!Number.isFinite(next)) return NaN;
      values.splice(i, 2, next);
      ops.splice(i, 1);
    } else i += 1;
  }
  return ops.reduce((value, op, i) => op === "+" ? value + values[i + 1] : value - values[i + 1], values[0]);
}

// Exact value of one side as a fraction: powers first from the right, then × ÷, then + −.
function exact(raw) {
  const atoms = raw.match(/\d+|[+*/^-]/g) ?? [];
  if (atoms.join("") !== raw || atoms.length % 2 === 0 || atoms.some((atom, index) => digit(atom[0]) === Boolean(index % 2))) return null;
  const values = atoms.filter((_, index) => index % 2 === 0).map(BigInt);
  const ops = atoms.filter((_, index) => index % 2);
  for (let i = ops.length - 1; i >= 0; i -= 1) {
    if (ops[i] !== "^") continue;
    const [base, power] = [values[i], values[i + 1]];
    if ((!base && !power) || (base > 1n && power * BigInt(base.toString(2).length) > 100000n)) return null;
    values.splice(i, 2, base > 1n ? base ** power : power ? base : 1n);
    ops.splice(i, 1);
  }
  const terms = values.map(value => [value, 1n]);
  for (let i = 0; i < ops.length;) {
    const [a, b] = [terms[i], terms[i + 1]];
    if (ops[i] === "*") terms.splice(i, 2, [a[0] * b[0], a[1] * b[1]]);
    else if (ops[i] !== "/") { i += 1; continue; }
    else if (!b[0]) return null;
    else terms.splice(i, 2, [a[0] * b[1], a[1] * b[0]]);
    ops.splice(i, 1);
  }
  return ops.reduce(([top, bottom], op, i) => {
    const [n, d] = terms[i + 1];
    return [op === "+" ? top * d + n * bottom : top * d - n * bottom, bottom * d];
  }, terms[0]);
}

// Why a string cannot be sealed as an answer; undefined when it follows every rule on the card.
function equationError(value, length) {
  if (value.length !== length || [...value].some(char => !symbols.includes(char))) return `숫자와 기호로 ${length}칸을 정확히 채워 주세요.`;
  if (!value.includes("=")) return "등호가 하나 이상 있어야 해요.";
  if (/(^|[^0-9])[^0-9]|[^0-9]$/.test(value)) return "기호는 맨 앞이나 맨 뒤에 올 수 없고, 기호끼리 이웃할 수 없어요.";
  if (/(^|[^0-9])0[0-9]/.test(value)) return "0으로 시작하는 두 자리 이상의 수가 들어 있어요.";
  const [first, ...rest] = value.split("=").map(exact);
  if (!first || rest.includes(null)) return "계산할 수 없는 식이에요. 0으로 나누기, 0의 0제곱, 너무 큰 거듭제곱은 쓸 수 없어요.";
  if (rest.some(side => side[0] * first[1] !== first[0] * side[1])) {
    return "등식이 성립하지 않아요. 등호로 나눈 식을 계산했을 때 모두 같은 값이어야 해요.";
  }
  return undefined;
}

const validEquation = (value, length) => !equationError(value, length);
const freeGuess = (value, length) => value.length === length && [...value].every(char => symbols.includes(char));

function codeFeedback(secret, guess) {
  const marks = Array(guess.length).fill("red");
  const counts = new Map();
  for (let i = 0; i < secret.length; i += 1) {
    if (secret[i] === guess[i]) marks[i] = "mint";
    else counts.set(secret[i], (counts.get(secret[i]) ?? 0) + 1);
  }
  for (let i = 0; i < guess.length; i += 1) {
    if (marks[i] !== "mint" && counts.get(guess[i]) > 0) {
      marks[i] = "amber";
      counts.set(guess[i], counts.get(guess[i]) - 1);
    }
  }
  return marks;
}

// Original answers a bot or an absent seat can seal: sums, products, quotients and powers that fill the cells.
const equationPool = new Map();
function equations(length) {
  if (equationPool.has(length)) return equationPool.get(length);
  const pool = new Set();
  const keep = raw => {
    const total = compute(raw);
    if (Number.isInteger(total) && total >= 0 && validEquation(`${raw}=${total}`, length)) pool.add(`${raw}=${total}`);
  };
  for (let a = 1; a <= 32; a += 1) for (let b = 1; b <= 18; b += 1) for (const op of ["+", "-", "*", "/"]) {
    keep(`${a}${op}${b}`);
    for (const c of [1, 2, 3, 4, 5]) keep(`${a}${op}${b}+${c}`);
  }
  for (let a = 2; a <= 9; a += 1) for (let b = 0; b <= 5; b += 1) for (let c = 1; c <= 60; c += 1) for (const op of ["+", "-", "*"]) {
    keep(`${a}^${b}${op}${c}`);
    keep(`${c}${op}${a}^${b}`);
  }
  const result = [...pool];
  equationPool.set(length, result);
  return result;
}

function eqStart(game, now) {
  game.drafts = Object.fromEntries(game.seats.map(player => [player.id, ""]));
  game.notes = {};
  game.hidden = {};
  game.history = [];
  game.round = 1;
  step(game, "seal", now, sealTime, botDelay(game));
}

function eqNext(game, now) {
  game.pending = {};
  game.drafts = Object.fromEntries(game.seats.map(player => [player.id, ""]));
  step(game, "signals", now, guessTime, botDelay(game));
}

function eqOutcome(game, now) {
  const seats = game.seats.filter(seat => !seat.left);
  const finished = [];
  for (const [index, seat] of seats.entries()) {
    // A seat that let the time run out gets no colours for this turn.
    const guess = game.pending[seat.id];
    const marks = guess && codeFeedback(game.hidden[seats[(index + 1) % seats.length].id], guess);
    game.history.push({ id: seat.id, round: game.round, guess, marks });
    if (marks?.every(mark => mark === "mint")) finished.push(seat.id);
  }
  if (finished.length === 1) {
    settle(game, [finished[0], ...seats.map(seat => seat.id).filter(id => id !== finished[0])], id => Number(id === finished[0]),
      { [finished[0]]: `${game.round}번째 제시에서 상대 수식을 맞혔어요.` });
  } else if (finished.length) {
    step(game, "rematch", now, rematchPause);
  } else {
    game.round += 1;
    eqNext(game, now);
  }
}

// Depth-first search for a string that would have produced every colour row seen so far.
function hunt(game, clues, taken, budget, loose) {
  const size = game.length;
  const fixed = Array(size).fill(""), banned = range(size).map(() => new Set()), floor = new Map(), cap = new Map();
  for (const { guess, marks } of clues) {
    const live = new Map();
    for (const [i, char] of [...guess].entries()) {
      if (marks[i] === "mint") fixed[i] = char;
      else banned[i].add(char);
      if (marks[i] !== "red") live.set(char, (live.get(char) ?? 0) + 1);
    }
    for (const [i, char] of [...guess].entries()) {
      floor.set(char, Math.max(floor.get(char) ?? 0, live.get(char) ?? 0));
      if (marks[i] === "red") cap.set(char, live.get(char) ?? 0);
    }
  }
  const order = range(size).map(i => fixed[i] ? [fixed[i]] :
    game.random.shuffle(symbols).filter(char => !banned[i].has(char) && cap.get(char) !== 0));
  const text = [], used = new Map();
  let nodes = 0;
  const holds = value => {
    const [first, ...rest] = value.split("=").map(compute);
    return Number.isFinite(first) && rest.every(side => Math.abs(side - first) < 1e-9) && validEquation(value, size);
  };
  const walk = (i, owed, equals) => {
    if (i === size) {
      const value = text.join("");
      return !taken.has(value) && (loose || holds(value)) ? value : undefined;
    }
    for (const char of order[i]) {
      if ((nodes += 1) > budget) return undefined;
      const count = used.get(char) ?? 0;
      const due = owed - Number(count < (floor.get(char) ?? 0));
      if (count >= (cap.get(char) ?? size) || due > size - i - 1) continue;
      if (!loose) {
        const before = text[i - 1];
        if (digit(char) ? before === "0" && !digit(text[i - 2] ?? "+") : !i || i === size - 1 || !digit(before)) continue;
        if (i === size - 2 && !equals && char !== "=") continue;
      }
      text.push(char);
      used.set(char, count + 1);
      const found = walk(i + 1, due, equals || char === "=");
      text.pop();
      used.set(char, count);
      if (found) return found;
    }
    return undefined;
  };
  return walk(0, sum([...floor.values()]), false);
}

// Consistent equations a bot searches for before it settles for a loose one; easy and beginner never reach this search.
const huntTries = levelTable({ beginner: 3, easy: 3, normal: 3, hard: 6, expert: 9 });

// Share of normal bots' first guesses that are a free-form row of nine different symbols instead of an equation from
// the pool (normal calibrated, GAMES-20).
const normalOpenRow = .5;

// Hard and expert bots open with two free-form rows that test all sixteen symbols, normal sometimes with one; after that bots offer only consistent
// equations. Easy ignores its latest signals and beginner its latest two.
function eqBotGuess(game, seat) {
  const skill = level(game, seat);
  const lines = game.history.filter(line => line.id === seat.id && line.marks);
  const taken = new Set(lines.map(line => line.guess));
  if (atMost(skill, "easy")) {
    const clues = lines.slice(0, skill === "beginner" ? -2 : -1);
    const fits = game.pool.filter(value => !taken.has(value) && clues.every(line => codeFeedback(value, line.guess).join() === line.marks.join()));
    return fits.length ? game.random.pick(fits) : hunt(game, clues, taken, 20000, true) ?? game.random.pick(game.pool);
  }
  if (skill === "normal" && !lines.length && !chance(game, normalOpenRow)) return game.random.pick(game.pool);
  if (!lines.length) return game.random.shuffle(symbols).slice(0, game.length).join("");
  if (atLeast(skill, "hard") && lines.length === 1) {
    const first = lines[0].guess;
    const found = [...first].filter((_, index) => lines[0].marks[index] !== "red");
    const extra = game.random.shuffle(found.length > 1 ? found : [...first]).slice(0, game.length - symbols.length + first.length);
    for (let tries = 0; tries < 40; tries += 1) {
      const row = game.random.shuffle([...symbols.filter(char => !first.includes(char)), ...extra]);
      if (tries === 39 || row.every((char, index) => char !== first[index])) return row.join("");
    }
  }
  for (let tries = 0; tries < huntTries[skill]; tries += 1) {
    const value = hunt(game, lines, taken, 40000, false);
    if (value) return value;
  }
  return hunt(game, lines, taken, 40000, true) ?? game.random.pick(game.pool);
}

function equationTarget(game) {
  if (game.phase === "seal") return game.hidden;
  if (game.phase === "signals") return game.pending;
}

function canDraftEquation(game, id) {
  const target = equationTarget(game);
  return Boolean(target && seatFor(game, id) && !Object.hasOwn(target, id));
}

const equation = {
  minimumPlayers: 2,
  create(options) {
    const game = engineGame(options, true);
    game.length = cells;
    game.pool = equations(game.length);
    eqStart(game, options.now);
    return game;
  },
  view(game, id) {
    const seated = Boolean(seatFor(game, id));
    const sealed = game.phase === "seal";
    const over = game.phase === "finished";
    const canDraft = canDraftEquation(game, id);
    const draft = game.drafts[id] ?? "";
    const rows = owner => game.history.filter(line => line.id === owner).flatMap(line => line.marks ?
      [...print(line.guess)].map((text, index) => ({ text, tone: line.marks[index] })) :
      range(game.length).map(index => index ? { tone: "muted" } : { text: "–", detail: "미제출", tone: "muted" }));
    const order = [...game.seats].sort((a, b) => Number(b.id === id) - Number(a.id === id));
    return {
      title: sealed ? "9칸짜리 참인 수식을 만들어 봉인하세요" : game.phase === "signals" ?
        `${game.round}번째 제시 · 색 신호를 읽고 상대 수식에 도전하세요` : game.phase === "rematch" ? "동시 정답 · 새 수식으로 재경기" : "수식 신호등 결과",
      phase: game.phase, dueAt: game.dueAt,
      help: (sealed ? `숫자와 + − × ÷ ^ = 로 ${game.length}칸을 채워요. 등호가 하나 이상 있고 식이 성립해야 해요. 기호끼리 이웃하거나 0으로 시작하는 수는 쓸 수 없어요. ` +
        "계산은 ^, × ÷, + − 순서예요." : `제시하는 ${game.length}칸은 성립하지 않는 식이어도 괜찮아요. 초록은 자리까지 일치, 노랑은 다른 자리에 있음, ` +
        "빨강은 없거나 정답에 든 개수보다 많이 쓴 뒤쪽 칸이에요. 시간 안에 내지 못하면 그 차례는 신호가 없어요. 9칸이 모두 초록이면 이겨요.") +
        (seated && game.notes[id] ? `\n${game.notes[id]}` : ""),
      boards: [board("참가자 보드", 2, game.seats.map(seat => ({
        text: seat.name, detail: seat.left ? "자리 비움" : sealed ? game.hidden[seat.id] ? "봉인 완료" : "배치 중" :
          game.phase === "signals" ? Object.hasOwn(game.pending, seat.id) ? "뒤집어서 배치 완료" : "추리 중" : "",
      }))),
      // The guess is made from the signals already given and my own sealed equation, so both stay on the table.
      ...(seated && game.hidden[id] && !over ? [required(board("내 봉인 수식", game.length, [...print(game.hidden[id])].map(text => ({ text, tone: "blue" })), "eq-line"), canDraft && !sealed)] : []),
      ...(canDraft ? [required(board("내 조립 슬롯", game.length, range(game.length).map(index => ({
        text: draft[index] ? print(draft[index]) : "", tone: "paper", ...(draft[index] && { action: { type: "erase", index } }),
      })), "eq-line"))] : []),
      ...order.filter(seat => game.history.some(line => line.id === seat.id)).map(seat =>
        required(board(`${seat.name}의 제시 수식과 색 신호`, game.length, rows(seat.id), "eq-line"), canDraft && !sealed)),
      ...(over ? game.seats.filter(seat => game.hidden[seat.id]).map(seat => board(`${seat.name}의 정답 수식`, game.length,
        [...print(game.hidden[seat.id])].map(text => ({ text, tone: "blue" })))) : [])],
      groups: canDraft ? [{ ...group("숫자와 연산 타일", symbols.map(token => control(print(token), { type: "tile", token }, "blue"))), style: "eq-tiles" },
        ...(draft.length === game.length ? [group("조립한 수식", [control(sealed ? "수식 봉인" : "추측 뒤집어 놓기", { type: "lock" }, "gold")])] : [])] : [],
      entry: canDraft ? textEntry(sealed ? "봉인할 수식" : "상대 수식 추측", { type: "lock" },
        sealed ? "입력한 수식 봉인" : "입력한 추측 뒤집어 놓기", game.length + 4) : undefined,
    };
  },
  act(game, id, move, now, reject = () => false) {
    if (!move || !canDraftEquation(game, id)) return reject("이미 제출했거나 수식을 입력할 수 있는 단계가 끝났어요.");
    const sealed = game.phase === "seal";
    const target = equationTarget(game);
    if (move.type === "tile" && symbols.includes(move.token) && game.drafts[id].length < game.length) {
      game.drafts[id] += move.token;
      game.notes[id] = undefined;
      return true;
    }
    if (move.type === "erase" && validIndex(move.index, game.drafts[id].length)) {
      const draft = game.drafts[id];
      game.drafts[id] = draft.slice(0, move.index) + draft.slice(move.index + 1);
      game.notes[id] = undefined;
      return true;
    }
    if (move.type !== "lock") return false;
    const expression = standard(move.value ?? game.drafts[id]);
    // An answer must follow the card; a guess only has to fill the cells with the sixteen symbols.
    game.notes[id] = sealed ? equationError(expression, game.length) :
      freeGuess(expression, game.length) ? undefined : `숫자와 기호로 ${game.length}칸을 정확히 채워 주세요.`;
    if (game.notes[id]) return reject(game.notes[id]);
    target[id] = expression;
    if (game.seats.every(seat => seat.left || Object.hasOwn(target, seat.id))) {
      if (sealed) eqNext(game, now);
      else eqOutcome(game, now);
    }
    return true;
  },
  advance(game, now) {
    if (game.phase === "rematch" && now >= game.dueAt) {
      eqStart(game, now);
      return;
    }
    const sealed = game.phase === "seal";
    if (!sealed && game.phase !== "signals") return;
    const turn = game.turn;
    const target = sealed ? game.hidden : game.pending;
    for (const seat of game.seats) {
      const at = seat.bot ? botDueAt(game, seat) : game.dueAt;
      if (game.turn !== turn || seat.left || Object.hasOwn(target, seat.id) || (!seat.bot && !sealed) || now < at) continue;
      equation.act(game, seat.id, { type: "lock", value: sealed ? game.random.pick(game.pool) : eqBotGuess(game, seat) }, at);
    }
    if (!sealed && game.turn === turn && now >= game.dueAt) eqOutcome(game, game.dueAt);
  },
  leave(game, id) {
    if (depart(game, id)) settle(game, game.seats.filter(seat => !seat.left).map(seat => seat.id), () => 1);
  },
};

export const duelMatches = { gradation, "equation-code": equation };
