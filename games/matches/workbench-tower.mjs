import { botLevel, botDueAt, scheduleBots } from "../bot-level.mjs";
import { randomSource, range } from "../toolkit.mjs";

const bidTime = 5 * 60 * 1000;
const counterTime = 2 * 60 * 1000;
const turnTime = 2 * 60 * 1000;
const declareTime = 10000;
const botBidDelay = { easy: 43000, normal: 31000, hard: 20000 };

function evaluate(stack) {
  if (!stack.length || !/^\d+$/.test(stack[0])) return null;
  let total = 0;
  let product = Number(stack[0]);
  for (const token of stack.slice(1)) {
    const [operator, ...digits] = token;
    if (!["+", "−", "×"].includes(operator)) return null;
    const value = Number(digits.join(""));
    if (operator === "×") product *= value;
    else {
      total += product;
      product = operator === "−" ? -value : value;
    }
  }
  return total + product;
}

function stackMove(stacks, move) {
  const { from, to, count, flip = false } = move;
  if (![from, to, count].every(Number.isInteger) || !stacks[from] || !stacks[to] || count < 1 ||
    count > stacks[from].length || typeof flip !== "boolean" || (from === to && (!flip || count < 2))) return null;
  const next = stacks.map(stack => stack.slice());
  const top = next[from].splice(0, count);
  if (flip) top.reverse();
  next[to].unshift(...top);
  return next;
}

function possibleMoves(stacks) {
  const moves = [];
  for (let from = 0; from < stacks.length; from += 1) {
    for (let count = 1; count <= stacks[from].length; count += 1) {
      for (let to = 0; to < stacks.length; to += 1) {
        if (from !== to) moves.push({ from, to, count, flip: false });
        if (count > 1) moves.push({ from, to, count, flip: true });
      }
    }
  }
  return moves;
}

function goals(stacks) {
  return stacks.flatMap(stack => {
    const value = evaluate(stack);
    if (stack.length < 2 || !Number.isInteger(value) || Math.abs(value) > 99) return [];
    return [{ value, floors: stack.length }];
  });
}

function stackKey(stacks) {
  return stacks.map(stack => stack.join(",")).join("|");
}

function goalKey(goal) {
  return `${goal.value}:${goal.floors}`;
}

function makeGoal(game) {
  const start = { stacks: game.stacks, route: [] };
  const visited = new Set([stackKey(game.stacks)]);
  const knownGoals = new Set(goals(game.stacks).map(goalKey));
  let frontier = [start];
  let possible = [];
  const depthLimit = game.difficulty === "hard" ? 3 : game.difficulty === "easy" ? 1 : 2;
  for (let depth = 1; depth <= depthLimit; depth += 1) {
    const found = [];
    const next = [];
    for (const state of frontier) {
      for (const move of game.random.shuffle(possibleMoves(state.stacks))) {
        const stacks = stackMove(state.stacks, move);
        const key = stackKey(stacks);
        if (visited.has(key)) continue;
        visited.add(key);
        const route = [...state.route, move];
        for (const goal of goals(stacks)) {
          const code = goalKey(goal);
          if (knownGoals.has(code)) continue;
          knownGoals.add(code);
          found.push({ ...goal, route });
        }
        if (next.length < 125 && depth < depthLimit) next.push({ stacks, route });
      }
    }
    if (found.length) possible = found;
    if (!next.length) break;
    frontier = next;
  }
  return game.random.pick(possible.filter(goal => goalKey(goal) !== game.lastAim)) ??
    (possible.length ? game.random.pick(possible) : null);
}

function initialStacks(random) {
  const phase = random.int(0, 1);
  return [
    [String(random.int(2, 5)), `×${random.int(2, 3)}`],
    [String(random.int(1, 4)), `+${random.int(2, 5)}`],
    [String(random.int(4, 7)), `−${random.int(1, 4)}`],
    phase ? ["+3", "+2"] : ["×2", "−1"],
    [],
  ];
}

