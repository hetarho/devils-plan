// Tournament progression. Each day plays a main match and a prison match. Eliminated players wait in exile and
// one of them may return for the last day. Two finalists play a best-of-three final.

export const TOURNAMENT_DAYS = Object.freeze([
  { main: "branch-choice", prison: "shelf" },
  { main: "market", prison: "circuit" },
  { main: "gem-exchange", prison: "coin-trace" },
  { main: "auction-mosaic", prison: "boundary" },
  { main: "word-compass", prison: "equation-tower" },
  { main: "draw-limit", prison: "gradation" },
]);
export const FINAL_GAMES = Object.freeze(["card-program", "color-path", "equation-code"]);
export const EXILE_GAMES = Object.freeze(["piece-fit", "spot-diff", "secret-code", "loop-fence", "symmetric", "flag-memory", "rect-sum"]);
export const EXILE_FINAL = "link-auction";
export const TRIAL_GAME = "magic";
export const EXILE_CAPACITY = 4;
export const TOURNAMENT_MIN = 2;
export const TOURNAMENT_MAX = 16;
export const TRIAL_REWARD = 10;
const LAST_DAY = TOURNAMENT_DAYS.length - 1;
const LAST_DAY_FIELD = 5;

const livingSeats = remaining => remaining >= 14 ? 6 : remaining >= 12 ? 5 : remaining >= 10 ? 4 :
  remaining >= 7 ? 3 : remaining >= 5 ? 2 : 1;

export function createTournament(ids, { seats } = {}) {
  if (!Array.isArray(ids) || ids.length < TOURNAMENT_MIN || ids.length > TOURNAMENT_MAX || new Set(ids).size !== ids.length) {
    throw new RangeError("A tournament needs 2 to 16 distinct players.");
  }
  const game = {
    size: ids.length, seats: seats ?? {}, day: 1, round: 0, dayIndex: 0, phase: "day-start",
    alive: [...ids], living: [], prison: [], exile: [], out: [], finalists: [],
    exileOpen: ids.length > 3, exileGame: 0, trialPassed: false, trialTried: [], trialDay: 0,
    token: null, stage: null, log: [], finalWins: {}, finalRound: 0, champion: null,
  };
  if (ids.length === 2) {
    game.finalists = [...ids];
    game.alive = [];
    game.phase = "final";
  }
  enter(game);
  return game;
}

function lastDay(game) {
  const returning = game.exileOpen && game.exile.length ? 1 : 0;
  return game.alive.length + returning <= LAST_DAY_FIELD && (game.day > 1 || game.size <= 3);
}

function mainLosers(game) {
  if (game.lastDay) return game.alive.length === LAST_DAY_FIELD ? 1 : 0;
  return game.alive.length >= 13 ? 2 : 1;
}

const prisonLosers = (game, count) => game.lastDay ? count - 1 : count >= 6 ? 2 : 1;

function fits(game, id, count, variant) {
  const { min = 1, max = Infinity } = game.seats[variant ? `${id}:${variant}` : id] ?? game.seats[id] ?? {};
  return count >= min && count <= max;
}

function exileMatch(game, losers, reason) {
  for (let tries = 0; tries < EXILE_GAMES.length; tries += 1) {
    const id = EXILE_GAMES[(game.exileGame + tries) % EXILE_GAMES.length];
    const variant = id === "rect-sum" ? "exile" : undefined;
    if (!fits(game, id, game.exile.length, variant)) continue;
    game.exileGame = (game.exileGame + tries + 1) % EXILE_GAMES.length;
    return { kind: "exile", gameId: id, variant, participants: [...game.exile], losers, reason, stakes: { out: losers } };
  }
  return { kind: "exile", gameId: EXILE_GAMES[game.exileGame++ % EXILE_GAMES.length], participants: [...game.exile], losers, reason,
    stakes: { out: losers } };
}

