import { levelValues } from "../../public/game-levels.js";
import { atLeast, botLevel, botDueAt, levelTable, scheduleBots } from "../bot-level.mjs";
import { randomSource, range } from "../toolkit.mjs";
import { drawSpotScene, SPOT_CELL_COUNT, SPOT_DIFFERENCE_COUNT } from "./spot-scenes.mjs";

// The table's bot wait, also each seat's own wait before it sits at a Rectangle Count table.
const botWait = levelTable({ beginner: 3800, easy: 2800, normal: 1550, hard: 850, expert: 600 });
const rankedScores = (seats, value, label) => {
  const high = Math.max(...seats.map(value));
  return {
    scores: Object.fromEntries(seats.map(seat => [seat.id, high > 0 ? value(seat) / high : .5])),
    messages: Object.fromEntries(seats.map(seat => [seat.id, label(seat)])),
  };
};

function base({ players, seed, botDifficulty, difficulty }) {
  return { seats: players.map(({ id, name, bot, botDifficulty }) => ({ id, name, bot, botDifficulty, score: 0 })), random: randomSource(seed),
    difficulty, botDifficulty, botWait: botWait[botLevel(undefined, botDifficulty)], phase: "", round: 0, turn: 0 };
}

const action = (label, type, data = {}) => ({ label, action: { type, ...data } });
const finish = (game, value, label) => {
  game.result = rankedScores(game.seats, value, label);
  game.phase = "finished";
  game.dueAt = undefined;
  game.turn += 1;
};
const format = seat => `${seat.name}${seat.bot ? " (봇)" : ""}`;
const isIndex = (index, length) => Number.isInteger(index) && index >= 0 && index < length;

function squareCount(numbers, size, target) {
  let hits = 0;
  for (let top = 0; top < size; top += 1) for (let left = 0; left < size; left += 1) {
    for (let bottom = top; bottom < size; bottom += 1) for (let right = left; right < size; right += 1) {
      let total = 0;
      for (let row = top; row <= bottom; row += 1) for (let col = left; col <= right; col += 1) total += numbers[row * size + col];
      if (total === target) hits += 1;
    }
  }
  return hits;
}

// Time a bot needs before it trusts its count, and how often that count is right. `normal`'s accuracy is calibrated
// against the reference player of games/calibration (GAMES-20); easy and beginner sit just below it to keep the order.
const rectPace = levelTable({ beginner: [101800, 203550, 6], easy: [75000, 150000, 7], normal: [40000, 100000, 8],
  hard: [18000, 45000, 85], expert: [12450, 31150, 100] });
// A full team shares its first buzz and any resulting lock. Its normal accuracy is calibrated against a team
// of three independent reference players (GAMES-20).
const fullTeamNormalAccuracy = 12;
const rectAction = (label, type, data = {}) => ({ label, action: { type, ...data } });
const rectTeamOf = (game, seat) => game.teams.find(team => team.id === seat?.team);
const rectOpen = (game, team) => Boolean(team) && !team.won && !game.locked.includes(team.id) && team.members.some(seat => !seat.left);
const rectTable = (game, table) => game.seats.filter(seat => seat.team === table);
const rectLoose = (game, seat) => !seat.left && (seat.team === undefined || (typeof seat.team === "number" && rectTable(game, seat.team).length < 3));

function rectangleFinish(game) {
  const place = seat => {
    const team = rectTeamOf(game, seat);
    return [Number(Boolean(seat.left)), team.won || Infinity, -team.score, -seat.hits, game.seats.indexOf(seat)];
  };
  const ranking = [...game.seats].sort((a, b) => {
    const [first, second] = [place(a), place(b)];
    const at = first.findIndex((value, index) => value !== second[index]);
    return first[at] < second[at] ? -1 : 1;
  });
  game.result = {
    ranking: ranking.map(seat => seat.id),
    scores: Object.fromEntries(game.seats.map(seat => [seat.id, seat.left ? 0 : rectTeamOf(game, seat).score / game.winsToQualify])),
    messages: Object.fromEntries(game.seats.map(seat => {
      const team = rectTeamOf(game, seat);
      return [seat.id, `${team.won ? (game.exile ? "생존 확정" : "승리") : game.exile ? "탈락" : "패배"} · ${team.score}문제 정답`];
    })),
  };
  game.phase = "finished";
  game.dueAt = undefined;
  game.turn += 1;
}

function rectangleRound(game, now) {
  const racing = game.teams.filter(team => !team.won && team.members.some(seat => !seat.left));
  // Two boards in a row that nobody even buzzed on end an abandoned table.
  if (game.teams.filter(team => team.won).length >= game.needed || !racing.length || game.idle >= 2) return rectangleFinish(game);
  game.round += 1;
  game.turn += 1;
  const { size, random } = game;
  const { blank, negative: signed } = levelValues("rect-sum", game.difficulty);
  const blankChance = blank / 10;
  game.numbers = range(size ** 2).map(() => {
    if (random.int(1, 10) <= blankChance) return 0;
    const value = random.int(1, 4);
    return value * (signed && random.int(1, 3) === 1 ? -1 : 1);
  });
  const row = random.int(0, size - 1);
  const column = random.int(0, size - 1);
  const height = random.int(1, Math.min(size - row, 3));
  const width = random.int(1, Math.min(size - column, 3));
  game.target = 0;
  for (let y = row; y < row + height; y += 1) {
    for (let x = column; x < column + width; x += 1) game.target += game.numbers[y * size + x];
  }
  // About one board in eight has no matching rectangle at all, so "0" is a real answer.
  if (random.int(1, 8) === 1) {
    const top = game.numbers.reduce((total, value) => total + Math.max(0, value), 0);
    const missing = range(top + 1).map(value => value + 1).filter(value => !squareCount(game.numbers, size, value));
    game.target = random.pick(missing.slice(0, 6));
  }
  game.answer = squareCount(game.numbers, game.size, game.target);
  game.buzzer = null;
  game.locked = [];
  game.buzzed = false;
  game.phase = "race";
  game.deadline = now + 300000;
  game.dueAt = game.deadline;
  game.raceAt = now;
  for (const seat of game.seats) {
    const [soonest, latest] = rectPace[botLevel(seat, game.botDifficulty)];
    seat.buzzAt = now + random.int(soonest, latest);
  }
}

function rectangleTeams(game, now) {
  game.teams = [];
  let number = 0;
  for (const seat of game.seats) {
    if (typeof seat.team !== "number" || rectTable(game, seat.team).length !== 3) seat.team = seat.id;
    let team = rectTeamOf(game, seat);
    if (!team) game.teams.push(team = { id: seat.team, label: seat.team === seat.id ? seat.name : `${number += 1}팀`, score: 0, won: 0, members: [] });
    team.members.push(seat);
  }
  game.needed = game.goal ?? (game.exile ? Math.max(1, game.teams.length - 1) : Math.max(1, Math.floor(game.teams.length / 2)));
  rectangleRound(game, now);
}

// Seating closes as soon as the people still standing could not fill another table of three.
function rectangleSeated(game, now) {
  if (game.seats.filter(seat => rectLoose(game, seat)).length < 3) rectangleTeams(game, now);
}

function rectangleSay(game, seat, value, now) {
  const team = rectTeamOf(game, seat);
  const correct = value === game.answer;
  game.log.push(`${seat.name} · ${value ?? "시간 초과"} · ${correct ? "정답" : "오답"}`);
  if (correct) {
    team.score += 1;
    seat.hits += 1;
    if (team.score >= game.winsToQualify) team.won = game.teams.filter(other => other.won).length + 1;
  } else game.locked.push(team.id);
  if (correct || now >= game.deadline || !game.teams.some(other => rectOpen(game, other))) {
    game.phase = "point";
    game.dueAt = now + 2000;
  } else {
    game.phase = "race";
    game.buzzer = null;
    game.dueAt = game.deadline;
    game.raceAt = now;
  }
  game.turn += 1;
}

