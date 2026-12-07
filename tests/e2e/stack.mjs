// The e2e stack (ARCH-11): PGlite behind a PostgreSQL socket on a temporary data directory, the
// built server (apps/server/dist) on it, and one origin that serves the built web (apps/web/dist)
// and passes /api and /ws to the server, as the edge Caddy does in production (ARCH-12).
// `POST /__e2e/restart?version=<v>` stops the server, starts it again on the same database with
// that build version and answers once it is healthy, so a spec can stand in for a deploy (PLAY-14).

import { spawn } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { mkdtemp, stat } from 'node:fs/promises';
import http from 'node:http';
import { createRequire } from 'node:module';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const webDist = path.join(root, 'apps/web/dist');
const serverDist = path.join(root, 'apps/server/dist');
const port = Number(process.env.E2E_PORT ?? 4310);
const apiPort = port + 1;
const pgPort = port + 2;
const initialVersion = process.env.E2E_VERSION ?? 'e2e';

// PGlite is a devDependency of apps/server, so it resolves from there.
const fromServer = createRequire(path.join(root, 'apps/server/package.json'));
const load = (name) => import(pathToFileURL(fromServer.resolve(name)).href);
const { PGlite } = await load('@electric-sql/pglite');
const { PGLiteSocketServer } = await load('@electric-sql/pglite-socket');
const { default: postgres } = await load('postgres');

const dataDir = await mkdtemp(path.join(tmpdir(), 'devils-plan-e2e-'));
const db = await PGlite.create(dataDir);
const pg = new PGLiteSocketServer({ db, port: pgPort, host: '127.0.0.1', maxConnections: 16 });
await pg.start();
const databaseUrl = `postgres://postgres:postgres@127.0.0.1:${String(pgPort)}/postgres`;
const fixtureSql = postgres(databaseUrl, { max: 1, prepare: false });

const run = (args, env) =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      env: { ...process.env, ...env },
      stdio: 'inherit',
    });
    child.once('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(`${args[0]}: ${code}`)),
    );
  });

await run([path.join(serverDist, 'migrate.js')], { DATABASE_URL: databaseUrl });

let api = null;

async function healthy() {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${String(apiPort)}/api/health`);
      if (response.ok) return;
    } catch {
      // not listening yet
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('the e2e server did not become healthy');
}

async function startApi(version) {
  api = spawn(process.execPath, [path.join(serverDist, 'main.js')], {
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: String(apiPort),
      BUILD_VERSION: version,
      DATABASE_URL: databaseUrl,
    },
    stdio: 'inherit',
  });
  await healthy();
}

async function stopApi() {
  const child = api;
  if (!child || child.exitCode !== null) return;
  const exited = new Promise((resolve) => child.once('exit', resolve));
  child.kill('SIGTERM');
  await exited;
}

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
};

async function serveStatic(request, response) {
  const pathname = decodeURIComponent(new URL(request.url, 'http://x').pathname);
  let file = path.join(webDist, path.normalize(pathname));
  if (!file.startsWith(webDist)) file = path.join(webDist, 'index.html');
  let info = await stat(file).catch(() => null);
  if (!info?.isFile()) {
    file = path.join(webDist, 'index.html');
    info = await stat(file);
  }
  response.writeHead(200, {
    'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream',
    'cache-control': 'no-store',
  });
  createReadStream(file).pipe(response);
}

function proxy(request, response) {
  const upstream = http.request(
    {
      host: '127.0.0.1',
      port: apiPort,
      path: request.url,
      method: request.method,
      headers: request.headers,
    },
    (reply) => {
      response.writeHead(reply.statusCode ?? 502, reply.headers);
      reply.pipe(response);
    },
  );
  upstream.on('error', () => {
    response.writeHead(502).end();
  });
  request.pipe(upstream);
}

const front = http.createServer((request, response) => {
  const url = new URL(request.url, 'http://x');
  if (url.pathname === '/__e2e/either-or-answer' && request.method === 'GET') {
    const code = url.searchParams.get('code');
    const stage = url.searchParams.get('stage');
    const round = Number(url.searchParams.get('round'));
    if (!code || !/^\d{6}$/.test(code) || (stage !== 'cubes' && stage !== 'rectangles')) {
      response.writeHead(400).end();
      return;
    }
    // The test runner reads the current puzzle from the temporary PGlite database.
    void (async () => {
      const [room] = await fixtureSql`select state from rooms where code = ${code}`;
      const match = room?.state?.match;
      const state = match?.gameId === 'branch-choice' ? match.state : undefined;
      const answer =
        stage === 'cubes' && state?.phase === 'cubes'
          ? state.cubes?.answer
          : stage === 'rectangles' &&
              state?.phase === 'rectangles' &&
              state.child?.state?.round === round
            ? state.child.state.answer
            : undefined;
      if (!Number.isInteger(answer)) {
        response.writeHead(404).end();
        return;
      }
      response.writeHead(200, {
        'content-type': 'application/json',
        'cache-control': 'no-store',
      });
      response.end(JSON.stringify({ answer }));
    })().catch((error) => {
      response.writeHead(500).end(String(error));
    });
    return;
  }
  if (url.pathname === '/__e2e/restart' && request.method === 'POST') {
    void (async () => {
      await stopApi();
      await startApi(url.searchParams.get('version') ?? initialVersion);
      response.writeHead(204).end();
    })().catch((error) => {
      response.writeHead(500).end(String(error));
    });
    return;
  }
  if (url.pathname.startsWith('/api/')) {
    proxy(request, response);
    return;
  }
  serveStatic(request, response).catch(() => {
    response.writeHead(404).end();
  });
});

// The socket upgrade is piped byte for byte to the server.
front.on('upgrade', (request, socket, head) => {
  const upstream = net.connect(apiPort, '127.0.0.1', () => {
    const lines = [`${request.method} ${request.url} HTTP/1.1`];
    for (let i = 0; i < request.rawHeaders.length; i += 2) {
      lines.push(`${request.rawHeaders[i]}: ${request.rawHeaders[i + 1]}`);
    }
    upstream.write(`${lines.join('\r\n')}\r\n\r\n`);
    if (head.length > 0) upstream.write(head);
    upstream.pipe(socket);
    socket.pipe(upstream);
  });
  const end = () => {
    upstream.destroy();
    socket.destroy();
  };
  upstream.on('error', end);
  socket.on('error', end);
});

await startApi(initialVersion);
front.listen(port, '127.0.0.1', () => {
  console.log(`e2e stack · http://127.0.0.1:${String(port)} · data ${dataDir}`);
});

const shutdown = () => {
  front.close();
  void stopApi()
    .then(() => fixtureSql.end())
    .then(() => pg.stop())
    .then(() => db.close())
    .finally(() => process.exit(0));
};
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
