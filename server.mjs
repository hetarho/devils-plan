import { createServer } from "node:http";
import { randomBytes, randomInt } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { DIFFICULTIES, GAME_ID, ROUND_OPTIONS } from "./public/puzzles.js";
import { BROADCAST_ROUNDS, GAME_BY_ID, GARDEN_ID, GOMOKU_ID, HEAVY_ID, ROULETTE_ID, WALL_ID, seatLimit } from "./public/catalog.js";
import { MAX_STARTING_PIECES, PIECE_BONUS, PIECE_REWARDS } from "./public/pieces.js";
import { createGameQuiz, memoryDuration, validAnswer } from "./games/engine.mjs";

import { planBotAnswers } from "./games/bots.mjs";
import { advanceRoulette, createRoulette, leaveRoulette, playTurn, rouletteView, validTurn } from "./games/roulette.mjs";

import { advanceGarden, createGarden, gardenActor, gardenCredit, gardenView, leaveGarden, playGarden } from "./games/garden.mjs";

import { advanceGomoku, createGomoku, gomokuView, leaveGomoku, playGomoku } from "./games/gomoku.mjs";

import { advanceWallBoard, createWallBoard, leaveWallBoard, playWallBoard, wallBoardView } from "./games/wall-board.mjs";

import { advanceHeavyTable, createHeavyTable, heavyTableView, leaveHeavyTable, playHeavyTable } from "./games/heavy-table.mjs";

import { matches } from "./games/matches/registry.mjs";

const publicRoot = resolve(dirname(fileURLToPath(import.meta.url)), "public");
const types = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".webp": "image/webp", ".png": "image/png", ".jpg": "image/jpeg" };
const roomLifetime = 12 * 60 * 60 * 1000;
const cubeCountdownMs = 3000;
const lobbyCapacity = Math.max(...Array.from(GAME_BY_ID.values(), game => game.seats));
const difficultyLevels = Object.keys(DIFFICULTIES);
const observationGames = new Set([GAME_ID, "flag-memory"]);
const dedicatedGames = new Set([GARDEN_ID, GOMOKU_ID, HEAVY_ID, ROULETTE_ID, WALL_ID]);
for (const id of GAME_BY_ID.keys()) {
  const paths = Number(observationGames.has(id)) + Number(dedicatedGames.has(id)) + Number(matches.has(id));
  if (paths !== 1) throw new Error("Expected exactly one match engine for " + id);
}

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function need(condition, status, message) {
  if (!condition) throw new RequestError(status, message);
}

async function readJson(request) {
  let body = "";
  request.setEncoding("utf8");
  for await (const chunk of request) {
    body += chunk;
    need(body.length <= 4096, 413, "전송 값이 너무 깁니다.");
  }
  try {
    const data = JSON.parse(body || "{}");
    if (!data || Array.isArray(data) || typeof data !== "object") throw new Error();
    return data;
  } catch {
    throw new RequestError(400, "요청 값을 읽을 수 없습니다.");
  }
}

function newPlayer(room, value, slot = freeSlot(room)) {
  const name = typeof value === "string" ? value.trim() : "";
  need(name.length > 0 && name.length <= 16 && !/[\p{C}]/u.test(name), 400, "아이디를 1~16자로 입력해 주세요.");
  need(!room.players.some(player => player.name.toLowerCase() === name.toLowerCase()), 409, "이 방에서 이미 사용 중인 아이디입니다.");
  return {
    id: randomBytes(9).toString("hex"), token: randomBytes(24).toString("hex"), name, slot,
    pieces: room.settings.startingPieces, pieceReserved: false, pieceBonus: 0, piecesEarned: 0,
    score: 0, gameScores: [], answer: null, feedback: null,
  };
}

function freeSlot(room) {
  for (let slot = 1; slot <= room.settings.capacity; slot += 1) {
    if (!room.players.some(player => player.slot === slot)) return slot;
  }
}

function addBot(room, slot) {
  let sequence = 1;
  while (room.players.some(player => player.name === "컴퓨터 " + sequence)) sequence += 1;
  const bot = newPlayer(room, "컴퓨터 " + sequence, slot);
  delete bot.token;
  bot.bot = true;
  room.players.push(bot);
}

function matchSettings(body) {
  const { difficulty = "normal", rounds = 5 } = body;
  need(difficulty === "random" || difficultyLevels.includes(difficulty), 400, "난이도를 선택해 주세요.");
  need(ROUND_OPTIONS.includes(rounds), 400, "라운드 수를 확인해 주세요.");
  return { difficulty, rounds };
}

