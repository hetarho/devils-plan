import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { serve } from '@hono/node-server';
import { loadEngines, systemClock } from './match/index.ts';
import { composeServer } from './modes/index.ts';
import { cryptoIds, memoryStore } from './rooms/index.ts';
import { attachWebSocket } from './ws/index.ts';

// The process boundary: the real clock, random IDs and the environment are read here only.

const SHUTDOWN_GRACE_MS = 5000;
const host = process.env.HOST ?? '127.0.0.1';
const port = Number(process.env.PORT ?? 8787);
const version = process.env.BUILD_VERSION ?? 'dev';

const clock = systemClock();
const engines = await loadEngines();
const { app, hub } = composeServer({
  clock,
  store: memoryStore(),
  ids: cryptoIds,
  version,
  engines,
  random: () => crypto.getRandomValues(new Uint32Array(1))[0] ?? 0,
  matchId: randomUUID,
});

const server = serve({ fetch: app.fetch, hostname: host, port }, (info) => {
  console.log(`두뇌게임 API · http://${host}:${String(info.port)} · ${version}`);
});
const sockets = attachWebSocket(server as Server, hub, { clock });

// Rooms live in this process, so stray failures are logged instead of ending it, and a stop signal
// closes the listener first.
process.on('unhandledRejection', (reason) => {
  console.error('unhandledRejection', reason);
});
process.once('SIGTERM', () => {
  setTimeout(() => process.exit(1), SHUTDOWN_GRACE_MS).unref();
  sockets.close();
  server.close(() => process.exit(0));
});
