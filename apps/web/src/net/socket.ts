import { serverMessageSchema } from '@archive/contracts';
import type { ClientMessage, ServerMessage } from '@archive/contracts';
import { NET_CONFIG } from './config.ts';
import type { NetConfig } from './config.ts';

// The one WebSocket of an open app (ARCH-8). It sends `hello` on every open, hands each valid server
// message on, and after a drop reconnects with a doubling delay until it is closed on purpose.
// Browsers cannot see a half-open connection, so it also pings and drops a socket that stays
// silent (PLAY-15); an abandoned socket never reaches `onMessage` again.

/** The part of the browser WebSocket the client uses; tests pass a fake server's socket. */
export type SocketLike = Pick<
  WebSocket,
  'readyState' | 'send' | 'close' | 'onopen' | 'onmessage' | 'onclose' | 'onerror'
>;

const OPEN = 1;

export interface Timers {
  setTimeout(run: () => void, ms: number): unknown;
  clearTimeout(id: unknown): void;
}

export type ConnectionStatus = 'connecting' | 'open' | 'offline';

export interface ConnectionDeps {
  url: string;
  createSocket: (url: string) => SocketLike;
  /** The `hello` for this open, read fresh so a reconnect resumes the current seat. */
  hello: () => ClientMessage;
  onMessage: (message: ServerMessage) => void;
  onStatus: (status: ConnectionStatus, attempt: number) => void;
  timers?: Timers;
  /** 0–1; spreads reconnects after a deploy. Injected so tests see exact delays. */
  random?: () => number;
  config?: Pick<
    NetConfig,
    'reconnectBaseMs' | 'reconnectMaxMs' | 'livenessPingMs' | 'livenessReplyMs' | 'connectTimeoutMs'
  >;
}

/** The delay before reconnect attempt `attempt` (0-based): doubling from the base up to the cap, half of it jittered. */
export function reconnectDelay(
  attempt: number,
  random: number,
  { reconnectBaseMs, reconnectMaxMs }: Pick<NetConfig, 'reconnectBaseMs' | 'reconnectMaxMs'>,
): number {
  const full = Math.min(reconnectMaxMs, reconnectBaseMs * 2 ** attempt);
  return Math.round(full / 2 + (full / 2) * random);
}

export type Connection = ReturnType<typeof createConnection>;

export function createConnection({
  url,
  createSocket,
  hello,
  onMessage,
  onStatus,
  timers = globalThis,
  random = Math.random,
  config = NET_CONFIG,
}: ConnectionDeps) {
  let socket: SocketLike | null = null;
  let retry: unknown = null;
  let attempt = 0;
  let stopped = true;
  /** Whether the current socket has delivered `welcome`. */
  let welcomed = false;
  let connectTimer: unknown = null;
  let pingTimer: unknown = null;
  let replyTimer: unknown = null;

  function clearTimer(id: unknown): null {
    if (id !== null) timers.clearTimeout(id);
    return null;
  }

  function clearLiveness(): void {
    connectTimer = clearTimer(connectTimer);
    pingTimer = clearTimer(pingTimer);
    replyTimer = clearTimer(replyTimer);
  }

  /** The gap after a reply before the next `ping`. */
  function armPing(current: SocketLike): void {
    pingTimer = clearTimer(pingTimer);
    pingTimer = timers.setTimeout(() => {
      pingTimer = null;
      probe(current);
    }, config.livenessPingMs);
  }

  /** Sends `ping` and waits `livenessReplyMs` for any server message; silence drops the socket. */
  function probe(current: SocketLike): void {
    if (socket !== current || current.readyState !== OPEN) return;
    pingTimer = clearTimer(pingTimer);
    current.send(JSON.stringify({ type: 'ping' } satisfies ClientMessage));
    if (replyTimer !== null) return;
    replyTimer = timers.setTimeout(() => {
      replyTimer = null;
      drop(current);
    }, config.livenessReplyMs);
  }

  /** Abandons `current` without waiting for the browser's close, whose handshake can take minutes. */
  function drop(current: SocketLike): void {
    if (socket !== current) return;
    current.onopen = current.onmessage = current.onclose = current.onerror = null;
    try {
      current.close();
    } catch {
      // Already closed.
    }
    lost(current);
  }

  /** The socket is gone: report it and schedule the next attempt. */
  function lost(current: SocketLike): void {
    if (socket !== current) return;
    socket = null;
    clearLiveness();
    if (stopped) return;
    onStatus('offline', attempt);
    const delay = reconnectDelay(attempt, random(), config);
    attempt += 1;
    retry = timers.setTimeout(open, delay);
  }

  function open(): void {
    retry = null;
    welcomed = false;
    clearLiveness();
    onStatus('connecting', attempt);
    const current = createSocket(url);
    socket = current;
    connectTimer = timers.setTimeout(() => {
      connectTimer = null;
      drop(current);
    }, config.connectTimeoutMs);
    current.onopen = () => {
      if (socket !== current) return;
      current.send(JSON.stringify(hello()));
    };
    current.onmessage = ({ data }) => {
      if (socket !== current) return;
      if (typeof data !== 'string') return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(data);
      } catch {
        return;
      }
      const result = serverMessageSchema.safeParse(parsed);
      if (!result.success) return;
      // Any server message proves the connection lives: close the reply window, wait for the next ping.
      replyTimer = clearTimer(replyTimer);
      if (result.data.type === 'welcome') {
        welcomed = true;
        connectTimer = clearTimer(connectTimer);
        attempt = 0;
        onStatus('open', 0);
      }
      if (welcomed) armPing(current);
      if (result.data.type === 'pong') return;
      onMessage(result.data);
    };
    current.onerror = () => {
      // A failed socket also closes; the close schedules the retry.
    };
    current.onclose = () => {
      lost(current);
    };
  }

  return {
    start(): void {
      if (!stopped) return;
      stopped = false;
      open();
    },
    /** Sends when the socket is open; a message during a drop is not queued and returns false. */
    send(message: ClientMessage): boolean {
      if (socket?.readyState !== OPEN) return false;
      socket.send(JSON.stringify(message));
      return true;
    },
    /**
     * The tab was shown again or the network came back: probe an open socket now, or reconnect now
     * instead of waiting out the backoff. A connecting socket is left to its connect timeout.
     */
    check(): void {
      if (stopped) return;
      if (socket) {
        if (welcomed) probe(socket);
      } else if (retry !== null) {
        retry = clearTimer(retry);
        open();
      }
    },
    stop(): void {
      stopped = true;
      retry = clearTimer(retry);
      clearLiveness();
      const current = socket;
      socket = null;
      current?.close();
    },
  };
}