function roomSettings(body) {
  const title = typeof body.title === "string" ? body.title.trim() : "";
  need(title.length > 0 && title.length <= 32 && !/[\p{C}]/u.test(title), 400, "방 이름을 1~32자로 입력해 주세요.");
  const { capacity, startingPieces = 0, botDifficulty } = body;
  const games = body.games ?? (body.game === undefined ? [] : [body.game]);
  need(Array.isArray(games) && games.length <= GAME_BY_ID.size &&
    new Set(games).size === games.length && games.every(id => GAME_BY_ID.has(id)), 400, "게임을 확인해 주세요.");
  need(games.length || (body.game === undefined && body.games === undefined), 400, "게임을 하나 이상 선택해 주세요.");
  const max = games.length ? seatLimit(games) : lobbyCapacity;
  need(capacity === undefined || (Number.isInteger(capacity) && capacity >= 1 && capacity <= max),
    400, `정원은 1~${max}명으로 설정해 주세요.`);
  need(Number.isInteger(startingPieces) && startingPieces >= 0 && startingPieces <= MAX_STARTING_PIECES,
    400, `시작 피스는 0~${MAX_STARTING_PIECES}개로 설정해 주세요.`);
  need(botDifficulty === undefined || difficultyLevels.includes(botDifficulty), 400, "봇 난이도를 선택해 주세요.");
  return {
    title, game: games[0], games, ...matchSettings(body), capacity: capacity ?? max, startingPieces,
    ...(botDifficulty !== undefined || !games.length ? { botDifficulty: botDifficulty ?? "normal" } : {}),
  };
}

function currentGame(room) {
  return room.settings.games[room.gameIndex];
}

function gradeValue(player, room) {
  return Math.min(100, Math.round(player.score * 100 / (room.flagTieRound ?? room.roundLimit)) + player.pieceBonus);
}

function flagParticipants(room) {
  return room.flagTie && room.round === room.flagTieRound ? room.players.filter(player => room.flagTie.has(player.id)) : room.players;
}

function pieceTarget(room) {
  if (room.openLobby) return null;
  if (room.stage === "lobby") return 0;
  if (room.stage === "reveal" && room.round + 1 === room.roundLimit &&
      room.gameIndex + 1 < room.settings.games.length) return room.gameIndex + 1;
  return null;
}

function matchesMatch(room, body) {
  return body.matchId === room.matchId || (!room.openLobby && body.matchId === undefined);
}

function matchesRound(room, body) {
  return matchesMatch(room, body) && body.round === room.round && (body.gameIndex === room.gameIndex ||
    (body.gameIndex === undefined && room.settings.games.length === 1));
}

function memoryView(room, self, puzzle, now, reveal) {
  const { memory, grids, input, ...view } = puzzle.view;
  if (!reveal && now < room.answerAt) {
    const observationInput = input.mode === "pick" ? { ...input, options: [] } : input;
    return { ...view, phase: "observe", memory, grids: [], input: observationInput };
  }
  if (reveal && view.answerWindow) {
    const selected = self.answer ?? [];
    const results = grids.map(board => ({
      ...board,
      cells: board.cells.map(({ action, ...cell }) => {
        const correct = puzzle.sample.includes(action);
        const picked = selected.includes(action);
        return { ...cell, result: correct ? picked ? "matched" : "missed" : picked ? "wrong" : undefined };
      }),
    }));
    return { ...view, phase: "result", memory: [], grids: results, input };
  }
  return { ...view, phase: "choose", memory: [], grids, input, ...(view.answerWindow && { draft: self.flagDraft ?? [] }) };
}

function matchTurn(game) {
  return `${game.phase ?? ""}/${game.round ?? 0}/${game.turn ?? 0}`;
}

function runningMatch(room, self, now) {
  if (!room.match) return undefined;
  const { rules, game } = room.match;
  return { ...rules.view(game, self.id, now), turn: matchTurn(game), round: game.round ?? 1,
    ...(game.result && { phase: "finished" }) };
}

function roomState(room, self, now) {
  const puzzle = room.quiz?.[room.round];
  const reveal = ["countdown", "reveal", "finished"].includes(room.stage);
  return {
    code: room.code,
    openLobby: room.openLobby,
    stage: room.stage,
    round: room.round,
    roundLimit: room.roundLimit,
    nextAt: room.nextAt,
    answerUntil: room.answerUntil,
    settings: room.settings,
    gameIndex: room.gameIndex,
    gameId: currentGame(room),
    gameDifficulty: room.gameDifficulty,
    pieceTarget: pieceTarget(room),
    startedAt: room.startedAt,
    matchId: room.matchId,
    serverTime: now,
    hostId: room.hostId,
    selfId: self.id,
    submitted: self.answer !== null,
    choice: self.answer,
    flagTiebreak: room.round === room.flagTieRound ? (room.flagTie.has(self.id) ? "playing" : "watching") : undefined,
    players: room.players.map(player => {
      const gameScores = room.roundLimit ? [...player.gameScores, gradeValue(player, room)] : player.gameScores;
      return {
        id: player.id, name: player.name, slot: player.slot, bot: Boolean(player.bot), score: player.score, gameScores,
        ...(player.bot && { botDifficulty: player.botDifficulty ?? null }),
        pieces: player.pieces, pieceReserved: player.pieceReserved, pieceBonus: player.pieceBonus, piecesEarned: player.piecesEarned,
        totalScore: gameScores.reduce((sum, score) => sum + score, 0),
        submitted: player.answer !== null,
        ...(room.openLobby && currentGame(room) === "flag-memory" && {
          flagHits: player.flagHits, flagRoundHits: reveal ? player.feedback?.hits : undefined, flagTieHits: player.flagTieHits,
        }),
        ...(room.cubeOrder && { solveRank: room.cubeOrder.indexOf(player.id) + 1 || null }),
      };
    }),
    heavy: room.heavy && heavyTableView(room.heavy, self.id),
    wall: room.wall && wallBoardView(room.wall, self.id),
    gomoku: room.gomoku && gomokuView(room.gomoku, self.id),
    garden: room.garden && gardenView(room.garden, self.id),
    roulette: room.roulette && rouletteView(room.roulette, self.id),
    match: runningMatch(room, self, now),
    puzzle: puzzle?.view.memory.length ? memoryView(room, self, puzzle, now, reveal) : puzzle && {
      ...puzzle.view,
      ...(reveal && currentGame(room) === GAME_ID && { answer: puzzle.sample }),
    },
    feedback: reveal || room.cubeOrder ? self.feedback : null,
  };
}

