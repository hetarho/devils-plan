// Model access for decision-AI and LLM players on three platforms. A model id is `<provider>:<model id>`:
//   openrouter:<id>  OpenRouter, and what an id with no prefix means. Ids in DECISION_MODELS go to its decision API (a
//                    model ranks listed options by probability in one pass), the rest to chat completions.
//   openai:<id>      Any OpenAI-compatible chat completions endpoint: OpenAI itself, or the compatible service or
//                    local server that BOTLAB_OPENAI_BASE_URL names.
//   anthropic:<id>   The Anthropic Messages API.
// A chat model replies with the key of one option. Every call goes to a ledger outside the repository, and no call
// goes out once the ledger reaches a cap.
//
// Key: env OPENROUTER_API_KEY / OPENAI_API_KEY / ANTHROPIC_API_KEY, else the file ~/.config/botlab/<provider>.key
//   (BOTLAB_KEY_FILE names another file for OpenRouter). A key is never printed, written or put in an error.
// Cost: OpenRouter reports the cost of each call. The other two report tokens, and dollars come from the price table
//   BOTLAB_PRICES (default ~/.config/botlab/prices.json):
//   { "<provider>:<model id>": { "in": <dollars per million input tokens>, "out": <dollars per million output tokens> } }
// Caps: BOTLAB_SPEND_CAP in dollars (default 0.95) for calls whose cost is known, BOTLAB_CALL_CAP in calls (default
//   2000) for models with no price. Ledger: BOTLAB_LEDGER (default ~/.config/botlab/ledger.jsonl).
// Endpoints: BOTLAB_OPENROUTER_BASE_URL (default https://openrouter.ai/api), BOTLAB_OPENAI_BASE_URL (default
//   https://api.openai.com/v1), BOTLAB_ANTHROPIC_BASE_URL (default https://api.anthropic.com). A test points them at
//   a local server.
// OpenAI-compatible servers do not all take the same request, so two switches exist for `openai:` models only:
//   BOTLAB_OPENAI_REASONING_EFFORT=<value> is sent as `reasoning_effort` (unset: not sent, see openaiRequest), and
//   BOTLAB_OPENAI_PLAIN=1 sends the oldest request shape (model, messages, max_tokens) to a server that refuses the
//   structured-output fields.
// Requests carry the game state, the instructions and the options only: no site name, no referer or title header,
// no user or project identifier, no metadata field.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

const home = join(homedir(), '.config', 'botlab');
const ledgerFile = process.env.BOTLAB_LEDGER ?? join(home, 'ledger.jsonl');
const pricesFile = process.env.BOTLAB_PRICES ?? join(home, 'prices.json');
const cap = Number(process.env.BOTLAB_SPEND_CAP ?? '0.95');
const callCap = Number(process.env.BOTLAB_CALL_CAP ?? '2000');

type Provider = 'openrouter' | 'openai' | 'anthropic';
const baseUrl = (variable: string, standard: string): string => (process.env[variable] ?? standard).replace(/\/+$/, '');
const PLATFORMS: Record<Provider, { label: string; keyVariable: string; baseUrl: string }> = {
  openrouter: { label: 'OpenRouter', keyVariable: 'OPENROUTER_API_KEY', baseUrl: baseUrl('BOTLAB_OPENROUTER_BASE_URL', 'https://openrouter.ai/api') },
  openai: { label: 'OpenAI', keyVariable: 'OPENAI_API_KEY', baseUrl: baseUrl('BOTLAB_OPENAI_BASE_URL', 'https://api.openai.com/v1') },
  anthropic: { label: 'Anthropic', keyVariable: 'ANTHROPIC_API_KEY', baseUrl: baseUrl('BOTLAB_ANTHROPIC_BASE_URL', 'https://api.anthropic.com') },
};
/** The Anthropic API version the Messages request below is written for. */
const ANTHROPIC_VERSION = '2026-10-21';
const OPENAI_REASONING_EFFORT = process.env.BOTLAB_OPENAI_REASONING_EFFORT ?? '';
const OPENAI_PLAIN = process.env.BOTLAB_OPENAI_PLAIN === '1';
/** Reply ceilings in tokens: an option key alone, or room for a model that reasons before it answers. */
const ANSWER_TOKENS = 400;
const REASONED_ANSWER_TOKENS = 2000;