// Leaves `game.stage` set to the next match, or to a pending decision, or to null once the champion is known.
function enter(game) {
  game.stage = null;
  if (game.phase === "day-start") {
    game.lastDay = lastDay(game);
    game.dayIndex = game.lastDay ? LAST_DAY : Math.min(game.round, LAST_DAY - 1);
    game.living = [];
    game.prison = [];
    game.token = null;
    game.phase = "before-main";
  }
  if (game.phase === "before-main") {
    if (game.lastDay && game.exileOpen) {
      if (game.exile.length > 2) {
        game.stage = exileMatch(game, 1, "final");
        return;
      }
      if (game.exile.length === 2) {
        game.stage = { kind: "exile-final", gameId: EXILE_FINAL, participants: [...game.exile], losers: 1 };
        return;
      }
      if (game.exile.length === 1) revive(game, game.exile[0], "exile-final");
      game.exileOpen = false;
    }
    if (game.alive.length <= 2 && !(game.exileOpen && game.exile.length)) {
      game.finalists = [...game.alive];
      game.alive = [];
      game.phase = "final";
    }
  }
  if (game.phase === "before-main") {
    const arriving = mainLosers(game);
    if (game.exileOpen && game.exile.length + arriving > EXILE_CAPACITY) {
      game.stage = exileMatch(game, game.exile.length + arriving - EXILE_CAPACITY, "room");
      return;
    }
    game.phase = "main";
  }
  if (game.phase === "main") {
    const { main } = TOURNAMENT_DAYS[game.dayIndex];
    const losers = mainLosers(game);
    const rest = game.alive.length - losers;
    // A main match that seats players by itself is told how many go where.
    game.stage = { kind: "main", gameId: main, participants: [...game.alive], losers,
      stakes: { life: game.lastDay ? 1 : Math.min(livingSeats(rest), rest), out: losers } };
    return;
  }
  if (game.phase === "token") {
    if (game.token) return;
    game.phase = "before-prison";
  }
  if (game.phase === "before-prison") {
    if (game.prison.length < 2) {
      if (game.lastDay) game.finalists.push(...game.prison);
      game.phase = "day-end";
    } else {
      const arriving = prisonLosers(game, game.prison.length);
      if (game.exileOpen && game.exile.length + arriving > EXILE_CAPACITY) {
        game.stage = exileMatch(game, game.exile.length + arriving - EXILE_CAPACITY, "room");
        return;
      }
      game.phase = "prison";
    }
  }
  if (game.phase === "prison") {
    const { prison } = TOURNAMENT_DAYS[game.dayIndex];
    game.stage = { kind: "prison", gameId: prison, participants: [...game.prison],
      losers: prisonLosers(game, game.prison.length) };
    return;
  }
  if (game.phase === "day-end") {
    if (game.lastDay) {
      game.alive = [];
      game.phase = "final";
    } else {
      game.alive = [...game.living, ...game.prison];
      game.day += 1;
      game.round += 1;
      game.phase = "day-start";
      enter(game);
      return;
    }
  }
  if (game.phase === "final") {
    if (game.finalists.length < 2) {
      crown(game, game.finalists[0]);
      return;
    }
    const lead = game.finalists.find(id => (game.finalWins[id] ?? 0) >= 2);
    if (lead) {
      crown(game, lead);
      return;
    }
    game.stage = { kind: "final", gameId: FINAL_GAMES[game.finalRound % FINAL_GAMES.length],
      participants: [...game.finalists], round: game.finalRound + 1, losers: 0 };
  }
}

function crown(game, id) {
  game.champion = id ?? null;
  for (const other of game.finalists) if (other !== id) remove(game, other, "final");
  game.finalists = id ? [id] : [];
  game.phase = "done";
}

function remove(game, id, stage) {
  if (game.out.some(entry => entry.id === id)) return;
  game.out.push({ id, day: game.day, stage });
}

function revive(game, id, stage) {
  game.exile = game.exile.filter(other => other !== id);
  game.alive.push(id);
  game.log.push({ day: game.day, kind: "return", stage, returned: [id] });
}

function banish(game, ids, stage) {
  for (const id of ids) {
    if (game.exileOpen) game.exile.push(id);
    else remove(game, id, stage);
  }
}

// `ranking` lists the stage participants from best to worst. A trial reports `passed`. A main match that decides the
// living quarters itself reports `zones` (id to "life", "jail" or "out") and has already used the winner's token.
export function settleStage(game, ranking, { passed = false, zones } = {}) {
  const stage = game.stage;
  if (!stage) return null;
  const order = [...ranking.filter(id => stage.participants.includes(id)),
    ...stage.participants.filter(id => !ranking.includes(id))];
  const entry = { day: game.day, kind: stage.kind, gameId: stage.gameId, ranking: order, eliminated: [], exiled: [], returned: [] };
  const seated = stage.kind === "main" && zones && !game.lastDay && order.some(id => zones[id] === "life");
  const cut = !stage.losers ? [] : seated ? order.filter(id => zones[id] === "out").slice(-stage.losers) : order.slice(-stage.losers);
  if (stage.kind === "exile") {
    game.exile = game.exile.filter(id => !cut.includes(id));
    for (const id of cut) remove(game, id, "exile");
    entry.eliminated = cut;
  } else if (stage.kind === "exile-final") {
    const [winner, loser] = order;
    remove(game, loser, "exile-final");
    game.exile = [];
    game.alive.push(winner);
    game.exileOpen = false;
    entry.eliminated = [loser];
    entry.returned = [winner];
  } else if (stage.kind === "trial") {
    const [id] = stage.participants;
    game.exile = game.exile.filter(other => other !== id);
    game.trialTried.push(id);
    game.trialDay = game.day;
    entry.passed = passed;
    if (passed) {
      game.trialPassed = true;
      game.alive.push(id);
      entry.returned = [id];
    } else {
      remove(game, id, "trial");
      entry.eliminated = [id];
    }
    game.phase = stage.resume;
  } else if (stage.kind === "main") {
    const exileWasOpen = game.exileOpen;
    banish(game, cut, "main");
    entry[exileWasOpen ? "exiled" : "eliminated"] = cut;
    const rest = order.filter(id => !cut.includes(id));
    if (game.lastDay) {
      game.finalists = [rest[0]];
      game.living = [rest[0]];
      game.prison = rest.slice(1);
      game.phase = "before-prison";
    } else {
      const { max = Infinity } = game.seats[TOURNAMENT_DAYS[game.dayIndex].prison] ?? {};
      if (seated) {
        game.living = rest.filter(id => zones[id] === "life");
        game.prison = rest.filter(id => zones[id] !== "life");
        game.token = null;
        // The prison table has a fixed size, so its best players move up when it would overflow.
        const moved = game.prison.splice(0, Math.max(0, game.prison.length - max));
        game.living.push(...moved);
        if (moved.length) game.log.push({ day: game.day, kind: "promote", moved });
      } else {
        const seats = Math.min(livingSeats(rest.length), rest.length);
        game.living = rest.slice(0, seats);
        game.prison = rest.slice(seats);
        const required = game.prison.length > max;
        game.token = game.prison.length >= 3 ? { holder: rest[0], candidates: [...game.prison], required } : null;
      }
      game.phase = "token";
    }
    entry.living = [...game.living];
    entry.prison = [...game.prison];
  } else if (stage.kind === "prison") {
    const exileWasOpen = game.exileOpen;
    banish(game, cut, "prison");
    entry[exileWasOpen ? "exiled" : "eliminated"] = cut;
    game.prison = order.filter(id => !cut.includes(id));
    if (game.lastDay) game.finalists.push(...game.prison);
    game.phase = "day-end";
  } else if (stage.kind === "final") {
    const [winner] = order;
    game.finalWins[winner] = (game.finalWins[winner] ?? 0) + 1;
    game.finalRound += 1;
    entry.winner = winner;
    entry.round = stage.round;
  }
  game.log.push(entry);
  enter(game);
  return entry;
}

