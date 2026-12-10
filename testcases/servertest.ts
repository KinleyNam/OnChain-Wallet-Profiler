import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PDFDocument } from 'pdf-lib';
import { createClient } from 'redis';
import { analysisIdFor, type AnalysisRecord, type ProfileResult } from '../server/analysis';
import { fetchVerifiedReceipts } from '../server/alchemy';
import { createApi } from '../server/api';
import { classify, isQualifyingHolding, type ClassificationEvidence, type RetainedHolding } from '../server/classification';
import { buildClassificationEvidence } from '../server/classification-evidence';
import { createEtherscanAnalysis } from '../server/etherscan';
import { calculateIndicators } from '../server/indicators';
import { createNansenAnalysis, normalizeNansen } from '../server/nansen';
import { connectRedis, decodeAnalysis, encodeAnalysis, type AnalysisStore } from '../server/store';
import { lifetimeDays } from '../lib/lifetime';
import type { Movement, Transaction } from '../lib/wallet-data';

const address = '0x' + 'a'.repeat(40);
const timestamp = '2026-11-28T12:00:00.000Z';
const id = analysisIdFor(address, 2);
const wallet = () => normalizeNansen(address, 2, timestamp, [], []);
const dayMs = 86_400_000;
const daysAgo = (days: number) => new Date(Date.parse(timestamp) - days * dayMs).toISOString();
const route = `/api/v1/analyses/${id}`;

void test('BE-06 / UT-04 profile score thresholds and mandatory conditions', () => {
  function expectProfile(name: string, evidence: Omit<ClassificationEvidence, 'cutoff'>, score: number | null, assigned: boolean) {
    const result = classify({ cutoff: timestamp, ...evidence }).find((profile) => profile.name === name);
    assert.ok(result, name);
    assert.deepEqual({ score: result.score, assigned: result.assigned }, { score, assigned }, JSON.stringify(evidence));
  }

  const trader = { dexTransactions: 10, outgoingTransactions: 40, tradingDays: 5, tradedTokenIds: ['A', 'B'] };
  for (const [changes, score, assigned] of [
    [{ tradingDays: 4 }, 40, false],
    [{}, 60, true],
    [{ outgoingTransactions: 33, tradedTokenIds: ['A', 'B', 'C'] }, 100, true],
    [{ dexTransactions: 9, outgoingTransactions: 30, tradedTokenIds: ['A', 'B', 'C'] }, 60, false],
    [{ outgoingTransactions: 33, tradingDays: 2 }, 70, false],
    [{ outgoingTransactions: 33, tradingDays: 3 }, 70, true],
    [{ dexTransactions: 11, outgoingTransactions: 40 }, 60, true],
  ] as const) {
    const activeTrader = { ...trader, ...changes };
    expectProfile('Active trader', { activeTrader: { ...activeTrader, tradedTokenIds: [...activeTrader.tradedTokenIds] } }, score, assigned);
  }

  const holding: RetainedHolding = {
    tokenId: 'ethereum:token', recognised: true, reconstructable: true, startingBalance: 100,
    currentBalance: 80, startingPriceUsd: 1, grossOutgoingUnits: 20, minimumBalance: 1,
  };
  assert.equal(isQualifyingHolding({ ...holding, currentBalance: 79.99 }), false);
  assert.equal(isQualifyingHolding(holding), true);
  assert.equal(isQualifyingHolding({ ...holding, currentBalance: 80.01, grossOutgoingUnits: 19.99 }), true);
  assert.equal(isQualifyingHolding({ ...holding, grossOutgoingUnits: 20.01 }), false);
  assert.equal(isQualifyingHolding({ ...holding, startingPriceUsd: 0.99 }), false);
  assert.equal(isQualifyingHolding({ ...holding, minimumBalance: 0 }), false);
  for (const [recentOutgoingTransactions, recentDexTrades, score, assigned] of [
    [4, 1, 50, false], [4, 0, 70, true], [3, 1, 80, true],
  ] as const) {
    expectProfile('Long-term holder', {
      longTermHolder: { holdings: [holding], holdingHistoryComplete: true, recentOutgoingTransactions, recentDexTrades },
    }, score, assigned);
  }

  const defi = { transactions: 5, days: 3, protocolIds: ['aave', 'uniswap'], actionTypes: ['supply', 'add_liquidity'] };
  for (const [transactions, days, score, assigned] of [
    [5, 2, 30, false], [4, 3, 60, false], [5, 3, 60, true], [6, 3, 60, true], [10, 4, 100, true],
  ] as const) {
    expectProfile('DeFi participant', { defiParticipant: { ...defi, transactions, days } }, score, assigned);
  }

  for (const [continuousStakingDays, hasDepositInLast90Days, hasVerifiedDeposit, score, assigned] of [
    [13, false, true, 50, false], [14, false, true, 70, true],
    [15, true, true, 100, true], [15, false, false, 70, false],
  ] as const) {
    expectProfile('Staking participant', {
      stakingParticipant: { hasActivePosition: true, continuousStakingDays, hasDepositInLast90Days, hasVerifiedDeposit },
    }, score, assigned);
  }

  for (const [ageDays, lifetimeInitiatedTransactions, initiatedTransactions90d, assigned] of [
    [29, 4, 4, true], [30, 5, 5, true], [30, 6, 6, false], [31, 5, 5, false],
    [179, 10, 0, false], [180, 10, 0, true], [181, 10, 0, true], [180, 10, 1, false],
  ] as const) {
    expectProfile('Dormant or new wallet', {
      dormantOrNew: { firstActivityKnown: true, firstActivityAt: daysAgo(ageDays), lifetimeInitiatedTransactions, initiatedTransactions90d },
    }, null, assigned);
  }

  const unassessed = classify({ cutoff: timestamp });
  assert.equal(unassessed.length, 5);
  assert.ok(unassessed.every((profile) => profile.status === 'NOT_ASSESSED' && profile.score === null));
});