/**
 * Splits `<provider>:<model id>`. Only the three provider names count as a prefix, because OpenRouter ids have a colon
 * of their own (`vendor/model:free`); an id with no such prefix is an OpenRouter id, as every id was before.
 */
function route(model: string): { provider: Provider; id: string } {
  const colon = model.indexOf(':');
  const prefix = model.slice(0, Math.max(colon, 0));
  if (prefix === 'openrouter' || prefix === 'openai' || prefix === 'anthropic') return { provider: prefix, id: model.slice(colon + 1) };
  return { provider: 'openrouter', id: model };
}

const keyFile = (provider: Provider): string =>
  // BOTLAB_KEY_FILE is older than the other platforms and stays OpenRouter's
  (provider === 'openrouter' ? process.env.BOTLAB_KEY_FILE : undefined) ?? join(home, `${provider}.key`);
const cachedKeys = new Map<Provider, string>();
function apiKey(provider: Provider): string {
  const cached = cachedKeys.get(provider);
  if (cached) return cached;
  const { label, keyVariable } = PLATFORMS[provider];
  const file = keyFile(provider);
  const key = (process.env[keyVariable] ?? (existsSync(file) ? readFileSync(file, 'utf8') : '')).trim();
  if (!key) throw new Error(`no ${label} key: set ${keyVariable} or write the key to ${file}`);
  cachedKeys.set(provider, key);
  return key;
}

interface Price {
  in: number;
  out: number;
}
let prices: Record<string, Price | undefined> | null = null;
/** Dollars per million tokens for a model that reports tokens, or undefined when the price table has no line for it. */
function price(provider: Provider, id: string): Price | undefined {
  if (!prices) {
    let table: unknown = {};
    if (existsSync(pricesFile)) {
      try {
        table = JSON.parse(readFileSync(pricesFile, 'utf8'));
      } catch {
        throw new Error(`the price table ${pricesFile} is not valid JSON`);
      }
    }
    prices = table as Record<string, Price | undefined>;
  }
  const entry = prices[`${provider}:${id}`];
  return entry && Number.isFinite(entry.in) && Number.isFinite(entry.out) ? entry : undefined;
}

interface LedgerLine {
  at: string;
  /** Absent on lines written before the other platforms existed: those are OpenRouter's. */
  provider?: Provider;
  /** The id without its provider prefix. */
  model: string;
  kind: string;
  /** Dollars: reported by OpenRouter, computed from the price table elsewhere, 0 when the model has no price. */
  cost: number;
  inputTokens?: number;
  outputTokens?: number;
  /** Set when the model had no price: the call counted toward the call cap, not the dollar cap. */
  unpriced?: true;
  ms: number;
  tag: string;
}
function ledgerLines(): Partial<LedgerLine>[] {
  if (!existsSync(ledgerFile)) return [];
  const lines: Partial<LedgerLine>[] = [];
  for (const line of readFileSync(ledgerFile, 'utf8').split('\n')) {
    if (!line) continue;
    try {
      lines.push(JSON.parse(line) as Partial<LedgerLine>);
    } catch {
      // a half-written line from another process: skip it
    }
  }
  return lines;
}
function totals(): { dollars: number; unpricedCalls: number } {
  let dollars = 0;
  let unpricedCalls = 0;
  for (const line of ledgerLines()) {
    dollars += line.cost ?? 0;
    if (line.unpriced) unpricedCalls += 1;
  }
  return { dollars, unpricedCalls };
}

/** Dollars spent so far according to the ledger. */
export function spent(): number {
  return totals().dollars;
}

