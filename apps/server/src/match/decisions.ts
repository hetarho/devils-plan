// The port an AI seat asks for its move (ADMIN-3, ARCH-14). The server never imports the real client here: the
// OpenRouter client is injected at boot (T230), tests inject a fake, and a server without the key injects
// `missingKeyClient`, so every room keeps running.

export interface DecisionRequest {
  /** The OpenRouter model of the seat's AI choice. */
  model: string;
  /** How the model is asked: the decision API or chat completions (ADMIN-3, ARCH-14). */
  api: 'decision' | 'chat';
  /** What the seat may know: the engine's question about its own board. Never another seat's private data or a secret. */
  context: string;
  options: { id: string; text: string }[];
  /** Aborted when the answer is no longer wanted; a client should stop its call then. */
  signal: AbortSignal;
}

export type DecisionResult =
  | { ok: true; ranking: { id: string; probability: number }[] }
  | { ok: false; reason: 'no-key' | 'failed' };

export interface DecisionClient {
  decide(request: DecisionRequest): Promise<DecisionResult>;
}

/** The default client: with no key set, every decision reports it (ARCH-14). */
export const missingKeyClient: DecisionClient = {
  decide: () => Promise.resolve({ ok: false, reason: 'no-key' }),
};

export type FakeDecisionClient = DecisionClient & {
  /** Every request received, in order. */
  readonly requests: DecisionRequest[];
};

/** A test client: `answer` decides each request; a throw or a rejected promise reaches the caller as such. */
export function fakeDecisionClient(
  answer: (request: DecisionRequest) => DecisionResult | Promise<DecisionResult>,
): FakeDecisionClient {
  const requests: DecisionRequest[] = [];
  return {
    requests,
    async decide(request) {
      requests.push(request);
      return await answer(request);
    },
  };
}
