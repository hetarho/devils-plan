import type { ClientMessage, RoomView, ServerMessage } from '@archive/contracts';
import type { KeyValueStore } from './identity.ts';
import type { SocketLike, Timers } from './socket.ts';

// Test doubles for the socket client: a fake server that hands out sockets, manual timers and
// in-memory storage. Only tests import this module.

export class MemoryStorage implements KeyValueStore {
  readonly items = new Map<string, string>();
  constructor(entries: Record<string, string> = {}) {
    for (const [key, value] of Object.entries(entries)) this.items.set(key, value);
  }
  getItem(key: string) {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.items.set(key, value);
  }
  removeItem(key: string) {
    this.items.delete(key);
  }
}

export class FakeSocket implements SocketLike {
  readyState = 0;
  readonly sent: ClientMessage[] = [];
  onopen: SocketLike['onopen'] = null;
  onmessage: SocketLike['onmessage'] = null;
  onclose: SocketLike['onclose'] = null;
  onerror: SocketLike['onerror'] = null;

  /** Answers `ping` with `pong`; false models a half-open connection that stays silent. */
  answersPing = true;

  send(data: string) {
    const message = JSON.parse(data) as ClientMessage;
    this.sent.push(message);
    if (message.type === 'ping' && this.answersPing && this.readyState === 1) {
      this.push({ type: 'pong' });
    }
  }
  close() {
    this.drop();
  }
  /** The server accepts the connection. */
  accept() {
    this.readyState = 1;
    this.onopen?.call(this as unknown as WebSocket, new Event('open'));
  }
  push(message: ServerMessage | string) {
    const data = typeof message === 'string' ? message : JSON.stringify(message);
    this.onmessage?.call(this as unknown as WebSocket, { data } as MessageEvent);
  }
  /** The connection drops (or never opened). */
  drop() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.call(this as unknown as WebSocket, new Event('close') as CloseEvent);
  }
}

export class FakeServer {
  readonly sockets: FakeSocket[] = [];
  readonly urls: string[] = [];
  readonly createSocket = (url: string) => {
    const socket = new FakeSocket();
    this.urls.push(url);
    this.sockets.push(socket);
    return socket;
  };
  get last(): FakeSocket {
    const socket = this.sockets.at(-1);
    if (!socket) throw new Error('no socket opened');
    return socket;
  }
}

export class ManualTimers implements Timers {
  private queue: { id: number; run: () => void; ms: number; at: number }[] = [];
  private nextId = 1;
  private now = 0;
  setTimeout(run: () => void, ms: number) {
    const id = this.nextId++;
    this.queue.push({ id, run, ms, at: this.now + ms });
    return id;
  }
  clearTimeout(id: unknown) {
    this.queue = this.queue.filter((timer) => timer.id !== id);
  }
  /** The delays waiting to run, in order. */
  pending(): number[] {
    return this.queue.map((timer) => timer.ms);
  }
  /** Moves the clock forward, running each timer that falls due in order, including ones they set. */
  advance(ms: number) {
    const target = this.now + ms;
    for (;;) {
      const next = this.queue.reduce<(typeof this.queue)[number] | null>(
        (best, timer) => (timer.at <= target && (!best || timer.at < best.at) ? timer : best),
        null,
      );
      if (!next) break;
      this.queue = this.queue.filter((timer) => timer !== next);
      this.now = Math.max(this.now, next.at);
      next.run();
    }
    this.now = target;
  }
  /** Runs the waiting timers. */
  flush() {
    const due = this.queue;
    this.queue = [];
    for (const timer of due) timer.run();
  }
}

export const ROOM = '123456';
export const TOKEN = 'a'.repeat(48);
export const DEVICE = 'device-0123456789abcdef';
export const TAB = 'tab-0123456789abcdef';

/** A lobby view of `room` with `players` named in order, valid under `roomViewSchema`. */
export function lobbyView(room: string, players: string[], selfIndex = 0): RoomView {
  return {
    code: room,
    openLobby: true,
    mode: 'casual',
    stage: 'lobby',
    settings: {
      title: '방',
      games: [],
      difficulty: 'normal',
      rounds: 0,
      capacity: 16,
      startingPieces: 1,
    },
    hostId: 'p1',
    selfId: `p${String(selfIndex + 1)}`,
    playing: false,
    players: players.map((name, index) => ({
      id: `p${String(index + 1)}`,
      name,
      slot: index + 1,
      bot: false,
      playing: false,
      score: 0,
      gameScores: [],
      totalScore: 0,
      submitted: false,
      pieces: 1,
      pieceReserved: false,
      pieceBonus: 0,
      piecesEarned: 0,
    })),
    serverTime: 0,
    round: 0,
    gameIndex: 0,
    pieceTarget: null,
    submitted: false,
    choice: null,
    feedback: null,
  };
}