let lastCheck = 0;
let known = { dollars: 0, unpricedCalls: 0 };
/** Set once a platform rejects its key (expired, revoked, out of credit): no further call is sent to that platform. */
const rejected = new Map<Provider, string>();
const warned = new Set<string>();
function guard(provider: Provider, id: string): void {
  const refusal = rejected.get(provider);
  if (refusal) throw new Error(`${PLATFORMS[provider].label} rejected the key: ${refusal}`);
  // re-read the ledger at most every 2 s; several worker processes share it
  if (Date.now() - lastCheck > 2000) {
    known = totals();
    lastCheck = Date.now();
  }
  if (provider === 'openrouter' || price(provider, id)) {
    if (known.dollars >= cap) throw new Error(`spend cap reached: $${known.dollars.toFixed(4)} of $${cap.toFixed(2)}`);
    return;
  }
  // No price, so no dollars to cap: the number of calls is capped instead.
  const name = `${provider}:${id}`;
  if (known.unpricedCalls >= callCap) {
    throw new Error(`call cap reached: ${String(known.unpricedCalls)} of ${String(callCap)} calls to models with no price (give ${name} a price in ${pricesFile}, or raise BOTLAB_CALL_CAP)`);
  }
  if (!warned.has(name)) {
    warned.add(name);
    console.error(
      `botlab: the cost of ${name} is unknown, so its calls count toward the call cap (${String(callCap)}) instead of the dollar cap. To set a price, add "${name}": { "in": <dollars per million input tokens>, "out": <dollars per million output tokens> } to ${pricesFile}`,
    );
  }
}
function record(line: Omit<LedgerLine, 'at'>): void {
  mkdirSync(dirname(ledgerFile), { recursive: true });
  appendFileSync(ledgerFile, `${JSON.stringify({ at: new Date().toISOString(), ...line, ms: Math.round(line.ms) })}\n`);
  known.dollars += line.cost;
  if (line.unpriced) known.unpricedCalls += 1;
}

export interface Choice {
  /** The chosen option key, or null when the model failed, refused or answered outside the listed keys. */
  choice: string | null;
  /** Probability per option key where the API gives one. */
  probabilities: Record<string, number>;
  /** Dollars; 0 for a model with no price. */
  cost: number;
  ms: number;
  /** Why there is no choice. */
  error?: string;
}

/**
 * A platform's error text made safe to show. Some platforms repeat the key they were sent, whole or masked down to
 * its first and last characters, so every word that holds either end of the key is replaced.
 */
function withoutKey(text: string, key: string): string {
  const ends = key.length >= 12 ? [key.slice(0, 8), key.slice(-4)] : [key];
  return text
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => (ends.some((end) => word.includes(end)) ? '[key]' : word))
    .join(' ');
}