// The main match winner may move one prison-bound player to the living quarters. Passing `null` declines.
export function useToken(game, holder, target) {
  const token = game.token;
  if (!token || token.holder !== holder) return false;
  if (target === null) {
    if (token.required) return false;
  } else {
    if (!token.candidates.includes(target)) return false;
    game.prison = game.prison.filter(id => id !== target);
    game.living.push(target);
    game.log.push({ day: game.day, kind: "token", holder, target });
  }
  game.token = null;
  enter(game);
  return true;
}

// One exiled player may try the hidden trial before a main match. Passing returns them, failing removes them.
// As the broadcast players put it, the trial takes one challenger a day.
export function canTryTrial(game, id) {
  const cap = game.seats[TOURNAMENT_DAYS[game.dayIndex].main]?.max ?? Infinity;
  const returning = game.exile.length > 1 ? 1 : 0;
  return game.exileOpen && !game.trialPassed && game.day > 1 && game.exile.includes(id) && !game.trialTried.includes(id) && game.trialDay !== game.day &&
    ["before-main", "main"].includes(game.phase) && Boolean(game.stage) && game.stage.kind !== "trial" &&
    game.alive.length + 1 <= cap && !(game.lastDay && game.alive.length + 1 + returning > LAST_DAY_FIELD);
}

export function startTrial(game, id) {
  if (!canTryTrial(game, id)) return false;
  game.stage = { kind: "trial", gameId: TRIAL_GAME, participants: [id], losers: 0, resume: "day-start" };
  return true;
}

// A player who leaves the room is removed everywhere. Returns true when the pending stage had to be replanned.
export function dropPlayer(game, id) {
  const playing = game.stage?.participants.includes(id);
  for (const key of ["alive", "living", "prison", "exile", "finalists"]) game[key] = game[key].filter(other => other !== id);
  remove(game, id, "left");
  if (game.token) {
    game.token.candidates = game.token.candidates.filter(other => other !== id);
    if (game.token.holder === id || !game.token.candidates.length) game.token = null;
  }
  if (game.phase === "done") {
    if (game.champion === id) game.champion = null;
    return false;
  }
  if (!playing && game.stage) return false;
  if (game.stage?.kind === "trial") game.phase = game.stage.resume;
  else if (game.phase === "main") game.phase = "before-main";
  else if (game.phase === "prison") game.phase = "before-prison";
  enter(game);
  return true;
}

export function standings(game) {
  const eliminated = [...game.out].reverse().map(entry => entry.id);
  const waiting = [...game.exile].reverse();
  if (game.champion) return [game.champion, ...eliminated];
  return [...game.finalists, ...game.living.filter(id => !game.finalists.includes(id)), ...game.prison,
    ...game.alive.filter(id => !game.living.includes(id) && !game.prison.includes(id) && !game.finalists.includes(id)),
    ...waiting, ...eliminated].filter((id, index, list) => list.indexOf(id) === index);
}

export function tournamentView(game) {
  const { day, phase, lastDay, alive, living, prison, exile, finalists, exileOpen, token, stage, log, finalWins, champion, size,
    trialPassed } = game;
  return { size, day, phase, lastDay: Boolean(lastDay), alive, living, prison, exile, finalists, exileOpen, trialPassed,
    out: game.out, token, stage, log: log.slice(-12), finalWins, champion, standings: standings(game) };
}
