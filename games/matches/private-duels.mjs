import { range, sum } from "../toolkit.mjs";
import {
  engineGame, step, botDelay, seatFor, seatName, control, group, board, textEntry, publicScores, finish, finishByPoints,
  finishOpponent, validIndex,
} from "./private-common.mjs";

const shades = ["먹빛", "짙은 회색", "밝은 회색", "백색", "밝은 회색", "짙은 회색", "먹빛"];
const cupTone = ["dark", "stone", "muted", "paper", "muted", "stone", "dark"];

function cupsBegin(game, now, pair) {
  game.duel = pair;
  game.entries = Object.fromEntries(pair.map(id => [id, { tray: [], locked: false, used: new Set(), captures: 0 }]));
  game.round += 1;
  game.samples = [];
  game.leading = pair[0];
  game.actor = pair[0];
  game.shown = [];
  step(game, "set-cups", now, 130000, botDelay(game));
}

function cupsTurn(game, now) {
  game.shown = [];
  game.actor = game.leading;
  step(game, "play-cup", now, 50000, botDelay(game));
}

function cupsChoose(game, id, index, now) {
  const player = game.entries[id];
  player.used.add(index);
  game.shown.push({ id, index, value: player.tray[index] });
  if (game.shown.length === 1) {
    game.actor = game.duel.find(other => other !== id);
    step(game, "play-cup", now, 50000, botDelay(game));
  } else {
    const [first, last] = game.shown;
    const winner = first.value > last.value ? first.id : last.value > first.value ? last.id : null;
    if (winner) game.entries[winner].captures += 1;
    game.leading = winner ?? game.leading;
    game.samples.push({ play: [...game.shown], winner });
    step(game, "reveal-cups", now, 5500);
  }
}

function cupsNext(game, now) {
  if (game.samples.length < 7) {
    cupsTurn(game, now);
    return;
  }
  const [a, b] = game.duel;
  const comparison = game.entries[a].captures - game.entries[b].captures;
  if (!comparison) {
    game.ties += 1;
    if (game.ties < 3) cupsBegin(game, now, [game.leading, game.duel.find(id => id !== game.leading)]);
    else finishByPoints(game);
    return;
  }
  game.ties = 0;
  const winner = comparison > 0 ? a : b;
  const loser = comparison > 0 ? b : a;
  seatFor(game, winner).points += 1;
  if (seatFor(game, winner).points >= 2) {
    finish(game, Object.fromEntries(game.seats.map(seat => [seat.id, seat.id === winner ? 1 : seat.points / 3])),
      Object.fromEntries(game.seats.map(seat => [seat.id, `매치 ${seat.points}승`])));
    return;
  }
  const next = game.seats.find(seat => !seat.left && !game.duel.includes(seat.id))?.id ?? loser;
  cupsBegin(game, now, [winner, next]);
}

const trayOptions = [
  [0, 1, 1, 4, 6, 8, 9],
  [0, 0, 3, 5, 6, 7, 9],
  [1, 2, 2, 3, 5, 8, 9],
  [0, 1, 3, 4, 5, 7, 8],
  [0, 0, 1, 3, 7, 9, 9],
  [1, 1, 2, 2, 4, 6, 7],
];

function canAdd(tray, value) {
  if (!Number.isInteger(value) || value < 0 || value > 9 || tray.length >= 7 || tray.filter(used => used === value).length >= 2 ||
    (tray.length && value < tray.at(-1))) return false;
  const sorted = [...tray, value];
  const test = [...sorted];
  for (let next = value; next <= 9 && test.length < 7; next += 1) {
    while (test.filter(item => item === next).length < 2 && test.length < 7) test.push(next);
  }
  return test.length === 7 && sum(test) <= 30;
}