/** One request to a platform: a GET without a body, a POST with one. `message` is the platform's error text, if any. */
async function send(provider: Provider, path: string, timeoutMs: number, body?: unknown): Promise<{ status: number; json: unknown; message: string }> {
  const key = apiKey(provider);
  // the key, what the platform needs to read the request, and nothing that says who or what is asking
  const headers: Record<string, string> = provider === 'anthropic' ? { 'x-api-key': key, 'anthropic-version': ANTHROPIC_VERSION } : { Authorization: `Bearer ${key}` };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(`${PLATFORMS[provider].baseUrl}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers,
    body: body === undefined ? null : JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const json: unknown = await response.json().catch(() => undefined);
  const failure = (json as { error?: { message?: unknown } | string } | undefined)?.error;
  const said = typeof failure === 'string' ? failure : typeof failure?.message === 'string' ? failure.message : '';
  const message = withoutKey(said, key);
  if (response.status === 401 || response.status === 402 || response.status === 403) {
    rejected.set(provider, `HTTP ${String(response.status)} ${message}`.trim());
  }
  return { status: response.status, json, message };
}

/**
 * Asks the model's platform whether the key works (OpenRouter also says what is left on it), without spending
 * tokens. `model` is the id about to be used; none means OpenRouter. Call it before a run of many requests: a run
 * against an expired key would otherwise record every position as "the model gave no answer".
 */
export async function keyStatus(model?: string): Promise<{ ok: boolean; remaining: number | null; message: string }> {
  const { provider } = route(model ?? '');
  try {
    // the cheapest request a key is needed for: OpenRouter has one that describes the key, the others list their models
    const path = provider === 'openrouter' ? '/v1/key' : provider === 'openai' ? '/models' : '/v1/models?limit=1';
    const { status, json, message } = await send(provider, path, 10000);
    if (status !== 200) {
      const refusal = `HTTP ${String(status)} ${message}`.trim();
      rejected.set(provider, refusal);
      return { ok: false, remaining: null, message: refusal };
    }
    if (provider !== 'openrouter') {
      return { ok: true, remaining: null, message: `${PLATFORMS[provider].label} accepted the key (it does not say what is left on it)` };
    }
    const data = (json as { data?: { usage?: number; limit_remaining?: number | null } } | undefined)?.data;
    const remaining = data?.limit_remaining ?? null;
    return { ok: remaining === null || remaining > 0, remaining, message: `used $${(data?.usage ?? 0).toFixed(4)}, remaining ${remaining === null ? 'unlimited' : `$${remaining.toFixed(4)}`}` };
  } catch (error) {
    return { ok: false, remaining: null, message: error instanceof Error ? error.message : 'key check failed' };
  }
}

export interface Ask {
  /** `<provider>:<model id>`; an id with no provider prefix is an OpenRouter id. */
  model: string;
  /** What the model is told about the situation. */
  state: string;
  /** What it must choose by. */
  instructions: string;
  /** Option key → option text. */
  options: Record<string, string>;
  timeoutMs?: number;
  /** A label kept in the ledger (experiment name). It is never sent. */
  tag?: string;
}
type ChatAsk = Ask & { system?: string; reasoning?: boolean; maxTokens?: number };

/** Asks a decision-API model to rank the options. The decision API is OpenRouter's. */
export async function decide(ask: Ask): Promise<Choice> {
  const { provider, id } = route(ask.model);
  if (provider !== 'openrouter') throw new Error(`the decision API is OpenRouter's: ${ask.model} can only be asked by chat`);
  guard(provider, id);
  const started = performance.now();
  try {
    const { status, json, message } = await send(provider, '/alpha/decisions', ask.timeoutMs ?? 10000, {
      model: id,
      state: ask.state,
      questions: { q: { type: 'choice', instructions: ask.instructions, criteria: ask.options } },
    });
    const ms = performance.now() - started;
    const body = json as { answers?: { q?: { type?: string; choice?: string; probabilities?: Record<string, number> } }; usage?: { cost?: number } } | undefined;
    const cost = body?.usage?.cost ?? 0;
    record({ provider, model: id, kind: 'decision', cost, ms, tag: ask.tag ?? '' });
    const answer = body?.answers?.q;
    if (status !== 200 || answer?.type !== 'choice') {
      return { choice: null, probabilities: {}, cost, ms, error: `HTTP ${String(status)} ${message || (answer?.type ?? '')}`.trim() };
    }
    const probabilities = answer.probabilities ?? {};
    const ranked = Object.keys(ask.options).sort((a, b) => (probabilities[b] ?? 0) - (probabilities[a] ?? 0));
    const choice = answer.choice && answer.choice in ask.options ? answer.choice : (ranked[0] ?? null);
    return { choice, probabilities, cost, ms };
  } catch (error) {
    return { choice: null, probabilities: {}, cost: 0, ms: performance.now() - started, error: error instanceof Error ? error.name : 'error' };
  }
}

interface ChatRequest {
  path: string;
  body: Record<string, unknown>;
}
/** The schema of the answer: one listed option key. */
type AnswerSchema = Record<string, unknown>;
const chatMessages = (ask: ChatAsk, question: string): { role: string; content: string }[] => [
  ...(ask.system ? [{ role: 'system', content: ask.system }] : []),
  { role: 'user', content: question },
];
/** OpenAI's structured-output field, which OpenRouter takes in the same shape. */
const responseFormat = (schema: AnswerSchema): Record<string, unknown> => ({ type: 'json_schema', json_schema: { name: 'pick', strict: true, schema } });

function openrouterRequest(id: string, ask: ChatAsk, question: string, schema: AnswerSchema): ChatRequest {
  return {
    path: '/v1/chat/completions',
    body: {
      model: id,
      messages: chatMessages(ask, question),
      response_format: responseFormat(schema),
      reasoning: { enabled: ask.reasoning ?? false },
      max_tokens: ask.maxTokens ?? ANSWER_TOKENS,
      usage: { include: true },
    },
  };
}

function openaiRequest(id: string, ask: ChatAsk, question: string, schema: AnswerSchema): ChatRequest {
  // Whether the model reasons before it answers cannot be told from here, so the ceiling leaves room for it.
  const ceiling = ask.maxTokens ?? REASONED_ANSWER_TOKENS;
  // There is no switch that turns reasoning off on every model: `reasoning_effort` is refused by models that do not
  // reason, and its lowest value differs between those that do. So it is sent only when the user names a value.
  const effort = ask.reasoning ? '' : OPENAI_REASONING_EFFORT;
  return {
    path: '/chat/completions',
    body: {
      model: id,
      messages: chatMessages(ask, question),
      // `max_completion_tokens` is the current name (models that reason refuse `max_tokens`); the plain shape keeps
      // the old name, which every compatible server knows
      ...(OPENAI_PLAIN ? { max_tokens: ceiling } : { response_format: responseFormat(schema), max_completion_tokens: ceiling }),
      ...(effort ? { reasoning_effort: effort } : {}),
    },
  };
}

interface Support {
  supported?: boolean;
}
/** The part of a model's `capabilities` (Anthropic Models API) that decides the request. */
interface AnthropicCapabilities {
  thinking?: { types?: { adaptive?: Support; between_tools?: Support; disabled?: Support } };
  effort?: { low?: Support };
  structured_outputs?: Support;
}
const anthropicCapabilities = new Map<string, Promise<AnthropicCapabilities | null>>();
/** What a Claude model accepts: one request without tokens for each model, then remembered. null when it cannot be read. */
function capabilitiesOf(id: string): Promise<AnthropicCapabilities | null> {
  let reading = anthropicCapabilities.get(id);
  if (!reading) {
    const unread = (why: string): null => {
      // said once a model, because it changes what the run costs; a missing or rejected key is reported by the question itself
      if (cachedKeys.has('anthropic') && !rejected.has('anthropic')) {
        console.error(`botlab: could not read what anthropic:${id} accepts (${why}), so no thinking setting is sent and the model runs its default`);
      }
      return null;
    };
    reading = send('anthropic', `/v1/models/${encodeURIComponent(id)}`, 10000).then(
      ({ status, json }) =>
        status === 200 ? ((json as { capabilities?: AnthropicCapabilities | null } | undefined)?.capabilities ?? unread('it lists none')) : unread(`HTTP ${String(status)}`),
      (error: unknown) => unread(error instanceof Error ? error.name : 'error'),
    );
    anthropicCapabilities.set(id, reading);
  }
  return reading;
}

async function anthropicRequest(id: string, ask: ChatAsk, question: string, schema: AnswerSchema): Promise<ChatRequest> {
  // How thinking is turned off differs by model: some take `disabled`, one takes `between_tools`, some cannot turn it
  // off (the way to less of it is then a low effort), and each refuses the settings of the others. The Models API
  // says which this model takes. When it cannot be read, nothing is sent and the model runs its default.
  const accepts = await capabilitiesOf(id);
  const kinds = accepts?.thinking?.types;
  let thinking = '';
  let effort = '';
  if (ask.reasoning) thinking = kinds?.adaptive?.supported ? 'adaptive' : '';
  else if (kinds?.disabled?.supported) thinking = 'disabled';
  else if (kinds?.between_tools?.supported) thinking = 'between_tools';
  else if (accepts?.effort?.low?.supported) effort = 'low';
  const answersAtOnce = thinking === 'disabled' || thinking === 'between_tools';
  const output = {
    // structured output is on every model, except for a few organizations, whose capabilities then say so
    ...(accepts?.structured_outputs?.supported === false ? {} : { format: { type: 'json_schema', schema } }),
    ...(effort ? { effort } : {}),
  };
  return {
    path: '/v1/messages',
    body: {
      model: id,
      // thinking counts toward the ceiling
      max_tokens: ask.maxTokens ?? (answersAtOnce ? ANSWER_TOKENS : REASONED_ANSWER_TOKENS),
      ...(ask.system ? { system: ask.system } : {}),
      messages: [{ role: 'user', content: question }],
      ...(thinking ? { thinking: { type: thinking } } : {}),
      ...(Object.keys(output).length > 0 ? { output_config: output } : {}),
    },
  };
}

interface Reply {
  text: string;
  /** Set when the reply was cut short or refused: whatever its text holds is then not an answer. */
  ending: string;
  /** Dollars, where the platform reports them. */
  cost: number;
  inputTokens: number;
  outputTokens: number;
}
/** Reads a chat completion (OpenAI's shape, which OpenRouter shares). */
function openaiReply(json: unknown): Reply {
  const body = json as
    | { choices?: { message?: { content?: string | null; refusal?: string | null }; finish_reason?: string | null }[]; usage?: { cost?: number; prompt_tokens?: number; completion_tokens?: number } }
    | undefined;
  const first = body?.choices?.[0];
  const stopped = first?.finish_reason ?? '';
  return {
    text: first?.message?.content ?? '',
    ending: first?.message?.refusal ? 'refusal' : stopped === 'length' || stopped === 'content_filter' ? stopped : '',
    cost: body?.usage?.cost ?? 0,
    inputTokens: body?.usage?.prompt_tokens ?? 0,
    outputTokens: body?.usage?.completion_tokens ?? 0,
  };
}
/** Reads an Anthropic message. */
function anthropicReply(json: unknown): Reply {
  const body = json as { content?: { type?: string; text?: string }[]; stop_reason?: string | null; usage?: { input_tokens?: number; output_tokens?: number } } | undefined;
  const stopped = body?.stop_reason ?? '';
  return {
    // a reply is a list of blocks, and a model that thinks puts a thinking block before its text
    text: (body?.content ?? []).map((block) => (block.type === 'text' ? (block.text ?? '') : '')).join(''),
    ending: ['max_tokens', 'refusal', 'model_context_window_exceeded'].includes(stopped) ? stopped : '',
    cost: 0,
    inputTokens: body?.usage?.input_tokens ?? 0,
    outputTokens: body?.usage?.output_tokens ?? 0,
  };
}

/**
 * The option key a reply names, or ''. `tolerant` also takes a key in another letter case (structured output does
 * not promise the case of a value) and, when there is no JSON answer, the first `o<number>` that is a listed key (a
 * server without structured output may reply with the bare key).
 */
function namedKey(text: string, keys: readonly string[], tolerant: boolean): string {
  const quoted = /"choice"\s*:\s*"([^"]+)"/.exec(text)?.[1] ?? '';
  if (!tolerant) return keys.includes(quoted) ? quoted : '';
  const listed = (word: string): string => keys.find((key) => key.toLowerCase() === word.toLowerCase()) ?? '';
  return listed(quoted) || listed((text.match(/\bo\d+\b/gi) ?? []).find((word) => listed(word)) ?? '');
}

