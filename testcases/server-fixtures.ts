import { analysisIdFor, type AnalysisRecord } from '../server/analysis';
import { normalizeNansen } from '../server/nansen';

export const address = '0x' + 'a'.repeat(40);
export const timestamp = '2026-11-28T12:00:00.000Z';
export const id = analysisIdFor(address, 2);
export const wallet = () => normalizeNansen(address, 2, timestamp, [], []);
const dayMs = 86_400_000;
export const daysAgo = (days: number) => new Date(Date.parse(timestamp) - days * dayMs).toISOString();
export const route = `/api/v1/analyses/${id}`;

export function snapshot(analysisId = id, periodDays = 2): AnalysisRecord {
  return {
    analysisId, address, periodDays, network: 'ethereum-mainnet', source: 'nansen', status: 'complete',
    generatedAt: timestamp, analysisCutoff: timestamp, providerDataCutoff: null, expiresAt: timestamp,
    ruleVersion: 'classification-v1.1', mappingVersion: 'mappings-v11',
    primaryProfile: 'Not enough data to classify', profiles: [], data: wallet(),
  };
}
