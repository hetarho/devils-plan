// Checks models.ts against a local imitation of the three platforms, with made-up keys: no real network, no real key,
// nothing spent. It runs every path (decision, chat, key check, both caps, a rejected key) and reads every request
// the imitation received, to show that a request carries the state, the instructions and the options and nothing
// that says who is asking.
//   node <kit>/models.check.ts      prints one "ok: …" line, or throws
// models.ts reads its settings when it loads, so each case sets the environment first and then loads a fresh copy.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

type Kit = typeof import('./models.ts');
type Platform = 'openrouter' | 'openai' | 'anthropic';

// ---- the imitation -------------------------------------------------------------------------------------------------
// Made-up keys. A request with another key gets the platform's 401.
const KEYS: Record<Platform, string> = {
  openrouter: 'sk-or-v1-made-up-for-the-check-1111',
  openai: 'sk-proj-made-up-for-the-check-2222',
  anthropic: 'sk-ant-made-up-for-the-check-3333',
};
const WRONG_KEY = 'sk-proj-made-up-and-wrong-9999';

interface Received {
  method: string;
  path: string;
  headers: IncomingHttpHeaders;
  text: string;
  body: Record<string, unknown> | undefined;
}
const received: Received[] = [];

const json = (response: ServerResponse, status: number, body: unknown): void => {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(body));
};
/** Each platform's own "key rejected" answer. OpenAI's repeats the key it was sent, masked; here whole as well. */
function deny(response: ServerResponse, platform: Platform, key: string): void {
  if (platform === 'openai') {
    const masked = `${key.slice(0, 8)}********${key.slice(-4)}`;
    json(response, 401, { error: { message: `Incorrect API key provided: ${masked}. (received ${key}) You can find your API key at the dashboard.`, type: 'invalid_request_error', param: null, code: 'invalid_api_key' } });
  } else if (platform === 'anthropic') {
    json(response, 401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' }, request_id: 'req_made_up' });
  } else {
    json(response, 401, { error: { code: 401, message: 'User not found.' } });
  }
}
/** What the imitation says a Claude model accepts, by a word in its id. */
function capabilities(id: string): unknown {
  const yes = { supported: true };
  const no = { supported: false };
  return {
    structured_outputs: id.includes('plain') ? no : yes,
    thinking: { supported: true, types: { adaptive: yes, enabled: no, disabled: id.includes('off') || id.includes('plain') ? yes : no, between_tools: id.includes('between') ? yes : no } },
    effort: { supported: true, low: yes, medium: yes, high: yes, xhigh: yes, max: yes },
  };
}
/** The text a model replies with, by a word in its id. */
function replyText(model: string): string {
  if (model.includes('garbled')) return 'I would rather not choose.';
  if (model.includes('bare')) return 'I pick o3.';
  if (model.includes('plain')) return 'o2';
  if (model.includes('cased')) return '{"choice":"O2"}';
  if (model.includes('cut')) return '{"choice":"o';
  return '{"choice":"o2"}';
}

const server = createServer((request, response) => {
  let text = '';
  request.on('data', (chunk: Buffer) => {
    text += chunk.toString();
  });
  request.on('end', () => {
    const path = request.url ?? '';
    const body = text ? (JSON.parse(text) as Record<string, unknown>) : undefined;
    received.push({ method: request.method ?? '', path, headers: request.headers, text, body });
    const platform = path.split('/')[1] as Platform;
    const key = platform === 'anthropic' ? String(request.headers['x-api-key'] ?? '') : String(request.headers.authorization ?? '').replace(/^Bearer /, '');
    const model = typeof body?.model === 'string' ? body.model : '';
    // a wrong key, or a key the platform stops accepting in the middle of a run
    if (key !== KEYS[platform] || model.includes('denied')) return deny(response, platform, key);

    if (path === '/openrouter/v1/key') return json(response, 200, { data: { label: 'made-up', usage: 0.5, limit: 5, limit_remaining: 4.5 } });
    if (path === '/openrouter/alpha/decisions') {
      return json(response, 200, { answers: { q: { type: 'choice', choice: 'o2', probabilities: { o1: 0.2, o2: 0.7, o3: 0.1 } } }, usage: { cost: 0.002 } });
    }
    if (path === '/openai/v1/models') return json(response, 200, { object: 'list', data: [{ id: 'gpt-priced', object: 'model', created: 0, owned_by: 'made-up' }] });
    if (path === '/anthropic/v1/models?limit=1') {
      return json(response, 200, { data: [{ type: 'model', id: 'claude-off', display_name: 'Made Up', capabilities: capabilities('claude-off') }], has_more: true, first_id: 'claude-off', last_id: 'claude-off' });
    }
    if (path.startsWith('/anthropic/v1/models/')) {
      const id = decodeURIComponent(path.slice('/anthropic/v1/models/'.length));
      if (id.includes('unlisted')) return json(response, 404, { type: 'error', error: { type: 'not_found_error', message: `model: ${id}` }, request_id: 'req_made_up' });
      return json(response, 200, { type: 'model', id, display_name: 'Made Up', capabilities: capabilities(id) });
    }
    if (path === '/openrouter/v1/chat/completions' || path === '/openai/v1/chat/completions') {
      if (model.includes('busy')) return json(response, 429, { error: { message: 'Rate limit reached', type: 'rate_limit_error', code: 'rate_limit_exceeded' } });
      if (model.includes('broken')) {
        response.writeHead(500, { 'content-type': 'text/html' });
        return response.end('<html>upstream error</html>');
      }
      const refused = model.includes('refused');
      return json(response, 200, {
        id: 'chatcmpl-made-up',
        object: 'chat.completion',
        model,
        choices: [{ index: 0, message: { role: 'assistant', content: refused ? null : replyText(model), refusal: refused ? 'I cannot help with that.' : null }, finish_reason: model.includes('cut') ? 'length' : 'stop' }],
        usage: platform === 'openrouter' ? { prompt_tokens: 900, completion_tokens: 8, total_tokens: 908, cost: 0.003 } : { prompt_tokens: 1000, completion_tokens: 50, total_tokens: 1050 },
      });
    }
    if (path === '/anthropic/v1/messages') {
      if (model.includes('busy')) return json(response, 429, { type: 'error', error: { type: 'rate_limit_error', message: 'This request would exceed the rate limit' }, request_id: 'req_made_up' });
      if (model.includes('broken')) return json(response, 529, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' }, request_id: 'req_made_up' });
      const answer = { type: 'text', text: model.includes('refused') ? 'I cannot help with that.' : replyText(model) };
      return json(response, 200, {
        id: 'msg_made_up',
        type: 'message',
        role: 'assistant',
        model,
        // a model that thinks puts a thinking block (its text left out) before the answer
        content: model.includes('always') ? [{ type: 'thinking', thinking: '', signature: 'made-up' }, answer] : [answer],
        stop_reason: model.includes('cut') ? 'max_tokens' : model.includes('refused') ? 'refusal' : 'end_turn',
        stop_sequence: null,
        usage: { input_tokens: 1200, output_tokens: 40 },
      });
    }
    return json(response, 404, { error: { message: `no such path ${path}` } });
  });
});
await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
const address = server.address();
if (!address || typeof address === 'string') throw new Error('the imitation did not start');
const origin = `http://127.0.0.1:${String(address.port)}`;

// ---- a place of its own: key, ledger and price files under the temporary directory ------------------------------------
const place = mkdtempSync(join(tmpdir(), 'botlab-models-check-'));
// removed however the check ends, a failed assertion included
process.on('exit', () => rmSync(place, { recursive: true, force: true }));
// ~/.config/botlab is found through HOME, so the kit never looks at the real one
const homeWithKey = join(place, 'home');
const homeWithoutKey = join(place, 'empty-home');
mkdirSync(join(homeWithKey, '.config', 'botlab'), { recursive: true });
mkdirSync(homeWithoutKey, { recursive: true });
writeFileSync(join(homeWithKey, '.config', 'botlab', 'anthropic.key'), `${KEYS.anthropic}\n`);
const openrouterKeyFile = join(place, 'openrouter-elsewhere.key');
writeFileSync(openrouterKeyFile, `${KEYS.openrouter}\n`);
const pricesFile = join(place, 'prices.json');
writeFileSync(
  pricesFile,
  JSON.stringify({
    'openai:gpt-priced': { in: 2, out: 8 },
    'anthropic:claude-off': { in: 3, out: 15 },
    'anthropic:claude-between': { in: 3, out: 15 },
    'anthropic:claude-always': { in: 3, out: 15 },
    'anthropic:claude-plain': { in: 3, out: 15 },
  }),
);
const OPENAI_COST = (1000 * 2 + 50 * 8) / 1e6;
const ANTHROPIC_COST = (1200 * 3 + 40 * 15) / 1e6;

const warnings: string[] = [];
const realError = console.error;
console.error = (...words: unknown[]): void => {
  warnings.push(words.map(String).join(' '));
};

let copies = 0;
/** Loads a fresh copy of the kit under the given settings (undefined unsets one). Every key comes from the three ways a user can give one. */
async function load(settings: Record<string, string | undefined>): Promise<Kit> {
  const environment: Record<string, string | undefined> = {
    HOME: homeWithKey,
    BOTLAB_OPENROUTER_BASE_URL: `${origin}/openrouter`,
    BOTLAB_OPENAI_BASE_URL: `${origin}/openai/v1`,
    BOTLAB_ANTHROPIC_BASE_URL: `${origin}/anthropic`,
    BOTLAB_PRICES: pricesFile,
    BOTLAB_SPEND_CAP: undefined,
    BOTLAB_CALL_CAP: undefined,
    BOTLAB_OPENAI_REASONING_EFFORT: undefined,
    BOTLAB_OPENAI_PLAIN: undefined,
    // OpenRouter: the file BOTLAB_KEY_FILE names. OpenAI: the environment. Anthropic: ~/.config/botlab/anthropic.key.
    // Unsetting the other two also keeps any real key of this machine out of the check.
    OPENROUTER_API_KEY: undefined,
    BOTLAB_KEY_FILE: openrouterKeyFile,
    OPENAI_API_KEY: KEYS.openai,
    ANTHROPIC_API_KEY: undefined,
    ...settings,
  };
  for (const [name, value] of Object.entries(environment)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  copies += 1;
  return (await import(`./models.ts?copy=${String(copies)}`)) as Kit;
}
const ledgerPath = (name: string): string => join(place, `ledger-${name}.jsonl`);
const ledger = (name: string): Record<string, unknown>[] =>
  readFileSync(ledgerPath(name), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
const last = (): Received => received[received.length - 1] as Received;
const close = (actual: unknown, expected: number): void => assert.ok(typeof actual === 'number' && Math.abs(actual - expected) < 1e-12, `${String(actual)} is not ${String(expected)}`);

// ---- the question every case asks -------------------------------------------------------------------------------------
const STATE = 'STATE: a 7x7 board, seat 0 to move';
const INSTRUCTIONS = 'INSTRUCTIONS: name the turn that wins more territory';
const OPTIONS = { o1: 'north wall', o2: 'east wall', o3: 'pass' };
const TAG = 'check:label-kept-in-the-ledger';
const SYSTEM = 'SYSTEM: answer as a careful player';
const question = (model: string): { model: string; state: string; instructions: string; options: Record<string, string>; tag: string } => ({ model, state: STATE, instructions: INSTRUCTIONS, options: OPTIONS, tag: TAG });
const PROMPT = `${STATE}\n\nOptions (key: option):\no1: north wall\no2: east wall\no3: pass\n\n${INSTRUCTIONS}\nReply with JSON only: {"choice":"<option key>"}.`;
const SCHEMA = { type: 'object', properties: { choice: { type: 'string', enum: ['o1', 'o2', 'o3'] } }, required: ['choice'], additionalProperties: false };
const OPENAI_FORMAT = { type: 'json_schema', json_schema: { name: 'pick', strict: true, schema: SCHEMA } };
const USER = [{ role: 'user', content: PROMPT }];

// ---- OpenRouter: as before, with or without the prefix ------------------------------------------------------------------
{
  const kit = await load({ BOTLAB_LEDGER: ledgerPath('openrouter') });
  assert.deepEqual(await kit.keyStatus(), { ok: true, remaining: 4.5, message: 'used $0.5000, remaining $4.5000' });
  assert.equal(last().path, '/openrouter/v1/key');
  assert.deepEqual(await kit.keyStatus('openrouter:vendor/chat'), { ok: true, remaining: 4.5, message: 'used $0.5000, remaining $4.5000' });

  const decided = await kit.ask(question('perplexity/pplx-decider-v1.2'));
  assert.equal(decided.choice, 'o2');
  assert.deepEqual(decided.probabilities, { o1: 0.2, o2: 0.7, o3: 0.1 });
  assert.equal(decided.cost, 0.002);
  assert.equal(last().path, '/openrouter/alpha/decisions');
  assert.deepEqual(last().body, { model: 'perplexity/pplx-decider-v1.2', state: STATE, questions: { q: { type: 'choice', instructions: INSTRUCTIONS, criteria: OPTIONS } } });
  assert.equal((await kit.ask(question('openrouter:typesafe/jev-1.14'))).choice, 'o2');
  assert.equal(last().path, '/openrouter/alpha/decisions');
  assert.equal(last().body?.model, 'typesafe/jev-1.14');

  // an OpenRouter id with a colon of its own is not taken for a provider prefix
  const chatted = await kit.ask(question('vendor/chat:free'));
  assert.deepEqual([chatted.choice, chatted.probabilities, chatted.cost, chatted.error], ['o2', { o2: 1 }, 0.003, undefined]);
  assert.equal(last().path, '/openrouter/v1/chat/completions');
  assert.deepEqual(last().body, { model: 'vendor/chat:free', messages: USER, response_format: OPENAI_FORMAT, reasoning: { enabled: false }, max_tokens: 400, usage: { include: true } });
  assert.equal((await kit.ask(question('openrouter:vendor/chat'))).choice, 'o2');
  assert.equal(last().body?.model, 'vendor/chat');

  const garbled = await kit.ask(question('vendor/garbled'));
  assert.deepEqual([garbled.choice, garbled.error, garbled.cost], [null, 'HTTP 200 unreadable answer', 0.003]);
  // an OpenRouter answer is still read strictly: a key outside the JSON answer does not count
  assert.deepEqual([(await kit.ask(question('vendor/bare'))).choice, (await kit.ask(question('vendor/cased'))).choice], [null, null]);
  const busy = await kit.ask(question('vendor/busy'));
  assert.deepEqual([busy.choice, busy.error], [null, 'HTTP 429 Rate limit reached']);
  const broken = await kit.ask(question('vendor/broken'));
  assert.deepEqual([broken.choice, broken.error], [null, 'HTTP 500 unreadable answer']);

  const denied = await kit.ask(question('vendor/denied'));
  assert.deepEqual([denied.choice, denied.error], [null, 'HTTP 401 User not found.']);
  const before = received.length;
  await assert.rejects(kit.ask(question('vendor/chat')), /OpenRouter rejected the key: HTTP 401/);
  await assert.rejects(kit.ask(question('perplexity/pplx-decider-v1.2')), /OpenRouter rejected the key/);
  assert.equal(received.length, before, 'no call goes out after the key is rejected');
  // the rejection is that platform's alone
  assert.equal((await kit.ask(question('openai:gpt-priced'))).choice, 'o2');

  const lines = ledger('openrouter');
  assert.deepEqual(
    lines.map((line) => [line.provider, line.model, line.kind, line.cost, line.tag]),
    [
      ['openrouter', 'perplexity/pplx-decider-v1.2', 'decision', 0.002, TAG],
      ['openrouter', 'typesafe/jev-1.14', 'decision', 0.002, TAG],
      ['openrouter', 'vendor/chat:free', 'chat', 0.003, TAG],
      ['openrouter', 'vendor/chat', 'chat', 0.003, TAG],
      ['openrouter', 'vendor/garbled', 'chat', 0.003, TAG],
      ['openrouter', 'vendor/bare', 'chat', 0.003, TAG],
      ['openrouter', 'vendor/cased', 'chat', 0.003, TAG],
      ['openrouter', 'vendor/busy', 'chat', 0, TAG],
      ['openrouter', 'vendor/broken', 'chat', 0, TAG],
      ['openrouter', 'vendor/denied', 'chat', 0, TAG],
      ['openai', 'gpt-priced', 'chat', OPENAI_COST, TAG],
    ],
  );
  assert.ok(lines.slice(0, 10).every((line) => !('inputTokens' in line) && !('unpriced' in line)));
  close(kit.spent(), 0.002 * 2 + 0.003 * 5 + OPENAI_COST);
}

// ---- OpenAI-compatible -----------------------------------------------------------------------------------------------
{
  const kit = await load({ BOTLAB_LEDGER: ledgerPath('openai') });
  assert.deepEqual(await kit.keyStatus('openai:gpt-priced'), { ok: true, remaining: null, message: 'OpenAI accepted the key (it does not say what is left on it)' });
  assert.deepEqual([last().method, last().path], ['GET', '/openai/v1/models']);

  const priced = await kit.ask(question('openai:gpt-priced'));
  assert.deepEqual([priced.choice, priced.probabilities, priced.error], ['o2', { o2: 1 }, undefined]);
  close(priced.cost, OPENAI_COST);
  assert.equal(last().path, '/openai/v1/chat/completions');
  assert.deepEqual(last().body, { model: 'gpt-priced', messages: USER, response_format: OPENAI_FORMAT, max_completion_tokens: 2000 });
  await kit.chat({ ...question('openai:gpt-priced'), system: SYSTEM, maxTokens: 64 });
  assert.deepEqual(last().body, { model: 'gpt-priced', messages: [{ role: 'system', content: SYSTEM }, ...USER], response_format: OPENAI_FORMAT, max_completion_tokens: 64 });

  // no price: the call goes out, costs nothing in the ledger, is marked, and the warning is said once
  const unpriced = [await kit.ask(question('openai:gpt-unpriced')), await kit.ask(question('openai:gpt-unpriced'))];
  assert.deepEqual(unpriced.map((reply) => [reply.choice, reply.cost]), [['o2', 0], ['o2', 0]]);
  const said = warnings.filter((line) => line.includes('the cost of openai:gpt-unpriced is unknown'));
  assert.equal(said.length, 1);
  assert.ok((said[0] as string).includes(pricesFile) && (said[0] as string).includes('"openai:gpt-unpriced": { "in": <dollars per million input tokens>'));

  // a server without structured output may reply with the bare key, and a value may come back in another letter case
  assert.equal((await kit.ask(question('openai:gpt-bare'))).choice, 'o3');
  assert.equal((await kit.ask(question('openai:gpt-cased'))).choice, 'o2');
  const garbled = await kit.ask(question('openai:gpt-garbled'));
  assert.deepEqual([garbled.choice, garbled.error], [null, 'HTTP 200 unreadable answer']);
  const cut = await kit.ask(question('openai:gpt-cut'));
  assert.deepEqual([cut.choice, cut.error], [null, 'HTTP 200 no answer (length)']);
  const refused = await kit.ask(question('openai:gpt-refused'));
  assert.deepEqual([refused.choice, refused.error], [null, 'HTTP 200 no answer (refusal)']);
  const busy = await kit.ask(question('openai:gpt-busy'));
  assert.deepEqual([busy.choice, busy.error], [null, 'HTTP 429 Rate limit reached']);
  const broken = await kit.ask(question('openai:gpt-broken'));
  assert.deepEqual([broken.choice, broken.error], [null, 'HTTP 500 unreadable answer']);

  // the platform repeats the key in its answer: neither the key nor its ends reach the error
  const denied = await kit.ask(question('openai:gpt-denied'));
  assert.equal(denied.choice, null);
  assert.equal(denied.error, 'HTTP 401 Incorrect API key provided: [key] (received [key] You can find your API key at the dashboard.');
  const before = received.length;
  await assert.rejects(kit.ask(question('openai:gpt-priced')), (error: Error) => /OpenAI rejected the key: HTTP 401/.test(error.message) && !error.message.includes('2222') && !error.message.includes('sk-proj'));
  assert.equal(received.length, before);

  const lines = ledger('openai');
  assert.deepEqual(
    lines.map((line) => [line.provider, line.model, line.kind, line.inputTokens, line.outputTokens, line.unpriced, line.tag]),
    [
      ['openai', 'gpt-priced', 'chat', 1000, 50, undefined, TAG],
      ['openai', 'gpt-priced', 'chat', 1000, 50, undefined, TAG],
      ['openai', 'gpt-unpriced', 'chat', 1000, 50, true, TAG],
      ['openai', 'gpt-unpriced', 'chat', 1000, 50, true, TAG],
      ['openai', 'gpt-bare', 'chat', 1000, 50, true, TAG],
      ['openai', 'gpt-cased', 'chat', 1000, 50, true, TAG],
      ['openai', 'gpt-garbled', 'chat', 1000, 50, true, TAG],
      ['openai', 'gpt-cut', 'chat', 1000, 50, true, TAG],
      ['openai', 'gpt-refused', 'chat', 1000, 50, true, TAG],
      ['openai', 'gpt-busy', 'chat', 0, 0, true, TAG],
      ['openai', 'gpt-broken', 'chat', 0, 0, true, TAG],
      ['openai', 'gpt-denied', 'chat', 0, 0, true, TAG],
    ],
  );
  close(lines[0]?.cost, OPENAI_COST);
  assert.ok(lines.slice(2).every((line) => line.cost === 0));
  close(kit.spent(), OPENAI_COST * 2);
}

// ---- OpenAI-compatible: the two switches ----------------------------------------------------------------------------------
{
  // a base URL may end in a slash
  const effort = await load({ BOTLAB_LEDGER: ledgerPath('openai-effort'), BOTLAB_OPENAI_REASONING_EFFORT: 'minimal', BOTLAB_OPENAI_BASE_URL: `${origin}/openai/v1/` });
  assert.equal((await effort.ask(question('openai:gpt-priced'))).choice, 'o2');
  assert.equal(last().path, '/openai/v1/chat/completions');
  assert.deepEqual(last().body, { model: 'gpt-priced', messages: USER, response_format: OPENAI_FORMAT, max_completion_tokens: 2000, reasoning_effort: 'minimal' });
  // asking for reasoning leaves the model at its default
  await effort.chat({ ...question('openai:gpt-priced'), reasoning: true });
  assert.deepEqual(last().body, { model: 'gpt-priced', messages: USER, response_format: OPENAI_FORMAT, max_completion_tokens: 2000 });

  const plain = await load({ BOTLAB_LEDGER: ledgerPath('openai-plain'), BOTLAB_OPENAI_PLAIN: '1' });
  assert.equal((await plain.ask(question('openai:gpt-bare'))).choice, 'o3');
  assert.deepEqual(last().body, { model: 'gpt-bare', messages: USER, max_tokens: 2000 });
}

// ---- Anthropic -------------------------------------------------------------------------------------------------------
{
  const kit = await load({ BOTLAB_LEDGER: ledgerPath('anthropic') });
  const FORMAT = { format: { type: 'json_schema', schema: SCHEMA } };
  const lookups = (id: string): number => received.filter((request) => request.path === `/anthropic/v1/models/${id}`).length;
  assert.deepEqual(await kit.keyStatus('anthropic:claude-off'), { ok: true, remaining: null, message: 'Anthropic accepted the key (it does not say what is left on it)' });
  assert.deepEqual([last().method, last().path], ['GET', '/anthropic/v1/models?limit=1']);

  // thinking is turned off the way the model takes it: `disabled` …
  const off = await kit.ask(question('anthropic:claude-off'));
  assert.deepEqual([off.choice, off.probabilities, off.error], ['o2', { o2: 1 }, undefined]);
  close(off.cost, ANTHROPIC_COST);
  assert.equal(last().path, '/anthropic/v1/messages');
  assert.deepEqual(last().body, { model: 'claude-off', max_tokens: 400, messages: USER, thinking: { type: 'disabled' }, output_config: FORMAT });
  await kit.chat({ ...question('anthropic:claude-off'), system: SYSTEM });
  assert.deepEqual(last().body, { model: 'claude-off', max_tokens: 400, system: SYSTEM, messages: USER, thinking: { type: 'disabled' }, output_config: FORMAT });
  // … asked for, it is adaptive, with room for it
  await kit.chat({ ...question('anthropic:claude-off'), reasoning: true });
  assert.deepEqual(last().body, { model: 'claude-off', max_tokens: 2000, messages: USER, thinking: { type: 'adaptive' }, output_config: FORMAT });
  assert.equal(lookups('claude-off'), 1, 'what a model accepts is read once');
  // … `between_tools` where that is the off switch …
  assert.equal((await kit.ask(question('anthropic:claude-between'))).choice, 'o2');
  assert.deepEqual(last().body, { model: 'claude-between', max_tokens: 400, messages: USER, thinking: { type: 'between_tools' }, output_config: FORMAT });
  // … a low effort and room to think where it cannot be turned off; the answer follows a thinking block …
  assert.equal((await kit.ask(question('anthropic:claude-always'))).choice, 'o2');
  assert.deepEqual(last().body, { model: 'claude-always', max_tokens: 2000, messages: USER, output_config: { ...FORMAT, effort: 'low' } });
  // … no structured output where the model has none: the bare key is read …
  assert.equal((await kit.ask(question('anthropic:claude-plain'))).choice, 'o2');
  assert.deepEqual(last().body, { model: 'claude-plain', max_tokens: 400, messages: USER, thinking: { type: 'disabled' }});
  // … and nothing but the question when what the model accepts cannot be read, which is said once
  assert.equal((await kit.ask(question('anthropic:claude-unlisted'))).choice, 'o2');
  assert.equal((await kit.ask(question('anthropic:claude-unlisted'))).choice, 'o2');
  assert.deepEqual(last().body, { model: 'claude-unlisted', max_tokens: 2000, messages: USER, output_config: FORMAT });
  assert.equal(lookups('claude-unlisted'), 1);
  assert.equal(warnings.filter((line) => line.includes('could not read what anthropic:claude-unlisted accepts (HTTP 404)')).length, 1);
  assert.equal(warnings.filter((line) => line.includes('the cost of anthropic:claude-unlisted is unknown')).length, 1);

  assert.equal((await kit.ask(question('anthropic:claude-off-cased'))).choice, 'o2');
  const garbled = await kit.ask(question('anthropic:claude-off-garbled'));
  assert.deepEqual([garbled.choice, garbled.error], [null, 'HTTP 200 unreadable answer']);
  const cut = await kit.ask(question('anthropic:claude-off-cut'));
  assert.deepEqual([cut.choice, cut.error], [null, 'HTTP 200 no answer (max_tokens)']);
  const refused = await kit.ask(question('anthropic:claude-off-refused'));
  assert.deepEqual([refused.choice, refused.error], [null, 'HTTP 200 no answer (refusal)']);
  const busy = await kit.ask(question('anthropic:claude-off-busy'));
  assert.deepEqual([busy.choice, busy.error], [null, 'HTTP 429 This request would exceed the rate limit']);
  const broken = await kit.ask(question('anthropic:claude-off-broken'));
  assert.deepEqual([broken.choice, broken.error], [null, 'HTTP 529 Overloaded']);

  const denied = await kit.ask(question('anthropic:claude-off-denied'));
  assert.deepEqual([denied.choice, denied.error], [null, 'HTTP 401 invalid x-api-key']);
  const before = received.length;
  await assert.rejects(kit.ask(question('anthropic:claude-off')), /Anthropic rejected the key: HTTP 401 invalid x-api-key/);
  assert.equal(received.length, before);

  const lines = ledger('anthropic');
  assert.deepEqual(
    lines.map((line) => [line.provider, line.model, line.kind, line.inputTokens, line.outputTokens, line.unpriced, line.tag]),
    [
      ['anthropic', 'claude-off', 'chat', 1200, 40, undefined, TAG],
      ['anthropic', 'claude-off', 'chat', 1200, 40, undefined, TAG],
      ['anthropic', 'claude-off', 'chat', 1200, 40, undefined, TAG],
      ['anthropic', 'claude-between', 'chat', 1200, 40, undefined, TAG],
      ['anthropic', 'claude-always', 'chat', 1200, 40, undefined, TAG],
      ['anthropic', 'claude-plain', 'chat', 1200, 40, undefined, TAG],
      ['anthropic', 'claude-unlisted', 'chat', 1200, 40, true, TAG],
      ['anthropic', 'claude-unlisted', 'chat', 1200, 40, true, TAG],
      ['anthropic', 'claude-off-cased', 'chat', 1200, 40, true, TAG],
      ['anthropic', 'claude-off-garbled', 'chat', 1200, 40, true, TAG],
      ['anthropic', 'claude-off-cut', 'chat', 1200, 40, true, TAG],
      ['anthropic', 'claude-off-refused', 'chat', 1200, 40, true, TAG],
      ['anthropic', 'claude-off-busy', 'chat', 0, 0, true, TAG],
      ['anthropic', 'claude-off-broken', 'chat', 0, 0, true, TAG],
      ['anthropic', 'claude-off-denied', 'chat', 0, 0, true, TAG],
    ],
  );
  for (const line of lines.slice(0, 6)) close(line.cost, ANTHROPIC_COST);
  assert.ok(lines.slice(6).every((line) => line.cost === 0));
  close(kit.spent(), ANTHROPIC_COST * 6);
}

// ---- the two caps ----------------------------------------------------------------------------------------------------------
{
  const settings = { BOTLAB_LEDGER: ledgerPath('caps'), BOTLAB_SPEND_CAP: '0.006', BOTLAB_CALL_CAP: '3' };
  const kit = await load(settings);
  // the dollar cap: the second priced call takes the ledger past it, the third is not sent
  assert.equal((await kit.ask(question('anthropic:claude-off'))).choice, 'o2');
  assert.equal((await kit.ask(question('anthropic:claude-off'))).choice, 'o2');
  let before = received.length;
  await assert.rejects(kit.ask(question('anthropic:claude-off')), /spend cap reached: \$0\.0084 of \$0\.01/);
  await assert.rejects(kit.ask(question('openai:gpt-priced')), /spend cap reached/);
  await assert.rejects(kit.ask(question('vendor/chat')), /spend cap reached/);
  await assert.rejects(kit.ask(question('perplexity/pplx-decider-v1.2')), /spend cap reached/);
  assert.equal(received.length, before, 'no priced call goes out past the dollar cap');
  // the call cap: a model with no price has its own count, which the fourth call would pass
  for (let call = 0; call < 3; call += 1) assert.equal((await kit.ask(question('openai:gpt-unpriced'))).choice, 'o2');
  before = received.length;
  await assert.rejects(kit.ask(question('openai:gpt-unpriced')), /call cap reached: 3 of 3 calls to models with no price/);
  await assert.rejects(kit.ask(question('anthropic:claude-unlisted')), /call cap reached/);
  assert.equal(received.length, before, 'no unpriced call goes out past the call cap');
  // both caps are read from the ledger, so another process is stopped as well
  const other = await load(settings);
  await assert.rejects(other.ask(question('anthropic:claude-off')), /spend cap reached/);
  await assert.rejects(other.ask(question('openai:gpt-unpriced')), /call cap reached/);
  assert.equal(received.length, before);
  assert.equal(ledger('caps').length, 5);
}

// ---- a wrong key and no key -------------------------------------------------------------------------------------------------
{
  const kit = await load({ BOTLAB_LEDGER: ledgerPath('keys'), HOME: homeWithoutKey, BOTLAB_KEY_FILE: join(place, 'no-such.key'), OPENAI_API_KEY: WRONG_KEY });
  const wrong = await kit.keyStatus('openai:gpt-priced');
  assert.deepEqual([wrong.ok, wrong.remaining], [false, null]);
  assert.equal(wrong.message, 'HTTP 401 Incorrect API key provided: [key] (received [key] You can find your API key at the dashboard.');
  let before = received.length;
  await assert.rejects(kit.ask(question('openai:gpt-priced')), /OpenAI rejected the key: HTTP 401/);
  assert.equal(received.length, before);

  // without a key nothing is sent, and the message says where a key goes
  before = received.length;
  const missing = await kit.keyStatus('anthropic:claude-off');
  assert.deepEqual([missing.ok, missing.remaining], [false, null]);
  assert.equal(missing.message, `no Anthropic key: set ANTHROPIC_API_KEY or write the key to ${join(homeWithoutKey, '.config', 'botlab', 'anthropic.key')}`);
  assert.match((await kit.keyStatus()).message, /^no OpenRouter key: set OPENROUTER_API_KEY or write the key to /);
  const unasked = await kit.ask(question('anthropic:claude-off'));
  assert.deepEqual([unasked.choice, unasked.error], [null, 'Error']);
  assert.equal(received.length, before);
}

// ---- every request the imitation received: what it carried ---------------------------------------------------------------
// The headers fetch adds by itself; anything else was put there by the kit.
const STANDARD = ['host', 'connection', 'accept', 'accept-language', 'accept-encoding', 'sec-fetch-mode', 'user-agent', 'content-length'];
const BODIES: Record<string, { always: string[]; sometimes: string[] }> = {
  '/openrouter/alpha/decisions': { always: ['model', 'state', 'questions'], sometimes: [] },
  '/openrouter/v1/chat/completions': { always: ['model', 'messages', 'response_format', 'reasoning', 'max_tokens', 'usage'], sometimes: [] },
  '/openai/v1/chat/completions': { always: ['model', 'messages'], sometimes: ['response_format', 'max_completion_tokens', 'max_tokens', 'reasoning_effort'] },
  '/anthropic/v1/messages': { always: ['model', 'max_tokens', 'messages'], sometimes: ['system', 'thinking', 'output_config'] },
};
const allKeys = [...Object.values(KEYS), WRONG_KEY];
for (const request of received) {
  const platform = request.path.split('/')[1] as Platform;
  const own = Object.keys(request.headers)
    .filter((name) => !STANDARD.includes(name))
    .sort();
  const expected = [...(platform === 'anthropic' ? ['anthropic-version', 'x-api-key'] : ['authorization']), ...(request.method === 'POST' ? ['content-type'] : [])].sort();
  assert.deepEqual(own, expected, `${request.method} ${request.path} carries the headers ${own.join(', ')}`);
  assert.equal(request.headers['user-agent'], 'node', 'the user agent is the runtime default');
  if (platform === 'anthropic') assert.equal(request.headers['anthropic-version'], '2026-10-21');
  if (request.method === 'POST') assert.equal(request.headers['content-type'], 'application/json');

  if (request.method === 'GET') {
    assert.equal(request.text, '');
    assert.ok(['/openrouter/v1/key', '/openai/v1/models', '/anthropic/v1/models?limit=1'].includes(request.path) || request.path.startsWith('/anthropic/v1/models/claude-'), request.path);
    continue;
  }
  const shape = BODIES[request.path];
  assert.ok(shape && request.body, `unexpected request ${request.method} ${request.path}`);
  const fields = Object.keys(request.body);
  assert.ok(shape.always.every((field) => fields.includes(field)) && fields.every((field) => shape.always.includes(field) || shape.sometimes.includes(field)), `${request.path} carries the fields ${fields.join(', ')}`);
  // what is said to the model: the question, and the system text when the caller gave one
  if ('messages' in request.body) {
    for (const message of request.body.messages as { role: string; content: string }[]) {
      assert.deepEqual(Object.keys(message).sort(), ['content', 'role']);
      assert.ok((message.role === 'user' && message.content === PROMPT) || (message.role === 'system' && message.content === SYSTEM));
    }
  }
  if ('system' in request.body) assert.equal(request.body.system, SYSTEM);
  // the ledger label, the directories of this run and the keys stay out of the body
  for (const hidden of [TAG, place, 'botlab', ...allKeys]) assert.ok(!request.text.includes(hidden) && !request.path.includes(hidden), `${request.path} carries "${hidden}"`);
}
// a key is in a request header and nowhere else: not in a ledger, not in a warning
for (const name of ['openrouter', 'openai', 'openai-effort', 'openai-plain', 'anthropic', 'caps']) {
  const text = readFileSync(ledgerPath(name), 'utf8');
  for (const key of allKeys) assert.ok(!text.includes(key), `ledger ${name} holds a key`);
}
for (const line of warnings) for (const key of allKeys) assert.ok(!line.includes(key), 'a warning holds a key');

console.error = realError;
server.close();
console.log(
  `ok: openrouter, openai and anthropic against a local imitation: ${String(received.length)} requests (decision, chat, key check, dollar cap, call cap, rejected key), each carrying its key header, the state, the instructions and the options only`,
);