const rectangles = {
  create(settings) {
    const { players, seed, difficulty, botDifficulty, now } = settings;
    const game = { random: randomSource(seed), difficulty, botDifficulty, phase: "", round: 0, turn: 0, log: [], idle: 0,
      seats: players.map(({ id, name, bot, botDifficulty }) => ({ id, name, bot, botDifficulty, score: 0, hits: 0 })) };
    game.exile = settings.matchVariant === "exile";
    // rectSolo, rectWins and rectGoal let Either Or seat its solo players and run its one-answer extra duel.
    game.winsToQualify = settings.rectWins ?? (game.exile ? 1 : 2);
    game.goal = settings.rectGoal;
    game.size = levelValues("rect-sum", difficulty).size;
    game.drafted = Array.isArray(settings.rectSolo);
    const solo = new Set(game.exile ? game.seats.map(seat => seat.id) : settings.rectSolo ?? []);
    for (const seat of game.seats) if (solo.has(seat.id)) seat.team = seat.id;
    game.tables = Math.floor(game.seats.filter(seat => seat.team === undefined).length / 3);
    if (game.tables) {
      game.phase = "teams";
      game.dueAt = now + 60000;
      for (const seat of game.seats) seat.sitAt = now + botWait[botLevel(seat, botDifficulty)];
    } else rectangleTeams(game, now);
    return game;
  },
  act(game, id, move, now, reject = () => false) {
    const seat = game.seats.find(player => player.id === id && !player.left);
    if (!seat || !move) return false;
    if (game.phase === "teams" && move.type === "join") {
      if (!rectLoose(game, seat) || move.team === seat.team) return false;
      if (move.team !== "solo" && (!Number.isInteger(move.team) || move.team < 0 || move.team >= game.tables || rectTable(game, move.team).length >= 3)) return reject("빈자리가 있는 테이블을 골라 주세요.");
      seat.team = move.team === "solo" ? id : move.team;
      rectangleSeated(game, now);
      return true;
    }
    if (game.phase === "race" && move.type === "buzz") {
      if (!rectOpen(game, rectTeamOf(game, seat))) return reject("우리 팀이 버저를 누를 수 있는 차례를 기다려 주세요.");
      game.buzzer = id;
      game.buzzed = true;
      game.phase = "guess";
      game.dueAt = now + 10000;
      seat.sayAt = now + 1500;
      game.turn += 1;
      game.log.push(`${seat.name} · 버저`);
      return true;
    }
    if (game.phase === "guess" && game.buzzer === id && move.type === "say" &&
        (move.value === null || (Number.isInteger(move.value) && move.value >= 0 && move.value <= 2500))) {
      rectangleSay(game, seat, move.value, now);
      return true;
    }
    if (game.phase === "guess" && game.buzzer === id && move.type === "say") return reject("직사각형 수는 0~2500 사이의 정수로 입력해 주세요.");
    return false;
  },
  advance(game, now) {
    for (let guard = 0; guard < 80 && game.phase !== "finished"; guard += 1) {
      const turn = game.turn;
      if (game.phase === "teams") {
        for (const seat of game.seats.filter(player => player.bot && now >= player.sitAt)) {
          if (game.phase !== "teams" || !rectLoose(game, seat)) continue;
          // In Either Or every bot here chose a team; at a standalone table half of them prefer to play alone.
          if (!game.drafted && seat.team === undefined && seat.alone === undefined) seat.alone = game.random.int(0, 1) === 1;
          const open = range(game.tables).filter(table => rectTable(game, table).length < 3 && table !== seat.team)
            .sort((a, b) => rectTable(game, b).length - rectTable(game, a).length)[0];
          const better = open !== undefined && (seat.team === undefined || rectTable(game, open).length >= rectTable(game, seat.team).length);
          if (seat.alone) this.act(game, seat.id, { type: "join", team: "solo" }, seat.sitAt);
          else if (better) this.act(game, seat.id, { type: "join", team: open }, seat.sitAt);
        }
        if (game.phase === "teams" && now >= game.dueAt) rectangleTeams(game, game.dueAt);
      } else if (game.phase === "point") {
        if (now >= game.dueAt) {
          game.idle = game.buzzed ? 0 : game.idle + 1;
          rectangleRound(game, game.dueAt);
        }
      } else if (game.phase === "race") {
        const bot = game.seats.filter(seat => seat.bot && !seat.left && now >= seat.buzzAt && rectOpen(game, rectTeamOf(game, seat)))
          .sort((a, b) => a.buzzAt - b.buzzAt)[0];
        if (bot && bot.buzzAt < game.dueAt) this.act(game, bot.id, { type: "buzz" }, Math.max(bot.buzzAt, game.raceAt));
        else if (now >= game.dueAt) {
          game.log.push("이번 문제 · 시간 초과");
          game.phase = "point";
          game.dueAt += 2000;
          game.turn += 1;
        }
      } else if (game.phase === "guess") {
        const seat = game.seats.find(player => player.id === game.buzzer);
        if (seat.bot && now >= seat.sayAt) {
          const level = botLevel(seat, game.botDifficulty);
          const fullTeams = !game.drafted && game.teams.length > 1 && game.teams.every(team => team.members.length === 3);
          const accuracy = level === "normal" && fullTeams ? fullTeamNormalAccuracy : rectPace[level][2];
          const right = game.random.int(1, 100) <= accuracy;
          this.act(game, seat.id, { type: "say", value: right ? game.answer : game.answer + game.random.pick(game.answer > 1 ? [-2, -1, 1, 2] : [1, 2]) }, seat.sayAt);
        } else if (now >= game.dueAt) rectangleSay(game, seat, null, game.dueAt);
      }
      if (game.turn === turn) break;
    }
  },
  leave(game, id, now) {
    const seat = game.seats.find(player => player.id === id && !player.left);
    if (!seat || game.phase === "finished") return;
    if (game.phase === "guess" && game.buzzer === id) rectangleSay(game, seat, null, now);
    seat.left = true;
    if (game.phase === "teams") {
      seat.team = id;
      rectangleSeated(game, now);
    } else if (!game.seats.some(player => !player.left)) rectangleFinish(game);
    else if (game.phase === "race" && !game.teams.some(team => rectOpen(game, team))) {
      game.phase = "point";
      game.dueAt = now;
      game.turn += 1;
    }
  },
  view(game, id) {
    const seat = game.seats.find(player => player.id === id && !player.left);
    if (game.phase === "teams") {
      const loose = seat && rectLoose(game, seat);
      return {
        title: "네모 세기 · 팀 맺기", phase: "teams", dueAt: game.dueAt,
        help: "원하는 세 명이 한 팀이 돼요. 세 자리가 차면 팀이 굳고, 문제가 끝날 때까지 바꾸거나 풀 수 없어요. 세 명이 안 된 자리는 개인으로 참가해요.",
        boards: [{ label: "팀 자리", columns: Math.min(4, game.tables), cells: range(game.tables).map(table => {
          const members = rectTable(game, table);
          return { text: `${table + 1}번 자리 · ${members.length}/3`, detail: members.map(player => player.name).join(", ") || "빈자리",
            tone: members.length === 3 ? "gold" : members.length ? "mint" : "paper" };
        }) }],
        groups: loose ? [{ label: seat.team === undefined ? "어디에 앉을까요?" : "자리를 옮길 수 있어요", controls: [
          ...range(game.tables).map(table => ({ ...rectAction(`${table + 1}번 자리에 앉기`, "join", { team: table }),
            detail: `${rectTable(game, table).length}/3`, disabled: rectTable(game, table).length >= 3 || seat.team === table })),
          rectAction("개인으로 참가", "join", { team: "solo" }),
        ] }] : [],
        results: game.seats.filter(player => player.team === player.id).map(player => `${player.name} · 개인`),
      };
    }
    const finished = game.phase === "finished";
    const boards = [{ label: `합이 ${game.target}인 직사각형`, style: "paper", keep: true, columns: game.size,
      cells: game.numbers.map(value => value ? { text: value } : {}) }];
    const team = rectTeamOf(game, seat);
    const buzzer = game.seats.find(player => player.id === game.buzzer);
    const state = unit => unit.won ? (game.exile ? "생존 확정" : "승리") : `${unit.score}문제 정답`;
    return {
      title: finished ? "네모 세기 결과" : buzzer && game.phase === "guess" ? `${buzzer.name} 버저 · 10초 안에 답하기` :
        game.exile ? "네모 세기 · 유배지 매치" : "네모 세기",
      phase: game.phase, dueAt: game.dueAt, boards,
      help: finished ? undefined : team?.won ? (game.exile ? "생존을 확정했어요." : "승리 팀이 되어 남은 문제에서 빠졌어요.") :
        game.phase === "point" ? `정답은 ${game.answer}개였어요. 다음 문제를 준비하고 있어요.` :
          game.phase === "race" && team && game.locked.includes(team.id) ? "오답을 말해서 이 문제에서는 우리 팀이 다시 답할 수 없어요." :
            `네모 안 숫자의 합이 ${game.target}인 네모를 모두 세요. 한 칸짜리도 네모이고 빈칸은 0이에요. 하나도 없으면 0개예요.`,
      groups: game.phase === "race" && rectOpen(game, team) ? [{ label: "버저", controls: [{ ...rectAction("버저 누르기", "buzz"), tone: "red" }] }] : [],
      entry: game.phase === "guess" && game.buzzer === id && seat ? { type: "number", min: 0, max: 2500, label: "네모 개수", action: { type: "say" }, submitLabel: "말하기" } : undefined,
      results: [`${game.round}번째 문제 · ${game.exile ? "한 번" : `${game.winsToQualify}번`} 맞히면 ${game.exile ? "생존" : "승리"} · 승리 ${game.teams.filter(unit => unit.won).length}/${game.needed}`,
        ...game.teams.map(unit => `${unit.label}${unit.members.length > 1 ? ` (${unit.members.map(player => player.name).join(", ")})` : ""} · ${state(unit)}`),
        ...game.log.slice(-4)],
    };
  },
};

