import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PDFDocument } from 'pdf-lib';
import { analysisIdFor, type AnalysisRecord } from './analysis';
import { createApi } from './api';
import { calculateIndicators } from './indicators';
import { classify, isQualifyingHolding } from './classification';
import { normalizeNansen } from './nansen';
import { extractStakingPositions } from './profile-pipelines';
import { decodeAnalysis, encodeAnalysis, type AnalysisStore } from './store';
import type { Movement, Transaction } from '../lib/wallet-data';

const address = '0x' + 'a'.repeat(40);
const timestamp = '2026-11-28T12:00:00.000Z';
const id = analysisIdFor(address, 2);
const wallet = () => normalizeNansen(address, 2, timestamp, [], []);

function snapshot(analysisId = id, periodDays = 2): AnalysisRecord {
  return {
    analysisId, address, periodDays, network: 'ethereum-mainnet', source: 'nansen', status: 'complete',
    generatedAt: timestamp, analysisCutoff: timestamp, providerDataCutoff: null, expiresAt: timestamp,
    ruleVersion: 'classification-v1.1', mappingVersion: 'mappings-v11',
    primaryProfile: 'Not enough data to classify', profiles: [], data: wallet(),
  };
}

function setup(options: { token?: string; accountCheck?: () => Promise<'externally-owned-account' | 'smart-contract'> } = {}) {
  const records = new Map<string, string>();
  const store: AnalysisStore = {
    get: async (key) => records.has(key) ? decodeAnalysis(records.get(key)!) : null,
    put: async (record, ttl) => {
      assert.equal(ttl, 600);
      records.set(record.analysisId, encodeAnalysis(record));
    },
    ping: async () => true,
    close: async () => {},
  };
  const api = createApi(store, 'https://profiler.example', {
    idFor: () => id,
    getAccountType: options.accountCheck,
    create: async (_address, days) => snapshot(id, days),
  }, options.token);
  return { api, store };
}

void test('analysis validation, activity, refresh, and both export formats', async (t) => {
  const { api } = setup();
  t.after(() => api.close());
  const base = '/api/v1/analyses';
  const route = `${base}/${id}`;
  assert.equal((await api.inject({ method: 'POST', url: base, payload: { address: '0x123' } })).statusCode, 400);
  assert.equal((await api.inject({ method: 'POST', url: base, payload: { address } })).statusCode, 201);
  assert.equal((await api.inject({ method: 'POST', url: base, payload: { address } })).json().reused, true);
  assert.deepEqual((await api.inject(`${route}/activity`)).json().daily, [0, 0]);
  assert.equal((await api.inject({ method: 'POST', url: `${route}/refresh` })).json().reused, false);
  assert.equal((await api.inject(`${route}/transactions?limit=101`)).statusCode, 400);
  assert.equal((await api.inject(`${route}/export`)).json().address, address);
  const pdf = await api.inject(`${route}/export?format=pdf`);
  assert.equal(pdf.headers['content-type'], 'application/pdf');
  assert.ok((await PDFDocument.load(pdf.rawPayload)).getPageCount() > 0);
});

void test('cached analysis bypasses failing RPC, and refresh preserves it on failure', async (t) => {
  const { api, store } = setup({ accountCheck: async () => { throw new Error('Test RPC unavailable'); } });
  t.after(() => api.close());
  await store.put(snapshot(), 600);
  assert.equal((await api.inject({ method: 'POST', url: '/api/v1/analyses', payload: { address } })).json().reused, true);
  assert.equal((await api.inject({ method: 'POST', url: `/api/v1/analyses/${id}/refresh` })).statusCode, 503);
  assert.ok(await store.get(id));
});

void test('access token and configured origin are enforced on analysis requests', async (t) => {
  const { api, store } = setup({ token: 'test-token' });
  t.after(() => api.close());
  await store.put(snapshot(), 600);
  const url = `/api/v1/analyses/${id}/data`;
  assert.equal((await api.inject(url)).statusCode, 401);
  assert.equal((await api.inject({ url, headers: { authorization: 'Bearer test-token', origin: 'https://other.example' } })).statusCode, 403);
  assert.equal((await api.inject({ url, headers: { authorization: 'Bearer test-token', origin: 'https://profiler.example' } })).statusCode, 200);
});