const gradation = {
  minimumPlayers: 2,
  create(options) {
    const game = engineGame(options, true);
    game.ties = 0;
    cupsBegin(game, options.now, game.random.shuffle(game.seats).slice(0, 2).map(seat => seat.id));
    return game;
  },
  view(game, id) {
    const mine = game.entries[id];
    const arrange = game.phase === "set-cups" && mine && !mine.locked;
    const play = game.phase === "play-cup" && game.actor === id;
    const reveal = game.phase === "reveal-cups" || game.phase === "finished";
    const out = board("대결석", 2, game.duel.map(playerId => ({
      text: seatName(game, playerId), detail: `컵 대결 ${game.entries[playerId].captures}점`,
    })));
    const tray = mine && board("내 가림막 · 7칸, 합 30 이하", 7, shades.map((shade, index) => ({
      text: mine.used.has(index) ? "비움" : (mine.tray[index] ?? "빈 컵"), detail: shade, tone: cupTone[index],
      ...(arrange && index === mine.tray.length && { drop: { place: index } }),
      ...(play && !mine.used.has(index) && { action: { type: "cup", index }, drag: { type: "cup", index } }),
    })), "card-board");
    const current = board("공개 대결 받침", 2, game.shown.map(cup => ({
      text: reveal || id === cup.id ? String(cup.value) : shades[cup.index],
      detail: seatName(game, cup.id), tone: cupTone[cup.index],
    })).concat(game.shown.length < 2 && play ? [{ text: "컵 놓는 곳", tone: "empty", drop: { slot: "table" } }] : []));
    const history = board("공개 컵 기록", 2, game.samples.slice(-4).flatMap(example => example.play.map(cup => ({
      text: `${seatName(game, cup.id)} · ${cup.value}`, detail: shades[cup.index], tone: cupTone[cup.index],
    }))));
    return {
      title: game.phase === "set-cups" ? "보이지 않는 숫자 큐브 배열" : game.phase === "play-cup" ? `${seatName(game, game.actor)}의 컵` : "공개 판정",
      phase: game.phase, dueAt: game.dueAt, help: "오름차순으로 큐브 7개를 배열하고, 한 컵씩 내세요. 양쪽 컵이 놓이면 큰 숫자가 1점을 얻습니다.",
      boards: [publicScores(game, "승"), out, ...(tray ? [tray] : []), current, ...(history.cells.length ? [history] : [])],
      groups: arrange ? [group("내 숫자 큐브", range(10).filter(value => canAdd(mine.tray, value))
        .map(value => ({ ...control(String(value), { type: "add", value }, "blue", `남은 ${2 - mine.tray.filter(item => item === value).length}개`),
          drag: { type: "add", value } }))),
        group(`배열 합 ${sum(mine.tray)}`, [
          ...(mine.tray.length ? [control("마지막 큐브 되돌리기", { type: "remove" })] : []),
          ...(mine.tray.length === 7 ? [control("가림막 닫기", { type: "lock" }, "gold")] : []),
        ])] : [],
    };
  },
  act(game, id, action, now) {
    const slot = game.entries[id];
    if (!seatFor(game, id) || !slot || !action) return false;
    if (game.phase === "set-cups" && !slot.locked) {
      if (action.type === "add" && (action.place === undefined || action.place === slot.tray.length) && canAdd(slot.tray, action.value)) slot.tray.push(action.value);
      else if (action.type === "remove" && slot.tray.length) slot.tray.pop();
      else if (action.type === "lock" && slot.tray.length === 7) {
        slot.locked = true;
        if (game.duel.every(other => game.entries[other].locked)) cupsTurn(game, now);
      } else return false;
      return true;
    }
    if (game.phase !== "play-cup" || game.actor !== id || action.type !== "cup" ||
        !validIndex(action.index, slot.tray.length) || slot.used.has(action.index)) return false;
    cupsChoose(game, id, action.index, now);
    return true;
  },
  advance(game, now) {
    if (game.phase === "set-cups") {
      for (const id of game.duel) {
        const slot = game.entries[id];
        const participant = seatFor(game, id);
        if (!slot.locked && (now >= game.dueAt || (participant?.bot && now >= game.botAt))) {
          if (slot.tray.length < 7) slot.tray = Array.from(game.random.pick(trayOptions));
          gradation.act(game, id, { type: "lock" }, now);
        }
      }
    } else if (game.phase === "play-cup") {
      const participant = seatFor(game, game.actor);
      if (now >= game.dueAt || (participant?.bot && now >= game.botAt)) {
        const slot = game.entries[game.actor];
        const available = range(7).filter(index => !slot.used.has(index));
        const openShade = game.shown[0] && shades[game.shown[0].index];
        const preferred = openShade && game.botDifficulty !== "easy" ?
          available.find(index => slot.tray[index] >= (openShade === "먹빛" ? 8 : openShade === "백색" ? 5 : 6)) : undefined;
        gradation.act(game, game.actor, { type: "cup", index: preferred ?? game.random.pick(available) }, now);
      }
    } else if (game.phase === "reveal-cups" && now >= game.dueAt) cupsNext(game, now);
  },
  leave(game, id, now) {
    const player = seatFor(game, id);
    if (!player) return;
    player.left = true;
    const remaining = game.seats.filter(seat => !seat.left).map(seat => seat.id);
    if (remaining.length <= 1) finish(game, Object.fromEntries(remaining.map(id => [id, 1])));
    else if (game.duel.includes(id)) cupsBegin(game, now, remaining);
  },
};