function create(options) {
  const random = randomSource(options.seed);
  const game = {
    phase: "new", round: 0, turn: 0, players: options.players.map(({ id, name, bot, botDifficulty }) => ({ id, name, bot, botDifficulty, score: 0 })),
    random, difficulty: options.difficulty ?? "normal", botDifficulty: options.botDifficulty ?? options.difficulty ?? "normal",
    stacks: initialStacks(random), log: [],
  };
  openRound(game, options.now);
  return game;
}

const competing = (game, player) => !game.finalists || game.finalists.has(player.id);

function openRound(game, now) {
  const winner = game.players.find(player => competing(game, player) && player.score >= 7);
  if (winner) {
    const lower = game.players.filter(player => player !== winner);
    if (!game.finalists && lower.length === 2 && lower[0].score === lower[1].score) {
      game.firstWinner = winner.id;
      game.finalists = new Set(lower.map(player => player.id));
      game.log.push("최하위 동점 · 두 사람이 7점 선취로 재대결");
    } else {
      finish(game);
      return;
    }
  }
  const aim = makeGoal(game);
  if (!aim) {
    finish(game);
    return;
  }
  game.aim = aim;
  game.lastAim = goalKey(aim);
  game.phase = "bid";
  game.round += 1;
  game.turn += 1;
  game.bids = [];
  game.attempted = new Set();
  game.declarer = undefined;
  game.builder = undefined;
  game.cut = undefined;
  game.reverse = false;
  game.movesUsed = 0;
  game.dueAt = now + bidTime;
  scheduleBots(game, now, botBidDelay[game.botDifficulty] + game.random.int(0, 3000));
}

function finish(game, remainingFinalist) {
  game.phase = "finished";
  game.turn += 1;
  const best = Math.max(...game.players.map(player => player.score));
  const clear = player => game.finalists ? player.id === game.firstWinner || player.id === remainingFinalist || player.score >= 7 : player.score === best;
  game.result = {
    scores: Object.fromEntries(game.players.map(player => [player.id, Number(clear(player))])),
    messages: Object.fromEntries(game.players.map(({ id, score }) => [id, `수식의 탑 ${score}점`])),
  };
}

function returnFromBuzzer(game, now, accept) {
  const best = game.bids.at(-1);
  const allAttempted = game.players.every(player => !competing(game, player) || game.attempted.has(player.id));
  if (allAttempted) {
    startBuild(game, now);
    return;
  }
  if (accept && best && game.bids.length === 1) game.dueAt = now + counterTime;
  else game.dueAt = game.remaining + now;
  game.phase = "bid";
  game.turn += 1;
  game.declarer = undefined;
  scheduleBots(game, now, botBidDelay[game.botDifficulty] * .75 + game.random.int(0, 3500));
  if (best?.limit === 1) startBuild(game, now);
}

function startBuild(game, now) {
  game.builder = game.bids.at(-1);
  if (!game.builder) {
    game.log.push(`${game.round}라운드 · 선언 없음`);
    openRound(game, now);
    return;
  }
  game.phase = "build";
  game.turn += 1;
  game.movesUsed = 0;
  game.dueAt = now + turnTime;
  scheduleBots(game, now, 2900);
}

function settleBuild(game, now, success) {
  const { id, bonus } = game.builder;
  const player = game.players.find(entry => entry.id === id);
  if (player) player.score += success ? bonus : -bonus;
  game.log.push(`${game.round}라운드 · ${player?.name ?? "퇴장"} · ${success ? "성공 +" : "실패 −"}${bonus}`);
  openRound(game, now);
}