/**
 * Asks a chat model to name one option key. `reasoning` false asks for the cheap, fast setting: reasoning off where
 * the platform has a switch for it, nothing where it has none.
 */
export async function chat(ask: ChatAsk): Promise<Choice & { text: string }> {
  const { provider, id } = route(ask.model);
  guard(provider, id);
  const started = performance.now();
  const keys = Object.keys(ask.options);
  const lines = keys.map((key) => `${key}: ${ask.options[key] ?? ''}`);
  const question = `${ask.state}\n\nOptions (key: option):\n${lines.join('\n')}\n\n${ask.instructions}\nReply with JSON only: {"choice":"<option key>"}.`;
  const schema: AnswerSchema = { type: 'object', properties: { choice: { type: 'string', enum: keys } }, required: ['choice'], additionalProperties: false };
  try {
    const request =
      provider === 'anthropic' ? await anthropicRequest(id, ask, question, schema) : provider === 'openai' ? openaiRequest(id, ask, question, schema) : openrouterRequest(id, ask, question, schema);
    // reading what the model accepts may be what found the key rejected: the question is then not sent
    const refusal = rejected.get(provider);
    if (refusal) return { choice: null, probabilities: {}, cost: 0, ms: performance.now() - started, text: '', error: refusal };
    const { status, json, message } = await send(provider, request.path, ask.timeoutMs ?? 20000, request.body);
    const ms = performance.now() - started;
    const reply = provider === 'anthropic' ? anthropicReply(json) : openaiReply(json);
    const tag = ask.tag ?? '';
    let cost = reply.cost;
    if (provider === 'openrouter') {
      record({ provider, model: id, kind: 'chat', cost, ms, tag });
    } else {
      const rate = price(provider, id);
      cost = rate ? (reply.inputTokens * rate.in + reply.outputTokens * rate.out) / 1e6 : 0;
      record({ provider, model: id, kind: 'chat', cost, inputTokens: reply.inputTokens, outputTokens: reply.outputTokens, ...(rate ? {} : { unpriced: true as const }), ms, tag });
    }
    // OpenRouter answers are read exactly as before the other platforms existed, so earlier results stay comparable
    const named = provider === 'openrouter' ? namedKey(reply.text, keys, false) : reply.ending ? '' : namedKey(reply.text, keys, true);
    if (status !== 200 || !named) {
      const why = message || (provider !== 'openrouter' && reply.ending ? `no answer (${reply.ending})` : 'unreadable answer');
      return { choice: null, probabilities: {}, cost, ms, text: reply.text, error: `HTTP ${String(status)} ${why}`.trim() };
    }
    return { choice: named, probabilities: { [named]: 1 }, cost, ms, text: reply.text };
  } catch (error) {
    return { choice: null, probabilities: {}, cost: 0, ms: performance.now() - started, text: '', error: error instanceof Error ? error.name : 'error' };
  }
}

