import { levelValues } from "../../public/game-levels.js";
import { botLevel, botDueAt, levelTable, scheduleBots } from "../bot-level.mjs";
import { randomSource, range } from "../toolkit.mjs";

// Broadcast values: 5 min to open the bidding, 2 min to undercut, 2 min to build, first to 7 points, 3 pieces for first place.
const bidTime = 5 * 60 * 1000;
const counterTime = 2 * 60 * 1000;
const turnTime = 2 * 60 * 1000;
const target = 7;
const prize = 3;
// Site values: time to type the number after the buzzer, and how long bots think.
const declareTime = 10000;
export const botBidDelay = levelTable({ beginner: 188000, easy: 163000, normal: 139000, hard: 20000, expert: 13850 });
// One misread target in this many declarations, 0 for never: the declared limit then runs one move long.
export const misreadOdds = levelTable({ beginner: 2, easy: 4, normal: 0, hard: 0, expert: 0 });
const bidDelay = game => botBidDelay[botLevel(undefined, game.botDifficulty)];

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
  const depthLimit = levelValues("equation-tower", game.difficulty).depth;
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
    stacks: initialStacks(random), log: [], placed: [], gone: [],
  };
  openRound(game, options.now);
  return game;
}

// Players still playing: not gone, and not yet given a final place (the first to 7 and anyone above a tie for last).
const competing = (game, player) => !player.left && !game.placed.includes(player.id);
const rivals = game => game.players.filter(player => competing(game, player));

// Somebody reached 7: fix the places above last. A tie for last keeps only the tied players in overtime to 7.
function placeAbove(game, champion) {
  const rest = rivals(game).filter(player => player !== champion).sort((a, b) => b.score - a.score);
  const tied = rest.filter(player => player.score === rest.at(-1)?.score);
  const overtime = tied.length > 1;
  game.placed.push(champion.id, ...rest.slice(0, overtime ? rest.length - tied.length : rest.length).map(player => player.id));
  if (overtime) {
    game.overtime = true;
    game.log.push(`최하위 동점 · ${tied.map(player => player.name).join(", ")}의 ${target}점 선취 연장전`);
  }
  return overtime;
}