// Final result of the spot and duel games: seats listed best first, anyone who walked out last with no score.
function settle(game, order, value, label) {
  finish(game, value, label);
  game.result.ranking = order.map(seat => seat.id);
  for (const seat of order) if (seat.left) game.result.scores[seat.id] = 0;
}

const spotPlaying = (game, seat) => !seat.left && (!game.tieSeats || game.tieSeats.has(seat.id));

function spotCompare(a, b) {
  if (Boolean(a.left) !== Boolean(b.left)) return a.left ? 1 : -1;
  if (a.score !== b.score) return b.score - a.score;
  for (let index = 0; index < Math.max(a.extra.length, b.extra.length); index += 1) {
    const gap = (b.extra[index] ?? -1) - (a.extra[index] ?? -1);
    if (gap) return gap;
  }
  return 0;
}

function spotRound(game, now) {
  game.round += 1;
  game.turn += 1;
  game.phase = "observe";
  const { key, theme, before, after, changed } = drawSpotScene(game.spotDeck, game.random, game.difficulty);
  Object.assign(game, { sceneKey: key, theme, before, after, changed });
  game.dueAt = now + (game.tieSeats ? 120000 : levelValues("spot-diff", game.difficulty).watch * 1000);
  for (const player of game.seats) {
    player.markers = [];
    player.locked = !spotPlaying(game, player);
    player.ready = player.locked;
  }
  scheduleBots(game, now, game.botWait * 2);
}

function spotCurtain(game, now) {
  game.phase = "curtain";
  game.dueAt = now + 10000;
  game.turn += 1;
}

function finishSpot(game, order = [...game.seats].sort(spotCompare)) {
  const level = seat => order.filter(other => !other.left && other.score === seat.score && spotCompare(seat, other) < 0).length;
  settle(game, order, seat => seat.left ? 0 : seat.score + .9 * level(seat) / order.length,
    seat => `${order.indexOf(seat) + 1}위 · 세 장면에서 ${seat.score}곳 발견` + (seat.extra.length ? ` · 연장전 ${seat.extra.join("·")}곳` : ""));
}

function scoreSpot(game, now) {
  for (const seat of game.seats) {
    const playing = spotPlaying(game, seat);
    seat.latest = playing ? seat.markers.filter(marker => game.changed.includes(marker)).length : undefined;
    if (!playing) continue;
    if (game.tieSeats) seat.extra.push(seat.latest);
    else seat.score += seat.latest;
  }
  if (game.round >= 3) {
    // Only a tie that straddles the elimination line is replayed, and only by the seats tied on it.
    const order = [...game.seats].sort(spotCompare);
    const edge = order[game.cut - 1];
    const below = order[game.cut];
    if (!below || below.left || spotCompare(edge, below)) { finishSpot(game, order); return; }
    game.tieSeats = new Set(order.filter(seat => !spotCompare(seat, edge)).map(seat => seat.id));
  }
  game.phase = "review";
  game.dueAt = now + 4500;
  game.turn += 1;
}

// Chance in a hundred that a bot finds each changed spot. Expert keeps a small miss so that a table of experts
// still breaks its tie at the elimination line. `normal` is calibrated against the reference player (GAMES-20).
const spotFind = levelTable({ beginner: 25, easy: 45, normal: 53, hard: 85, expert: 95 });

const spot = {
  create(settings) {
    const game = base(settings);
    game.spotDeck = settings.spotDeck ?? { seen: new Set() };
    // The two lowest seats go out and smaller tables keep at least one survivor. A host that drops a different number says so in `losers` or `stakes.out`.
    const losers = [settings.losers, settings.stakes?.out].find(Number.isInteger) ?? 2;
    game.cut = game.seats.length - Math.max(0, Math.min(losers, game.seats.length - 1));
    for (const seat of game.seats) seat.extra = [];
    spotRound(game, settings.now);
    return game;
  },
  act(game, id, move, now, reject = () => false) {
    const seat = game.seats.find(player => player.id === id);
    if (!seat || !move || !spotPlaying(game, seat)) return false;
    if (game.phase === "observe" && move.type === "ready" && !seat.ready) {
      seat.ready = true;
      if (game.seats.every(player => player.ready)) spotCurtain(game, now);
      return true;
    }
    if (seat.locked) return reject("이미 표시한 위치를 확정했어요.");
    if (game.phase !== "mark") return reject("그림을 살펴보는 단계가 끝나면 위치를 표시할 수 있어요.");
    if (move.type === "mark" && isIndex(move.cell, SPOT_CELL_COUNT)) {
      if (seat.markers.includes(move.cell)) seat.markers = seat.markers.filter(cell => cell !== move.cell);
      else if (seat.markers.length < SPOT_DIFFERENCE_COUNT) seat.markers.push(move.cell);
      else return reject("다른 곳은 다섯 군데까지 표시할 수 있어요. 표시 하나를 지우고 다시 골라 주세요.");
      return true;
    }
    if (move.type !== "lock") return false;
    seat.locked = true;
    if (game.seats.every(player => player.locked)) scoreSpot(game, now);
    return true;
  },
  advance(game, now) {
    const bots = game.seats.filter(player => player.bot && spotPlaying(game, player) && now >= botDueAt(game, player));
    if (game.phase === "observe") {
      for (const seat of bots) if (game.phase === "observe" && !seat.ready) this.act(game, seat.id, { type: "ready" }, now);
    } else if (game.phase === "mark") {
      for (const seat of bots.filter(player => !player.locked)) {
        const chance = spotFind[botLevel(seat, game.botDifficulty)];
        const found = game.changed.filter(() => game.random.int(1, 100) <= chance);
        seat.markers = [...found, ...game.random.shuffle(range(SPOT_CELL_COUNT).filter(cell => !found.includes(cell)))].slice(0, SPOT_DIFFERENCE_COUNT);
        this.act(game, seat.id, { type: "lock" }, now);
      }
    }
    if (game.phase === "finished" || now < game.dueAt) return;
    if (game.phase === "observe") spotCurtain(game, game.dueAt);
    else if (game.phase === "curtain") {
      game.phase = "mark";
      scheduleBots(game, game.dueAt, game.botWait * 4);
      game.dueAt += 120000;
      game.turn += 1;
    } else if (game.phase === "mark") scoreSpot(game, now);
    else if (game.phase === "review") spotRound(game, now);
  },
  leave(game, id, now) {
    const seat = game.seats.find(player => player.id === id);
    if (!seat || seat.left || game.result) return;
    Object.assign(seat, { left: true, locked: true, ready: true });
    game.tieSeats?.delete(id);
    const staying = game.seats.filter(player => spotPlaying(game, player));
    if (staying.length < 2) finishSpot(game);
    else if (game.phase === "observe" && game.seats.every(player => player.ready)) spotCurtain(game, now);
    else if (game.phase === "mark" && game.seats.every(player => player.locked)) scoreSpot(game, now);
  },
  view(game, id) {
    const seat = game.seats.find(player => player.id === id);
    const playing = Boolean(seat) && spotPlaying(game, seat);
    const observe = game.phase === "observe";
    const marking = game.phase === "mark" && playing && !seat.locked;
    const reveal = ["review", "finished"].includes(game.phase);
    const { theme } = game;
    const scene = observe ? game.before : game.after;
    const board = game.phase === "curtain" ? [] : [{ label: `${theme.title} · ${observe ? "원래 배치" : "바뀐 배치"}`,
      columns: 4, style: "scene", scene: theme.id, cells: scene.map((object, cell) => {
        const marked = Boolean(seat?.markers.includes(cell));
        const answer = reveal && game.changed.includes(cell);
        const item = object ? theme.names[object.prop] + (object.turn ? ` · ${object.turn * 90}도 방향` : "") : "빈자리";
        return { ...(object && { image: theme.image, sprite: object.prop, imageTurn: object.turn }),
          text: marked ? "×" : answer ? "○" : undefined, tone: answer ? "mint" : undefined,
          ariaLabel: `${Math.floor(cell / 4) + 1}행 ${cell % 4 + 1}열 · ${item}${marked ? " · 표식" : ""}`,
          action: marking ? { type: "mark", cell } : undefined };
      }) }];
    const watching = Boolean(game.tieSeats) && !playing;
    const title = { observe: seat?.ready && playing ? "다른 참가자를 기다리는 중" : "원래 배치를 기억하세요", curtain: "가림막 뒤에서 소품을 바꾸는 중",
      mark: marking ? "바뀐 곳에 표식 놓기" : playing ? "표식을 남겼어요" : watching ? "동점자들이 표식을 남기는 중" : "참가자들이 표식을 남기는 중",
      review: "이번 장면 공개", finished: "경기 결과" }[game.phase];
    return { title: game.round > 3 ? `연장전 · ${title}` : title,
      phase: game.phase, dueAt: game.dueAt, boards: board,
      help: marking ? `바뀐 곳은 모두 ${SPOT_DIFFERENCE_COUNT}곳이에요. 표식 ${seat.markers.length}/${SPOT_DIFFERENCE_COUNT} · 다시 누르면 표식을 빼요.` :
        observe ? "가림막이 내려오면 10초 뒤 바뀐 배치가 나와요. 모두 준비되면 바로 넘어가요." : undefined,
      groups: marking ? [{ label: "내 표식", controls: [action("표식 고정", "lock")] }] :
        observe && playing && !seat.ready ? [{ label: "관찰", controls: [action("다 외웠어요", "ready")] }] : [],
      results: game.seats.map(player => `${format(player)} · ${player.score}점` + (player.extra.length ? ` · 연장전 ${player.extra.join("·")}곳` : "") +
        (reveal && player.latest !== undefined ? ` · 이번 장면 ${player.latest}곳` : "") + (player.left ? " · 나감" : "")),
    };
  },
};

