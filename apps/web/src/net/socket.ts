import { serverMessageSchema } from '@archive/contracts';
import type { ClientMessage, ServerMessage } from '@archive/contracts';
import { NET_CONFIG } from './config.ts';
import type { NetConfig } from './config.ts';

// The one WebSocket of an open app (ARCH-8). It sends `hello` on every open, hands each valid server
// message on, and after a drop reconnects with a doubling delay until it is closed on purpose.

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
  config?: Pick<NetConfig, 'reconnectBaseMs' | 'reconnectMaxMs'>;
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

  function open(): void {
    retry = null;
    onStatus('connecting', attempt);
    const current = createSocket(url);
    socket = current;
    current.onopen = () => {
      current.send(JSON.stringify(hello()));
    };
    current.onmessage = ({ data }) => {
      if (typeof data !== 'string') return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(data);
      } catch {
        return;
      }
      const result = serverMessageSchema.safeParse(parsed);
      if (!result.success) return;
      if (result.data.type === 'welcome') {
        attempt = 0;
        onStatus('open', 0);
      }
      onMessage(result.data);
    };
    current.onerror = () => {
      // A failed socket also closes; the close schedules the retry.
    };
    current.onclose = () => {
      if (socket !== current) return;
      socket = null;
      if (stopped) return;
      onStatus('offline', attempt);
      const delay = reconnectDelay(attempt, random(), config);
      attempt += 1;
      retry = timers.setTimeout(open, delay);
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
    stop(): void {
      stopped = true;
      if (retry !== null) timers.clearTimeout(retry);
      retry = null;
      const current = socket;
      socket = null;
      current?.close();
    },
  };
}