const symbols = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "+", "-", "*", "/", "^", "="];
const print = value => value.replaceAll("*", "×").replaceAll("/", "÷").replaceAll("-", "−");
const standard = value => typeof value === "string" ? value.normalize("NFKC").replaceAll("×", "*").replaceAll("÷", "/").replaceAll("−", "-").replace(/\s+/g, "") : "";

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

function validEquation(value, length) {
  if (value.length !== length) return false;
  const sides = value.split("=");
  if (sides.length !== 2) return false;
  const [a, b] = sides.map(compute);
  return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) < 1e-8;
}

function syntaxGuess(value, length) {
  return value.length === length && /^\d+(?:[+*/^-]\d+)*=\d+(?:[+*/^-]\d+)*$/.test(value);
}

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

const equationPool = new Map();
function equations(length) {
  if (equationPool.has(length)) return equationPool.get(length);
  const pool = new Set();
  for (let a = 1; a <= 32; a += 1) for (let b = 1; b <= 18; b += 1) {
    for (const op of ["+", "-", "*", "/"]) {
      const raw = `${a}${op}${b}`;
      const total = compute(raw);
      const basic = `${raw}=${total}`;
      if (Number.isInteger(total) && total >= 0 && validEquation(basic, length)) pool.add(basic);
      if (length > 7) for (const c of [1, 2, 3, 4, 5]) {
        const expanded = `${raw}+${c}=${total + c}`;
        if (Number.isInteger(total) && total + c >= 0 && validEquation(expanded, length)) pool.add(expanded);
      }
    }
  }
  const result = [...pool];
  equationPool.set(length, result);
  return result;
}

function eqStart(game, now) {
  game.drafts = Object.fromEntries(game.seats.map(player => [player.id, ""]));
  game.hidden = {};
  game.history = [];
  game.round = 1;
  step(game, "seal", now, 130000, botDelay(game));
}

function eqNext(game, now) {
  game.pending = {};
  game.drafts = Object.fromEntries(game.seats.map(player => [player.id, ""]));
  step(game, "signals", now, 90000, botDelay(game));
}

function eqOutcome(game, now) {
  const seats = game.seats.filter(seat => !seat.left);
  const finished = [];
  for (const seat of seats) {
    const other = seats.find(player => player !== seat);
    const guess = game.pending[seat.id];
    if (!guess) continue;
    const target = game.hidden[other.id];
    const marks = codeFeedback(target, guess);
    game.history.push({ id: seat.id, round: game.round, guess, marks });
    if (marks.every(mark => mark === "mint")) finished.push(seat.id);
  }
  if (finished.length === 1) {
    finish(game, Object.fromEntries(seats.map(seat => [seat.id, Number(seat.id === finished[0])])), {
      [finished[0]]: "상대 수식 복원 성공",
    });
  } else if (finished.length === seats.length) {
    game.restarts += 1;
    if (game.restarts < 3) {
      step(game, "rematch", now, 6000);
    } else finish(game, Object.fromEntries(seats.map(seat => [seat.id, 1])));
  } else if (game.round >= 16) {
    for (const seat of seats) {
      seat.points = Math.max(0, ...game.history.filter(entry => entry.id === seat.id)
        .map(entry => sum(entry.marks.map(mark => mark === "mint" ? 2 : mark === "amber" ? 1 : 0))));
    }
    finishByPoints(game);
  } else {
    game.round += 1;
    eqNext(game, now);
  }
}