const moveCards = [
  { name: "수달", hint: "상하좌우 1칸", offsets: [[1,0],[-1,0],[0,1],[0,-1]] },
  { name: "청설모", hint: "둘레 8칸 중 1칸", offsets: [[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,1],[1,-1],[-1,-1]] },
  { name: "사슴", hint: "상하좌우 2칸", offsets: [[0,2],[0,-2],[2,0],[-2,0]] },
  { name: "두루미", hint: "곧게 2칸 간 뒤 옆으로 1칸", offsets: [[2,1],[-2,1],[1,2],[-1,2],[2,-1],[-2,-1],[1,-2],[-1,-2]] },
  { name: "산양", hint: "대각선 1~2칸", slide: true, offsets: [[1,1],[-1,1],[1,-1],[-1,-1],[2,2],[-2,2],[2,-2],[-2,-2]] },
];
const janggiWidth = 5;
const janggiHeight = 6;
const factionTones = ["red", "blue"];
const factionNames = ["적색", "청색"];
const camp = [2, 27];
// Big piece first, then the three small pieces beside and in front of it.
const janggiStart = [[2, 1, 3, 7], [27, 26, 28, 22]];
const janggiLimit = 120;

function janggiRound(game, now) {
  game.round += 1;
  game.turn += 1;
  game.order = game.round % 2 ? [...game.seats] : [...game.seats].reverse();
  game.active = 0;
  game.plies = 0;
  game.pawns = game.seats.flatMap((seat, faction) => janggiStart[faction]
    .map((cell, index) => ({ faction, cell, royal: index === 0, id: seat.id })));
  for (const seat of game.seats) { seat.program = []; seat.locked = false; seat.firstDeck = true; }
  game.phase = "program";
  game.dueAt = now + 180000;
  scheduleBots(game, now, game.botWait);
}

function liveCard(seat) {
  return moveCards[seat.program[0]];
}

function janggiMoves(game, seat, card = liveCard(seat)) {
  if (!card) return [];
  return game.pawns.filter(pawn => pawn.id === seat.id).flatMap(pawn => card.offsets.flatMap(([dx, dy]) => {
    const x = pawn.cell % janggiWidth + dx;
    const y = Math.floor(pawn.cell / janggiWidth) + dy;
    if (x < 0 || x >= janggiWidth || y < 0 || y >= janggiHeight) return [];
    const to = y * janggiWidth + x;
    if (game.pawns.some(piece => piece.cell === to && piece.id === seat.id)) return [];
    // A sliding card cannot pass a piece standing on the first diagonal step.
    if (card.slide && Math.abs(dx) === 2 && game.pawns.some(piece => piece.cell === pawn.cell + dy / 2 * janggiWidth + dx / 2)) return [];
    return [{ from: pawn.cell, to }];
  }));
}

// How good a move is for the seat that owns the piece: a win, then safety against the rival's face-up card, then captures and approach.
// `march` adds that much for each step the big piece stands closer to the rival camp.
function janggiWorth(game, seat, move, march = 0) {
  const rival = game.seats.find(player => player !== seat);
  const pawn = game.pawns.find(piece => piece.cell === move.from);
  const taken = game.pawns.find(piece => piece.cell === move.to);
  if (taken?.royal || (pawn.royal && move.to === camp[1 - pawn.faction])) return 1000;
  const pawns = game.pawns.filter(piece => piece !== taken).map(piece => piece === pawn ? { ...piece, cell: move.to } : piece);
  const own = pawns.filter(piece => piece.id === seat.id);
  const royal = own.find(piece => piece.royal);
  const replies = rival ? janggiMoves({ pawns }, rival) : [];
  const hit = cell => replies.some(reply => reply.to === cell);
  if (hit(royal.cell) || replies.some(reply => reply.to === camp[royal.faction] && pawns.find(piece => piece.cell === reply.from).royal)) return -500;
  const span = (a, b) => Math.max(Math.abs(a % janggiWidth - b % janggiWidth), Math.abs(Math.floor(a / janggiWidth) - Math.floor(b / janggiWidth)));
  const prey = pawns.find(piece => piece.id !== seat.id && piece.royal);
  const hunters = own.filter(piece => !piece.royal);
  const reach = prey && hunters.length ? Math.min(...hunters.map(piece => span(piece.cell, prey.cell))) : span(royal.cell, camp[1 - royal.faction]);
  return (taken ? 40 : 0) - (own.some(piece => hit(piece.cell)) ? 25 : 0) - 2 * reach - march * span(royal.cell, camp[1 - royal.faction]);
}

// Chance in a hundred of a random move, and the random spread added to each move's worth.
const janggiSlip = levelTable({ beginner: 58, easy: 35, normal: 7, hard: 0, expert: 0 });
const janggiJitter = levelTable({ beginner: 3, easy: 3, normal: 3, hard: 3, expert: 0 });
// Weight of the big piece's march toward the rival camp in a move's worth.
const janggiMarch = levelTable({ beginner: 0, easy: 0, normal: 5, hard: 5, expert: 5 });

// `janggiWorth` reads the rival's live card, which is face up in the move, force and reorder phases.
function janggiChoice(game, bot, owner, moves) {
  const level = botLevel(bot, game.botDifficulty);
  if (game.random.int(1, 100) <= janggiSlip[level]) return game.random.pick(moves);
  // A bot moving its own piece wants the best move; a bot moving a late rival's piece wants the worst one.
  const sign = bot === owner ? 1 : -1;
  const scored = moves.map(move => ({ move, value: sign * janggiWorth(game, owner, move, janggiMarch[level]) + game.random.int(0, janggiJitter[level]) }));
  return scored.reduce((best, item) => item.value > best.value ? item : best).move;
}

function janggiPlan(game, seat) {
  const cards = game.random.shuffle(range(moveCards.length));
  // Only in reorder, where the rival's live card is face up; the first program is sealed blind.
  const level = botLevel(seat, game.botDifficulty);
  if (game.phase === "reorder" && atLeast(level, "normal")) {
    const value = card => Math.max(-999, ...janggiMoves(game, seat, moveCards[card]).map(move => janggiWorth(game, seat, move, janggiMarch[level])));
    const lead = cards.reduce((best, card) => value(card) > value(best) ? card : best);
    cards.splice(cards.indexOf(lead), 1);
    cards.unshift(lead);
  }
  return cards.slice(0, programCount(game, seat));
}

function changeJanggiTurn(game, now) {
  game.turn += 1;
  game.phase = "move";
  game.dueAt = now + 90000;
  scheduleBots(game, now, game.botWait);
}

function finishJanggiRound(game, winner, now) {
  if (winner) winner.score += 1;
  if ((winner?.score ?? 0) >= 2 || game.seats.length === 1) {
    settle(game, [...game.seats].sort((a, b) => b.score - a.score), seat => seat.score, seat => `${seat.score}판 승리`);
  } else {
    if (!winner) {
      game.round -= 1;
      game.log.push("승부가 나지 않아 이번 판을 다시 시작해요.");
    }
    game.phase = "between";
    game.turn += 1;
    game.dueAt = now + 2300;
  }
}

function closeProgram(game, seat, now) {
  seat.locked = true;
  if (game.phase === "reorder") {
    game.active = (game.active + 1) % game.order.length;
    changeJanggiTurn(game, now);
  } else if (game.seats.every(player => player.locked)) changeJanggiTurn(game, now);
}

function programCount(game, seat) {
  return seat.firstDeck && game.seats.length === 2 && seat !== game.order[0] ? 4 : 5;
}

function movementCard(card) {
  return {
    label: card.name, detail: card.hint, appearance: "janggi-card",
    diagram: card.offsets.map(([x, y]) => (y + 2) * 5 + x + 2),
  };
}

