import { botLevel, botDueAt, scheduleBots } from "../bot-level.mjs";
import { randomSource, range } from "../toolkit.mjs";
import { drawSpotScene, SPOT_CELL_COUNT, SPOT_DIFFERENCE_COUNT } from "./spot-scenes.mjs";

const botWait = { easy: 2800, normal: 1550, hard: 850 };
const rankedScores = (seats, value, label) => {
  const high = Math.max(...seats.map(value));
  return {
    scores: Object.fromEntries(seats.map(seat => [seat.id, high > 0 ? value(seat) / high : .5])),
    messages: Object.fromEntries(seats.map(seat => [seat.id, label(seat)])),
  };
};

function base({ players, seed, botDifficulty, difficulty }) {
  return { seats: players.map(({ id, name, bot, botDifficulty }) => ({ id, name, bot, botDifficulty, score: 0 })), random: randomSource(seed),
    difficulty, botDifficulty, botWait: botWait[botDifficulty], phase: "", round: 0, turn: 0 };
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

function rectangleRound(game, now) {
  const completed = game.teams.filter(team => team.score >= game.winsToQualify);
  const needed = game.exile ? game.teams.length - 1 : Math.max(1, Math.floor(game.teams.length / 2));
  if (completed.length >= needed) {
    finish(game, seat => game.teams.find(team => team.id === seat.team).score, seat => `${game.teams.find(team => team.id === seat.team).score}개 정답`);
    return;
  }
  game.round += 1;
  game.turn += 1;
  const { size, random } = game;
  const blankChance = { easy: 5, normal: 4, hard: 3 }[game.difficulty];
  const signed = game.exile || game.difficulty === "hard";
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
  game.answer = squareCount(game.numbers, game.size, game.target);
  game.buzzer = null;
  game.locked = [];
  game.phase = "race";
  game.deadline = now + 300000;
  game.dueAt = game.deadline;
  scheduleBots(game, now, game.botWait * 4);
}

function rectangleTeams(game, now) {
  const teams = new Map();
  for (const seat of game.seats) {
    seat.team ??= seat.id;
    if (!teams.has(seat.team)) {
      const label = typeof seat.team === "number" ? `팀 ${seat.team + 1}` : seat.name;
      teams.set(seat.team, { id: seat.team, label, score: 0 });
    }
  }
  game.teams = [...teams.values()];
  rectangleRound(game, now);
}

const rectangles = {
  create(settings) {
    const game = base(settings);
    game.exile = settings.matchVariant === "exile";
    game.winsToQualify = game.exile ? 1 : 2;
    game.size = { easy: 4, normal: 6, hard: 8 }[settings.difficulty];
    game.log = [];
    if (!game.exile && game.seats.length >= 3) {
      game.phase = "teams";
      game.dueAt = settings.now + 45000;
      scheduleBots(game, settings.now, game.botWait);
    } else rectangleTeams(game, settings.now);
    return game;
  },
  act(game, id, move, now) {
    const seat = game.seats.find(player => player.id === id);
    if (!seat || !move) return false;
    if (game.phase === "teams" && move.type === "join" && seat.team === undefined) {
      const team = move.team;
      if (team !== "solo" && (!isIndex(team, 4) || game.seats.filter(player => player.team === team).length >= 3)) return false;
      seat.team = team === "solo" ? id : team;
      if (game.seats.every(player => player.team !== undefined)) rectangleTeams(game, now);
      return true;
    }
    if (game.phase === "race" && move.type === "buzz") {
      if (game.locked.includes(seat.team) || game.teams.find(team => team.id === seat.team).score >= game.winsToQualify) return false;
      game.buzzer = id;
      game.phase = "guess";
      game.dueAt = now + 10000;
      scheduleBots(game, now, game.botWait);
      game.turn += 1;
      game.log.push(`${seat.name} · 버저`);
      return true;
    }
    if (game.phase === "guess" && game.buzzer === id && move.type === "say" &&
        (move.value === null || (Number.isInteger(move.value) && move.value >= 0 && move.value <= 2500))) {
      const correct = move.value === game.answer;
      game.log.push(`${seat.name} · ${move.value ?? "시간 초과"} · ${correct ? "정답" : "오답"}`);
      if (correct) {
        game.teams.find(team => team.id === seat.team).score += 1;
        game.phase = "point";
        game.dueAt = now + 2000;
      } else {
        game.locked.push(seat.team);
        if (game.teams.every(team => team.score >= game.winsToQualify || game.locked.includes(team.id)) || now >= game.deadline) {
          game.phase = "point";
          game.dueAt = now + 2000;
        } else {
          game.phase = "race";
          game.buzzer = null;
          game.dueAt = game.deadline;
          scheduleBots(game, now, game.botWait * 3);
        }
      }
      game.turn += 1;
      return true;
    }
    return false;
  },
  advance(game, now) {
    if (game.phase === "teams") {
      for (const seat of game.seats.filter(player => player.team === undefined && (now >= game.dueAt || (player.bot && now >= botDueAt(game, player))))) {
        if (game.phase === "teams") this.act(game, seat.id, { type: "join", team: "solo" }, now);
      }
    } else if (game.phase === "point" && now >= game.dueAt) rectangleRound(game, game.dueAt);
    else if (game.phase === "race") {
      if (now >= game.dueAt) {
        game.log.push("이번 격자 · 시간 초과");
        game.phase = "point";
        game.dueAt += 2000;
        game.turn += 1;
      } else {
        const bot = game.seats.find(seat => seat.bot && now >= botDueAt(game, seat) && !game.locked.includes(seat.team) &&
          game.teams.find(team => team.id === seat.team).score < game.winsToQualify);
        if (bot) this.act(game, bot.id, { type: "buzz" }, now);
      }
    } else if (game.phase === "guess") {
      const seat = game.seats.find(player => player.id === game.buzzer);
      if (seat.bot && now >= botDueAt(game, seat)) {
        const misses = game.random.int(0, 10) <= Math.round(botWait[botLevel(seat, game.botDifficulty)] / 600);
        this.act(game, seat.id, { type: "say", value: game.answer + Number(misses) }, now);
      } else if (now >= game.dueAt) this.act(game, seat.id, { type: "say", value: null }, now);
    }
  },
  view(game, id) {
    const seat = game.seats.find(player => player.id === id);
    if (game.phase === "teams") return {
      title: "버저 팀 정하기", phase: "teams", dueAt: game.dueAt, help: "한 팀은 최대 세 명입니다. 버저와 점수를 함께 씁니다.",
      groups: seat.team === undefined ? [{ label: "참가 자리", controls: [
        ...range(4).map(team => ({ ...action(`팀 ${team + 1}`, "join", { team }),
          detail: `${game.seats.filter(player => player.team === team).length}/3`, disabled: game.seats.filter(player => player.team === team).length >= 3 })),
        action("개인으로 참가", "join", { team: "solo" }),
      ] }] : [],
      results: game.seats.filter(player => player.team !== undefined).map(player => `${player.name} · ${typeof player.team === "number" ? `팀 ${player.team + 1}` : "개인"}`),
    };
    const finished = game.phase === "finished";
    const boards = [{ label: `합이 ${game.target}인 직사각형`, style: "paper", columns: game.size,
      cells: game.numbers.map(value => value ? { text: value } : {}) }];
    const qualified = game.teams.find(team => team.id === seat.team).score >= game.winsToQualify;
    const canBuzz = game.phase === "race" && !game.locked.includes(seat.team) && !qualified;
    const buzzer = game.seats.find(player => player.id === game.buzzer);
    return {
      title: finished ? "버저 대결 결과" : buzzer && game.phase === "guess" ? `${buzzer.name} 버저 선점` :
        game.exile ? "네모 세기 · 유배지 매치" : "네모 세기 버저 대결",
      phase: game.phase, dueAt: game.dueAt, boards,
      help: game.exile && qualified ? "생존을 확정했어요." : game.phase === "point" ? "다음 격자를 준비하고 있어요." : game.phase === "race" && game.locked.includes(seat.team) ?
        "이 격자에서는 팀의 버저가 잠겼어요." : "한 칸도 직사각형에 포함됩니다. 빈칸은 0이에요.",
      groups: canBuzz ? [{ label: "버저", controls: [{ ...action("버저 누르기", "buzz"), tone: "red" }] }] : [],
      entry: game.phase === "guess" && game.buzzer === id ? { type: "number", min: 0, max: 2500, label: "개수", action: { type: "say" }, submitLabel: "말하기" } : undefined,
      results: [...game.teams.map(team => `${team.label} · ${team.score}개 정답`), ...game.log.slice(-4)],
    };
  },
};

function spotRound(game, now) {
  game.round += 1;
  game.turn += 1;
  game.phase = "observe";
  const { key, theme, before, after, changed } = drawSpotScene(game.spotDeck, game.random, game.difficulty);
  Object.assign(game, { sceneKey: key, theme, before, after, changed });
  game.dueAt = now + (game.tieSeats ? 120000 : game.difficulty === "easy" ? 200000 : game.difficulty === "normal" ? 180000 : 100000);
  for (const player of game.seats) {
    player.markers = [];
    player.locked = Boolean(game.tieSeats && !game.tieSeats.has(player.id));
  }
}

function scoreSpot(game, now) {
  for (const seat of game.seats) {
    seat.latest = seat.markers.filter(marker => game.changed.includes(marker)).length;
    if (!game.tieSeats) seat.score += seat.latest;
  }
  if (game.round >= 3) {
    const order = [...game.seats].sort((a, b) => b.score - a.score);
    if (game.round === 3 && order.length === 4 && order[1].score === order[2].score) {
      game.tieSeats = new Set(order.filter(seat => seat.score === order[2].score).map(seat => seat.id));
    } else {
      finish(game, seat => seat.score + (game.tieSeats?.has(seat.id) ? seat.latest / 10 : 0),
        seat => `세 장면에서 ${seat.score}곳 발견` + (game.tieSeats?.has(seat.id) ? ` · 연장 ${seat.latest}곳` : ""));
      return;
    }
  }
  game.phase = "review";
  game.dueAt = now + 4500;
  game.turn += 1;
}

const spot = {
  create(settings) {
    const game = base(settings);
    game.spotDeck = settings.spotDeck ?? { seen: new Set() };
    spotRound(game, settings.now);
    return game;
  },
  act(game, id, move, now) {
    const seat = game.seats.find(player => player.id === id);
    if (!seat || !move || game.phase !== "mark" || seat.locked) return false;
    if (move.type === "mark" && isIndex(move.cell, SPOT_CELL_COUNT)) {
      if (seat.markers.includes(move.cell)) seat.markers = seat.markers.filter(cell => cell !== move.cell);
      else if (seat.markers.length < SPOT_DIFFERENCE_COUNT) seat.markers.push(move.cell);
      else return false;
      return true;
    }
    if (move.type !== "lock") return false;
    seat.locked = true;
    if (game.seats.every(player => player.locked)) scoreSpot(game, now);
    return true;
  },
  advance(game, now) {
    if (game.phase === "mark") {
      for (const seat of game.seats.filter(player => player.bot && !player.locked)) {
        if (now < botDueAt(game, seat)) continue;
        const level = botLevel(seat, game.botDifficulty);
        const count = { easy: 2, normal: 3, hard: 4 }[level] + (game.tieSeats ? game.random.int(-1, 1) : 0);
        seat.markers = [...game.random.shuffle(game.changed).slice(0, count),
          ...game.random.shuffle(range(SPOT_CELL_COUNT).filter(cell => !game.changed.includes(cell))).slice(0, SPOT_DIFFERENCE_COUNT - count)];
        this.act(game, seat.id, { type: "lock" }, now);
      }
    }
    if (now < game.dueAt) return;
    if (game.phase === "observe") {
      game.phase = "curtain";
      game.dueAt += 10000;
    } else if (game.phase === "curtain") {
      game.phase = "mark";
      scheduleBots(game, game.dueAt, game.botWait * 4);
      game.dueAt += 120000;
    } else if (game.phase === "mark") scoreSpot(game, now);
    else if (game.phase === "review") spotRound(game, now);
    game.turn += 1;
  },
  view(game, id) {
    const seat = game.seats.find(player => player.id === id);
    const observe = game.phase === "observe";
    const marking = game.phase === "mark" && !seat.locked;
    const reveal = ["review", "finished"].includes(game.phase);
    const { theme } = game;
    const scene = observe ? game.before : game.after;
    const board = game.phase === "curtain" ? [] : [{ label: `${theme.title} · ${observe ? "원래 배치" : "바뀐 배치"}`,
      columns: 4, style: "scene", scene: theme.id, cells: scene.map((object, cell) => {
        const marked = seat.markers.includes(cell);
        const answer = reveal && game.changed.includes(cell);
        const item = object ? theme.names[object.prop] + (object.turn ? ` · ${object.turn * 90}도 방향` : "") : "빈자리";
        return { ...(object && { image: theme.image, sprite: object.prop, imageTurn: object.turn }),
          text: marked ? "×" : answer ? "○" : undefined, tone: answer ? "mint" : undefined,
          ariaLabel: `${Math.floor(cell / 4) + 1}행 ${cell % 4 + 1}열 · ${item}${marked ? " · 표식" : ""}`,
          action: marking ? { type: "mark", cell } : undefined };
      }) }];
    const observingTie = game.round > 3 && !game.tieSeats.has(id);
    const title = { observe: "원래 배치를 기억하세요", curtain: "가림막 뒤에서 소품을 바꾸는 중",
      mark: observingTie ? "동점자들이 표식을 남기는 중" : seat.locked ? "표식을 남겼어요" : "바뀐 곳에 표식 놓기",
      review: "이번 장면 공개", finished: "경기 결과" }[game.phase];
    return { title: game.round > 3 ? `동점 결정전 · ${title}` : title,
      phase: game.phase, dueAt: game.dueAt, boards: board,
      help: marking ? `표식 ${seat.markers.length}/${SPOT_DIFFERENCE_COUNT} · 다시 누르면 표식을 빼요.` : undefined,
      groups: marking ? [{ label: "내 표식", controls: [action("표식 고정", "lock")] }] : [],
      results: game.seats.map(player => `${format(player)} · ${player.score}점${reveal ? ` · 이번 장면 ${player.latest ?? 0}곳` : ""}`),
    };
  },
};

const moveCards = [
  { name: "수달", offsets: [[1,0],[-1,0],[0,1],[0,-1]] },
  { name: "청설모", offsets: [[1,1],[-1,1],[1,-1],[-1,-1]] },
  { name: "사슴", offsets: [[0,2],[0,-2],[2,0],[-2,0]] },
  { name: "두루미", offsets: [[2,1],[-2,1],[1,2],[-1,2],[2,-1],[-2,-1],[1,-2],[-1,-2]] },
  { name: "산양", offsets: [[2,2],[-2,2],[2,-2],[-2,-2],[0,1],[0,-1]] },
];
const janggiWidth = 5;
const janggiHeight = 6;
const camp = [2, 27];

function janggiRound(game, now) {
  game.round += 1;
  game.turn += 1;
  game.order = game.round % 2 ? [...game.seats] : [...game.seats].reverse();
  game.active = 0;
  game.plies = 0;
  game.pawns = game.seats.flatMap((seat, faction) => [camp[faction], ...(faction === 0 ? [5, 7, 9] : [20, 22, 24])]
    .map((cell, index) => ({ faction, cell, royal: index === 0, id: seat.id })));
  for (const seat of game.seats) { seat.program = []; seat.locked = false; seat.firstDeck = true; }
  game.phase = "program";
  game.dueAt = now + 180000;
  scheduleBots(game, now, game.botWait);
}

function liveCard(seat) {
  return moveCards[seat.program[0]];
}

function janggiMoves(game, seat) {
  const card = liveCard(seat);
  if (!card) return [];
  return game.pawns.filter(pawn => pawn.id === seat.id).flatMap(pawn => card.offsets.flatMap(([dx, dy]) => {
    const x = pawn.cell % janggiWidth + dx;
    const y = Math.floor(pawn.cell / janggiWidth) + dy;
    if (x < 0 || x >= janggiWidth || y < 0 || y >= janggiHeight) return [];
    const to = y * janggiWidth + x;
    if (game.pawns.some(piece => piece.cell === to && piece.id === seat.id)) return [];
    return [{ from: pawn.cell, to }];
  }));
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
    finish(game, seat => seat.score, seat => `${seat.score}판 승리`);
  } else {
    if (!winner) game.round -= 1;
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

const janggi = {
  create(settings) {
    const game = base(settings);
    game.seats = game.random.shuffle(game.seats);
    game.log = [];
    janggiRound(game, settings.now);
    return game;
  },
  act(game, id, move, now) {
    const seat = game.seats.find(player => player.id === id);
    if (!seat || !move) return false;
    if ((game.phase === "program" || (game.phase === "reorder" && game.order[game.active] === seat)) && !seat.locked) {
      if (move.type === "card" && isIndex(move.card, moveCards.length) && !seat.program.includes(move.card) && seat.program.length < programCount(game, seat)) {
        seat.program.push(move.card);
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
      return false;
    }
    if (game.phase !== "move" || game.order[game.active] !== seat) return false;
    const moves = janggiMoves(game, seat);
    if (move.type === "move") {
      if (!moves.some(item => item.from === move.from && item.to === move.to)) return false;
      const pawn = game.pawns.find(piece => piece.cell === move.from);
      const captured = game.pawns.find(piece => piece.cell === move.to);
      if (captured) game.pawns = game.pawns.filter(piece => piece !== captured);
      pawn.cell = move.to;
      game.log.push(`${seat.name} · ${liveCard(seat).name} · ${Math.floor(move.to / janggiWidth) + 1}행 ${move.to % janggiWidth + 1}열`);
      if (captured?.royal || (pawn.royal && pawn.cell === camp[1 - pawn.faction])) {
        finishJanggiRound(game, seat, now);
        return true;
      }
    } else if (move.type !== "pass" || moves.length) return false;
    seat.program.shift();
    game.plies += 1;
    if (game.plies >= 70) {
      finishJanggiRound(game, null, now);
    } else if (!seat.program.length) {
      seat.firstDeck = false;
      seat.locked = false;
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
          const available = game.random.shuffle(range(moveCards.length).filter(card => !seat.program.includes(card)));
          while (seat.program.length < programCount(game, seat)) seat.program.push(available.pop());
          this.act(game, seat.id, { type: "seal" }, now);
        }
      }
    } else if (game.phase === "move") {
      const seat = game.order[game.active];
      if (now >= game.dueAt || (seat.bot && now >= botDueAt(game, seat))) {
        const moves = janggiMoves(game, seat);
        const chosen = moves.find(move => game.pawns.some(piece => piece.cell === move.to && piece.royal && piece.id !== seat.id))
          ?? game.random.pick(moves);
        this.act(game, seat.id, chosen ? { type: "move", ...chosen } : { type: "pass" }, now);
      }
    }
  },
  view(game, id) {
    const seat = game.seats.find(player => player.id === id);
    const active = game.order[game.active];
    const planning = (game.phase === "program" || (game.phase === "reorder" && active === seat)) && !seat.locked;
    const moving = game.phase === "move" && active === seat;
    const moves = moving ? janggiMoves(game, seat) : [];
    const board = { label: "장기판", style: "chess", columns: janggiWidth, cells: range(janggiWidth * janggiHeight).map(cell => {
      const pawn = game.pawns.find(piece => piece.cell === cell);
      const destination = moves.some(move => move.to === cell);
      const origin = moves.some(move => move.from === cell);
      return {
        text: pawn ? pawn.royal ? "大" : "●" : camp.includes(cell) ? "진영" : "",
        tone: pawn ? pawn.faction ? "blue" : "red" : destination ? "target" : undefined,
        ariaLabel: `${Math.floor(cell / janggiWidth) + 1}행 ${cell % janggiWidth + 1}열${pawn ? ` · ${pawn.royal ? "큰 말" : "작은 말"}` : ""}`,
        drag: origin ? { type: "move", from: cell } : undefined,
        drop: destination ? { to: cell } : undefined,
      };
    }) };
    const groups = [];
    if (planning) groups.push({ label: `나만 보는 이동 카드 · ${seat.program.length}/${programCount(game, seat)}`,
      controls: [...moveCards.map(({ name }, card) => ({ ...action(name, "card", { card }),
        detail: seat.program.includes(card) ? `${seat.program.indexOf(card) + 1}번째` : undefined,
        disabled: seat.program.includes(card), tone: seat.program.includes(card) ? "selected" : "paper" })),
        { ...action("마지막 카드 빼기", "unpick"), disabled: !seat.program.length },
        { ...action("카드 뒷면으로 고정", "seal"), disabled: seat.program.length !== programCount(game, seat) }] });
    else if (moving && !moves.length) groups.push({ label: "이동할 수 있는 말이 없어요", controls: [action("차례 넘기기", "pass")] });
    if (game.phase === "move" || game.phase === "reorder") {
      groups.push({ label: "공개 이동 카드", controls: game.seats.map(player => ({ label: format(player), detail: liveCard(player)?.name ?? "재배열 중", tone: player === active ? "active" : "paper" })) });
      if (moving && liveCard(active)) {
        const preview = new Set(liveCard(active).offsets.map(([x, y]) => (y + 2) * 5 + x + 2));
        board.label = `장기판 · ${liveCard(active).name} 카드`;
        return { title: "내 말 이동", phase: game.phase, dueAt: game.dueAt, boards: [board,
          { label: "현재 카드의 이동 모양", style: "paper", columns: 5, compact: true,
            cells: range(25).map(index => ({ text: index === 12 ? "말" : preview.has(index) ? "●" : undefined, tone: preview.has(index) ? "target" : undefined })) }],
          groups, results: [...game.seats.map(player => `${format(player)} · ${player.score}승`), ...game.log.slice(-3)] };
      }
    }
    return {
      title: game.phase === "finished" ? "카드 장기 결과" : planning ? "이동 카드 순서 만들기" :
        game.phase === "between" ? "다음 판 준비" : game.phase === "program" ? "상대도 카드 순서를 정하는 중" : `${active.name} 차례`,
      phase: game.phase, dueAt: game.dueAt, boards: [board], groups,
      help: planning ? "상대에게 순서가 보이지 않아요. 한 장씩 순서를 정하세요." : "큰 말을 상대 시작 칸에 들이거나 상대 큰 말을 잡으세요.",
      results: [...game.seats.map(player => `${format(player)} · ${player.score}승`), ...game.log.slice(-3)],
    };
  },
};

const linkColors = [
  ["호박", "amber"], ["이끼", "mint"], ["잉크", "blue"], ["산호", "red"],
  ["자수정", "purple"], ["모래", "paper"], ["석탄", "stone"], ["별빛", "gold"],
];
const linkSize = 7;

function linkRound(game, now, starter) {
  game.round += 1;
  game.turn += 1;
  game.phase = "place";
  game.active = starter;
  game.prover = undefined;
  game.lastPlayer = undefined;
  game.needed = 1;
  game.used = [];
  game.route = null;
  game.paths = {};
  game.pairs = linkColors.slice(0, game.difficulty === "hard" ? 8 : 6).map(([label, tone]) => ({ label, tone, ends: [] }));
  game.holes = game.round % 2 ? [0, 48] : [6, 42];
  game.dueAt = now + 180000;
  scheduleBots(game, now, game.botWait);
}

const tileAt = (game, position) => game.pairs.findIndex(pair => pair.ends.includes(position));
const adjacent = (a, b) => Math.abs(a % linkSize - b % linkSize) + Math.abs(Math.floor(a / linkSize) - Math.floor(b / linkSize)) === 1;
const traceAt = (game, position) => Object.entries(game.paths).find(([, path]) => path.includes(position))?.[0];
const validLinkCell = (game, cell) => isIndex(cell, linkSize ** 2) && !game.holes.includes(cell);
const eligible = game => game.pairs.flatMap((pair, color) => pair.ends.length && !game.paths[color] ? [color] : []);

function finishLinkRound(game, winner, reason, now) {
  game.log.push(reason);
  if (game.seats[winner]) game.seats[winner].score += 1;
  if (game.seats.length === 1 || game.round >= 5 || (game.seats[winner]?.score ?? 0) >= 3) {
    finish(game, seat => seat.score, seat => `${seat.score}판 승리`);
  } else {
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
  if (!validLinkCell(game, cell) || !adjacent(path.at(-1), cell) || path.includes(cell) || traceAt(game, cell) !== undefined) return false;
  const pair = game.pairs[color];
  const onBoard = tileAt(game, cell);
  if (onBoard === -1) return true;
  return onBoard === color && cell === pair.ends[1] && path.length >= 5;
}

function preserveTrace(game, now) {
  const { color, cells } = game.route;
  game.paths[color] = cells;
  if (game.pairs[color].ends.length === 1) game.pairs[color].ends.push(cells.at(-1));
  game.route = null;
  if (!eligible(game).length) finishLinkRound(game, game.prover, "모든 색의 연결을 증명했어요.", now);
}

function proveWithSearch(game) {
  const colors = eligible(game).sort((a, b) => game.pairs[b].ends.length - game.pairs[a].ends.length);
  let steps = 0;
  function tryColor(index) {
    if (index === colors.length) return true;
    const color = colors[index];
    const ends = game.pairs[color].ends;
    const route = [ends[0]];
    function explore() {
      if (++steps > 35000) return false;
      const current = route.at(-1);
      if ((ends.length === 1 && route.length === 6) || (route.length >= 6 && current === ends[1])) {
        game.paths[color] = [...route];
        if (tryColor(index + 1)) return true;
        delete game.paths[color];
      }
      if (route.length >= 16 || current === ends[1]) return false;
      const candidates = [current - 1, current + 1, current - linkSize, current + linkSize];
      for (const cell of candidates) {
        if (!validTrace(game, color, route, cell)) continue;
        route.push(cell);
        if (explore()) return true;
        route.pop();
        if (steps > 35000) return false;
      }
      return false;
    }
    return explore();
  }
  const success = tryColor(0);
  if (success) for (const color of colors) {
    if (game.pairs[color].ends.length === 1) game.pairs[color].ends.push(game.paths[color].at(-1));
  }
  return success;
}

const links = {
  create(settings) {
    const game = base(settings);
    game.log = [];
    linkRound(game, settings.now, game.random.int(0, game.seats.length - 1));
    return game;
  },
  act(game, id, move, now) {
    if (!move) return false;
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
      if (move.type !== "place" || !isIndex(color, game.pairs.length) || game.pairs[color].ends.length >= 2 ||
        !validLinkCell(game, cell) || tileAt(game, cell) !== -1 || game.used.includes(color)) return false;
      game.pairs[color].ends.push(cell);
      game.used.push(color);
      if (game.used.length === game.needed || !game.pairs.some((pair, index) => pair.ends.length < 2 && !game.used.includes(index))) {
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
      return true;
    }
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
      if (game.phase === "lead") this.act(game, seat.id, { type: "lead", first: true }, now);
      else if (game.phase === "proof") {
        if (proveWithSearch(game)) finishLinkRound(game, actor, "모든 색의 연결을 증명했어요.", now);
        else finishLinkRound(game, game.challenger, "증명을 끝내지 못했어요.", now);
      } else {
        const palette = game.pairs.flatMap((pair, color) => pair.ends.length < 2 && !game.used.includes(color) ? [color] : []);
        if (game.lastPlayer !== undefined && !game.used.length && (!palette.length || game.round > 1 || game.pairs.filter(pair => pair.ends.length).length >= 3)) {
          this.act(game, seat.id, { type: "challenge" }, now);
        } else if (palette.length) {
          const locations = range(linkSize ** 2).filter(cell => validLinkCell(game, cell) && tileAt(game, cell) === -1);
          if (locations.length) this.act(game, seat.id, { type: "place", color: game.random.pick(palette), cell: game.random.pick(locations) }, now);
          scheduleBots(game, now, game.botWait);
        }
      }
    }
  },
  view(game, id) {
    const myPlace = game.phase === "place" && game.seats[game.active].id === id;
    const myProof = game.phase === "proof" && game.seats[game.prover].id === id;
    const path = game.route?.cells ?? [];
    const boards = [{ label: "연결판", style: "mosaic", columns: linkSize, cells: range(linkSize ** 2).map(cell => {
      const color = tileAt(game, cell);
      const channel = traceAt(game, cell) ?? (path.includes(cell) ? game.route.color : undefined);
      const pair = game.pairs[color >= 0 ? color : channel];
      const drop = myPlace && color === -1 && validLinkCell(game, cell) ? { cell } : undefined;
      return { text: color >= 0 ? pair.label : channel !== undefined ? "●" : undefined,
        tone: !validLinkCell(game, cell) ? "blocked" : pair?.tone,
        drop, action: myProof && game.route && validTrace(game, game.route.color, path, cell) ? { type: "trace", cell } : undefined };
    }) }];
    const groups = [];
    if (myPlace) groups.push({ label: `색 말 놓기 · ${game.used.length}/${game.needed}`,
      controls: [
        ...game.pairs.map((pair, color) => ({ label: pair.label, detail: `${2 - pair.ends.length}개`, tone: pair.tone,
          disabled: pair.ends.length >= 2 || game.used.includes(color), drag: { type: "place", color } })),
        ...(game.lastPlayer !== undefined && !game.used.length ? [action(game.seats.length === 1 ? "연결 증명 연습" : "불가능 선언", "challenge")] : []),
      ] });
    if (myProof) groups.push({ label: game.route ? `경로 · ${game.pairs[game.route.color].label} ${path.length}칸` : "연결할 색",
      controls: [
        ...eligible(game).map(color => ({ ...action(game.pairs[color].label, "trace-color", { color }), tone: game.pairs[color].tone })),
        ...Object.keys(game.paths).map(color => action(game.pairs[color].label + " 경로 지우기", "erase", { color: Number(color) })),
        ...(game.route ? [action("한 칸 되돌리기", "undo"),
          ...(game.pairs[game.route.color].ends.length === 1 ? [{ ...action("여기에 짝 놓고 연결", "end-trace"), disabled: path.length < 6 }] : [])] : []),
      ] });
    if (game.phase === "lead" && game.seats[game.active].id === id) groups.push({ label: "다음 판 순서", controls: [
      action("내가 먼저 놓기", "lead", { first: true }), action("상대가 먼저 놓기", "lead", { first: false }),
    ] });
    return { title: game.phase === "finished" ? "컬러 링크 결과" : game.phase === "lead" ? "다음 판 선공 정하기" :
      game.phase === "proof" ? `${game.seats[game.prover].name} · 연결 증명` : `${game.seats[game.active].name} · 색 말 배치`,
      phase: game.phase, dueAt: game.dueAt, boards, groups,
      help: game.phase === "proof" ? "색을 골라 이어진 칸을 표시하세요. 각 경로는 양 끝을 포함해 6칸 이상이며 서로 겹칠 수 없어요." :
        "색 말을 드래그하거나 고른 뒤 칸을 누르세요. 연결이 불가능하다고 생각하면 차례 시작에 선언할 수 있어요.",
      results: [...game.seats.map(seat => `${format(seat)} · ${seat.score}승`), ...game.log.slice(-3)] };
  },
};

export { rectangles };
export const matches = { "rect-sum": rectangles, "spot-diff": spot, "card-program": janggi, "color-path": links };
