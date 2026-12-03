import { createServer } from "node:http";
import { randomBytes, randomInt } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createQuiz, publicPuzzle, ROUND_COUNT } from "./public/puzzles.js";

const publicRoot = resolve(dirname(fileURLToPath(import.meta.url)), "public");
const types = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".webp": "image/webp" };
const roomLifetime = 12 * 60 * 60 * 1000;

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

function newPlayer(room, value) {
  const name = typeof value === "string" ? value.trim() : "";
  need(name.length > 0 && name.length <= 16 && !/[\p{C}]/u.test(name), 400, "별명을 1~16자로 입력해 주세요.");
  need(!room.players.some(player => player.name.toLowerCase() === name.toLowerCase()), 409, "이미 사용 중인 별명입니다.");
  return { id: randomBytes(9).toString("hex"), token: randomBytes(24).toString("hex"), name, score: 0, answer: null };
}

function roomState(room, self) {
  const puzzle = room.quiz?.[room.round];
  const reveal = ["reveal", "finished"].includes(room.stage);
  return {
    code: room.code,
    stage: room.stage,
    round: room.round,
    totalRounds: ROUND_COUNT,
    hostId: room.hostId,
    selfId: self.id,
    submitted: self.answer !== null,
    choice: self.answer,
    players: room.players.map(({ id, name, score, answer }) => ({ id, name, score, submitted: answer !== null })),
    puzzle: puzzle && (reveal ? puzzle : publicPuzzle(puzzle)),
  };
}

function grade(room) {
  const correct = room.quiz[room.round].answer;
  for (const player of room.players) {
    if (player.answer === correct) player.score += 1;
  }
  room.stage = "reveal";
}

function startRound(room) {
  room.stage = "question";
  for (const player of room.players) player.answer = null;
}

function sendJson(response, status, data) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  response.end(JSON.stringify(data));
}

export function createArchiveServer() {
  const rooms = new Map();

  async function roomRequest(request, response, { pathname }) {
    for (const [code, room] of rooms) if (Date.now() - room.updated > roomLifetime) rooms.delete(code);
    if (request.method === "POST" && pathname === "/api/rooms") {
      const body = await readJson(request);
      need(rooms.size < 200, 503, "지금은 새 방을 만들 수 없습니다.");
      let code;
      do { code = randomInt(100000, 1000000).toString(); } while (rooms.has(code));
      const room = { code, stage: "lobby", players: [], round: 0, updated: Date.now() };
      const host = newPlayer(room, body.name);
      room.players.push(host);
      room.hostId = host.id;
      rooms.set(code, room);
      return sendJson(response, 201, { token: host.token, state: roomState(room, host) });
    }

    const route = pathname.match(/^\/api\/rooms\/(\d{6})(?:\/(join|start|answer|reveal|next|leave|rematch))?$/);
    need(route, 404, "요청한 메뉴가 없습니다.");
    const [, code, action] = route;
    const room = rooms.get(code);
    need(room, 404, "방을 찾을 수 없습니다. 방 코드를 확인해 주세요.");

    if (request.method === "POST" && action === "join") {
      need(room.stage === "lobby", 409, "이미 게임이 시작된 방입니다.");
      need(room.players.length < 6, 409, "방이 가득 찼습니다.");
      const body = await readJson(request);
      need(room.stage === "lobby" && room.players.length < 6, 409, "입장이 마감됐습니다.");
      const player = newPlayer(room, body.name);
      room.players.push(player);
      room.updated = Date.now();
      return sendJson(response, 201, { token: player.token, state: roomState(room, player) });
    }

    const token = request.headers.authorization?.match(/^Bearer ([a-f0-9]{48})$/)?.[1];
    const self = room.players.find(player => player.token === token);
    need(self, 403, "방에 다시 입장해 주세요.");
    room.updated = Date.now();
    if (!action && request.method === "GET") return sendJson(response, 200, roomState(room, self));
    need(request.method === "POST" && action, 405, "지원하지 않는 요청입니다.");
    const body = await readJson(request);
    need(rooms.get(code) === room && room.players.includes(self), 404, "방을 찾을 수 없습니다.");

    if (action === "leave") {
      room.players = room.players.filter(player => player !== self);
      if (!room.players.length) rooms.delete(code);
      else {
        if (room.hostId === self.id) room.hostId = room.players[0].id;
        if (room.stage === "question" && room.players.every(player => player.answer !== null)) grade(room);
      }
      return sendJson(response, 200, {});
    }

    if (action === "answer") {
      need(room.stage === "question" && room.round === body.round, 409, "이미 끝난 라운드입니다.");
      need(room.quiz[room.round].options.includes(body.value), 400, "보기에 있는 답을 골라 주세요.");
      need(self.answer === null || self.answer === body.value, 409, "이미 답을 제출했습니다.");
      self.answer = body.value;
      if (room.players.every(player => player.answer !== null)) grade(room);
    } else {
      need(room.hostId === self.id, 403, "방장만 진행할 수 있습니다.");
      if (action === "start") {
        need(room.stage === "lobby", 409, "이미 게임이 시작됐습니다.");
        need(room.players.length >= 2, 409, "두 명 이상 모이면 시작할 수 있습니다.");
        room.quiz = createQuiz(randomInt(2 ** 32));
        startRound(room);
      }
      if (action === "reveal") {
        need(room.stage === "question" && room.round === body.round && self.answer !== null, 409, "진행 중인 라운드에 답을 제출해 주세요.");
        grade(room);
      }
      if (action === "next") {
        need(room.stage === "reveal" && room.round === body.round, 409, "현재 라운드가 채점된 후 진행할 수 있습니다.");
        if (room.round + 1 === ROUND_COUNT) room.stage = "finished";
        else {
          room.round += 1;
          startRound(room);
        }
      }
      if (action === "rematch") {
        need(room.stage === "finished", 409, "게임을 끝낸 후 다시 시작할 수 있습니다.");
        room.stage = "lobby";
        room.round = 0;
        room.quiz = null;
        for (const player of room.players) {
          player.score = 0;
          player.answer = null;
        }
      }
    }
    return sendJson(response, 200, roomState(room, self));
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
  const server = createArchiveServer();
  server.listen(port, host, () => {
    const urlHost = host === "127.0.0.1" ? "localhost" : host;
    console.log(`Archive Room · http://${urlHost}:${server.address().port}`);
  });
}