function grade(room) {
  const puzzle = room.quiz[room.round];
  const participants = flagParticipants(room);
  const submitted = participants.filter(player => player.answer !== null);
  const entries = submitted.map(player => player.answer);
  for (const player of room.players) {
    const isPlaying = participants.includes(player);
    player.feedback = !isPlaying ? { points: 0, message: "최하위 동점자끼리 진행한 결정전이에요." } :
      player.answer === null ? { points: 0, hits: 0, message: "고른 국기가 없어요." } :
        puzzle.judge(player.answer, entries, submitted.indexOf(player));
    if (room.round === room.flagTieRound) {
      if (isPlaying) player.flagTieHits = player.feedback.hits;
    } else {
      player.score += player.feedback.points;
      player.flagHits += player.feedback.hits ?? 0;
    }
  }
  if (room.openLobby && currentGame(room) === "flag-memory" && room.flagTieRound === undefined &&
      room.round + 1 === room.roundLimit && room.players.length > 1) {
    const lowest = Math.min(...room.players.map(player => player.flagHits));
    const tied = room.players.filter(player => player.flagHits === lowest);
    if (tied.length > 1) {
      room.flagTie = new Set(tied.map(player => player.id));
      room.flagTieRound = room.roundLimit;
      room.quiz.push(createGameQuiz("flag-memory", randomInt(2 ** 32), {
        rounds: 1, difficulty: room.gameDifficulty, flagHistory: room.flagHistory,
      })[0]);
      room.roundLimit += 1;
    }
  }
  if (room.round + 1 === room.roundLimit) awardPieces(room);
  room.stage = "reveal";
}

function awardPieces(room) {
  const scores = room.players.map(player => room.flagTie ? player.flagHits * 100 + (player.flagTieHits ?? 0) : gradeValue(player, room));
  room.players.forEach((player, index) => {
    const rank = scores.filter(score => score > scores[index]).length;
    player.piecesEarned = player.score > 0 ? (PIECE_REWARDS[rank] ?? 0) : 0;
    player.pieces += player.piecesEarned;
  });
}

function countdownIfSolved(room, now) {
  if (!room.players.every(player => player.answer !== null)) return;
  room.stage = "countdown";
  room.nextAt = now + cubeCountdownMs;
}

function submitCube(room, self, value, now) {
  if (self.answer === value) return;
  need(self.answer === null, 409, "이미 이 문제를 맞혔어요.");
  if (value !== room.quiz[room.round].sample) {
    self.feedback = { points: 0, message: "틀렸어요. 같은 문제에 다시 답해 보세요." };
    return;
  }
  self.answer = value;
  const rank = room.cubeOrder.push(self.id);
  const points = 1 - (rank - 1) / room.cubeSeats;
  self.feedback = { points, message: rank + "번째로 맞혔어요." };
  self.score += points;
  countdownIfSolved(room, now);
}

function submitQuiz(room, player, value, now) {
  if (room.cubeOrder) submitCube(room, player, value, now);
  else {
    player.answer = value;
    if (flagParticipants(room).every(entry => entry.answer !== null)) grade(room);
  }
}

function finishRoulette(room) {
  for (const player of room.players) {
    const { survived } = room.roulette.result.find(seat => seat.id === player.id);
    player.feedback = { points: Number(survived), message: survived ? "벌점 타일을 피했어요." : "벌점 타일이 내 자리에 놓였어요." };
    player.score = player.feedback.points;
  }
  awardPieces(room);
  room.stage = room.openLobby ? "finished" : "reveal";
}

