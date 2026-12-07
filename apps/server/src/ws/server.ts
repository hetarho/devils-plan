import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { type RawData, type WebSocket, WebSocketServer } from 'ws';
import type { Clock } from '../rooms/index.ts';
import { WS_CONFIG, type WsConfig } from './config.ts';
import type { Hub } from './hub.ts';

// The socket transport: upgrades requests for /ws on the Node server, hands text frames to the
// hub, and drops sockets that stop answering pings so their seats can be resumed (PLAY-13).

/** A frame's text: `ws` hands a frame over as one buffer, an ArrayBuffer or fragments. */
export function rawText(data: RawData): string {
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8');
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString('utf8');
  return data.toString('utf8');
}

export interface AttachOptions {
  clock: Clock;
  config?: WsConfig;
}

export function attachWebSocket(
  server: Server,
  hub: Hub,
  { clock, config = WS_CONFIG }: AttachOptions,
) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: config.maxPayload });
  const lastSeen = new Map<WebSocket, number>();

  function onUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer): void {
    const path = new URL(request.url ?? '/', 'http://localhost').pathname;
    if (path !== config.path) {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  }

  wss.on('connection', (ws) => {
    lastSeen.set(ws, clock.now());
    const connection = hub.connect({
      send: (message) => {
        if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
      },
    });
    ws.on('pong', () => lastSeen.set(ws, clock.now()));
    ws.on('message', (data, isBinary) => {
      lastSeen.set(ws, clock.now());
      connection.receive(isBinary ? '' : rawText(data));
    });
    ws.on('error', () => {
      ws.terminate();
    });
    ws.on('close', () => {
      lastSeen.delete(ws);
      connection.close();
    });
  });

  const heartbeat = setInterval(() => {
    const now = clock.now();
    for (const [ws, seen] of lastSeen) {
      if (now - seen >= config.deadMs) ws.terminate();
      else ws.ping();
    }
  }, config.pingMs);
  heartbeat.unref();

  server.on('upgrade', onUpgrade);

  return {
    /** Stops the heartbeat and closes every socket. */
    close(): void {
      clearInterval(heartbeat);
      server.off('upgrade', onUpgrade);
      for (const ws of wss.clients) ws.terminate();
      wss.close();
    },
  };
}