void test('BE-08 / UT-06 all six risk indicators at their trigger boundaries', () => {
  const data = wallet();
  const atMinute = (minute: number) => new Date(Date.parse(timestamp) + minute * 60_000).toISOString();
  const transaction = (index: number, date = timestamp, type = 'Transfer', value = 0): Transaction =>
    ({ hash: String(index), timestamp: date, type, value, protocol: 'No protocol', movements: [] });
  const signal = (name: string) => {
    const match = calculateIndicators(data).signals.find((item) => item.name === name);
    assert.ok(match, name);
    return match;
  };
  const transfer = (index: number, direction: Movement['direction'], date: string, tokenAddress = address): Movement =>
    ({ id: String(index), hash: String(index), timestamp: date, direction, tokenAddress, token: 'SAME',
      amount: 1, usd: 1, from: address, to: address, protocol: '', counterparty: '' });

  for (const count of [7, 8, 9]) {
    data.transactions = Array.from({ length: count }, (_, index) => transaction(index, atMinute(index)));
    assert.equal(signal('Transaction burst').detected, count >= 8);
  }
  for (const lastMinute of [11, 10, 9]) {
    data.transactions = [...Array.from({ length: 7 }, (_, index) => transaction(index)), transaction(7, atMinute(lastMinute))];
    assert.equal(signal('Transaction burst').detected, lastMinute <= 10);
  }
  for (const count of [2, 3, 4]) {
    data.movements = [transfer(0, 'in', timestamp),
      ...Array.from({ length: count }, (_, index) => transfer(index + 1, 'out', atMinute(index + 1)))];
    assert.equal(signal('Rapid movement of received funds').detected, count >= 3);
  }
  for (const lastMinute of [11, 10, 9]) {
    data.movements = [
      transfer(0, 'in', timestamp), transfer(1, 'out', atMinute(1)), transfer(2, 'out', atMinute(2)),
      transfer(3, 'out', atMinute(lastMinute)),
    ];
    assert.equal(signal('Rapid movement of received funds').detected, lastMinute <= 10);
  }
  data.movements[3] = transfer(3, 'out', atMinute(9), '0x' + 'b'.repeat(40));
  assert.equal(signal('Rapid movement of received funds').detected, false);

  for (const largestFlow of [64, 65, 66]) {
    data.flows = [{ name: 'a', incoming: largestFlow, outgoing: 0 }, { name: 'b', incoming: 0, outgoing: 100 - largestFlow }];
    assert.equal(signal('Counterparty concentration').detected, largestFlow >= 65);
  }
  for (const dailyPeak of [89, 90, 91]) {
    data.transactions = [dailyPeak, 10, 10, 10].map((value, index) => transaction(index, daysAgo(index), 'Transfer', value));
    assert.equal(signal('Daily volume increase').detected, dailyPeak >= 90);
  }
  for (const repeatedType of [6, 7, 8]) {
    data.transactions = Array.from({ length: 10 }, (_, index) =>
      transaction(index, atMinute(index), index < repeatedType ? 'Transfer' : 'Swap'));
    assert.equal(signal('Repetitive transaction pattern').detected, repeatedType >= 7);
  }
  for (const repeatedMinute of [4, 5, 6]) {
    data.transactions = Array.from({ length: 20 }, (_, index) =>
      transaction(index, atMinute(index * 60 + (index < repeatedMinute ? 0 : index))));
    assert.equal(signal('Repeated transaction timing').detected, repeatedMinute >= 5);
  }
  data.transactions = [transaction(0)];
  for (const name of ['Repetitive transaction pattern', 'Repeated transaction timing']) {
    assert.equal(signal(name).assessed, false);
    assert.equal(signal(name).detected, false);
  }
});