function openRound(game, now) {
  const champion = rivals(game).find(player => player.score >= target);
  if (champion && !placeAbove(game, champion)) {
    finish(game);
    return;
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
  game.skipped = new Set();
  game.declarer = undefined;
  game.builder = undefined;
  game.cut = undefined;
  game.reverse = false;
  game.movesUsed = 0;
  game.dueAt = now + bidTime;
  game.pace = Object.fromEntries(game.players.map(player => [player.id, game.random.int(0, 6000)]));
  scheduleBots(game, now, bidDelay(game) + game.random.int(0, 3000));
}

// Best to worst: fixed places, then the remaining players by score (seat order on ties), then whoever left, latest first.
function finish(game) {
  game.phase = "finished";
  game.turn += 1;
  const stay = [...game.placed, ...rivals(game).sort((a, b) => b.score - a.score).map(player => player.id)];
  const first = game.players.find(player => player.id === stay[0]);
  const cleared = first?.score >= target;
  game.result = {
    scores: Object.fromEntries(game.players.map(player => {
      const place = stay.indexOf(player.id);
      return [player.id, place < 0 ? 0 : stay.length > 1 ? 1 - place / (stay.length - 1) : Number(cleared || game.players.length > 1)];
    })),
    messages: Object.fromEntries(game.players.map(({ id, score }) => [id, `수식의 탑 ${score}점`])),
    ranking: [...stay, ...[...game.gone].reverse()],
    ...(cleared && { pieces: { [first.id]: prize } }),
  };
}

// Ends the bidding once nobody can still bid: everyone answered, 1 move cannot be undercut, or all asked to void the problem.
function closeBids(game, now) {
  const best = game.bids.at(-1);
  const done = player => game.attempted.has(player.id) || (!best && game.skipped.has(player.id));
  if (best?.limit !== 1 && !rivals(game).every(done)) return false;
  startBuild(game, now);
  return true;
}

function returnFromBuzzer(game, now, accept) {
  if (closeBids(game, now)) return;
  const first = accept && game.bids.length === 1;
  game.dueAt = first ? now + counterTime : game.remaining + now;
  game.phase = "bid";
  game.turn += 1;
  game.declarer = undefined;
  scheduleBots(game, now, bidDelay(game) * (game.bids.length ? .3 : .75) + game.random.int(0, 3500));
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

function act(game, id, move, now, reject = () => false) {
  const player = game.players.find(entry => entry.id === id);
  if (!player || !competing(game, player) || !move || game.result) return false;
  if (game.phase === "bid") {
    if (game.attempted.has(id) || game.bids.at(-1)?.limit === 1) return reject("이번 라운드에는 더 낮은 횟수를 선언할 수 없어요.");
    if (move.type === "skip") {
      // Before any bid this only asks to void the problem; in the undercut window it gives up the one chance.
      const waived = game.bids.length ? game.attempted : game.skipped;
      if (waived.has(id)) return reject("이미 이번 문제를 건너뛰기로 했어요.");
      waived.add(id);
      closeBids(game, now);
      return true;
    }
    if (move.type !== "buzz") return false;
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
    const limit = best ? best.limit - 1 : 14;
    if (!Number.isInteger(move.limit) || move.limit < 1 || move.limit > limit) return reject(`1~${limit}회 사이의 정수를 선언해 주세요.`);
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
      move.count <= 0 || !game.stacks[move.from] || move.count > game.stacks[move.from].length) return reject("옮길 탑과 그 탑에 있는 층수를 골라 주세요.");
    game.cut = { from: move.from, count: move.count };
    game.reverse = false;
    return true;
  }
  if (move.type === "reverse") {
    if (!game.cut || game.cut.count < 2) return reject("두 층 이상을 선택하면 순서를 뒤집을 수 있어요.");
    game.reverse = !game.reverse;
    return true;
  }
  const stackAction = move.type === "stack" ? move : move.type === "place" && game.cut ? {
    ...game.cut, to: move.to, flip: game.reverse,
  } : null;
  if (!stackAction) return reject("옮길 층을 고른 뒤 다른 탑에 놓아 주세요.");
  const next = stackMove(game.stacks, stackAction);
  if (!next) return reject("선택한 층을 놓을 다른 탑을 골라 주세요.");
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

// Bots race for the opening bid at slightly different moments so the same seat does not always buzz first.
const bidTimeFor = (game, player) => botDueAt(game, player) + (game.bids.length ? 0 : game.pace[player.id]);

function bidder(game) {
  return rivals(game).filter(player => player.bot && !game.attempted.has(player.id))
    .sort((a, b) => bidTimeFor(game, a) - bidTimeFor(game, b))[0];
}

function advance(game, now) {
  while (!game.result) {
    if (game.phase === "bid") {
      const player = bidder(game);
      const beaten = game.bids.at(-1)?.limit <= game.aim.route.length;
      const at = player && bidTimeFor(game, player);
      if (player && at <= now && at < game.dueAt) act(game, player.id, { type: beaten ? "skip" : "buzz" }, at);
      else if (game.dueAt <= now) startBuild(game, game.dueAt);
      else break;
    } else if (game.phase === "declare") {
      const player = game.players.find(entry => entry.id === game.declarer);
      if (player?.bot && botDueAt(game, player) <= now) {
        const maximum = (game.bids.at(-1)?.limit ?? 15) - 1;
        const baseline = game.aim.route.length;
        const odds = misreadOdds[botLevel(player, game.botDifficulty)];
        const misread = odds > 0 && game.random.int(0, odds - 1) === 0;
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
  const player = game.players.find(entry => entry.id === id);
  if (!player || player.left || game.result) return;
  player.left = true;
  game.gone.push(id);
  game.placed = game.placed.filter(entry => entry !== id);
  game.bids = game.bids.filter(bid => bid.id !== id);
  if (rivals(game).length < 2) finish(game);
  else if (game.phase === "build" && game.builder.id === id) settleBuild(game, now, false);
  else if (game.phase === "declare" && game.declarer === id) returnFromBuzzer(game, now, false);
  else if (game.phase === "bid") closeBids(game, now);
}

function view(game, id) {
  const { phase, round, aim, dueAt, players, bids } = game;
  const last = bids.at(-1);
  const self = players.find(player => player.id === id);
  const mine = phase === "build" && game.builder.id === id;
  const waiting = phase === "declare" && game.declarer === id;
  const canBid = phase === "bid" && self && competing(game, self) && !game.attempted.has(id) && last?.limit !== 1;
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
  // A bid is made and undercut against the limits already announced and the points at stake, and a build is watched against
  // its limit, so this board stays on the table (public/match-view.js `keep`) until the match is over.
  const live = phase !== "finished";
  boards.push({
    label: "참가자 점수", columns: Math.min(players.length, players.length > 8 ? 4 : 2), style: "score-board", keep: live,
    cells: players.map(player => {
      const bid = bids.find(entry => entry.id === player.id);
      const place = game.result ? game.result.ranking.indexOf(player.id) : game.placed.indexOf(player.id);
      const building = phase === "build" && game.builder.id === player.id;
      const state = player.left ? "자리 비움" : place >= 0 ? `${place + 1}위 확정` :
        building ? `${game.movesUsed}/${game.builder.limit}회 이동` : bid ? `${bid.limit}회 선언` :
          phase === "bid" && (game.attempted.has(player.id) || (!last && game.skipped.has(player.id))) ? "넘김" : "";
      return { text: player.name, detail: `${player.score}점${state && ` · ${state}`}`,
        ...(live && (building || (phase !== "build" && bid && bid === last)) && !player.left && { tone: "gold" }) };
    }),
  });
  const groups = [];
  if (canBid) groups.push({
    label: "이동 횟수 경쟁", controls: [
      { label: last ? "더 적은 횟수 버저" : "선언 버저", action: { type: "buzz" }, detail: last ? "성공 +2 · 실패 −2" : "성공 +1 · 실패 −1" },
      last ? { label: "더 줄이지 않기", action: { type: "skip" }, tone: "muted" } :
        game.skipped.has(id) ? { label: "넘기기 신청함", detail: "모두 신청하면 무효", disabled: true } :
          { label: "이 문제 넘기기", detail: "모두 신청하면 무효", action: { type: "skip" }, tone: "muted" },
    ],
  });
  if (mine) groups.push({
    label: "뒤집을 묶음 고르기", style: "tower-moves",
    controls: game.stacks.flatMap((stack, from) => stack.slice(1).map((_, index) => ({
      label: `받침 ${from + 1} · 위 ${index + 2}개`,
      tone: game.cut?.from === from && game.cut.count === index + 2 ? "mint" : undefined,
      action: { type: "select", from, count: index + 2 },
    }))),
  }, {
    label: `${game.movesUsed} / ${game.builder.limit}회 이동`, style: "tower-moves",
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
    phase, round, title: game.overtime ? "수식의 탑 · 최하위 연장전" : "수식의 탑", ...(phase === "finished" ? {} : { dueAt }),
    help: phase === "finished" ? "책상에 마지막으로 쌓인 탑과 경기 점수입니다." :
      `목표 ${aim.value} · ${aim.floors}층. ${phase === "build"
        ? `${players.find(player => player.id === game.builder.id)?.name}님이 2분 안에 정확히 ${game.builder.limit}회 이동으로 탑을 완성해야 해요. 위에서 블록까지 고른 뒤 옮기거나 뒤집으세요.`
        : last ? `현재 ${last.limit}회 선언. 다른 사람은 2분 안에 한 번만 더 적은 횟수를 부를 수 있어요.` : "맨 위가 기호 없는 숫자인 탑을 위에서 아래로 읽어요. 필요한 이동 횟수를 5분 안에 버저로 선언하세요."}`,
    boards, groups,
    ...(waiting ? { entry: {
      label: "필요한 이동 횟수", type: "number", min: 1, max: last ? last.limit - 1 : 14,
      action: { type: "limit" }, field: "limit", submitLabel: "이동 횟수 선언",
    } } : {}),
    results: [...game.log.slice(-4), ...(game.result?.ranking.map((seat, place) =>
      `${place + 1}위 ${players.find(player => player.id === seat)?.name}`) ?? [])],
  };
}

export const towerMatch = { create, view, act, advance, leave };