function finishGarden(room) {
  for (const player of room.players) {
    const seat = room.garden.seats.find(entry => entry.id === player.id);
    player.score = gardenCredit(seat.points);
    player.feedback = { points: player.score, message: seat.status === "placed" ? `배치 성공 · ${seat.points}점` : "배치하지 못했어요." };
  }
  awardPieces(room);
  room.stage = room.gameIndex + 1 < room.settings.games.length ? "reveal" : "finished";
}

function finishGomoku(room) {
  const winners = room.gomoku.result.winners;
  for (const player of room.players) {
    const won = winners.includes(player.id);
    player.score = won ? (winners.length === 1 ? 1 : .5) : 0;
    player.feedback = { points: player.score, message: won ? (winners.length === 1 ? "승리" : "무승부") : "패배" };
  }
  awardPieces(room);
  room.stage = room.gameIndex + 1 < room.settings.games.length ? "reveal" : "finished";
}

function finishWallBoard(room) {
  const { winners, scores } = room.wall.result;
  for (const player of room.players) {
    const won = winners.includes(player.id);
    const seat = scores.find(entry => entry.id === player.id);
    player.score = won ? (room.wall.survivor || winners.length === 1 ? 1 : .5) : (seat?.points ?? 0) / 100;
    player.feedback = { points: player.score, message: `영역 ${seat?.points ?? 0}칸` };
  }
  if (room.wall.survivor) {
    for (const player of room.players) {
      player.piecesEarned = Number(winners.includes(player.id));
      player.pieces += player.piecesEarned;
    }
  } else awardPieces(room);
  room.stage = room.gameIndex + 1 < room.settings.games.length ? "reveal" : "finished";
}

function finishHeavyTable(room) {
  for (const player of room.players) {
    const seat = room.heavy.seats.find(entry => entry.id === player.id);
    player.score = 1 / (1 + seat.penalty + seat.latestPenalty / 10000);
    player.feedback = { points: player.score, message: `벌점 ${seat.penalty}점` };
  }
  awardPieces(room);
  room.stage = room.gameIndex + 1 < room.settings.games.length ? "reveal" : "finished";
}

function finishMatch(room) {
  const { scores, messages } = room.match.game.result;
  for (const player of room.players) {
    player.score = scores[player.id] ?? 0;
    player.feedback = { points: player.score, message: messages?.[player.id] ?? "경기 종료" };
  }
  awardPieces(room);
  room.stage = room.gameIndex + 1 < room.settings.games.length ? "reveal" : "finished";
}

function advanceMatch(room, now) {
  const { rules, game } = room.match;
  if (!game.result) rules.advance?.(game, now);
  if (game.result) finishMatch(room);
}

function advanceTimed(room, now) {
  if (room.stage === "question" && room.match) advanceMatch(room, now);
  if (room.stage === "question" && room.heavy) {
    advanceHeavyTable(room.heavy, now);
    if (room.heavy.result) finishHeavyTable(room);
  }
  if (room.stage === "question" && room.wall) {
    advanceWallBoard(room.wall, now);
    if (room.wall.result) finishWallBoard(room);
  }
  if (room.stage === "question" && room.gomoku) {
    advanceGomoku(room.gomoku, now);
    if (room.gomoku.phase === "finished") finishGomoku(room);
  }
  if (room.stage === "question" && room.garden) {
    advanceGarden(room.garden, now);
    if (room.garden.phase === "finished") finishGarden(room);
  }
  while (room.stage === "question" && room.botAnswers?.[0]?.at <= now) {
    const { id, value, at } = room.botAnswers.shift();
    const bot = room.players.find(player => player.id === id);
    if (bot?.answer === null) submitQuiz(room, bot, value, at);
  }
  if (room.stage === "question" && room.roulette) {
    advanceRoulette(room.roulette, now);
    if (room.roulette.result) finishRoulette(room);
  }
  if (room.stage === "question" && room.answerUntil && now >= room.answerUntil) {
    for (const player of flagParticipants(room)) player.answer ??= player.flagDraft?.length ? player.flagDraft : null;
    grade(room);
  }
  if (room.stage !== "countdown" || now < room.nextAt) return;
  const nextAt = room.nextAt;
  if (room.round + 1 < room.roundLimit) {
    room.round += 1;
    startRound(room, nextAt);
  } else {
    room.nextAt = undefined;
    awardPieces(room);
    room.stage = room.gameIndex + 1 < room.settings.games.length ? "reveal" : "finished";
  }
}

function startRound(room, now) {
  room.stage = "question";
  room.startedAt = now;
  room.nextAt = undefined;
  room.cubeOrder = currentGame(room) === GAME_ID ? [] : undefined;
  room.cubeSeats = room.players.length;
  const puzzle = room.quiz?.[room.round];
  const view = puzzle?.view;
  const botDifficulty = room.settings.botDifficulty ?? room.gameDifficulty;
  room.botAnswers = puzzle && room.players.some(player => player.bot)
    ? planBotAnswers(flagParticipants(room), puzzle, botDifficulty, randomInt(2 ** 32), now + memoryDuration(view)) : [];
  room.answerAt = view?.memory.length ? now + memoryDuration(view) : undefined;
  room.answerUntil = view?.answerWindow ? room.answerAt + view.answerWindow : undefined;
  for (const player of room.players) {
    player.answer = null;
    player.feedback = null;
    player.flagDraft = null;
  }
}