void test('receipt verification continues to later batches after an isolated missing receipt', async (t) => {
  const hashes = Array.from({ length: 101 }, (_, index) => '0x' + index.toString(16).padStart(64, '0'));
  const missing = hashes[10];
  t.mock.method(globalThis, 'fetch', async (_url: string, options: RequestInit) => {
    assert.ok(typeof options.body === 'string');
    const requests = JSON.parse(options.body) as Array<{ id: number; params: [string] }>;
    return Response.json(requests.map(({ id, params: [hash] }) => ({
      id,
      result: hash === missing ? null : { transactionHash: hash, from: address, to: null, status: '0x1' },
    })));
  });
  const receipts = await fetchVerifiedReceipts('https://rpc.example', hashes, 0);
  assert.deepEqual(receipts.map(({ hash }) => hash), hashes.filter((hash) => hash !== missing));
});

void test('a provider timeout preserves transaction pages already retrieved and marks history incomplete', async (t) => {
  const controller = new AbortController();
  const tx = {
    transaction_hash: '0x' + '1'.repeat(64),
    block_timestamp: new Date(Date.now() - 60_000).toISOString(),
    method: 'Transfer', source_type: '', volume_usd: 10, tokens_sent: [], tokens_received: [],
  };
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    if (url === 'https://rpc.example') {
      assert.equal(options.signal?.aborted, false);
      return Response.json([{ id: 0, result: { transactionHash: tx.transaction_hash, from: address, to: null, status: '0x1' } }]);
    }
    if (url.endsWith('/current-balance')) return Response.json({ data: [] });
    assert.ok(url.endsWith('/transactions') && typeof options.body === 'string');
    const { pagination } = JSON.parse(options.body) as { pagination: { page: number } };
    if (pagination.page === 1) return Response.json({ data: [tx], pagination: { is_last_page: false } });
    controller.abort();
    throw controller.signal.reason;
  });
  const record = await createNansenAnalysis(address, 2, 'mock-key', 'https://rpc.example', controller.signal);
  assert.deepEqual(record.data.transactionCoverage, { complete: false, limit: 100_000, fetched: 1, timedOut: true });
  assert.equal(record.data.balanceSnapshotAvailable, true);
  assert.equal(record.data.transactions[0]?.hash, tx.transaction_hash);
  assert.equal(record.data.transactions[0]?.successful, true);
});

function snapshot(analysisId = id, periodDays = 2): AnalysisRecord {
  return {
    analysisId, address, periodDays, network: 'ethereum-mainnet', source: 'nansen', status: 'complete',
    generatedAt: timestamp, analysisCutoff: timestamp, providerDataCutoff: null, expiresAt: timestamp,
    ruleVersion: 'classification-v1.1', mappingVersion: 'mappings-v11',
    primaryProfile: 'Not enough data to classify', profiles: [], data: wallet(),
  };
}

void test('BE-11 / UT-08 cache compression round-trips optional fields and Unicode', () => {
  const record = snapshot();
  record.data.flows = [
    { name: address, label: 'Épargne • 東京', incoming: 1, outgoing: 0, interactionCount: 1 },
    { name: 'other', incoming: 0, outgoing: 2 },
  ];
  record.data.transactionCoverage = { complete: false, fetched: 1, limit: 100_000, timedOut: true };
  const compressed = encodeAnalysis(record);
  assert.ok(compressed.startsWith('gz:'));
  assert.deepEqual(decodeAnalysis(compressed), record);
  assert.deepEqual(decodeAnalysis(JSON.stringify(record)), record);
});

function setup(options: {
  token?: string;
  ping?: AnalysisStore['ping'];
  accountCheck?: () => Promise<'externally-owned-account' | 'smart-contract'>;
} = {}) {
  const records = new Map<string, string>();
  const store: AnalysisStore = {
    get: async (key) => records.has(key) ? decodeAnalysis(records.get(key)!) : null,
    put: async (record, ttl) => {
      assert.equal(ttl, 600);
      records.set(record.analysisId, encodeAnalysis(record));
    },
    ping: options.ping ?? (async () => true),
    close: async () => {},
  };
  const api = createApi(store, 'https://profiler.example', {
    idFor: () => id,
    getAccountType: options.accountCheck,
    create: async (_address, days) => snapshot(id, days),
  }, options.token);
  return { api, store };
}

