import type { AbuseReport, AbuseScreening } from '../lib/wallet-data';

const DEFAULT_RETRY_DELAY_MS = 60 * 60_000;

export function chainabuseKeysFromEnv(env: Record<string, string | undefined>): string[] {
  const numbered = Object.keys(env).filter((name) => /^CHAINABUSE_API_KEY_?\d+$/.test(name))
    .sort((a, b) => Number(a.match(/\d+$/)![0]) - Number(b.match(/\d+$/)![0]));
  return [...new Set(['CHAINABUSE_API_KEY', ...numbered]
    .map((name) => env[name]?.trim()).filter((key): key is string => Boolean(key)))];
}

function retryAt(header: string | null) {
  const now = Date.now();
  const value = header?.trim() ?? '';
  const time = /^\d+$/.test(value) ? now + Number(value) * 1_000 : Date.parse(value);
  return Number.isFinite(time) && time > now ? time : now + DEFAULT_RETRY_DELAY_MS;
}

export class ChainabuseClient {
  private readonly limitedUntil = new Map<string, number>();

  constructor(private readonly keys: readonly string[]) {}

  async lookup(address: string, signal: AbortSignal): Promise<AbuseReport | null> {
    const url = new URL('https://api.chainabuse.com/v0/reports');
    url.search = new URLSearchParams({ address, chain: 'ETH', perPage: '1' }).toString();
    try {
      for (const key of this.keys) {
        if ((this.limitedUntil.get(key) ?? 0) > Date.now()) continue;
        signal.throwIfAborted();
        const response = await fetch(url, {
          headers: { Authorization: 'Basic ' + Buffer.from(key + ':' + key).toString('base64') },
          signal,
          redirect: 'error',
        });
        if (response.ok) return await parseReports(response);
        if (response.status === 429) this.limitedUntil.set(key, retryAt(response.headers.get('Retry-After')));
        await response.body?.cancel();
        if (response.status !== 429) return null;
      }
    } catch {
      return null;
    }
    return null;
  }
}

async function parseReports(response: Response): Promise<AbuseReport | null> {
  const payload = await response.json() as {
    count?: number;
    reports?: Array<{ id?: string; scamCategory?: string; checked?: boolean }>;
  } | null;
  if (typeof payload?.count !== 'number' || !Number.isSafeInteger(payload.count) ||
      payload.count < 0 || !Array.isArray(payload.reports) ||
      (payload.count > 0) !== (payload.reports.length > 0)) return null;
  const first = payload.reports[0];
  const report = typeof first?.id === 'string' && /^[a-z0-9-]{1,80}$/i.test(first.id)
    ? { id: first.id, category: typeof first.scamCategory === 'string' ? first.scamCategory.slice(0, 80) : 'Unspecified', checked: first.checked === true }
    : undefined;
  return { count: payload.count, ...(report ? { report } : {}) };
}

export async function assessAbuse(address: string, credentials: string | ChainabuseClient): Promise<AbuseScreening> {
  const client = typeof credentials === 'string' ? new ChainabuseClient([credentials]) : credentials;
  const checkedAt = new Date().toISOString();
  const direct = await client.lookup(address.toLowerCase(), AbortSignal.timeout(5_000));
  return { checkedAt, direct };
}