function startGame(room, now) {
  room.matchId = randomBytes(9).toString("hex");
  const { difficulty, rounds } = room.settings;
  const level = difficulty === "random" ? difficultyLevels[randomInt(difficultyLevels.length)] : difficulty;
  const seed = randomInt(2 ** 32);
  const roulette = currentGame(room) === ROULETTE_ID;
  const garden = currentGame(room) === GARDEN_ID;
  const gomoku = currentGame(room) === GOMOKU_ID;
  const wall = currentGame(room) === WALL_ID;
  const heavy = currentGame(room) === HEAVY_ID;
  const botDifficulty = room.settings.botDifficulty ?? level;
  const rules = matches.get(currentGame(room));
  if (currentGame(room) === "spot-diff") room.spotDeck ??= { seen: new Set() };
  const pieces = currentGame(room) === "word-compass" ? {
    available: id => room.players.find(player => player.id === id)?.pieces ?? 0,
    spend(id) {
      const player = room.players.find(player => player.id === id);
      if (player?.pieces > 0) player.pieces -= 1;
    },
  } : undefined;
  const engine = rules?.create({ players: room.players.map(({ id, name, bot, botDifficulty }) => ({ id, name, bot, botDifficulty })),
    seed, rounds, matchVariant: room.settings.matchVariant, difficulty: level, now, botDifficulty, spotDeck: room.spotDeck, pieces });
  room.match = rules && { rules, game: engine };
  room.roulette = roulette ? createRoulette(room.players, seed, botDifficulty, now) : undefined;
  room.heavy = heavy ? createHeavyTable(room.players, seed, level, botDifficulty, now) : undefined;
  room.wall = wall ? createWallBoard(room.players, seed, botDifficulty, now) : undefined;
  room.gomoku = gomoku ? createGomoku(room.players, seed, botDifficulty, now) : undefined;
  room.garden = garden ? createGarden(room.players, seed, botDifficulty, now) : undefined;
  const gameId = currentGame(room);
  const quiz = observationGames.has(gameId);
  if (gameId === GAME_ID) room.cubeHistory ??= [];
  if (gameId === "flag-memory") room.flagHistory ??= [];
  room.quiz = quiz ? createGameQuiz(gameId, seed, {
    difficulty: level, rounds, cubeHistory: room.cubeHistory, flagHistory: room.flagHistory,
  }) : null;
  room.gameDifficulty = level;
  room.flagTie = undefined;
  room.flagTieRound = undefined;
  room.roundLimit = quiz ? rounds : 1;
  for (const player of room.players) {
    player.pieceBonus = player.pieceReserved ? PIECE_BONUS : 0;
    if (player.pieceReserved) player.pieces -= 1;
    player.pieceReserved = false;
    player.piecesEarned = 0;
    player.flagHits = 0;
    player.flagTieHits = undefined;
  }
  room.round = 0;
  startRound(room, now);
}

function nextRound(room, now) {
  if (room.round + 1 < room.roundLimit) {
    room.round += 1;
    startRound(room, now);
  } else if (room.gameIndex + 1 < room.settings.games.length) {
    for (const player of room.players) {
      player.gameScores.push(gradeValue(player, room));
      player.score = 0;
    }
    room.gameIndex += 1;
    startGame(room, now);
  } else room.stage = "finished";
}

function sendJson(response, status, data) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  response.end(JSON.stringify(data));
}

