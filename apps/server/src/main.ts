import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { fileURLToPath } from 'node:url';
import { CURRENT_WORD_EDITION, setWordData } from '@archive/engine';
import { serve } from '@hono/node-server';
import { DEFAULT_ADMIN_PASSWORD_HASH } from './admin.ts';
import { connectDatabase, pgStore } from './db/index.ts';
import { missingKeyClient } from './match/decisions.ts';
import { loadEngines, openWordEditions, systemClock } from './match/index.ts';
import { openRouterDecisions } from './match/openrouter.ts';
import { composeServer } from './modes/index.ts';
import { cryptoIds, memoryStore } from './rooms/index.ts';
import { attachWebSocket } from './ws/index.ts';

// The process boundary: the real clock, random IDs, the database and the environment are read here
// only. With DATABASE_URL the rooms persist in PostgreSQL and come back at boot (ARCH-9); without it
// they live in memory, as in dev.

const SHUTDOWN_GRACE_MS = 5000;
const host = process.env.HOST ?? '127.0.0.1';
const port = Number(process.env.PORT ?? 8787);
const version = process.env.BUILD_VERSION ?? 'dev';
const databaseUrl = process.env.DATABASE_URL;
// Secrets come only from the environment; an empty value means unset and none is ever printed (ARCH-14).
const envValue = (name: string) => {
  const value = process.env[name];
  return value === undefined || value === '' ? undefined : value;
};
const adminPasswordHash = envValue('ADMIN_PASSWORD_HASH') ?? DEFAULT_ADMIN_PASSWORD_HASH;
const adminTokenSecret = envValue('ADMIN_TOKEN_SECRET');
// AI seats call OpenRouter only when the key is set; without it the server runs and each AI turn plays the built-in move (ADMIN-4).
const openRouterKey = envValue('OPENROUTER_API_KEY');
const decisions = openRouterKey ? openRouterDecisions({ apiKey: openRouterKey }) : missingKeyClient;
// The build stages the Hidden Word data beside dist/main.js; dev runs from src/ and points WORD_DATA_DIR at it.
const wordDataDir =
  process.env.WORD_DATA_DIR ?? fileURLToPath(new URL('./word-data/', import.meta.url));

// Hidden Word's data is registered before any room is served or restored (ARCH-9).
// Every edition is registered under its own id and each match keeps the one it was dealt with, so old and new games
// run side by side and a restored game finds its own scores.
const wordData = openWordEditions(wordDataDir);
for (const [edition, data] of wordData.editions) setWordData(data, edition);
// New games deal from the current edition and skip the room's last five deals (GAMES-16, GAMES-22). The server does
// not start without that edition: a missing one is never replaced by the original table.
if (!wordData.editions.has(CURRENT_WORD_EDITION)) {
  throw new Error(`Hidden Word score edition ${CURRENT_WORD_EDITION} is not in ${wordDataDir}`);
}

const clock = systemClock();
const engines = await loadEngines();
const database = databaseUrl ? connectDatabase(databaseUrl) : undefined;
const persisted = database && (await pgStore(database.db, { clock }));
const store = persisted ?? memoryStore();
const { app, hub } = composeServer({
  clock,
  store,
  ids: cryptoIds,
  version,
  engines,
  random: () => crypto.getRandomValues(new Uint32Array(1))[0] ?? 0,
  matchId: randomUUID,
  admin: { passwordHash: adminPasswordHash, tokenSecret: adminTokenSecret },
  decisions,
  excludeWordDeals: true,
  wordEdition: CURRENT_WORD_EDITION,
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
  server.close(() => {
    // The last changes reach the database before the process ends.
    void (async () => {
      await persisted?.flush();
      await database?.close();
      wordData.close();
      process.exit(0);
    })();
  });
});
