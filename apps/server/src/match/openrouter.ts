import type { DecisionClient, DecisionRequest, DecisionResult } from './decisions.ts';

// The real decision client (ADMIN-3, ARCH-14): one POST per decision to OpenRouter's decision API. The key
// is read from the environment at boot and lives only in this closure; it is never returned, thrown or
// logged. The timeout is the caller's `signal`: no second timer here. Tests inject `fetch` and never reach
// the network.
//
// A chat model is asked through chat completions instead (ADMIN-3): the same question, a reply format that allows
// only the offered keys, reasoning off, and the named option comes back as the whole ranking.
//
// Contract (OpenRouter docs, api/reference/decisions, alpha, read 261208): the body is
// `{ model, state, questions: { <key>: { type: 'choice', instructions, criteria: { <option>: text } } } }`
// and a 200 answers `{ answers: { <key>: { type: 'choice', choice, probabilities: { <option>: p } } } }`;
// an answer of `type: 'refusal'` carries no choice. Errors answer `{ error: { code, message } }`.

export const OPENROUTER_DECISIONS_URL = 'https://openrouter.ai/api/alpha/decisions';
export const OPENROUTER_CHAT_URL = 'https://openrouter.ai/api/v1/chat/completions';

/** The one question every request asks. */
export const QUESTION = 'move';
const INSTRUCTIONS =
  'You play Y on the board. Choose the option that gives you the best chance to win.';
const CHAT_SYSTEM =
  'You are a strong Wall Go player. Pick exactly one listed option. Reply with JSON only: {"choice":"<option key>"}.';
const CHAT_MAX_TOKENS = 2000;

export interface OpenRouterDeps {
  apiKey: string;
  /** The HTTP boundary; defaults to the global `fetch`. */
  fetch?: typeof fetch;
  /** Where a failed call's short reason goes; defaults to `console.warn`. Never receives the key. */
  log?: (line: string) => void;
}

type Ranking = { id: string; probability: number }[];

/** The criteria key of the option at `index`: short ASCII keys every provider accepts. */
const optionKey = (index: number) => `o${String(index + 1)}`;

/** Only the board and the options go out (ADMIN-3). */
export function toRequestBody(request: Pick<DecisionRequest, 'model' | 'context' | 'options'>) {
  return {
    model: request.model,
    state: request.context,
    questions: {
      [QUESTION]: {
        type: 'choice',
        instructions: INSTRUCTIONS,
        criteria: Object.fromEntries(
          request.options.map(({ text }, index) => [optionKey(index), text]),
        ),
      },
    },
  };
}

/** A chat completions body: the question as the user message and a reply format of exactly the offered keys. */
export function toChatBody(request: Pick<DecisionRequest, 'model' | 'context' | 'options'>) {
  const keys = request.options.map((_, index) => optionKey(index));
  const lines = request.options.map(({ text }, index) => `${optionKey(index)}: ${text}`);
  return {
    model: request.model,
    messages: [
      { role: 'system', content: CHAT_SYSTEM },
      {
        role: 'user',
        content: `${request.context}\n\nOptions (key: option):\n${lines.join('\n')}\n\nWhich option gives you the best chance to win? Reply {"choice":"oN"}.`,
      },
    ],
    response_format: {
      type: 'json_schema',
      json_schema: {
        name: 'pick',
        strict: true,
        schema: {
          type: 'object',
          properties: { choice: { type: 'string', enum: keys } },
          required: ['choice'],
          additionalProperties: false,
        },
      },
    },
    reasoning: { enabled: false },
    max_tokens: CHAT_MAX_TOKENS,
  };
}

/** The option a chat reply names, as a one-entry ranking; a key that was not offered is unreadable. */
export function fromChatResponse(
  body: unknown,
  options: readonly { id: string }[],
): Ranking | undefined {
  const choices = (body as { choices?: unknown } | null)?.choices;
  const first = Array.isArray(choices)
    ? (choices[0] as { message?: { content?: unknown } })
    : undefined;
  const content = first?.message?.content;
  if (typeof content !== 'string') return undefined;
  const key = /"choice"\s*:\s*"(o\d+)"/.exec(content)?.[1] ?? /\bo\d+\b/.exec(content)?.[0];
  const option = options.find((_, index) => optionKey(index) === key);
  return option ? [{ id: option.id, probability: 1 }] : undefined;
}

/** The options' probabilities from a 200 body, by option id, highest first; anything else is unreadable. */
export function fromResponse(
  body: unknown,
  options: readonly { id: string }[],
): Ranking | undefined {
  const answers = (body as { answers?: unknown } | null)?.answers;
  const answer = (answers as Record<string, unknown> | undefined)?.[QUESTION] as
    { type?: unknown; probabilities?: unknown } | undefined;
  if (answer?.type !== 'choice') return undefined;
  const probabilities = answer.probabilities;
  if (typeof probabilities !== 'object' || probabilities === null) return undefined;
  const ranking: Ranking = [];
  options.forEach(({ id }, index) => {
    const probability = (probabilities as Record<string, unknown>)[optionKey(index)];
    if (typeof probability === 'number' && Number.isFinite(probability))
      ranking.push({ id, probability });
  });
  if (!ranking.length) return undefined;
  return ranking.sort((a, b) => b.probability - a.probability);
}

const failed: DecisionResult = { ok: false, reason: 'failed' };

export function openRouterDecisions(deps: OpenRouterDeps): DecisionClient {
  const { apiKey } = deps;
  const send = deps.fetch ?? fetch;
  const log =
    deps.log ??
    ((line: string) => {
      console.warn(line);
    });
  const report = (model: string, reason: string) => {
    log(`AI decision failed · ${model} · ${reason.split(apiKey).join('***').slice(0, 300)}`);
  };
  return {
    async decide(request) {
      try {
        const chat = request.api === 'chat';
        const response = await send(chat ? OPENROUTER_CHAT_URL : OPENROUTER_DECISIONS_URL, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
            // HTTP header values are ByteString; the Korean site name travels percent-encoded.
            'X-Title': encodeURIComponent('두뇌게임'),
          },
          body: JSON.stringify(chat ? toChatBody(request) : toRequestBody(request)),
          signal: request.signal,
        });
        const body: unknown = await response.json().catch(() => undefined);
        if (!response.ok) {
          const message = (body as { error?: { message?: unknown } } | undefined)?.error?.message;
          report(
            request.model,
            `HTTP ${String(response.status)} ${typeof message === 'string' ? message : ''}`,
          );
          return failed;
        }
        const ranking = (chat ? fromChatResponse : fromResponse)(body, request.options);
        if (!ranking && chat) {
          report(request.model, 'unreadable answer (chat)');
          return failed;
        }
        if (!ranking) {
          const answer = (body as { answers?: Record<string, { type?: unknown }> } | undefined)
            ?.answers?.[QUESTION];
          const type = typeof answer?.type === 'string' ? answer.type : 'none';
          report(request.model, `unreadable answer (${type})`);
          return failed;
        }
        return { ok: true, ranking };
      } catch (error) {
        // An abort or a network error: only its name is kept, never its text.
        report(request.model, error instanceof Error ? error.name : 'error');
        return failed;
      }
    },
  };
}
