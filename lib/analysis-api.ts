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

type AnalysisMetadata = {
  source: string;
  sources?: string[];
  periodDays: number;
  ruleVersion: string;
  mappingVersion: string;
  providerDataCutoff: string | null;
};
type AnalysisProfiles = { primaryProfile: string; items: ProfileResult[] };
type AnalysisResults = { wallet: WalletData; profiles: AnalysisProfiles; indicators: RiskIndicators };

export async function loadWalletAnalysis(address: string, signal?: AbortSignal) {
  const created = await json<AnalysisMetadata & { analysisId: string } & Partial<AnalysisResults>>('/api/v1/analyses', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ address, includeResults: true }),
    signal,
  });
  const { analysisId } = created;
  let { wallet, profiles, indicators } = created;
  let analysis: AnalysisMetadata = created;
  if (!wallet || !profiles || !indicators) {
    // Support a backend deployed before the bundled response was added.
    const base = `/api/v1/analyses/${analysisId}`;
    const [result, legacyProfiles, legacyIndicators] = await Promise.all([
      json<{ wallet: WalletData; analysis: AnalysisMetadata }>(`${base}/data`, { signal }),
      json<AnalysisProfiles>(`${base}/profiles`, { signal }),
      json<RiskIndicators>(`${base}/risk-indicators`, { signal }),
    ]);
    ({ wallet, analysis } = result);
    profiles = legacyProfiles;
    indicators = legacyIndicators;
  }
  if (!wallet || wallet.address.toLowerCase() !== address.toLowerCase() || wallet.days !== analysis.periodDays) {
    throw new Error('The analysis service returned an unexpected wallet result.');
  }
  return { wallet, analysisId, analysis, profiles, indicators };
}

export async function downloadWalletProfilePdf(analysisId: string) {
  const response = await request(`/api/v1/analyses/${analysisId}/export?format=pdf`);
  if (!response.ok) throw new Error('Could not export this wallet analysis.');
  return response.blob();
}