void test('BE-01 health endpoint reflects Redis availability', async (t) => {
  let ready = true;
  const { api } = setup({ ping: () => Promise.resolve(ready) });
  t.after(() => api.close());
  const healthy = await api.inject('/api/v1/health');
  assert.equal(healthy.statusCode, 200);
  assert.deepEqual(healthy.json(), { status: 'healthy', redis: 'connected' });
  ready = false;
  const unavailable = await api.inject('/api/v1/health');
  assert.equal(unavailable.statusCode, 503);
  assert.deepEqual(unavailable.json(), { status: 'unavailable', redis: 'unavailable' });
});

void test('BE-02 analysis endpoint accepts a valid address and rejects malformed values', async (t) => {
  const { api } = setup();
  t.after(() => api.close());
  const request = { method: 'POST' as const, url: '/api/v1/analyses' };
  assert.equal((await api.inject({ ...request, payload: { address } })).statusCode, 201);
  for (const invalidAddress of ['0x123', '0x' + 'g'.repeat(40), 123, null]) {
    assert.equal((await api.inject({ ...request, payload: { address: invalidAddress } })).statusCode, 400);
  }
});

void test('BE-03 data endpoint validates analysis IDs and distinguishes missing records', async (t) => {
  const { api, store } = setup();
  t.after(() => api.close());
  await store.put(snapshot(), 600);
  assert.equal((await api.inject(`${route}/data`)).statusCode, 200);
  assert.equal((await api.inject('/api/v1/analyses/not-an-id/data')).statusCode, 400);
  assert.equal((await api.inject(`/api/v1/analyses/${'f'.repeat(32)}/data`)).statusCode, 404);
});

void test('BE-04 transaction endpoint enforces pagination boundaries', async (t) => {
  const { api, store } = setup();
  t.after(() => api.close());
  const record = snapshot();
  record.data.transactions = Array.from({ length: 101 }, (_, index) => ({
    hash: String(index), timestamp, type: 'Transfer', protocol: 'No protocol', movements: [], value: 0,
  }));
  await store.put(record, 600);
  const url = `${route}/transactions`;
  const first = await api.inject(`${url}?limit=100&offset=0`);
  assert.equal(first.statusCode, 200);
  const page = first.json<{ items: Transaction[]; nextOffset: number | null }>();
  assert.equal(page.items.length, 100);
  assert.equal(page.nextOffset, 100);
  const last = await api.inject(`${url}?limit=100&offset=100`);
  assert.equal(last.statusCode, 200);
  assert.deepEqual(last.json<{ items: Transaction[] }>().items.map(({ hash }) => hash), ['100']);
  assert.equal(last.json<{ nextOffset: number | null }>().nextOffset, null);
  assert.equal((await api.inject(`${url}?limit=101`)).statusCode, 400);
  assert.equal((await api.inject(`${url}?offset=-1`)).statusCode, 400);
});

void test('BE-05 create, reuse and refresh the same analysis', async (t) => {
  const { api } = setup();
  t.after(() => api.close());
  const base = '/api/v1/analyses';
  const create = { method: 'POST' as const, url: base, payload: { address } };
  const created = await api.inject(create);
  assert.equal(created.statusCode, 201);
  assert.equal(created.json<{ analysisId: string }>().analysisId, id);
  assert.equal(created.json<{ reused: boolean }>().reused, false);
  const cached = await api.inject(create);
  assert.equal(cached.statusCode, 200);
  assert.equal(cached.json<{ reused: boolean }>().reused, true);
  const refresh = await api.inject({ method: 'POST', url: `${route}/refresh` });
  assert.equal(refresh.statusCode, 201);
  assert.equal(refresh.json<{ reused: boolean }>().reused, false);
});

void test('BE-07 incomplete history leaves profile evidence unassessed', async (t) => {
  const { api, store } = setup();
  t.after(() => api.close());
  const record = snapshot();
  record.data.balanceSnapshotAvailable = false;
  record.data.verifiedTransactionCoverage = false;
  record.data.transactionCoverage = { complete: false, limit: 100_000, fetched: 1, timedOut: true };
  record.profiles = classify(buildClassificationEvidence({
    address, cutoff: timestamp,
    coverage: { transactions30d: false, transactions90d: false, lifetimeTransactions: false,
      dexTrades30d: false, defiActions30d: false, holdingHistory90d: false, stakingPositionsAndDeposits: false },
    transactions: [], dexTrades: [], defiActions: [], holdings: [], stakingPositions: [],
  }));
  await store.put(record, 600);
  const profiles = await api.inject(`${route}/profiles`);
  assert.equal(profiles.statusCode, 200);
  assert.equal(profiles.json<{ primaryProfile: string }>().primaryProfile, 'Not enough data to classify');
  const evidence = await api.inject(`${route}/profile-evidence`);
  assert.equal(evidence.statusCode, 200);
  const { items } = evidence.json<{ items: ProfileResult[] }>();
  assert.equal(items.length, 5);
  for (const profile of items) {
    assert.equal(profile.status, 'NOT_ASSESSED');
    assert.equal(profile.score, null);
    assert.equal(profile.dataCoverage, 'incomplete');
    assert.ok(profile.missingInputs.length > 0, profile.name);
  }
});

