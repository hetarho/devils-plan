// Checks a running devils-plan site (ARCH-12, ARCH-13): the page is served, /api/health is ok,
// /ws answers hello with welcome, and the median time of a few API calls from this host.
//   node scripts/check-site.mjs https://devils-plan.haeram.me
// Exit code 1 when any check fails. Needs Node 22+ (global fetch and WebSocket).
import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const API_SAMPLES = 7;
const TIMEOUT_MS = 10_000;

export const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

const timed = async (fn) => {
  const start = performance.now();
  const value = await fn();
  return { value, ms: performance.now() - start };
};

const get = (url) => fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'manual' });

export const checkPage = async (origin) => {
  const res = await get(`${origin}/`);
  const type = res.headers.get('content-type') ?? '';
  if (res.status !== 200) throw new Error(`GET / answered ${res.status}`);
  if (!type.includes('text/html')) throw new Error(`GET / is ${type || 'not HTML'}`);
  const body = await res.text();
  if (!/<div id="root"|<script/i.test(body)) throw new Error('GET / has no app shell');
  return `served (${body.length} bytes)`;
};

export const checkHealth = async (origin) => {
  const res = await get(`${origin}/api/health`);
  if (res.status !== 200) throw new Error(`GET /api/health answered ${res.status}`);
  const body = await res.json();
  if (body?.ok !== true) throw new Error(`health is not ok: ${JSON.stringify(body)}`);
  return `ok, version ${body.version}`;
};

export const checkApiTime = async (origin) => {
  const times = [];
  for (let i = 0; i < API_SAMPLES; i += 1) {
    const { ms } = await timed(async () => {
      const res = await get(`${origin}/api/health`);
      await res.arrayBuffer();
      if (!res.ok) throw new Error(`GET /api/health answered ${res.status}`);
    });
    times.push(ms);
  }
  return `median ${median(times).toFixed(0)} ms of ${API_SAMPLES} (min ${Math.min(...times).toFixed(0)}, max ${Math.max(...times).toFixed(0)})`;
};

export const checkSocket = (origin) =>
  new Promise((resolve, reject) => {
    const url = new URL('/ws', origin);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    const socket = new WebSocket(url);
    const timer = setTimeout(() => {
      socket.close();
      reject(new Error('no welcome within the timeout'));
    }, TIMEOUT_MS);
    const fail = (error) => {
      clearTimeout(timer);
      reject(error);
    };
    socket.addEventListener('open', () => {
      const deviceId = randomBytes(16).toString('base64url');
      socket.send(JSON.stringify({ type: 'hello', deviceId, version: 'check-site' }));
    });
    socket.addEventListener('message', (event) => {
      let message;
      try {
        message = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (message.type !== 'welcome') return;
      clearTimeout(timer);
      socket.close();
      resolve(`welcome, server version ${message.version}`);
    });
    socket.addEventListener('error', () => fail(new Error('the WebSocket failed to open')));
    socket.addEventListener('close', () => fail(new Error('the WebSocket closed before welcome')));
  });

export const run = async (origin, log = console.log) => {
  const checks = [
    ['page', checkPage],
    ['health', checkHealth],
    ['websocket', checkSocket],
    ['api time', checkApiTime],
  ];
  let failed = 0;
  for (const [name, check] of checks) {
    try {
      log(`ok    ${name}: ${await check(origin)}`);
    } catch (error) {
      failed += 1;
      log(`FAIL  ${name}: ${error instanceof Error ? error.message : error}`);
    }
  }
  return failed === 0;
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const arg = process.argv[2];
  if (!arg) {
    console.error(
      'usage: node scripts/check-site.mjs <origin>, e.g. https://devils-plan.haeram.me',
    );
    process.exit(2);
  }
  const origin = arg.replace(/\/+$/, '');
  process.exit((await run(origin)) ? 0 : 1);
}
