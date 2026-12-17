export type NansenCredentials = string | readonly string[] | NansenClient;

const REQUEST_TIMEOUT_MS = 60_000;
const TRANSIENT_ATTEMPTS = 2;
const RETRYABLE_STATUS = new Set([500, 502, 503, 504]);

export class NansenRequestError extends Error {
  constructor(endpoint: string, readonly status: number) {
    super(`Nansen ${endpoint} request failed (${status}).`);
  }
}

function transientNetworkError(error: unknown) {
  return error instanceof Error &&
    /abort|timeout|network|fetch failed|socket|connection/i.test(
      `${error.name} ${error.message}`,
    );
}

async function post(
  url: string,
  payload: Record<string, unknown>,
  key: string,
  signal?: AbortSignal,
) {
  let lastError: unknown;
  for (let attempt = 0; attempt < TRANSIENT_ATTEMPTS; attempt++) {
    try {
      signal?.throwIfAborted();
      const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', apikey: key },
        body: JSON.stringify(payload),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      if (RETRYABLE_STATUS.has(response.status) && attempt + 1 < TRANSIENT_ATTEMPTS) {
        await response.body?.cancel();
        await wait(500 * 2 ** attempt, undefined, { signal });
        continue;
      }
      return response;
    } catch (error) {
      lastError = error;
      if (signal?.aborted || !transientNetworkError(error) || attempt + 1 === TRANSIENT_ATTEMPTS)
        throw error;
      await wait(500 * 2 ** attempt, undefined, { signal });
    }
  }
  throw lastError;
}

export function nansenKeysFromEnv(env: Record<string, string | undefined>): string[] {
  return [...new Set([
    env.NANSEN_API_KEY,
    ...Object.keys(env)
      .filter((name) => /^NANSEN_API_KEY_?\d+$/.test(name))
      .sort((a, b) => Number(a.match(/\d+$/)![0]) - Number(b.match(/\d+$/)![0]))
      .map((name) => env[name]),
  ].map((key) => key?.trim()).filter((key): key is string => Boolean(key)))];
}

export class NansenClient {
  private readonly keys: string[];
  private readonly exhausted = new Map<string, number>();
  private active = 0;

  constructor(keys: string | readonly string[]) {
    this.keys = [...new Set((typeof keys === 'string' ? [keys] : keys)
      .map((key) => key.trim()).filter(Boolean))];
  }

  async request(url: string, payload: Record<string, unknown>, endpoint: string, signal?: AbortSignal): Promise<Response> {
    const start = this.active;
    for (let offset = 0; offset < this.keys.length; offset++) {
      const index = (start + offset) % this.keys.length;
      const key = this.keys[index];
      if ((this.exhausted.get(key) ?? 0) > Date.now()) continue;
      const response = await post(url, payload, key, signal);
      if (response.ok) return response;
      // Inspect errors locally, but never log provider bodies or credentials.
      const body = (await response.text()).toLowerCase().replace(/[_-]/g, ' ');
      const creditError = response.status === 402 ||
        ([400, 403, 429].includes(response.status) &&
          /(?:insufficient|exhausted|depleted|no remaining|not enough|out of)\s+(?:\w+\s+){0,3}credits?|credits?\s+(?:\w+\s+){0,3}(?:exhausted|depleted|exceeded|finished|insufficient)/.test(body));
      if (!creditError) throw new NansenRequestError(endpoint, response.status);
      // Recheck topped-up keys after five minutes; concurrent calls share this state.
      this.exhausted.set(key, Date.now() + 5 * 60_000);
      if (this.active === index) this.active = (index + 1) % this.keys.length;
    }
    throw new Error('Nansen credits are exhausted for all configured API keys. Add credits and retry in five minutes or restart the API.');
  }
}
import { setTimeout as wait } from 'node:timers/promises';