const aave = '0x87870bca3f3fd6335c3f4ce8392d69350b4fa4e2';
const transactionHash = '0x' + 'b'.repeat(64);

void test('BE-09 Nansen normalizes transactions, movements, balances and protocols', () => {
  const validRow = {
    transaction_hash: transactionHash, block_timestamp: daysAgo(1), method: 'Supply', source_type: 'Transaction',
    volume_usd: '42.5',
    tokens_sent: [{ token_symbol: 'ETH', token_amount: '0.5', value_usd: '42.5', from_address: address, to_address: aave }],
    tokens_received: [],
  };
  const data = normalizeNansen(address, 2, timestamp, [
    { token_address: address, token_symbol: 'USDC', token_name: 'USD Coin', token_amount: '25.5', price_usd: '1', value_usd: '25.5' },
    { token_address: aave, token_symbol: '', token_name: '', token_amount: 'bad', price_usd: 'bad', value_usd: 'bad' },
  ], [
    validRow,
    { ...validRow, transaction_hash: '0x' + 'c'.repeat(64), method: '', volume_usd: 'bad', tokens_sent: [] },
    { ...validRow, transaction_hash: '0x' + 'd'.repeat(64), block_timestamp: 'invalid' },
  ], { receipts: [{ hash: transactionHash, fromAddress: address, toAddress: aave, successful: true }] });
  assert.equal(data.transactions.length, 2);
  const verified = data.transactions.find(({ hash }) => hash === transactionHash);
  assert.equal(verified?.successful, true);
  assert.equal(verified?.value, 42.5);
  assert.equal(verified?.protocol, 'Aave');
  const optional = data.transactions.find(({ hash }) => hash !== transactionHash);
  assert.equal(optional?.successful, undefined);
  assert.equal(optional?.value, 0);
  assert.equal(optional?.protocol, 'Unknown');
  assert.equal(data.movements.length, 1);
  assert.equal(data.movements[0]?.direction, 'out');
  assert.equal(data.movements[0]?.amount, 0.5);
  assert.equal(data.movements[0]?.usdAvailable, true);
  assert.equal(data.holdings[0]?.balance, 25.5);
  assert.equal(data.holdings[1]?.name, 'Unknown token');
  assert.equal(data.holdings[1]?.value, 0);
  assert.equal(data.protocols.find(({ name }) => name === 'Aave')?.count, 1);
});

void test('BE-09 Etherscan normalizes wei and ERC-20 units and preserves failed receipt status', async (t) => {
  const timeStamp = String(Math.floor((Date.now() - 60_000) / 1000));
  t.mock.method(globalThis, 'fetch', (url: URL) => {
    const row = { hash: transactionHash, timeStamp, from: address, to: aave };
    const action = url.searchParams.get('action');
    const result = action === 'txlist' ? [
      { ...row, value: '1000000000000000000', txreceipt_status: '1' },
      { ...row, hash: '0x' + 'c'.repeat(64), value: '0', txreceipt_status: '0' },
    ] : [
      { ...row, value: '1250000', contractAddress: address, tokenSymbol: 'USDC', tokenDecimal: '6' },
    ];
    return Promise.resolve(Response.json({ status: '1', message: 'OK', result }));
  });
  const { data } = await createEtherscanAnalysis(address, lifetimeDays(), 'mock-key');
  assert.equal(data.transactionCoverage?.complete, true);
  assert.equal(data.transactions.find(({ hash }) => hash === transactionHash)?.protocol, 'Aave');
  assert.equal(data.transactions.find(({ hash }) => hash !== transactionHash)?.successful, false);
  const amounts = data.movements.map(({ token, amount }) => [token, amount] as const)
    .sort(([left], [right]) => left.localeCompare(right));
  assert.deepEqual(amounts, [['ETH', 1], ['USDC', 1.25]]);
  assert.equal(data.balanceSnapshotAvailable, false);
});