void test('fresh analyses from one IP are rate limited', async (t) => {
  const { api, store } = setup();
  t.after(() => api.close());
  await store.put(snapshot(), 600);
  const req = { method: 'POST' as const, url: `/api/v1/analyses/${id}/refresh` };
  for (let index = 0; index < 10; index++) assert.equal((await api.inject(req)).statusCode, 201);
  assert.equal((await api.inject(req)).statusCode, 429);
});

void test('a single transfer does not trigger repetition and token symbols do not identify contracts', () => {
  const data = wallet();
  data.transactions.push({ hash: id, timestamp, type: 'Transfer', protocol: 'No protocol', movements: [], value: 0 } satisfies Transaction);
  function movement(direction: Movement['direction'], tokenAddress: string): Movement {
    return { id, hash: id, timestamp, token: 'SAME', tokenAddress, direction, amount: 1, usd: 0, from: address, to: address, protocol: '', counterparty: '' };
  }
  data.movements = [movement('in', 'contract-a'), ...Array.from({ length: 3 }, () => movement('out', 'contract-b'))];
  assert.equal(calculateIndicators(data).score, 0);
});

void test('wrapping an existing Lido token is not a verified deposit', () => {
  const [position] = extractStakingPositions({
    wallet: address, cutoff: timestamp, historical: [], positions: [],
    balances: [{ tokenAddress: address, symbol: 'wstETH', amount: 1, priceUsd: 1, valueUsd: 1 }],
    transactions: [{
      hash: id, timestamp: '2026-11-27T12:00:00Z', method: 'wrap(uint256)', protocol: 'Lido',
      successful: true, fromAddress: address, tokensSent: [], tokensReceived: [],
    }],
  });
  assert.equal(position.active, true);
  assert.equal(position.verifiedDepositAt, null);
});

void test('profile classification respects the minimum DeFi transaction boundary', () => {
  const base = {
    cutoff: timestamp,
    defiParticipant: {
      transactions: 4,
      days: 3,
      protocolIds: ['protocol-a', 'protocol-b'],
      actionTypes: ['swap', 'deposit'],
    },
  };
  const below = classify(base).find((profile) => profile.name === 'DeFi participant');
  assert.equal(below?.score, 60);
  assert.equal(below?.status, 'NOT_ASSIGNED');

  const atBoundary = classify({
    ...base,
    defiParticipant: { ...base.defiParticipant, transactions: 5 },
  }).find((profile) => profile.name === 'DeFi participant');
  assert.equal(atBoundary?.score, 60);
  assert.equal(atBoundary?.status, 'ASSIGNED');
});

void test('profile classification preserves NOT_ASSESSED when required evidence is missing', () => {
  const profiles = classify({ cutoff: timestamp });
  assert.equal(profiles.length, 5);
  assert.ok(profiles.every((profile) => profile.status === 'NOT_ASSESSED'));
  assert.ok(profiles.every((profile) => profile.score === null));
});

void test('long-term holding thresholds accept exact retention and outgoing boundaries', () => {
  const holding = {
    tokenId: 'token-a',
    recognised: true,
    reconstructable: true,
    startingBalance: 10,
    currentBalance: 8,
    startingPriceUsd: 10,
    grossOutgoingUnits: 2,
    minimumBalance: 1,
  };
  assert.equal(isQualifyingHolding(holding), true);
  assert.equal(isQualifyingHolding({ ...holding, currentBalance: 7.99 }), false);
  assert.equal(isQualifyingHolding({ ...holding, grossOutgoingUnits: 2.01 }), false);
});

void test('risk indicator detects a burst at exactly eight transactions in ten minutes', () => {
  const data = wallet();
  data.transactions = Array.from({ length: 8 }, (_, index) => ({
    hash: `0x${index}`,
    timestamp: new Date(Date.parse(timestamp) + index * 60_000).toISOString(),
    type: `Transfer-${index}`,
    protocol: 'No protocol',
    movements: [],
    value: 0,
  } satisfies Transaction));

  const indicators = calculateIndicators(data);
  const burst = indicators.signals.find((signal) => signal.name === 'Transaction burst');
  assert.equal(burst?.detected, true);
  assert.equal(burst?.assessed, true);
  assert.equal(indicators.score, 17);
});
