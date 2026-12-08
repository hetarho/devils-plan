import { describe, expect, it } from 'vitest';
import { OPENROUTER_DECISIONS_URL, openRouterDecisions } from './openrouter.ts';

const KEY = 'sk-or-secret-key-123';
const options = [
  { id: 'a', text: 'move A' },
  { id: 'b', text: 'move B' },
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

describe('openRouterDecisions', () => {
  it('posts the key, model, context and options once and maps the ranking', async () => {
    const { fetch, calls } = fakeFetch(() =>
      json({
        decisions: [
          { id: 'b', probability: 0.7 },
          { id: 'a', probability: 0.3 },
        ],
      }),
    );
    const result = await openRouterDecisions({ apiKey: KEY, fetch }).decide(request());
    expect(result).toEqual({
      ok: true,
      ranking: [
        { id: 'b', probability: 0.7 },
        { id: 'a', probability: 0.3 },
      ],
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(OPENROUTER_DECISIONS_URL);
    expect(calls[0]?.init.method).toBe('POST');
    const headers = calls[0]?.init.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Bearer ${KEY}`);
    expect(headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(calls[0]?.init.body as string)).toEqual({
      model: 'typesafe/jev-1.14',
      input: 'board',
      options: [
        { id: 'a', description: 'move A' },
        { id: 'b', description: 'move B' },
      ],
    });
  });

  it('finds the first ranking array under another key or one level down', async () => {
    const { fetch } = fakeFetch(() =>
      json({ result: { probabilities: [{ id: 'a', probability: 1 }] } }),
    );
    expect(await openRouterDecisions({ apiKey: KEY, fetch }).decide(request())).toEqual({
      ok: true,
      ranking: [{ id: 'a', probability: 1 }],
    });
  });

  it.each([
    ['a non-2xx status', () => json({ decisions: [{ id: 'a', probability: 1 }] }, 500)],
    ['a body that is not JSON', () => new Response('nope')],
    ['a body without a ranking', () => json({ decisions: [{ id: 'a' }] })],
    ['an empty ranking', () => json({ decisions: [] })],
  ])('fails on %s without leaking the key', async (_name, answer) => {
    const { fetch } = fakeFetch(answer);
    const result = await openRouterDecisions({ apiKey: KEY, fetch }).decide(request());
    expect(result).toEqual({ ok: false, reason: 'failed' });
    expect(JSON.stringify(result)).not.toContain(KEY);
  });

  it('fails on a network error and on an abort', async () => {
    const boom = (() =>
      Promise.reject(new Error(`down ${KEY}`))) as unknown as typeof globalThis.fetch;
    expect(await openRouterDecisions({ apiKey: KEY, fetch: boom }).decide(request())).toEqual({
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
    const pending = openRouterDecisions({ apiKey: KEY, fetch: waiting }).decide(
      request(controller.signal),
    );
    controller.abort();
    const result = await pending;
    expect(result).toEqual({ ok: false, reason: 'failed' });
    expect(JSON.stringify(result)).not.toContain(KEY);
  });
});