function act(game, id, move, now) {
  const player = game.players.find(entry => entry.id === id);
  if (!player || !competing(game, player) || !move || game.result) return false;
  if (game.phase === "bid") {
    if (move.type !== "buzz" || game.attempted.has(id) || game.bids.at(-1)?.limit === 1) return false;
    game.attempted.add(id);
    game.phase = "declare";
    game.turn += 1;
    game.declarer = id;
    game.remaining = Math.max(0, game.dueAt - now);
    game.dueAt = now + declareTime;
    scheduleBots(game, now, 1000);
    return true;
  }
  if (game.phase === "declare") {
    if (move.type !== "limit" || game.declarer !== id) return false;
    const best = game.bids.at(-1);
    if (!Number.isInteger(move.limit) || move.limit < 1 || move.limit > (best ? best.limit - 1 : 14)) return false;
    game.bids.push({ id, limit: move.limit, bonus: best ? 2 : 1 });
    game.log.push(`${player.name} · ${move.limit}회 선언`);
    returnFromBuzzer(game, now, true);
    return true;
  }
  if (game.phase !== "build" || id !== game.builder.id) return false;
  if (move.type === "pass") {
    settleBuild(game, now, false);
    return true;
  }
  if (move.type === "select") {
    if (!Number.isInteger(move.from) || !Number.isInteger(move.count) ||
      move.count <= 0 || !game.stacks[move.from] || move.count > game.stacks[move.from].length) return false;
    game.cut = { from: move.from, count: move.count };
    game.reverse = false;
    return true;
  }
  if (move.type === "reverse") {
    if (!game.cut || game.cut.count < 2) return false;
    game.reverse = !game.reverse;
    return true;
  }
  const stackAction = move.type === "stack" ? move : move.type === "place" && game.cut ? {
    ...game.cut, to: move.to, flip: game.reverse,
  } : null;
  if (!stackAction) return false;
  const next = stackMove(game.stacks, stackAction);
  if (!next) return false;
  game.stacks = next;
  game.turn += 1;
  game.movesUsed += 1;
  game.cut = undefined;
  game.reverse = false;
  if (game.movesUsed === game.builder.limit) {
    settleBuild(game, now, next.some(stack => stack.length === game.aim.floors && evaluate(stack) === game.aim.value));
  }
  return true;
}

function bidder(game) {
  const best = game.bids.at(-1);
  if (best && best.limit <= game.aim.route.length) return undefined;
  return game.players.filter(player => player.bot && competing(game, player) && !game.attempted.has(player.id))
    .sort((a, b) => botDueAt(game, a) - botDueAt(game, b))[0];
}

function advance(game, now) {
  while (!game.result) {
    if (game.phase === "bid") {
      const player = bidder(game);
      if (player && botDueAt(game, player) <= now && botDueAt(game, player) < game.dueAt) act(game, player.id, { type: "buzz" }, botDueAt(game, player));
      else if (game.dueAt <= now) startBuild(game, game.dueAt);
      else break;
    } else if (game.phase === "declare") {
      const player = game.players.find(entry => entry.id === game.declarer);
      if (player?.bot && botDueAt(game, player) <= now) {
        const maximum = (game.bids.at(-1)?.limit ?? 15) - 1;
        const baseline = game.aim.route.length;
        const misread = botLevel(player, game.botDifficulty) === "easy" && game.random.int(0, 3) === 0;
        const limit = Math.min(maximum, baseline + Number(misread));
        act(game, player.id, { type: "limit", limit }, botDueAt(game, player));
      } else if (game.dueAt <= now) returnFromBuzzer(game, game.dueAt, false);
      else break;
    } else if (game.phase === "build") {
      const player = game.players.find(entry => entry.id === game.builder.id);
      if (player?.bot && botDueAt(game, player) <= now && botDueAt(game, player) < game.dueAt) {
        const step = game.aim.route[game.movesUsed];
        const at = botDueAt(game, player);
        act(game, player.id, step ? { type: "stack", ...step } : { type: "pass" }, at);
        if (game.phase === "build") scheduleBots(game, at, 1900);
      } else if (game.dueAt <= now) settleBuild(game, game.dueAt, false);
      else break;
    } else break;
  }
}

function leave(game, id, now) {
  game.players = game.players.filter(player => player.id !== id);
  game.bids = game.bids.filter(bid => bid.id !== id);
  if (game.finalists?.delete(id) && game.finalists.size === 1) {
    const finalist = game.players.find(player => game.finalists.has(player.id));
    finish(game, finalist.id);
    return;
  }
  if (game.phase === "build" && game.builder.id === id) settleBuild(game, now, false);
  else if (game.phase === "declare" && game.declarer === id) returnFromBuzzer(game, now, false);
}

