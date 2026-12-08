import { describe, expect, it } from 'vitest';
import { OPENROUTER_DECISIONS_URL, openRouterDecisions } from './openrouter.ts';

const KEY = 'sk-or-secret-key-123';
const options = [
  { id: 'move:3>10|wall:10:17', text: 'move A' },
  { id: 'move:3>11|wall:11:18', text: 'move B' },
];
const request = (signal = new AbortController().signal) => ({
  model: 'typesafe/jev-1.14',
  context: 'board',
  options,
  signal,
});

interface Call {
  url: string;
  init: RequestInit;
}
function fakeFetch(answer: () => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fetch = ((url: string, init: RequestInit) => {
    calls.push({ url, init });
    return Promise.resolve(answer());
  }) as unknown as typeof globalThis.fetch;
  return { fetch, calls };
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** A 200 body in the documented shape (OpenRouter decisions, alpha). */
const answered = (probabilities: Record<string, number>, type = 'choice') =>
  json({
    id: 'gen-dec-1',
    model: 'typesafe/jev-1.14-20261201',
    provider: 'TypeSafe',
    answers: { move: { type, choice: 'o2', confidence: 0.6, probabilities } },
    usage: { input_tokens: 900, output_tokens: 0 },
  });

describe('openRouterDecisions', () => {
  it('posts the documented body once and maps the probabilities back to the option ids', async () => {
    const { fetch, calls } = fakeFetch(() => answered({ o1: 0.3, o2: 0.7 }));
    const lines: string[] = [];
    const result = await openRouterDecisions({
      apiKey: KEY,
      fetch,
      log: (line) => lines.push(line),
    }).decide(request());
    expect(result).toEqual({
      ok: true,
      ranking: [
        { id: 'move:3>11|wall:11:18', probability: 0.7 },
        { id: 'move:3>10|wall:10:17', probability: 0.3 },
      ],
    });
    expect(lines).toEqual([]);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(OPENROUTER_DECISIONS_URL);
    expect(calls[0]?.init.method).toBe('POST');
    const headers = calls[0]?.init.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Bearer ${KEY}`);
    expect(headers['Content-Type']).toBe('application/json');
    const body = JSON.parse(calls[0]?.init.body as string) as Record<string, unknown>;
    expect(body).toMatchObject({
      model: 'typesafe/jev-1.14',
      state: 'board',
      questions: {
        move: { type: 'choice', criteria: { o1: 'move A', o2: 'move B' } },
      },
    });
    expect(typeof (body.questions as { move: { instructions: unknown } }).move.instructions).toBe(
      'string',
    );
  });

  it.each([
    [
      'a non-2xx status',
      () => json({ error: { code: 400, message: 'Invalid request parameters' } }, 400),
      'HTTP 400 Invalid request parameters',
    ],
    ['a body that is not JSON', () => new Response('nope'), 'unreadable answer (none)'],
    ['a refusal', () => answered({}, 'refusal'), 'unreadable answer (refusal)'],
    ['probabilities for no listed option', () => answered({ o9: 1 }), 'unreadable answer (choice)'],
  ])('fails on %s, logs a short reason and never the key', async (_name, answer, reason) => {
    const { fetch } = fakeFetch(answer);
    const lines: string[] = [];
    const result = await openRouterDecisions({
      apiKey: KEY,
      fetch,
      log: (line) => lines.push(line),
    }).decide(request());
    expect(result).toEqual({ ok: false, reason: 'failed' });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('typesafe/jev-1.14');
    expect(lines[0]).toContain(reason);
    expect(JSON.stringify([result, lines])).not.toContain(KEY);
  });

  it('masks the key if an error message ever echoes it', async () => {
    const { fetch } = fakeFetch(() =>
      json({ error: { code: 401, message: `bad key ${KEY}` } }, 401),
    );
    const lines: string[] = [];
    await openRouterDecisions({ apiKey: KEY, fetch, log: (line) => lines.push(line) }).decide(
      request(),
    );
    expect(lines[0]).toContain('HTTP 401 bad key ***');
    expect(lines.join('')).not.toContain(KEY);
  });

  it('fails on a network error and on an abort, logging only the error name', async () => {
    const lines: string[] = [];
    const log = (line: string) => lines.push(line);
    const boom = (() =>
      Promise.reject(new Error(`down ${KEY}`))) as unknown as typeof globalThis.fetch;
    expect(await openRouterDecisions({ apiKey: KEY, fetch: boom, log }).decide(request())).toEqual({
      ok: false,
      reason: 'failed',
    });
    const controller = new AbortController();
    const waiting = ((_url: string, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => {
          reject(new DOMException(`aborted ${KEY}`, 'AbortError'));
        });
      })) as unknown as typeof globalThis.fetch;
    const pending = openRouterDecisions({ apiKey: KEY, fetch: waiting, log }).decide(
      request(controller.signal),
    );
    controller.abort();
    const result = await pending;
    expect(result).toEqual({ ok: false, reason: 'failed' });
    expect(lines).toEqual([
      'AI decision failed · typesafe/jev-1.14 · Error',
      'AI decision failed · typesafe/jev-1.14 · AbortError',
    ]);
    expect(JSON.stringify([result, lines])).not.toContain(KEY);
  });
});
