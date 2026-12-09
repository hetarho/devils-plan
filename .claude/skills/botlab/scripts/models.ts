// Model access for decision-AI and LLM players: OpenRouter's decision API (a model ranks listed options by
// probability in one pass) and chat completions (a model replies with the key of one option). Every call's cost goes
// to a ledger outside the repository, and no call goes out once the ledger reaches the cap.
//
// Key: env OPENROUTER_API_KEY, else the file BOTLAB_KEY_FILE (default ~/.config/botlab/openrouter.key).
// Cap: env BOTLAB_SPEND_CAP in dollars (default 0.95). Ledger: BOTLAB_LEDGER (default ~/.config/botlab/ledger.jsonl).
// Requests carry the game state and the options only: no site name, no user or project details.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

const DECISIONS_URL = 'https://openrouter.ai/api/alpha/decisions';
const CHAT_URL = 'https://openrouter.ai/api/v1/chat/completions';
const home = join(homedir(), '.config', 'botlab');
const ledgerFile = process.env.BOTLAB_LEDGER ?? join(home, 'ledger.jsonl');
const cap = Number(process.env.BOTLAB_SPEND_CAP ?? '0.95');

let cachedKey: string | null = null;
function apiKey(): string {
  if (cachedKey) return cachedKey;
  const file = process.env.BOTLAB_KEY_FILE ?? join(home, 'openrouter.key');
  const key = process.env.OPENROUTER_API_KEY ?? (existsSync(file) ? readFileSync(file, 'utf8').trim() : '');
  if (!key) throw new Error('no OpenRouter key: set OPENROUTER_API_KEY or write the key file');
  cachedKey = key;
  return key;
}

/** Dollars spent so far according to the ledger. */
export function spent(): number {
  if (!existsSync(ledgerFile)) return 0;
  let total = 0;
  for (const line of readFileSync(ledgerFile, 'utf8').split('\n')) {
    if (!line) continue;
    try {
      total += (JSON.parse(line) as { cost?: number }).cost ?? 0;
    } catch {
      // a half-written line from another process: skip it
    }
  }
  return total;
}

let lastCheck = 0;
let lastTotal = 0;
/** Set once the provider rejects the key (expired, revoked, out of credit): no further call is sent. */
let rejected = '';
function guard(): void {
  if (rejected) throw new Error(`the provider rejected the key: ${rejected}`);
  // re-read the ledger at most every 2 s; several worker processes share it
  if (Date.now() - lastCheck > 2000) {
    lastTotal = spent();
    lastCheck = Date.now();
  }
  if (lastTotal >= cap) throw new Error(`spend cap reached: $${lastTotal.toFixed(4)} of $${cap.toFixed(2)}`);
}
function record(model: string, kind: string, cost: number, ms: number, tag: string): void {
  mkdirSync(dirname(ledgerFile), { recursive: true });
  appendFileSync(ledgerFile, `${JSON.stringify({ at: new Date().toISOString(), model, kind, cost, ms: Math.round(ms), tag })}\n`);
  lastTotal += cost;
}

export interface Choice {
  /** The chosen option key, or null when the model failed, refused or answered outside the listed keys. */
  choice: string | null;
  /** Probability per option key where the API gives one. */
  probabilities: Record<string, number>;
  cost: number;
  ms: number;
  /** Why there is no choice. */
  error?: string;
}

async function post(url: string, body: unknown, timeoutMs: number): Promise<{ status: number; json: unknown }> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const json = (await response.json().catch(() => undefined)) as { error?: { message?: string } } | undefined;
  if (response.status === 401 || response.status === 402 || response.status === 403) {
    rejected = `HTTP ${String(response.status)} ${json?.error?.message ?? ''}`.trim();
  }
  return { status: response.status, json };
}

/**
 * Asks the provider whether the key works and what is left on it. Call it before a run of many requests: a run
 * against an expired key would otherwise record every position as "the model gave no answer".
 */
export async function keyStatus(): Promise<{ ok: boolean; remaining: number | null; message: string }> {
  try {
    const response = await fetch('https://openrouter.ai/api/v1/key', {
      headers: { Authorization: `Bearer ${apiKey()}` },
      signal: AbortSignal.timeout(10000),
    });
    const body = (await response.json().catch(() => undefined)) as
      | { data?: { usage?: number; limit?: number | null; limit_remaining?: number | null }; error?: { message?: string } }
      | undefined;
    if (response.status !== 200) {
      rejected = `HTTP ${String(response.status)} ${body?.error?.message ?? ''}`.trim();
      return { ok: false, remaining: null, message: rejected };
    }
    const remaining = body?.data?.limit_remaining ?? null;
    return { ok: remaining === null || remaining > 0, remaining, message: `used $${(body?.data?.usage ?? 0).toFixed(4)}, remaining ${remaining === null ? 'unlimited' : `$${remaining.toFixed(4)}`}` };
  } catch (error) {
    return { ok: false, remaining: null, message: error instanceof Error ? error.message : 'key check failed' };
  }
}

export interface Ask {
  model: string;
  /** What the model is told about the situation. */
  state: string;
  /** What it must choose by. */
  instructions: string;
  /** Option key → option text. */
  options: Record<string, string>;
  timeoutMs?: number;
  /** A label kept in the ledger (experiment name). */
  tag?: string;
}