function view(game, id) {
  const { phase, round, aim, dueAt, players, bids } = game;
  const last = bids.at(-1);
  const mine = phase === "build" && game.builder.id === id;
  const waiting = phase === "declare" && game.declarer === id;
  const canBid = phase === "bid" && (!game.finalists || game.finalists.has(id)) && !game.attempted.has(id) && last?.limit !== 1;
  const levels = Math.max(...game.stacks.map(stack => stack.length));
  const cells = range(levels * game.stacks.length).map(index => {
    const from = index % game.stacks.length;
    const depth = Math.floor(index / game.stacks.length) - levels + game.stacks[from].length;
    const value = game.stacks[from][depth];
    if (!value) return { tone: "mosaic-void" };
    return {
      text: value, tone: game.cut?.from === from && depth < game.cut.count ? "mint" : /^\d/.test(value) ? "ivory" : "stone",
      ...(mine ? {
        ariaLabel: `받침 ${from + 1}의 위에서 ${depth + 1}개 블록 · ${value}`,
        drag: { from, count: depth + 1 },
        ...(depth === 0 ? { drop: { type: "stack", to: from } } : {}),
      } : {}),
    };
  });
  cells.push(...game.stacks.map((_, to) => ({
    text: to + 1, detail: "받침", tone: "amber",
    ...(mine ? {
      drop: { type: "stack", to },
      ...(game.cut && (to !== game.cut.from || game.reverse) ? { action: { type: "place", to } } : {}),
    } : {}),
  })));
  const boards = [{ label: "공유 수식 작업대", columns: game.stacks.length, style: "tower-board", cells }];
  boards.push({
    label: "참가자 점수", columns: players.length, style: "score-board",
    cells: players.map(player => {
      const bid = bids.find(entry => entry.id === player.id);
      return { text: player.name, detail: `${player.score}점${bid ? ` · ${bid.limit}회 선언` : ""}` };
    }),
  });
  const groups = [];
  if (canBid) groups.push({
    label: "이동 횟수 경쟁", controls: [{ label: last ? "더 적은 횟수 버저" : "선언 버저", action: { type: "buzz" } }],
  });
  if (mine) groups.push({
    label: "뒤집을 묶음 고르기",
    controls: game.stacks.flatMap((stack, from) => stack.slice(1).map((_, index) => ({
      label: `받침 ${from + 1} · 위 ${index + 2}개`,
      tone: game.cut?.from === from && game.cut.count === index + 2 ? "mint" : undefined,
      action: { type: "select", from, count: index + 2 },
    }))),
  }, {
    label: `${game.movesUsed} / ${game.builder.limit}회 이동`,
    controls: [
      ...game.stacks.map((_, to) => ({
        label: `받침 ${to + 1}에 올리기`, detail: to === game.cut?.from && game.reverse ? "제자리 뒤집기" : undefined,
        drop: { type: "stack", to },
        ...(game.cut && (to !== game.cut.from || game.reverse) ? { action: { type: "place", to } } : {}),
      })),
      { label: game.reverse ? "기존 순서로" : "선택 묶음 뒤집기", disabled: !game.cut || game.cut.count < 2, action: { type: "reverse" } },
      { label: "이번 시도 포기", action: { type: "pass" }, tone: "muted" },
    ],
  });
  return {
    phase, round, title: game.finalists ? "수식의 탑 · 동점 결정전" : "수식의 탑", ...(phase === "finished" ? {} : { dueAt }),
    help: phase === "finished" ? "책상에 마지막으로 쌓인 탑과 경기 점수입니다." :
      `목표 ${aim.value} · ${aim.floors}층. ${phase === "build"
        ? `${players.find(player => player.id === game.builder.id)?.name}님이 ${game.builder.limit}회 안에 탑을 옮깁니다. 위에서 블록까지 고른 뒤 옮기거나 뒤집으세요.`
        : last ? `현재 ${last.limit}회 선언. 정해진 시간 안에 더 적은 횟수를 선언할 수 있습니다.` : "탑을 읽고 필요한 이동 횟수를 선언하세요."}`,
    boards, groups,
    ...(waiting ? { entry: {
      label: "필요한 이동 횟수", type: "number", min: 1, max: last ? last.limit - 1 : 14,
      action: { type: "limit" }, field: "limit", submitLabel: "이동 횟수 선언",
    } } : {}),
    results: game.log.slice(-4),
  };
}

export const towerMatch = { create, view, act, advance, leave };