void test('BE-11 Redis adapter uses a 600-second TTL, bounds the local cache and republishes after reconnect', async (t) => {
  const client = createClient();
  let ready = true;
  let now = Date.parse(timestamp);
  const writes: Array<{ key: string; ttl: number }> = [];
  const remote = new Map<string, string>();
  t.mock.getter(client, 'isReady', () => ready);
  t.mock.method(client, 'connect', () => Promise.resolve(client));
  t.mock.method(client, 'quit', () => Promise.resolve('OK'));
  t.mock.method(client, 'destroy', () => {});
  t.mock.method(client, 'ping', () => Promise.resolve('PONG'));
  const lookup = t.mock.method(client, 'get', (key: string) => Promise.resolve(remote.get(key) ?? null));
  t.mock.method(client, 'set', (key: string, value: string, options: { expiration: { value: number } }) => {
    remote.set(key, value);
    writes.push({ key, ttl: options.expiration.value });
    return Promise.resolve('OK');
  });
  t.mock.method(Date, 'now', () => now);
  const store = await connectRedis('redis://unused.example', client);
  t.after(() => store.close());
  const record = { ...snapshot(), expiresAt: new Date(now + 600_000).toISOString() };
  await store.put(record, 600);
  assert.deepEqual(writes, [{ key: `analysis:${id}`, ttl: 600 }]);
  assert.deepEqual(await store.get(id), record);

  ready = false;
  client.emit('error', new Error('Test Redis disconnect'));
  assert.equal(await store.ping(), false);
  assert.deepEqual(await store.get(id), record);
  assert.equal(lookup.mock.callCount(), 1);
  now += 599_999;
  assert.deepEqual(await store.get(id), record);
  now++;
  assert.equal(await store.get(id), null);

  const records = Array.from({ length: 21 }, (_, index) => ({
    ...record, analysisId: index.toString(16).padStart(32, '0'), expiresAt: new Date(now + 600_000).toISOString(),
  }));
  for (const entry of records) await store.put(entry, 600);
  assert.equal(await store.get(records[0].analysisId), null);
  assert.deepEqual(await store.get(records[20].analysisId), records[20]);
  assert.equal(writes.length, 1);
  now += 10_000;
  ready = true;
  client.emit('ready');
  assert.equal(await store.ping(), true);
  assert.equal(writes.length, 21);
  assert.ok(writes.slice(1).every(({ ttl }) => ttl === 590));
  assert.deepEqual(await store.get(records[20].analysisId), records[20]);
});

void test('BE-12 response and PDF export match the saved profile snapshot', async (t) => {
  const { api, store } = setup();
  t.after(() => api.close());
  const record = snapshot();
  await store.put(record, 600);
  const response = await api.inject(`${route}/data`);
  assert.equal(response.statusCode, 200);
  const payload = response.json<{ analysis: { analysisId: string }; wallet: AnalysisRecord['data'] }>();
  assert.equal(payload.analysis.analysisId, id);
  assert.deepEqual(payload.wallet, record.data);
  assert.deepEqual((await api.inject(`${route}/activity`)).json<{ daily: number[] }>().daily, [0, 0]);
  assert.equal((await api.inject(`${route}/export`)).json<{ address: string }>().address, address);
  const pdf = await api.inject(`${route}/export?format=pdf`);
  assert.equal(pdf.statusCode, 200);
  assert.equal(pdf.headers['content-type'], 'application/pdf');
  assert.equal(pdf.headers['content-disposition'], `attachment; filename="wallet-profile-${id}.pdf"`);
  assert.equal(pdf.rawPayload.subarray(0, 5).toString(), '%PDF-');
  assert.ok((await PDFDocument.load(pdf.rawPayload)).getPageCount() > 0);
  assert.equal((await api.inject(`${route}/export?format=csv`)).statusCode, 400);
});

void test('Analysis summary, status and activity expose consistent saved metadata', async (t) => {
  const { api, store } = setup();
  t.after(() => api.close());
  const record = snapshot();
  record.data.transactions = [{ hash: transactionHash, timestamp, type: 'Transfer', protocol: 'No protocol', movements: [], value: 0 }];
  record.data.daily = [0, 1];
  record.data.transactionCoverage = { complete: true, limit: 100_000, fetched: 1 };
  await store.put(record, 600);
  const summary = await api.inject(route);
  assert.equal(summary.statusCode, 200);
  assert.equal(summary.json<{ analysisId: string }>().analysisId, id);
  assert.equal(summary.json<{ transactionCount: number }>().transactionCount, 1);
  const status = await api.inject(`${route}/status`);
  assert.equal(status.statusCode, 200);
  assert.deepEqual(status.json(), { analysisId: id, status: 'complete', generatedAt: timestamp, analysisCutoff: timestamp });
  const activity = await api.inject(`${route}/activity`);
  assert.equal(activity.statusCode, 200);
  assert.deepEqual(activity.json(), {
    start: record.data.start, asOf: timestamp, transactionCount: 1, activeDays: 1,
    daily: [0, 1], transactionCoverage: record.data.transactionCoverage,
  });
});