/** Asks a decision-API model to rank the options. */
export async function decide(ask: Ask): Promise<Choice> {
  guard();
  const started = performance.now();
  try {
    const { status, json } = await post(
      DECISIONS_URL,
      { model: ask.model, state: ask.state, questions: { q: { type: 'choice', instructions: ask.instructions, criteria: ask.options } } },
      ask.timeoutMs ?? 10000,
    );
    const ms = performance.now() - started;
    const body = json as { answers?: { q?: { type?: string; choice?: string; probabilities?: Record<string, number> } }; usage?: { cost?: number }; error?: { message?: string } } | undefined;
    const cost = body?.usage?.cost ?? 0;
    record(ask.model, 'decision', cost, ms, ask.tag ?? '');
    const answer = body?.answers?.q;
    if (status !== 200 || answer?.type !== 'choice') {
      return { choice: null, probabilities: {}, cost, ms, error: `HTTP ${String(status)} ${body?.error?.message ?? answer?.type ?? ''}`.trim() };
    }
    const probabilities = answer.probabilities ?? {};
    const ranked = Object.keys(ask.options).sort((a, b) => (probabilities[b] ?? 0) - (probabilities[a] ?? 0));
    const choice = answer.choice && answer.choice in ask.options ? answer.choice : (ranked[0] ?? null);
    return { choice, probabilities, cost, ms };
  } catch (error) {
    return { choice: null, probabilities: {}, cost: 0, ms: performance.now() - started, error: error instanceof Error ? error.name : 'error' };
  }
}

/** Asks a chat model to name one option key. `reasoning` false sends reasoning off (the cheap, fast setting). */
export async function chat(ask: Ask & { system?: string; reasoning?: boolean; maxTokens?: number }): Promise<Choice & { text: string }> {
  guard();
  const started = performance.now();
  const keys = Object.keys(ask.options);
  const lines = keys.map((key) => `${key}: ${ask.options[key] ?? ''}`);
  try {
    const { status, json } = await post(
      CHAT_URL,
      {
        model: ask.model,
        messages: [
          ...(ask.system ? [{ role: 'system', content: ask.system }] : []),
          { role: 'user', content: `${ask.state}\n\nOptions (key: option):\n${lines.join('\n')}\n\n${ask.instructions}\nReply with JSON only: {"choice":"<option key>"}.` },
        ],
        response_format: {
          type: 'json_schema',
          json_schema: { name: 'pick', strict: true, schema: { type: 'object', properties: { choice: { type: 'string', enum: keys } }, required: ['choice'], additionalProperties: false } },
        },
        reasoning: { enabled: ask.reasoning ?? false },
        max_tokens: ask.maxTokens ?? 400,
        usage: { include: true },
      },
      ask.timeoutMs ?? 20000,
    );
    const ms = performance.now() - started;
    const body = json as { choices?: { message?: { content?: string } }[]; usage?: { cost?: number }; error?: { message?: string } } | undefined;
    const cost = body?.usage?.cost ?? 0;
    record(ask.model, 'chat', cost, ms, ask.tag ?? '');
    const text = body?.choices?.[0]?.message?.content ?? '';
    const named = /"choice"\s*:\s*"([^"]+)"/.exec(text)?.[1] ?? '';
    if (status !== 200 || !keys.includes(named)) {
      return { choice: null, probabilities: {}, cost, ms, text, error: `HTTP ${String(status)} ${body?.error?.message ?? 'unreadable answer'}`.trim() };
    }
    return { choice: named, probabilities: { [named]: 1 }, cost, ms, text };
  } catch (error) {
    return { choice: null, probabilities: {}, cost: 0, ms: performance.now() - started, text: '', error: error instanceof Error ? error.name : 'error' };
  }
}

/** Asks by the model's kind: ids listed in DECISION_MODELS go to the decision API, the rest to chat. */
export const DECISION_MODELS = ['perplexity/pplx-decider-v1.2', 'typesafe/jev-1.14', 'liquid/d1.3-ultra'];
export const ask = (request: Ask & { system?: string }): Promise<Choice> =>
  DECISION_MODELS.includes(request.model) ? decide(request) : chat(request);

// `node <kit>/models.ts` prints the ledger by model and the key's status.
if (process.argv[1]?.endsWith('models.ts')) {
  const byModel = new Map<string, { n: number; cost: number; ms: number }>();
  if (existsSync(ledgerFile)) {
    for (const line of readFileSync(ledgerFile, 'utf8').split('\n')) {
      if (!line) continue;
      const row = JSON.parse(line) as { model: string; cost: number; ms: number };
      const entry = byModel.get(row.model) ?? { n: 0, cost: 0, ms: 0 };
      entry.n += 1;
      entry.cost += row.cost;
      entry.ms += row.ms;
      byModel.set(row.model, entry);
    }
  }
  for (const [model, entry] of byModel) console.log(`${model}: ${String(entry.n)} calls, $${entry.cost.toFixed(5)}, ${(entry.ms / entry.n).toFixed(0)} ms mean`);
  console.log(`ledger total $${spent().toFixed(5)} of cap $${cap.toFixed(2)}`);
  const status = await keyStatus();
  console.log(`key: ${status.ok ? 'ok' : 'NOT USABLE'} (${status.message})`);
}