function programControls(game, seat) {
  const slots = programCount(game, seat);
  const used = seat.program;
  const hand = {
    label: `나만 보는 이동 카드 · ${used.length}/${slots}`, style: "janggi-hand",
    controls: moveCards.map((card, index) => ({
      ...movementCard(card), ...action(card.name, "card", { card: index }),
      ...(used.includes(index) ? { appearance: "janggi-used", diagram: undefined } : {}),
      drag: { type: "place-card", card: index }, disabled: used.includes(index) || used.length >= slots,
    })),
  };
  const queue = {
    label: "이동 순서", style: "janggi-queue", columns: slots,
    controls: range(slots).map(index => {
      const card = used[index];
      const dropFrom = range(used.length).filter(from =>
        from !== index && (card !== undefined || from < used.length - 1));
      if (used.length < slots) dropFrom.push(null);
      return {
        ...(card === undefined ? { appearance: "janggi-empty", label: "빈 슬롯" } : movementCard(moveCards[card])),
        badge: index + 1,
        ariaLabel: `${index + 1}번 슬롯 · ${card === undefined ? "비어 있음" : moveCards[card].name + " · " + moveCards[card].hint}`,
        drag: card === undefined ? undefined : { type: "place-card", card, from: index },
        ...(index <= used.length && dropFrom.length && { drop: { index }, dropFrom }),
      };
    }),
  };
  const commands = {
    label: "", style: "janggi-commands",
    controls: [
      { ...action("마지막 카드 빼기", "unpick"), text: "카드 빼기", detail: "선택 카드 또는 마지막 카드",
        disabled: !used.length, drop: { type: "return-card" }, dropFrom: range(used.length) },
      { ...action("카드 뒷면으로 고정", "seal"), text: "순서 봉인", disabled: used.length !== slots, tone: "selected" },
    ],
  };
  return [hand, queue, commands];
}

const janggi = {
  create(settings) {
    const game = base(settings);
    game.seats = game.random.shuffle(game.seats);
    // Calibration (games/calibration/simulate.mjs) seats the players in the given order, first seat leading round one;
    // the draw still runs so the rest of the match keeps its random sequence.
    if (settings.leadSeated) game.seats = settings.players.map(player => game.seats.find(seat => seat.id === player.id));
    game.log = [];
    janggiRound(game, settings.now);
    return game;
  },
  act(game, id, move, now, reject = () => false) {
    const seat = game.seats.find(player => player.id === id);
    if (!seat || !move) return false;
    const mover = game.order[game.active];
    if ((game.phase === "program" || (game.phase === "reorder" && mover === seat)) && !seat.locked) {
      if (move.type === "card" && isIndex(move.card, moveCards.length) && !seat.program.includes(move.card) && seat.program.length < programCount(game, seat)) {
        seat.program.push(move.card);
        return true;
      }
      if (move.type === "place-card" && isIndex(move.card, moveCards.length) &&
          isIndex(move.index, programCount(game, seat)) && move.index <= seat.program.length) {
        const program = seat.program;
        const from = program.indexOf(move.card);
        if (from < 0) {
          if (move.from !== undefined || program.length >= programCount(game, seat)) return reject("카드가 이미 옮겨졌거나 슬롯이 가득 찼어요. 카드와 빈 슬롯을 다시 골라 주세요.");
          program.splice(move.index, 0, move.card);
        } else if (move.from !== from || move.index === from) {
          return false;
        } else if (move.index < program.length) {
          [program[from], program[move.index]] = [program[move.index], program[from]];
        } else {
          if (from === program.length - 1) return false;
          program.splice(from, 1);
          program.push(move.card);
        }
        return true;
      }
      if (move.type === "return-card" && isIndex(move.card, moveCards.length) &&
          isIndex(move.from, seat.program.length) && seat.program[move.from] === move.card) {
        seat.program.splice(move.from, 1);
        return true;
      }
      if (move.type === "unpick" && seat.program.length) {
        seat.program.pop();
        return true;
      }
      if (move.type === "seal" && seat.program.length === programCount(game, seat)) {
        closeProgram(game, seat, now);
        return true;
      }
      return reject(move.type === "seal" ? "필요한 이동 카드를 모두 배치한 뒤 봉인해 주세요." : "아직 쓰지 않은 카드와 배치할 슬롯을 골라 주세요.");
    }
    // After a missed clock the rival moves one of the late player's pieces with the late player's face-up card.
    const chooser = game.phase === "force" ? game.order[1 - game.active] : mover;
    if (!["move", "force"].includes(game.phase) || chooser !== seat) return false;
    const moves = janggiMoves(game, mover);
    if (move.type === "move") {
      if (!moves.some(item => item.from === move.from && item.to === move.to)) return reject("공개된 이동 카드로 갈 수 있는 칸을 골라 주세요.");
      const pawn = game.pawns.find(piece => piece.cell === move.from);
      const captured = game.pawns.find(piece => piece.cell === move.to);
      if (captured) game.pawns = game.pawns.filter(piece => piece !== captured);
      pawn.cell = move.to;
      game.log.push(`${mover.name} · ${liveCard(mover).name} · ${Math.floor(move.to / janggiWidth) + 1}행 ${move.to % janggiWidth + 1}열` +
        (chooser === mover ? "" : ` · ${chooser.name} 님이 대신 이동`));
      if (captured?.royal || (pawn.royal && pawn.cell === camp[1 - pawn.faction])) {
        finishJanggiRound(game, mover, now);
        return true;
      }
    } else if (move.type !== "pass" || moves.length) return false;
    mover.program.shift();
    game.plies += 1;
    if (game.plies >= janggiLimit) {
      finishJanggiRound(game, null, now);
    } else if (!mover.program.length) {
      mover.firstDeck = false;
      mover.locked = false;
      game.phase = "reorder";
      game.turn += 1;
      game.dueAt = now + 180000;
      scheduleBots(game, now, game.botWait);
    } else {
      game.active = (game.active + 1) % game.order.length;
      changeJanggiTurn(game, now);
    }
    return true;
  },
  advance(game, now) {
    if (game.phase === "between" && now >= game.dueAt) janggiRound(game, now);
    if (["program", "reorder"].includes(game.phase)) {
      const candidates = (game.phase === "program" ? game.seats : [game.order[game.active]]).filter(seat => !seat.locked);
      for (const seat of candidates) {
        if (now >= game.dueAt || (seat.bot && now >= botDueAt(game, seat))) {
          if (seat.bot && !seat.program.length) seat.program = janggiPlan(game, seat);
          const available = game.random.shuffle(range(moveCards.length).filter(card => !seat.program.includes(card)));
          while (seat.program.length < programCount(game, seat)) seat.program.push(available.pop());
          this.act(game, seat.id, { type: "seal" }, now);
        }
      }
    } else if (["move", "force"].includes(game.phase)) {
      const mover = game.order[game.active];
      const chooser = game.phase === "force" ? game.order[1 - game.active] : mover;
      const late = now >= game.dueAt;
      if (!late && !(chooser.bot && now >= botDueAt(game, chooser))) return;
      const moves = janggiMoves(game, mover);
      if (!moves.length) this.act(game, chooser.id, { type: "pass" }, now);
      else if (!late) this.act(game, chooser.id, { type: "move", ...janggiChoice(game, chooser, mover, moves) }, now);
      else if (game.phase === "move" && game.seats.length > 1) {
        game.phase = "force";
        game.turn += 1;
        game.dueAt = now + 90000;
        scheduleBots(game, now, game.botWait);
      } else this.act(game, chooser.id, { type: "move", ...game.random.pick(moves) }, now);
    }
  },
  leave(game, id) {
    const seat = game.seats.find(player => player.id === id);
    if (!seat || game.result) return;
    seat.left = true;
    settle(game, [...game.seats].sort((a, b) => Number(Boolean(a.left)) - Number(Boolean(b.left))),
      player => Number(!player.left), player => player.left ? "경기 중 나감" : "상대가 나가서 이겼어요.");
  },
  view(game, id) {
    const seat = game.seats.find(player => player.id === id);
    const mover = game.order[game.active];
    const forced = game.phase === "force";
    const chooser = forced ? game.order[1 - game.active] : mover;
    const planning = Boolean(seat) && (game.phase === "program" || (game.phase === "reorder" && mover === seat)) && !seat.locked;
    const moving = Boolean(seat) && ["move", "force"].includes(game.phase) && chooser === seat;
    const moves = moving ? janggiMoves(game, mover) : [];
    // The cards are placed and the next one is played against the pieces, so the board stays on the table in every phase (public/match-view.js `keep`).
    const board = { label: "장기판", style: "janggi-board", keep: true, columns: janggiWidth, cells: range(janggiWidth * janggiHeight).map(cell => {
      const pawn = game.pawns.find(piece => piece.cell === cell);
      const from = moves.filter(move => move.to === cell).map(move => move.from);
      const origin = moves.some(move => move.from === cell);
      const home = camp.indexOf(cell);
      return {
        text: pawn?.royal ? "王" : "",
        symbol: pawn && !pawn.royal ? `${factionTones[pawn.faction]}-pawn` : undefined,
        appearance: pawn ? pawn.royal ? "janggi-royal" : "janggi-soldier" : undefined,
        tone: pawn && factionTones[pawn.faction],
        home: factionTones[home],
        ariaLabel: [
          `${Math.floor(cell / janggiWidth) + 1}행 ${cell % janggiWidth + 1}열`,
          pawn && `${factionNames[pawn.faction]} ${pawn.royal ? "큰 말" : "작은 말"}`,
          home >= 0 && `${factionNames[home]} 진영`,
          from.length && (pawn ? "잡을 수 있는 말" : "이동 가능"),
        ].filter(Boolean).join(" · "),
        drag: origin ? { type: "move", from: cell } : undefined,
        drop: from.length ? { to: cell } : undefined,
        dropFrom: from.length ? from : undefined,
      };
    }) };
    const groups = planning ? programControls(game, seat) : [];
    groups.push({ label: "", style: "janggi-seats", controls: game.seats.map((player, index) => ({
      label: format(player), detail: `${factionNames[index]} · ${player.score}승`,
      tone: factionTones[index], appearance: "janggi-seat",
    })) });
    if (moving && !moves.length) groups.push({ label: "이동할 수 있는 말이 없어요", controls: [action("차례 넘기기", "pass")] });
    if (["move", "force", "reorder"].includes(game.phase)) {
      // The live card of each seat is what the move is made with, so it stays on the table beside the upcoming cards.
      // While I am still ordering my own cards, they and the board come first (the reorder is planned, not played).
      groups.push({ label: "공개 이동 카드", style: "janggi-revealed", keep: !planning, controls: game.seats.map(player => {
        const card = game.phase === "reorder" && player === mover ? undefined : liveCard(player);
        return card ? {
          ...movementCard(card), caption: player === mover ? "현재 차례" : undefined,
          detail: `${card.name} · ${card.hint} · 뒷면 ${player.program.length - 1}장`,
          label: format(player), tone: player === mover ? "active" : undefined,
        } : { label: format(player), detail: "카드 순서를 다시 정하는 중", appearance: "janggi-back" };
      }) });
      // My upcoming cards are what the next move is planned from, so they are never put away.
      if (seat?.program.length > 1 && !planning) groups.push({ label: "내 남은 카드 순서", style: "janggi-remaining", keep: true,
        controls: seat.program.slice(1).map((card, index) => ({ ...movementCard(moveCards[card]), badge: index + 2 })) });
    }
    const movingNow = moving && moves.length > 0;
    return {
      layout: "janggi",
      title: game.phase === "finished" ? "카드 장기 결과" : planning ? "이동 카드 순서 만들기" :
        game.phase === "between" ? "다음 판 준비" : game.phase === "program" ? "상대도 카드 순서를 정하는 중" :
        movingNow ? forced ? `${mover.name} 님의 말을 대신 옮기기` : "내 말 이동" :
        forced ? `${chooser.name} 님이 ${mover.name} 님의 말을 옮기는 중` : `${mover.name} 차례`,
      phase: game.phase, dueAt: game.dueAt, boards: [board], groups,
      help: planning ? "카드를 슬롯에 놓으세요. 슬롯끼리 옮기면 두 카드의 순서가 바뀝니다. 왼쪽 카드부터 사용합니다." :
        movingNow && forced ? "상대가 시간을 넘겼어요. 상대의 공개 카드대로 상대 말을 옮기세요." :
        movingNow && liveCard(mover).slide ? "대각선으로 두 칸 갈 때는 첫 칸이 비어 있어야 해요." :
        "큰 말을 상대 진영에 들이거나 상대 큰 말을 잡으세요.",
      results: game.log.slice(-3),
    };
  },
};