const equation = {
  minimumPlayers: 2,
  create(options) {
    const game = engineGame(options, true);
    game.length = game.difficulty === "easy" ? 7 : 9;
    game.pool = equations(game.length);
    game.restarts = 0;
    eqStart(game, options.now);
    return game;
  },
  view(game, id) {
    const canDraft = seatFor(game, id) && (game.phase === "seal" && !Object.hasOwn(game.hidden, id) ||
      game.phase === "signals" && !Object.hasOwn(game.pending, id));
    const draft = game.drafts[id] ?? "";
    const examples = game.history.slice(-6);
    const sealed = game.phase === "seal";
    return {
      title: sealed ? "서로 다른 참인 수식을 만들어 봉인하세요" : game.phase === "signals" ?
        "신호를 읽고 상대 수식에 도전하세요" : game.phase === "rematch" ? "동시 정답 · 새 수식으로 재대결" : "수식 대결 정산",
      phase: game.phase, dueAt: game.dueAt,
      help: `${game.length}칸. 초록은 위치 일치, 노랑은 다른 위치, 빨강은 포함되지 않았거나 이미 표시된 문자입니다.`,
      boards: [board("참가자 보드", 2, game.seats.map(seat => ({
        text: seat.name, detail: sealed ? game.hidden[seat.id] ? "봉인 완료" : "배치 중" :
          game.phase === "signals" ? Object.hasOwn(game.pending, seat.id) ? "뒤집어서 배치 완료" : "추리 중" : "",
      }))),
      ...(game.hidden[id] ? [board("내 봉인 수식", game.length, [...print(game.hidden[id])].map(text => ({ text, tone: "blue" })))] : []),
      ...(canDraft ? [board("내 조립 슬롯", game.length, range(game.length).map(index => ({
        text: draft[index] ? print(draft[index]) : "", tone: "paper", ...(draft[index] && { action: { type: "erase", index } }),
      })))] : []),
      ...examples.map(line => board(`${line.round}번째 · ${seatName(game, line.id)}의 공개 신호`, game.length,
        [...print(line.guess)].map((text, index) => ({ text, tone: line.marks[index] }))))],
      groups: canDraft ? [group("숫자와 연산 타일", symbols.map(token => control(print(token), { type: "tile", token }, "blue"))),
        ...(draft.length === game.length ? [group("수식 보드", [control(sealed ? "수식 봉인" : "추측 뒤집어 놓기", { type: "lock" }, "gold")])] : [])] : [],
      entry: canDraft ? textEntry(sealed ? "봉인할 수식" : "상대 수식 추측", { type: "lock" },
        sealed ? "수식 봉인" : "추측 뒤집어 놓기", game.length + 4) : undefined,
    };
  },
  act(game, id, move, now) {
    if (!move || !seatFor(game, id) || !["seal", "signals"].includes(game.phase)) return false;
    const sealed = game.phase === "seal";
    const target = sealed ? game.hidden : game.pending;
    if (Object.hasOwn(target, id)) return false;
    if (move.type === "tile" && symbols.includes(move.token) && game.drafts[id].length < game.length) {
      game.drafts[id] += move.token;
      return true;
    }
    if (move.type === "erase" && validIndex(move.index, game.drafts[id].length)) {
      const draft = game.drafts[id];
      game.drafts[id] = draft.slice(0, move.index) + draft.slice(move.index + 1);
      return true;
    }
    if (move.type !== "lock") return false;
    const expression = standard(move.value ?? game.drafts[id]);
    if (!(sealed ? validEquation(expression, game.length) : syntaxGuess(expression, game.length))) return false;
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
    if (now >= game.dueAt && !sealed) {
      eqOutcome(game, now);
      return;
    }
    const target = sealed ? game.hidden : game.pending;
    for (const seat of game.seats) {
      if (seat.left || Object.hasOwn(target, seat.id) || (!seat.bot && now < game.dueAt) || (seat.bot && now < game.botAt)) continue;
      const previous = game.history.filter(line => line.id === seat.id);
      const options = sealed || game.botDifficulty === "easy" ? game.pool :
        game.pool.filter(candidate => previous.every(line => codeFeedback(candidate, line.guess).join() === line.marks.join()));
      const fresh = (options.length ? options : game.pool).filter(value => !previous.some(line => line.guess === value));
      equation.act(game, seat.id, { type: "lock", value: game.random.pick(fresh.length ? fresh : game.pool) }, now);
    }
  },
  leave: finishOpponent,
};

export const duelMatches = { gradation, "equation-code": equation };