export function createGameServer({ clock = Date.now } = {}) {
  const rooms = new Map();

  async function roomRequest(request, response, { pathname }) {
    let now = clock();
    for (const [code, room] of rooms) if (now - room.updated > roomLifetime) rooms.delete(code);
    if (request.method === "GET" && pathname === "/api/rooms") {
      response.setHeader("X-Room-Series", "1");
      const summaries = [...rooms.values()].reverse().map(room => ({
        code: room.code,
        title: room.settings.title,
        stage: room.stage,
        players: room.players.length,
        capacity: room.settings.capacity,
      }));
      return sendJson(response, 200, summaries);
    }
    if (request.method === "POST" && pathname === "/api/rooms") {
      const body = await readJson(request);
      need(rooms.size < 200, 503, "지금은 새 방을 만들 수 없습니다.");
      let code;
      do { code = randomInt(100000, 1000000).toString(); } while (rooms.has(code));
      const room = { code, settings: roomSettings(body), openLobby: body.game === undefined && body.games === undefined, stage: "lobby", players: [], round: 0, gameIndex: 0, updated: now };
      const host = newPlayer(room, body.name);
      room.players.push(host);
      room.hostId = host.id;
      rooms.set(code, room);
      return sendJson(response, 201, { token: host.token, state: roomState(room, host, now) });
    }

    const route = pathname.match(/^\/api\/rooms\/(\d{6})(?:\/(join|start|answer|turn|draft|reveal|next|leave|rematch|pieces|seats|bot-level))?$/);
    need(route, 404, "요청한 메뉴가 없습니다.");
    const [, code, action] = route;
    const room = rooms.get(code);
    need(room, 404, "방을 찾을 수 없습니다. 방 코드를 확인해 주세요.");

    if (request.method === "POST" && action === "join") {
      need(room.stage === "lobby", 409, "이미 게임이 시작된 방입니다.");
      need(room.players.length < room.settings.capacity, 409, "방이 가득 찼습니다.");
      const body = await readJson(request);
      need(rooms.get(code) === room && room.stage === "lobby" && room.players.length < room.settings.capacity, 409, "입장이 마감됐습니다.");
      const player = newPlayer(room, body.name);
      room.players.push(player);
      room.updated = clock();
      return sendJson(response, 201, { token: player.token, state: roomState(room, player, room.updated) });
    }

    const token = request.headers.authorization?.match(/^Bearer ([a-f0-9]{48})$/)?.[1];
    const self = token && room.players.find(player => player.token === token);
    need(self, 403, "방에 다시 입장해 주세요.");
    room.updated = now;
    if (!action && request.method === "GET") {
      advanceTimed(room, now);
      return sendJson(response, 200, roomState(room, self, now));
    }
    need(request.method === "POST" && action, 405, "지원하지 않는 요청입니다.");
    const body = await readJson(request);
    need(rooms.get(code) === room && room.players.includes(self), 404, "방을 찾을 수 없습니다.");
    now = clock();
    advanceTimed(room, now);

    if (action === "leave") {
      room.players = room.players.filter(player => player !== self);
      const firstHuman = room.players.find(player => !player.bot);
      if (!firstHuman) rooms.delete(code);
      else {
        if (room.hostId === self.id) room.hostId = firstHuman.id;
        if (room.stage === "question") {
          if (room.match) {
            const { rules, game } = room.match;
            if (rules.leave) rules.leave(game, self.id, now);
            else {
              game.result = { scores: Object.fromEntries(room.players.map(player => [player.id, 1])),
                messages: Object.fromEntries(room.players.map(player => [player.id, "상대가 방을 나가 경기가 끝났어요."])) };
              game.phase = "finished";
            }
            if (game.result) finishMatch(room);
          } else if (room.heavy) {
            leaveHeavyTable(room.heavy, self.id, now);
            if (room.heavy.result) finishHeavyTable(room);
          } else if (room.wall) {
            leaveWallBoard(room.wall, self.id, now);
            if (room.wall.result) finishWallBoard(room);
          } else if (room.gomoku) {
            leaveGomoku(room.gomoku, self.id);
            finishGomoku(room);
          } else if (room.garden) {
            leaveGarden(room.garden, self.id, now);
            if (room.garden.phase === "finished") finishGarden(room);
          } else if (room.roulette) {
            leaveRoulette(room.roulette, self.id, now);
            if (room.roulette.result) finishRoulette(room);
          }
          else if (room.cubeOrder) countdownIfSolved(room, now);
          else if (flagParticipants(room).every(player => player.answer !== null)) grade(room);
        }
      }
      return sendJson(response, 200, {});
    }

    if (action === "seats" || action === "bot-level") {
      need(room.hostId === self.id, 403, "방장만 자리를 관리할 수 있어요.");
      need(room.stage === "lobby", 409, "대기실에서 자리를 바꿀 수 있어요.");
      if (action === "bot-level") {
        const { slot, difficulty } = body;
        if (slot === undefined) {
          need(difficultyLevels.includes(difficulty), 400, "기본 봇 난이도를 선택해 주세요.");
          room.settings.botDifficulty = difficulty;
        } else {
          need(Number.isInteger(slot) && slot >= 1 && slot <= room.settings.capacity, 400, "봇 자리를 확인해 주세요.");
          const bot = room.players.find(player => player.slot === slot);
          need(bot?.bot, 409, "봇이 있는 자리의 난이도만 바꿀 수 있어요.");
          need(difficulty === null || difficultyLevels.includes(difficulty), 400, "봇 난이도를 선택해 주세요.");
          bot.botDifficulty = difficulty ?? undefined;
        }
      } else {
        const { slot, occupied } = body;
        need(Number.isInteger(slot) && slot >= 1 && slot <= room.settings.capacity && typeof occupied === "boolean",
          400, "바꿀 자리를 확인해 주세요.");
        const player = room.players.find(entry => entry.slot === slot);
        if (occupied) {
          need(!player, 409, "이미 참가자가 있는 자리예요.");
          addBot(room, slot);
        } else {
          need(player?.bot, 409, "봇이 있는 자리만 비울 수 있어요.");
          room.players = room.players.filter(entry => entry !== player);
        }
      }
      return sendJson(response, 200, roomState(room, self, now));
    }

    if (action === "pieces") {
      const target = pieceTarget(room);
      need(target !== null && body.gameIndex === target, 409, "지금은 피스 사용을 예약할 수 없어요.");
      need(typeof body.use === "boolean", 400, "피스 사용 여부를 확인해 주세요.");
      need(!body.use || self.pieces > 0, 409, "쓸 수 있는 피스가 없어요.");
      self.pieceReserved = body.use;
      return sendJson(response, 200, roomState(room, self, now));
    }

    if (action === "draft") {
      need(room.stage === "question" && room.answerUntil && now >= room.answerAt &&
        self.answer === null && matchesRound(room, body) && flagParticipants(room).includes(self), 409, "지금은 국기를 고를 수 없어요.");
      const { input } = room.quiz[room.round].view;
      need(validAnswer({ ...input, min: 0 }, body.value), 400, "국기 선택을 확인해 주세요.");
      self.flagDraft = body.value;
      return sendJson(response, 200, {});
    }

    if (action === "turn") {
      if (room.match) {
        const { rules, game } = room.match;
        need(room.stage === "question" && body.gameIndex === room.gameIndex && matchesMatch(room, body) &&
          body.turn === matchTurn(game), 409, "이미 지나간 차례예요.");
        const move = body.value;
        const wordHint = currentGame(room) === "word-compass" && game.phase === "hints" && game.speaker === self.id && move?.type === "hint";
        need(move && typeof move === "object" && !Array.isArray(move) && rules.act(game, self.id, move, now),
          400, wordHint ? "사전에 있는 새 한글 명사를 입력해 주세요. 비밀 단어는 힌트로 쓸 수 없어요." : "현재 판에서 가능한 행동을 확인해 주세요.");
        if (game.result) finishMatch(room);
        return sendJson(response, 200, roomState(room, self, now));
      }
      if (room.heavy) {
        const game = room.heavy;
        need(room.stage === "question" && body.gameIndex === room.gameIndex && body.turn === game.turn && matchesMatch(room, body),
          409, "이미 지나간 차례예요.");
        need(playHeavyTable(game, self.id, body.value, now), 400, "바위나 받침대 칩을 확인해 주세요.");
        return sendJson(response, 200, roomState(room, self, now));
      }
      if (room.wall) {
        const game = room.wall;
        need(room.stage === "question" && body.gameIndex === room.gameIndex && body.turn === game.turn && matchesMatch(room, body),
          409, "이미 지나간 차례예요.");
        need(playWallBoard(game, self.id, body.value, now), 400, "이동하거나 벽을 놓을 위치를 확인해 주세요.");
        return sendJson(response, 200, roomState(room, self, now));
      }
      if (room.gomoku) {
        const game = room.gomoku;
        need(room.stage === "question" && body.gameIndex === room.gameIndex && body.turn === game.revision && matchesMatch(room, body),
          409, "이미 지나간 차례예요.");
        need(playGomoku(game, self.id, body.value, now), 400, "선택한 지점과 칩을 확인해 주세요.");
        return sendJson(response, 200, roomState(room, self, now));
      }
      if (room.garden) {
        const game = room.garden;
        need(room.stage === "question" && body.gameIndex === room.gameIndex && body.turn === game.turn && matchesMatch(room, body),
          409, "이미 지나간 차례예요.");
        need(gardenActor(game)?.id === self.id, 409, "내 차례에만 타일을 사용할 수 있어요.");
        need(playGarden(game, body.value, now), 400, "현재 차례에서 가능한 선택과 배치 위치를 확인해 주세요.");
        advanceGarden(game, now);
        if (game.phase === "finished") finishGarden(room);
        return sendJson(response, 200, roomState(room, self, now));
      }
      const game = room.roulette;
      need(room.stage === "question" && game && body.gameIndex === room.gameIndex && body.turn === game.turn && matchesMatch(room, body),
        409, "이미 지나간 차례예요.");
      need(game.seats[game.current].id === self.id, 409, "내 차례에만 도구를 쓸 수 있어요.");
      need(validTurn(game, body.value), 400, "선택한 도구와 크레딧을 확인해 주세요.");
      playTurn(game, body.value, now);
      if (game.result) finishRoulette(room);
      return sendJson(response, 200, roomState(room, self, now));
    }

    if (action === "answer") {
      need(room.quiz && room.stage === "question" && matchesRound(room, body), 409, "이미 끝난 라운드입니다.");
      need(flagParticipants(room).includes(self), 409, "동점 결정전에는 최하위 동점자만 참가해요.");
      const { view } = room.quiz[room.round];
      need(now - room.startedAt >= memoryDuration(view), 409, "관찰 시간이 끝난 뒤 제출할 수 있습니다.");
      need(validAnswer(view.input, body.value), 400, "답안 형식을 다시 확인해 주세요.");
      need(self.answer === null || JSON.stringify(self.answer) === JSON.stringify(body.value), 409, "이미 답을 제출했습니다.");
      submitQuiz(room, self, body.value, now);
    } else {
      need(room.hostId === self.id, 403, "방장만 진행할 수 있습니다.");
      if (action === "start") {
        need(room.stage === "lobby", 409, "이미 게임이 시작됐습니다.");
        if (room.openLobby) {
          const game = GAME_BY_ID.get(body.game);
          need(game, 400, "게임을 하나 골라 주세요.");
          need(room.players.length <= game.seats, 409, `이 게임에는 최대 ${game.seats}명이 참가할 수 있어요.`);
          need(room.players.length >= game.minSeats, 409, `이 게임에는 ${game.minSeats}명 이상이 필요해요.`);
          const matchVariant = body.matchVariant;
          if (matchVariant !== undefined) {
            need(game.id === "rect-sum" && matchVariant === "exile", 400, "게임 진행 방식을 확인해 주세요.");
            need(room.players.length >= 2 && room.players.length <= 3, 409, "네모 세기 유배지 매치에는 2~3명이 필요해요.");
          }
          const settings = matchSettings({ difficulty: body.difficulty });
          room.settings = { ...room.settings, ...settings, rounds: BROADCAST_ROUNDS[game.id] ?? settings.rounds,
            games: [game.id], game: game.id, matchVariant };
        }
        for (const id of room.settings.games) {
          const game = GAME_BY_ID.get(id);
          need(room.players.length >= game.minSeats, 409, `${game.name}에는 ${game.minSeats}명 이상이 필요해요.`);
        }
        startGame(room, now);
      }
      if (action === "reveal") {
        need(room.quiz && !room.cubeOrder && !room.answerUntil && room.stage === "question" && matchesRound(room, body) && self.answer !== null, 409, "진행 중인 라운드에 답을 제출해 주세요.");
        grade(room);
      }
      if (action === "next") {
        need(room.stage === "reveal" && matchesRound(room, body), 409, "현재 라운드가 채점된 후 진행할 수 있습니다.");
        nextRound(room, now);
      }
      if (action === "rematch") {
        need(room.stage === "finished", 409, "게임을 끝낸 후 다시 시작할 수 있습니다.");
        room.stage = "lobby";
        room.round = 0;
        room.gameIndex = 0;
        room.gameDifficulty = undefined;
        room.quiz = null;
        room.match = undefined;
        room.roulette = undefined;
        room.garden = undefined;
        room.gomoku = undefined;
        room.wall = undefined;
        room.heavy = undefined;
        room.cubeOrder = undefined;
        room.roundLimit = undefined;
        room.flagTie = undefined;
        room.flagTieRound = undefined;
        room.answerAt = undefined;
        room.answerUntil = undefined;
        room.startedAt = undefined;
        room.matchId = undefined;
        room.botAnswers = [];
        if (room.openLobby) {
          room.settings.games = [];
          room.settings.game = undefined;
          room.settings.matchVariant = undefined;
        }
        for (const player of room.players) {
          player.score = 0;
          player.gameScores = [];
          player.pieces = room.settings.startingPieces;
          player.pieceReserved = false;
          player.pieceBonus = 0;
          player.piecesEarned = 0;
          player.feedback = null;
          player.answer = null;
          player.flagDraft = null;
        }
      }
    }
    return sendJson(response, 200, roomState(room, self, now));
  }

  return createServer(async (request, response) => {
    try {
      const url = new URL(request.url, "http://localhost");
      if (url.pathname.startsWith("/api/")) return await roomRequest(request, response, url);
      need(["GET", "HEAD"].includes(request.method), 405, "지원하지 않는 요청입니다.");
      const file = resolve(publicRoot, "." + (url.pathname === "/" ? "/index.html" : decodeURIComponent(url.pathname)));
      need(file.startsWith(publicRoot + sep) && types[extname(file)], 404, "페이지를 찾을 수 없습니다.");
      const contents = await readFile(file);
      response.writeHead(200, { "Content-Type": types[extname(file)], "Content-Length": contents.length, "Cache-Control": "no-cache" });
      response.end(request.method === "HEAD" ? undefined : contents);
    } catch (error) {
      const status = error.status || (["ENOENT", "EISDIR", "URIError"].includes(error.code || error.name) ? 404 : 500);
      if (status === 500) console.error(error);
      sendJson(response, status, { message: status === 500 ? "요청을 처리할 수 없습니다. 잠시 후 다시 시도해 주세요." : status === 404 && !error.status ? "페이지를 찾을 수 없습니다." : error.message });
    }
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const host = process.env.HOST || "127.0.0.1";
  const port = Number(process.env.PORT || 4173);
  const server = createGameServer();
  server.listen(port, host, () => {
    const urlHost = host === "127.0.0.1" ? "localhost" : host;
    console.log(`두뇌게임 · http://${urlHost}:${server.address().port}`);
  });
}