void test('Balance, historical balance, trade and DeFi endpoints expose available and missing enrichment', async (t) => {
  const { api, store } = setup();
  t.after(() => api.close());
  const record = snapshot();
  await store.put(record, 600);
  for (const [endpoint, expected] of [
    ['/balances', { asOf: timestamp, holdings: [], totalBalanceUSD: 0 }],
    ['/historical-balances', { available: false, items: [] }],
    ['/trade-performance', { available: false, summary: null }],
    ['/defi-positions', { available: false, items: [] }],
  ] as const) {
    const response = await api.inject(route + endpoint);
    assert.equal(response.statusCode, 200, endpoint);
    assert.deepEqual(response.json(), expected, endpoint);
  }

  const data = record.data;
  data.holdings = [{ tokenAddress: address, symbol: 'USDC', name: 'USD Coin', balance: 100, price: 1, value: 100, color: '#123456' }];
  data.totalBalance = 100;
  data.historicalBalances = [{ timestamp: daysAgo(1), tokenAddress: address, symbol: 'USDC', amount: 80, value: 80 }];
  data.tradePerformance = { tradedTimes: 2, tradedTokenCount: 1, realizedPnlUsd: 10, realizedPnlPercent: 5, winRate: null };
  data.defiPositions = [{ protocol: 'Aave', chain: 'ethereum', totalValue: 80, totalAssets: 80, totalDebts: 0, totalRewards: 0, positionTypes: ['Supply'] }];
  Object.assign(data.enrichmentCoverage, { historicalBalances: true, tradePerformance: true, defiPositions: true });
  await store.put(record, 600);
  for (const [endpoint, expected] of [
    ['/balances', { asOf: timestamp, holdings: data.holdings, totalBalanceUSD: 100 }],
    ['/historical-balances', { available: true, items: data.historicalBalances }],
    ['/trade-performance', { available: true, summary: data.tradePerformance }],
    ['/defi-positions', { available: true, items: data.defiPositions }],
  ] as const) {
    const response = await api.inject(route + endpoint);
    assert.equal(response.statusCode, 200, endpoint);
    assert.deepEqual(response.json(), expected, endpoint);
  }
});

void test('Token movements apply combined filters before pagination, and fund flows return coverage', async (t) => {
  const { api, store } = setup();
  t.after(() => api.close());
  const record = snapshot();
  const movement: Movement = {
    id: '1', hash: transactionHash, timestamp, token: 'USDC', tokenAddress: address, direction: 'in',
    from: aave, to: address, counterparty: aave, protocol: 'Aave', amount: 10, usd: 10, usdAvailable: true,
  };
  record.data.movements = [
    movement, { ...movement, id: '2', direction: 'out', from: address, to: aave },
    { ...movement, id: '3', token: 'ETH' }, { ...movement, id: '4' },
  ];
  record.data.incoming = 30;
  record.data.outgoing = 10;
  record.data.flows = [{ name: aave, incoming: 30, outgoing: 10, source: 'nansen-counterparties' }];
  record.data.enrichmentCoverage.counterparties = true;
  await store.put(record, 600);
  const endpoint = `${route}/token-movements`;
  const filtered = await api.inject(`${endpoint}?token=USDC&direction=in&limit=1&offset=1`);
  assert.equal(filtered.statusCode, 200);
  assert.deepEqual(filtered.json(), { items: [record.data.movements[3]], total: 2, limit: 1, offset: 1, nextOffset: null });
  const empty = await api.inject(`${endpoint}?token=missing`);
  assert.equal(empty.statusCode, 200);
  assert.deepEqual(empty.json(), { items: [], total: 0, limit: 50, offset: 0, nextOffset: null });
  for (const query of ['direction=invalid', 'limit=101', 'offset=-1']) {
    assert.equal((await api.inject(`${endpoint}?${query}`)).statusCode, 400, query);
  }
  const flows = await api.inject(`${route}/fund-flows`);
  assert.equal(flows.statusCode, 200);
  assert.deepEqual(flows.json(), {
    incomingUSD: 30, outgoingUSD: 10, dedicatedCounterpartiesAvailable: true, counterparties: record.data.flows,
  });
});

void test('Protocols list and drill-down return only the selected protocol transactions', async (t) => {
  const { api, store } = setup();
  t.after(() => api.close());
  const record = snapshot();
  const transaction: Transaction = { hash: '1', timestamp, type: 'Supply', protocol: 'Aave V3', movements: [], value: 0 };
  record.data.transactions = [transaction, { ...transaction, hash: '2', protocol: 'Uniswap' }, { ...transaction, hash: '3' }];
  record.data.protocols = [{ name: 'Aave V3', letter: 'A', type: 'Lending', color: '#123456', count: 2, share: 66.67 }];
  await store.put(record, 600);
  const listing = await api.inject(`${route}/protocols`);
  assert.equal(listing.statusCode, 200);
  assert.deepEqual(listing.json(), { items: record.data.protocols });
  const path = `${route}/protocols/AAVE-v3/transactions`;
  const selected = await api.inject(`${path}?limit=1`);
  assert.equal(selected.statusCode, 200);
  assert.deepEqual(selected.json(), { protocol: 'Aave V3', items: [transaction], total: 2, limit: 1, offset: 0, nextOffset: 1 });
  assert.equal((await api.inject(`${path}?offset=-1`)).statusCode, 400);
  assert.equal((await api.inject(`${route}/protocols/missing/transactions`)).statusCode, 404);
});