// Fourteen colors lettered A to N, two pieces each. The black X and white Y pairs are only ever set out with the board.
const linkTones = Array.from("abcdefghijklmn", letter => "link-" + letter);
const linkSize = 7;
const linkNear = range(linkSize ** 2).map(cell => [cell - linkSize, cell + linkSize,
  ...(cell % linkSize ? [cell - 1] : []), ...(cell % linkSize < linkSize - 1 ? [cell + 1] : [])].filter(next => next >= 0 && next < linkSize ** 2));
const linkGap = (a, b) => Math.abs(a % linkSize - b % linkSize) + Math.abs(Math.floor(a / linkSize) - Math.floor(b / linkSize));
const linkRim = [...range(linkSize), ...range(linkSize - 1).map(row => (row + 2) * linkSize - 1),
  ...range(linkSize - 1).map(step => linkSize ** 2 - 2 - step), ...range(linkSize - 2).map(step => (linkSize - 2 - step) * linkSize)];

// Looks for one way to join every color: a pair needs six or more cells end to end, a lone piece six cells ending where its
// partner would go. Only the tightest routes are tried, so "no routes" is exact unless the node budget ran out (unsure).
function solveLinks(pairs, budget) {
  const blocked = new Uint8Array(linkSize ** 2);
  for (const ends of pairs) for (const cell of ends) blocked[cell] = 1;
  const span = job => job.goal === undefined ? 0 : linkGap(job.start, job.goal);
  const jobs = pairs.flatMap((ends, color) => ends.length ? [{ color, start: ends[0], goal: ends[1] }] : []).sort((a, b) => span(b) - span(a));
  const routes = {};
  const zone = new Int8Array(linkSize ** 2);
  let nodes = 0;
  // Two pairs whose ends alternate around the rim can never be joined without crossing.
  const rim = linkRim.flatMap(cell => { const color = pairs.findIndex(ends => ends.length === 2 && ends.includes(cell)); return color < 0 ? [] : [color]; });
  const open = [];
  for (const color of rim.filter(color => rim.indexOf(color) !== rim.lastIndexOf(color))) {
    if (open.at(-1) === color) open.pop();
    else if (open.includes(color)) return {};
    else open.push(color);
  }

  function fits(index, path) {
    const sizes = [];
    zone.fill(-1);
    for (let cell = 0; cell < zone.length; cell += 1) {
      if (blocked[cell] || zone[cell] >= 0) continue;
      const stack = [cell];
      zone[cell] = sizes.length;
      let size = 0;
      while (stack.length) {
        size += 1;
        for (const next of linkNear[stack.pop()]) if (!blocked[next] && zone[next] < 0) { zone[next] = sizes.length; stack.push(next); }
      }
      sizes.push(size);
    }
    const load = sizes.map(() => 0);
    for (let job = index; job < jobs.length; job += 1) {
      const { start, goal } = jobs[job];
      const head = job === index && path ? path.at(-1) : start;
      const length = job === index && path ? path.length : 1;
      const need = goal === undefined ? 6 - length : Math.max(5 - length, linkGap(head, goal) - 1);
      if (need <= 0) continue;
      const zones = [...new Set(linkNear[head].map(cell => zone[cell]))].filter(id => id >= 0 && sizes[id] >= need &&
        (goal === undefined || linkNear[goal].some(cell => zone[cell] === id)));
      if (!zones.length || (zones.length === 1 && (load[zones[0]] += need) > sizes[zones[0]])) return false;
    }
    return true;
  }

  function extend(index, path, limit) {
    if (++nodes > budget) return false;
    const { color, goal } = jobs[index];
    const head = path.at(-1);
    const length = path.length;
    if (goal === undefined ? length === 6 : length >= 5 && linkNear[head].includes(goal)) {
      routes[color] = goal === undefined ? [...path] : [...path, goal];
      if (index + 1 === jobs.length || (fits(index + 1) && extend(index + 1, [jobs[index + 1].start], Infinity))) return true;
      delete routes[color];
      return false;
    }
    const room = cell => linkNear[cell].filter(next => !blocked[next]).length;
    const options = linkNear[head].filter(cell => !blocked[cell])
      .sort((a, b) => (goal === undefined ? 0 : linkGap(a, goal) - linkGap(b, goal)) || room(a) - room(b));
    for (const cell of options) {
      let cap = limit;
      if (goal !== undefined) {
        // A route brushing its own earlier cells could be shortened, unless the shortcut would leave fewer than six cells.
        for (let step = 0; step < length - 2; step += 1) if (linkNear[cell].includes(path[step])) cap = Math.min(cap, step > 3 ? 0 : 4 + length - step);
        if (length + 1 + linkGap(cell, goal) > cap) continue;
      }
      blocked[cell] = 1;
      path.push(cell);
      if (fits(index, path) && extend(index, path, cap)) return true;
      path.pop();
      blocked[cell] = 0;
      if (nodes > budget) return false;
    }
    return false;
  }

  if (!jobs.length || (fits(0) && extend(0, [jobs[0].start], Infinity))) return { routes };
  return { unsure: nodes > budget };
}

// One more six-cell route that fits into the cells nobody needs yet.
function spareRoute(busy, random) {
  const walk = path => {
    if (path.length === 6) return path;
    const steps = linkNear[path.at(-1)].filter(cell => !busy.has(cell) && !path.includes(cell));
    const room = cell => linkNear[cell].filter(next => !busy.has(next) && !path.includes(next)).length;
    for (const cell of steps.sort((a, b) => room(a) - room(b))) {
      const found = walk([...path, cell]);
      if (found) return found;
    }
  };
  for (const cell of random.shuffle(range(linkSize ** 2).filter(start => !busy.has(start)))) {
    const found = walk([cell]);
    if (found) return found;
  }
}

