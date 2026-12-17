import type { AbuseReport, AbuseScreening } from '../lib/wallet-data';

async function lookupAbuseReports(address: string, key: string, signal: AbortSignal): Promise<AbuseReport | null> {
  const url = new URL('https://api.chainabuse.com/v0/reports');
  url.search = new URLSearchParams({ address, chain: 'ETH', perPage: '1' }).toString();
  try {
    const response = await fetch(url, {
      headers: { Authorization: 'Basic ' + Buffer.from(key + ':' + key).toString('base64') },
      signal,
      redirect: 'error',
    });
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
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
  } catch {
    return null;
  }
}

export async function assessAbuse(address: string, key: string): Promise<AbuseScreening> {
  const checkedAt = new Date().toISOString();
  const direct = await lookupAbuseReports(address.toLowerCase(), key, AbortSignal.timeout(5_000));
  return { checkedAt, direct };
}