void test('Risk endpoint returns the score, band and detected or unavailable signals', async (t) => {
  const { api, store } = setup();
  t.after(() => api.close());
  const record = snapshot();
  record.data.flows = [{ name: aave, incoming: 70, outgoing: 0 }, { name: address, incoming: 0, outgoing: 30 }];
  await store.put(record, 600);
  const response = await api.inject(`${route}/risk-indicators`);
  assert.equal(response.statusCode, 200);
  const risk = response.json<{ score: number; band: string; signals: ReturnType<typeof calculateIndicators>['signals'] }>();
  assert.equal(risk.score, 17);
  assert.equal(risk.band, 'Low');
  assert.equal(risk.signals.length, 6);
  assert.deepEqual(risk.signals.filter(({ detected }) => detected).map(({ name }) => name), ['Counterparty concentration']);
  assert.equal(risk.signals.find(({ name }) => name === 'Repeated transaction timing')?.assessed, false);
});

void test('Retrieval status distinguishes complete, capped and timed-out histories', async (t) => {
  const { api, store } = setup();
  t.after(() => api.close());
  const record = snapshot();
  for (const [coverage, expectedStatus] of [
    [{ complete: true, fetched: 0, limit: 100_000 }, 'retrieved-pages'],
    [{ complete: false, fetched: 100_000, limit: 100_000 }, 'transaction-limit-reached'],
    [{ complete: false, fetched: 4_700, limit: 100_000, timedOut: true }, 'transaction-retrieval-timed-out'],
  ] as const) {
    record.data.transactionCoverage = coverage;
    await store.put(record, 600);
    const response = await api.inject(`${route}/retrieval-status`);
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), {
      source: 'nansen', status: expectedStatus, transactionCoverage: coverage, recordCount: 0,
      periodDays: 2, asOf: timestamp, providerDataCutoff: null,
    });
  }
});

void test('BE-10 failed RPC refresh returns an error and preserves the cached analysis', async (t) => {
  const { api, store } = setup({ accountCheck: async () => { throw new Error('Test RPC unavailable'); } });
  t.after(() => api.close());
  const saved = snapshot();
  await store.put(saved, 600);
  assert.equal((await api.inject({ method: 'POST', url: '/api/v1/analyses', payload: { address } })).json().reused, true);
  const refresh = await api.inject({ method: 'POST', url: `${route}/refresh` });
  assert.equal(refresh.statusCode, 503);
  assert.match(refresh.json<{ error: string }>().error, /^Analysis service is temporarily unavailable/);
  assert.deepEqual(await store.get(id), saved);
});

void test('BE-13 access token and exact frontend origin are enforced', async (t) => {
  const { api, store } = setup({ token: 'test-token' });
  t.after(() => api.close());
  await store.put(snapshot(), 600);
  const url = `/api/v1/analyses/${id}/data`;
  assert.equal((await api.inject(url)).statusCode, 401);
  assert.equal((await api.inject({ url, headers: { authorization: 'Bearer test-token', origin: 'https://other.example' } })).statusCode, 403);
  assert.equal((await api.inject({ url, headers: { authorization: 'Bearer wrong-token', origin: 'https://profiler.example' } })).statusCode, 401);
  const allowed = await api.inject({ url, headers: { authorization: 'Bearer test-token', origin: 'https://profiler.example' } });
  assert.equal(allowed.statusCode, 200);
  assert.equal(allowed.headers['access-control-allow-origin'], 'https://profiler.example');
});

void test('BE-14 the eleventh refresh from the same IP is rate limited', async (t) => {
  const { api, store } = setup();
  t.after(() => api.close());
  await store.put(snapshot(), 600);
  const req = { method: 'POST' as const, url: `${route}/refresh`, remoteAddress: '192.0.2.1' };
  for (let index = 0; index < 10; index++) assert.equal((await api.inject(req)).statusCode, 201);
  const rejected = await api.inject(req);
  assert.equal(rejected.statusCode, 429);
  assert.ok(Number(rejected.headers['retry-after']) > 0);
  assert.equal((await api.inject({ ...req, remoteAddress: '192.0.2.2' })).statusCode, 201);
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