// Rough end-game count. A safe turn closes two lone pieces, closes one and opens one, or opens two; whoever faces one lone
// piece and no room is out of safe turns. Working that back gives this parity for the player about to move.
const linkStuck = (singles, rooms) => ((singles - 1) / 2 + rooms) % 2 === 0;

function linkBoard(game) {
  game.round += 1;
  game.pairs = [...linkTones.map((tone, index) => ({ label: "ABCDEFGHIJKLMN"[index], tone, ends: [] })),
    { label: "X", tone: "dark", ends: [], fixed: true }, { label: "Y", tone: "paper", ends: [], fixed: true }];
  // Each round gets its own board: none, one or both of the fixed pairs are already standing on it.
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const cells = game.random.shuffle(range(linkSize ** 2));
    const ends = range(game.presets[game.round - 1] ?? 0).map(index => cells.slice(index * 2, index * 2 + 2));
    const key = JSON.stringify(ends);
    if (ends.some(([a, b]) => linkGap(a, b) < 2 || linkGap(a, b) > 7) || game.boards.includes(key) || !solveLinks(ends, 20000).routes) continue;
    ends.forEach((pair, index) => { game.pairs[linkTones.length + index].ends = pair; });
    game.boards.push(key);
    break;
  }
  Object.assign(game, { lastPlayer: undefined, prover: undefined, needed: 1, used: [], route: null, paths: {}, mates: [], plan: undefined });
}

function linkRound(game, now, starter) {
  game.turn += 1;
  game.phase = "place";
  game.active = starter;
  game.dueAt = now + 180000;
  scheduleBots(game, now, game.botWait);
}

const tileAt = (game, position) => game.pairs.findIndex(pair => pair.ends.includes(position));
const traceAt = (game, position) => Object.entries(game.paths).find(([, path]) => path.includes(position))?.[0];
const validLinkCell = (game, cell) => isIndex(cell, linkSize ** 2);
const eligible = game => game.pairs.flatMap((pair, color) => pair.ends.length && !game.paths[color] ? [color] : []);
const linkKey = game => JSON.stringify(game.pairs.map(pair => pair.ends));

function finishLinkRound(game, winner, reason, now) {
  game.log.push(reason);
  if (game.seats[winner]) game.seats[winner].score += 1;
  if (game.seats.length === 1 || game.round >= 5 || (game.seats[winner]?.score ?? 0) >= 3) {
    settle(game, [...game.seats].sort((a, b) => b.score - a.score), seat => seat.score, seat => `승점 ${seat.score}점`);
  } else {
    // The loser of the round sees the next board before choosing who places first.
    game.last = { pairs: game.pairs, paths: game.paths };
    linkBoard(game);
    game.phase = "lead";
    game.active = Number(!winner);
    game.turn += 1;
    game.dueAt = now + 180000;
    scheduleBots(game, now, game.botWait);
  }
}

function startLinkProof(game, now) {
  game.phase = "proof";
  game.challenger = game.active;
  game.prover = game.lastPlayer;
  game.turn += 1;
  game.dueAt = now + 300000;
  scheduleBots(game, now, game.botWait * 3);
}

function validTrace(game, color, path, cell) {
  if (!validLinkCell(game, cell) || !linkNear[path.at(-1)].includes(cell) || path.includes(cell) || traceAt(game, cell) !== undefined) return false;
  const pair = game.pairs[color];
  const onBoard = tileAt(game, cell);
  if (onBoard === -1) return true;
  return onBoard === color && cell === pair.ends[1] && path.length >= 5;
}

function keepRoute(game, color, cells) {
  game.paths[color] = cells;
  if (game.pairs[color].ends.length === 1) {
    game.pairs[color].ends.push(cells.at(-1));
    game.mates.push(color);
  }
}

function preserveTrace(game, now) {
  keepRoute(game, game.route.color, game.route.cells);
  game.route = null;
  if (!eligible(game).length) finishLinkRound(game, game.prover, "모든 색의 연결을 증명했어요.", now);
}

// Chances in a hundred that a bot skips its challenge, places loose pieces, or ignores its strong plans.
const linkLapse = {
  challenge: levelTable({ beginner: 60, easy: 35, normal: 10, hard: 0, expert: 0 }),
  loose: levelTable({ beginner: 36, easy: 20, normal: 17, hard: 0, expert: 0 }),
  weak: levelTable({ beginner: 100, easy: 100, normal: 50, hard: 0, expert: 0 }),
};

// A bot turn: declare when the board cannot be joined, otherwise place pieces that keep its own solution alive.
function linkPlan(game, seat) {
  const level = botLevel(seat, game.botDifficulty);
  const lapse = odds => game.random.int(1, 100) <= odds[level];
  // Hard has no lapse left, so expert keeps its rule and differs by timing (`botWait`).
  const ends = game.pairs.map(pair => pair.ends);
  const open = range(linkSize ** 2).filter(cell => tileAt(game, cell) === -1);
  const palette = range(linkTones.length).filter(color => ends[color].length < 2);
  const { routes } = solveLinks(ends, 60000);
  if (game.lastPlayer !== undefined && (!open.length || !palette.length || (!routes && !lapse(linkLapse.challenge)))) return { challenge: true };
  const loose = () => {
    const cells = game.random.shuffle(open);
    return game.random.shuffle(palette).slice(0, game.needed).map((color, index) => ({ color, cell: cells[index] }));
  };
  if (!routes || lapse(linkLapse.loose)) return { moves: loose() };
  const singles = palette.filter(color => ends[color].length === 1);
  const fresh = palette.filter(color => !ends[color].length);
  const plans = [];
  for (let attempt = 0; attempt < 9; attempt += 1) {
    // Either set a partner where a lone piece's route already ends, or start a new color where a spare route still fits.
    const closing = attempt % (game.needed + 1);
    if (closing > singles.length || game.needed - closing > fresh.length) continue;
    const moves = game.random.shuffle(singles).slice(0, closing).map(color => ({ color, cell: routes[color].at(-1) }));
    const busy = new Set(range(linkSize ** 2).filter(cell => !open.includes(cell)).concat(Object.values(routes).flat()));
    const plan = { ...routes };
    while (moves.length < game.needed) {
      const path = spareRoute(busy, game.random);
      if (!path) break;
      const color = fresh[moves.length - closing];
      moves.push({ color, cell: path[0] });
      plan[color] = path;
      for (const cell of path) busy.add(cell);
    }
    if (moves.length < game.needed) continue;
    let rooms = 0;
    for (let path = spareRoute(busy, game.random); path && rooms < 8; path = spareRoute(busy, game.random)) {
      rooms += 1;
      for (const cell of path) busy.add(cell);
    }
    plans.push({ moves, routes: plan, strong: linkStuck(singles.length + game.needed - 2 * closing, rooms) });
  }
  if (plans.length) {
    const strong = plans.filter(plan => plan.strong);
    return game.random.pick(strong.length && !lapse(linkLapse.weak) ? strong : plans);
  }
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const moves = loose();
    const trial = ends.map(cells => [...cells]);
    for (const { color, cell } of moves) trial[color].push(cell);
    const found = solveLinks(trial, 6000);
    if (found.routes) return { moves, routes: found.routes };
  }
  // No safe turn is left: a lone practice bot proves what it has, a duel bot has to hand over a broken board.
  return game.seats.length === 1 && game.lastPlayer !== undefined ? { challenge: true } : { moves: loose() };
}

