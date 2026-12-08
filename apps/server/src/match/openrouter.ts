import type { DecisionClient, DecisionRequest, DecisionResult } from './decisions.ts';

// The real decision client (ADMIN-3, ARCH-14): one POST per decision to OpenRouter's decision API. The key
// is read from the environment at boot and lives only in this closure; it is never returned, thrown or
// logged. The timeout is the caller's `signal`: no second timer here. Tests inject `fetch` and never reach
// the network.

export const OPENROUTER_DECISIONS_URL = 'https://openrouter.ai/api/alpha/decisions';

export interface OpenRouterDeps {
  apiKey: string;
  /** The HTTP boundary; defaults to the global `fetch`. */
  fetch?: typeof fetch;
}

type Ranking = { id: string; probability: number }[];

// The request and response shape are not verified against the live API (the docs were not readable when
// this was written). Both mappings stay in these two functions so a later fix touches one place.

/** Only the board and the options go out (ADMIN-3). */
export function toRequestBody(request: Pick<DecisionRequest, 'model' | 'context' | 'options'>) {
  return {
    model: request.model,
    input: request.context,
    options: request.options.map(({ id, text }) => ({ id, description: text })),
  };
}

const isEntry = (value: unknown): value is { id: string; probability: number } => {
  if (typeof value !== 'object' || value === null) return false;
  const { id, probability } = value as Record<string, unknown>;
  return typeof id === 'string' && typeof probability === 'number' && Number.isFinite(probability);
};

/** The first non-empty array of `{ id, probability }` in the body; anything else is unreadable. */
export function fromResponse(body: unknown, depth = 0): Ranking | undefined {
  if (typeof body !== 'object' || body === null || depth > 3) return undefined;
  if (Array.isArray(body)) {
    if (body.length > 0 && body.every(isEntry)) {
      return body.map(({ id, probability }) => ({ id, probability }));
    }
    for (const item of body) {
      const found = fromResponse(item, depth + 1);
      if (found) return found;
    }
    return undefined;
  }
  for (const value of Object.values(body)) {
    const found = fromResponse(value, depth + 1);
    if (found) return found;
  }
  return undefined;
}

const failed: DecisionResult = { ok: false, reason: 'failed' };

export function openRouterDecisions(deps: OpenRouterDeps): DecisionClient {
  const { apiKey } = deps;
  const send = deps.fetch ?? fetch;
  return {
    async decide(request) {
      try {
        const response = await send(OPENROUTER_DECISIONS_URL, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
            // HTTP header values are ByteString; the Korean site name travels percent-encoded.
            'X-Title': encodeURIComponent('두뇌게임'),
          },
          body: JSON.stringify(toRequestBody(request)),
          signal: request.signal,
        });
        if (!response.ok) return failed;
        const ranking = fromResponse(await response.json());
        return ranking ? { ok: true, ranking } : failed;
      } catch {
        // An abort, a network error or an unreadable body: the error text is dropped on purpose.
        return failed;
      }
    },
  };
}