/** Asks by the model's kind: OpenRouter ids listed in DECISION_MODELS go to the decision API, the rest to chat. */
export const DECISION_MODELS = ['perplexity/pplx-decider-v1.2', 'typesafe/jev-1.14', 'liquid/d1.3-ultra'];
export const ask = (request: Ask & { system?: string }): Promise<Choice> => {
  const { provider, id } = route(request.model);
  return provider === 'openrouter' && DECISION_MODELS.includes(id) ? decide(request) : chat(request);
};

// `node <kit>/models.ts` prints the ledger by model and the status of every key that is set.
if (process.argv[1]?.endsWith('models.ts')) {
  const byModel = new Map<string, { calls: number; cost: number; ms: number; inputTokens: number; outputTokens: number; unpriced: boolean }>();
  for (const row of ledgerLines()) {
    const name = row.provider && row.provider !== 'openrouter' ? `${row.provider}:${row.model ?? ''}` : (row.model ?? '');
    const entry = byModel.get(name) ?? { calls: 0, cost: 0, ms: 0, inputTokens: 0, outputTokens: 0, unpriced: false };
    entry.calls += 1;
    entry.cost += row.cost ?? 0;
    entry.ms += row.ms ?? 0;
    entry.inputTokens += row.inputTokens ?? 0;
    entry.outputTokens += row.outputTokens ?? 0;
    entry.unpriced ||= row.unpriced ?? false;
    byModel.set(name, entry);
  }
  for (const [name, entry] of byModel) {
    const tokens = entry.inputTokens + entry.outputTokens > 0 ? `, ${String(entry.inputTokens)} input and ${String(entry.outputTokens)} output tokens` : '';
    const dollars = entry.unpriced ? 'cost unknown (no price)' : `$${entry.cost.toFixed(5)}`;
    console.log(`${name}: ${String(entry.calls)} calls, ${dollars}${tokens}, ${(entry.ms / entry.calls).toFixed(0)} ms mean`);
  }
  const total = totals();
  console.log(`ledger total $${total.dollars.toFixed(5)} of cap $${cap.toFixed(2)}; ${String(total.unpricedCalls)} of ${String(callCap)} calls to models with no price`);
  for (const provider of Object.keys(PLATFORMS) as Provider[]) {
    if (!process.env[PLATFORMS[provider].keyVariable] && !existsSync(keyFile(provider))) {
      console.log(`${provider} key: not set (${PLATFORMS[provider].keyVariable}, or the file ${keyFile(provider)})`);
      continue;
    }
    const status = await keyStatus(`${provider}:`);
    console.log(`${provider} key: ${status.ok ? 'ok' : 'NOT USABLE'} (${status.message})`);
  }
}
