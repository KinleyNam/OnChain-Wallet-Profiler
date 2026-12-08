import type { RiskIndicators, WalletData } from './wallet-data';
import type { ProfileResult } from '../server/analysis';

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');
let accessToken = '';

export function setProfilerAccessToken(token: string) {
  accessToken = token.trim();
}

function request(path: string, options?: RequestInit) {
  const headers = new Headers(options?.headers);
  if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`);
  return fetch(`${API_BASE}${path}`, { ...options, headers });
}

export class AnalysisApiError extends Error {
  constructor(message: string, readonly code?: string) {
    super(message);
    this.name = 'AnalysisApiError';
  }
}

async function json<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await request(path, options);
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    throw new AnalysisApiError(
      body?.error ?? `Analysis request failed (${response.status}).`,
      body?.code,
    );
  }
  return body as T;
}

export async function loadWalletAnalysis(address: string, signal?: AbortSignal) {
  const created = await json<{ analysisId: string }>('/api/v1/analyses', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ address }),
    signal,
  });
  const [result, profiles, indicators] = await Promise.all([
    json<{ wallet: WalletData; analysis: { source: string; sources?: string[]; periodDays: number; ruleVersion: string; mappingVersion: string; providerDataCutoff: string | null } }>(`/api/v1/analyses/${created.analysisId}/data`, { signal }),
    json<{ primaryProfile: string; items: ProfileResult[] }>(`/api/v1/analyses/${created.analysisId}/profiles`, { signal }),
    json<RiskIndicators>(`/api/v1/analyses/${created.analysisId}/risk-indicators`, { signal }),
  ]);
  if (!result.wallet || result.wallet.address.toLowerCase() !== address.toLowerCase() || result.wallet.days !== result.analysis.periodDays) {
    throw new Error('The analysis service returned an unexpected wallet result.');
  }
  return { wallet: result.wallet, analysisId: created.analysisId, analysis: result.analysis, profiles, indicators };
}

export async function downloadWalletProfilePdf(analysisId: string) {
  const response = await request(`/api/v1/analyses/${analysisId}/export?format=pdf`);
  if (!response.ok) throw new Error('Could not export this wallet analysis.');
  return response.blob();
}