const links = {
  create(settings) {
    const game = base(settings);
    game.log = [];
    game.boards = [];
    game.presets = game.random.shuffle([0, 1, 1, 2, 2]);
    linkBoard(game);
    const drawn = game.random.int(0, game.seats.length - 1);
    // Calibration (games/calibration/simulate.mjs) lets the first seat place first in round one.
    linkRound(game, settings.now, settings.leadSeated ? 0 : drawn);
    return game;
  },
  act(game, id, move, now, reject = () => false) {
    if (!move || game.phase === "finished") return false;
    const isMine = game.seats[game.active].id === id;
    if (game.phase === "lead" && isMine && move.type === "lead" && typeof move.first === "boolean") {
      linkRound(game, now, move.first ? game.active : 1 - game.active);
      return true;
    }
    if (game.phase === "place" && isMine) {
      if (move.type === "challenge" && game.lastPlayer !== undefined && !game.used.length) {
        startLinkProof(game, now);
        return true;
      }
      const { color, cell } = move;
      if (move.type !== "place" || !isIndex(color, linkTones.length) || game.pairs[color].ends.length >= 2 ||
        !validLinkCell(game, cell) || tileAt(game, cell) !== -1 || game.used.includes(color)) return reject("이번 차례에 쓰지 않은 색을 골라 비어 있는 칸에 놓아 주세요.");
      game.pairs[color].ends.push(cell);
      game.used.push(color);
      if (game.used.length === game.needed || !game.pairs.some((pair, index) => !pair.fixed && pair.ends.length < 2 && !game.used.includes(index)) ||
        range(linkSize ** 2).every(spot => tileAt(game, spot) !== -1)) {
        if (game.plan?.turn === game.turn && game.plan.routes) game.proof = { key: linkKey(game), routes: game.plan.routes };
        game.lastPlayer = game.active;
        game.active = (game.active + 1) % game.seats.length;
        game.needed = 2;
        game.used = [];
        game.turn += 1;
        game.dueAt = now + 180000;
        scheduleBots(game, now, game.botWait);
      }
      return true;
    }
    if (game.phase !== "proof" || game.seats[game.prover]?.id !== id) return false;
    if (move.type === "trace-color" && eligible(game).includes(move.color)) {
      game.route = { color: move.color, cells: [game.pairs[move.color].ends[0]] };
      return true;
    }
    if (move.type === "trace" && game.route && validTrace(game, game.route.color, game.route.cells, move.cell)) {
      game.route.cells.push(move.cell);
      if (move.cell === game.pairs[game.route.color].ends[1]) preserveTrace(game, now);
      return true;
    }
    if (move.type === "end-trace" && game.route && game.route.cells.length >= 6 && game.pairs[game.route.color].ends.length === 1) {
      preserveTrace(game, now);
      return true;
    }
    if (move.type === "undo" && game.route?.cells.length > 1) { game.route.cells.pop(); return true; }
    if (move.type === "erase" && isIndex(move.color, game.pairs.length) && game.paths[move.color]) {
      delete game.paths[move.color];
      if (game.mates.includes(move.color)) {
        game.pairs[move.color].ends.pop();
        game.mates = game.mates.filter(color => color !== move.color);
      }
      return true;
    }
    if (move.type === "concede") {
      finishLinkRound(game, game.seats.length === 1 ? undefined : game.challenger, "증명을 포기했어요.", now);
      return true;
    }
    if (move.type === "trace") return reject("현재 경로와 맞닿은 빈 칸이나 연결할 같은 색 끝점을 골라 주세요.");
    if (move.type === "end-trace") return reject("끝점이 하나인 색은 여섯 칸 이상 이어야 해요.");
    return false;
  },
  advance(game, now) {
    if (game.phase === "finished") return;
    const actor = game.phase === "proof" ? game.prover : game.active;
    const seat = game.seats[actor];
    if (now >= game.dueAt) {
      if (game.phase === "lead") this.act(game, seat.id, { type: "lead", first: true }, now);
      else if (game.phase === "proof") finishLinkRound(game, game.seats.length === 1 ? undefined : game.challenger, "시간 안에 모든 연결을 증명하지 못했어요.", now);
      else finishLinkRound(game, game.seats.length === 1 ? undefined : 1 - actor, "배치 시간이 끝났어요.", now);
    } else if (seat.bot && now >= botDueAt(game, seat)) {
      if (game.phase === "lead") this.act(game, seat.id, { type: "lead", first: Boolean(game.random.int(0, 1)) }, now);
      else if (game.phase === "proof") {
        const routes = game.proof?.key === linkKey(game) ? game.proof.routes : solveLinks(game.pairs.map(pair => pair.ends), 200000).routes;
        for (const [color, cells] of Object.entries(routes ?? {})) keepRoute(game, Number(color), cells);
        if (routes) finishLinkRound(game, actor, "모든 색의 연결을 증명했어요.", now);
        else finishLinkRound(game, game.seats.length === 1 ? undefined : game.challenger, "증명을 끝내지 못했어요.", now);
      } else {
        if (game.plan?.turn !== game.turn) game.plan = { turn: game.turn, ...linkPlan(game, seat) };
        const next = game.plan.moves?.[game.used.length];
        const { turn } = game;
        if (game.plan.challenge) this.act(game, seat.id, { type: "challenge" }, now);
        else if (!next || !this.act(game, seat.id, { type: "place", ...next }, now)) game.plan = undefined;
        if (game.turn === turn) scheduleBots(game, now, game.botWait);
      }
    }
  },
  leave(game, id) {
    const seat = game.seats.find(player => player.id === id);
    if (!seat || game.result) return;
    seat.left = true;
    settle(game, [...game.seats].sort((a, b) => Number(Boolean(a.left)) - Number(Boolean(b.left))),
      player => Number(!player.left), player => player.left ? "경기 중 나감" : "상대가 나가서 이겼어요.");
  },
  view(game, id) {
    const myPlace = game.phase === "place" && game.seats[game.active].id === id;
    const myProof = game.phase === "proof" && game.seats[game.prover].id === id;
    const path = game.route?.cells ?? [];
    const cells = (pairs, paths, live) => range(linkSize ** 2).map(cell => {
      const color = pairs.findIndex(pair => pair.ends.includes(cell));
      const channel = Object.keys(paths).find(key => paths[key].includes(cell)) ?? (live && path.includes(cell) ? game.route.color : undefined);
      const pair = pairs[color >= 0 ? color : channel];
      return { text: color >= 0 ? pair.label : pair?.label.toLowerCase(), tone: pair?.tone,
        ariaLabel: `${Math.floor(cell / linkSize) + 1}행 ${cell % linkSize + 1}열${pair ? ` · ${pair.label} ${color >= 0 ? "말" : "경로"}` : ""}`,
        drop: live && myPlace && color === -1 ? { cell } : undefined,
        action: live && myProof && game.route && validTrace(game, game.route.color, path, cell) ? { type: "trace", cell } : undefined };
    });
    // The route, the colour and the lead are all chosen on this grid, so it stays on the table (public/match-view.js `keep`).
    const boards = [{ label: `연결판 · ${game.round}라운드`, style: "mosaic", keep: true, columns: linkSize, cells: cells(game.pairs, game.paths, true) }];
    if (game.phase === "lead") boards.push({ label: "지난 판", style: "mosaic", columns: linkSize, compact: true, cells: cells(game.last.pairs, game.last.paths) });
    const groups = [];
    if (myPlace) groups.push({ label: `색 말 놓기 · ${game.used.length}/${game.needed}`,
      controls: [
        ...game.pairs.flatMap((pair, color) => pair.fixed ? [] : [{ label: pair.label, detail: `${2 - pair.ends.length}개`, tone: pair.tone,
          disabled: pair.ends.length >= 2 || game.used.includes(color), drag: { type: "place", color } }]),
        ...(game.lastPlayer !== undefined && !game.used.length ? [action(game.seats.length === 1 ? "연결 증명 연습" : "불가능 선언", "challenge")] : []),
      ] });
    if (myProof) groups.push({ label: game.route ? `경로 · ${game.pairs[game.route.color].label} ${path.length}칸` : "연결할 색",
      controls: [
        ...eligible(game).map(color => ({ ...action(game.pairs[color].label, "trace-color", { color }), tone: game.pairs[color].tone })),
        ...Object.keys(game.paths).map(color => action(game.pairs[color].label + " 경로 지우기", "erase", { color: Number(color) })),
        ...(game.route ? [action("한 칸 되돌리기", "undo"),
          ...(game.pairs[game.route.color].ends.length === 1 ? [{ ...action("여기에 짝 놓고 연결", "end-trace"), disabled: path.length < 6 }] : [])] : []),
        action("증명 포기", "concede"),
      ] });
    if (game.phase === "lead" && game.seats[game.active].id === id) groups.push({ label: "이번 판 순서", controls: [
      action("내가 먼저 놓기", "lead", { first: true }), action("상대가 먼저 놓기", "lead", { first: false }),
    ] });
    return { title: game.phase === "finished" ? "컬러 링크 결과" : game.phase === "lead" ? `${game.seats[game.active].name} · 선후공 정하기` :
      game.phase === "proof" ? `${game.seats[game.prover].name} · 연결 증명` : `${game.seats[game.active].name} · 색 말 배치`,
      phase: game.phase, dueAt: game.dueAt, boards, groups,
      help: game.phase === "proof" ? ["색을 골라 이어진 칸을 차례로 누르세요. 경로는 말이 놓인 칸을 포함해 6칸 이상이고 서로 겹칠 수 없어요.",
        "하나뿐인 색은 6칸 이상 이은 끝 칸에 짝을 놓아요."] : game.phase === "lead" ? "새 판을 보고 먼저 놓을 사람을 정해요." :
        [`${game.needed === 1 ? "첫 차례에는 말 1개만" : "서로 다른 색 말 2개를"} 빈칸에 놓아요.`,
          "상대가 놓은 판을 이을 수 없다고 보면 놓기 전에 불가능을 선언하세요."],
      results: [...game.seats.map(seat => `${format(seat)} · 승점 ${seat.score}점`), ...game.log.slice(-3)] };
  },
};

export { rectangles };
export const matches = { "rect-sum": rectangles, "spot-diff": spot, "card-program": janggi, "color-path": links };
