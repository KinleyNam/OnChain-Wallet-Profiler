import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PDFDocument } from 'pdf-lib';
import { createClient } from 'redis';
import { type AnalysisRecord, type ProfileResult } from '../server/analysis';
import { assessAbuse, ChainabuseClient, chainabuseKeysFromEnv } from '../server/abuse-screening';
import { fetchVerifiedReceipts } from '../server/alchemy';
import { createApi } from '../server/api';
import { classify } from '../server/classification';
import { buildClassificationEvidence } from '../server/classification-evidence';
import { createEtherscanAnalysis } from '../server/etherscan';
import { calculateIndicators } from '../server/indicators';
import { createNansenAnalysis } from '../server/nansen';
import { connectRedis, decodeAnalysis, encodeAnalysis, type AnalysisStore } from '../server/store';
import { createWalletAnalysis } from '../server/wallet-provider';
import { lifetimeDays } from '../lib/lifetime';
import type { Movement, Transaction } from '../lib/wallet-data';
import { address, id, route, snapshot, timestamp } from './server-fixtures';

void test('IT-01 lifetime transaction range and recent balance window', async (t) => {
  const requested = new Map<string, { from: string; to: string }>();
  const historyTimestamp = '2015-07-30T15:00:00.000Z';
  const lifetimeTx = {
    transaction_hash: '0x' + '2'.repeat(64), block_timestamp: historyTimestamp, method: 'Transfer',
    tokens_sent: [], tokens_received: [], volume_usd: 0,
  };
  t.mock.method(globalThis, 'fetch', (url: string, options: RequestInit) => {
    assert.ok(typeof options.body === 'string');
    const endpoint = new URL(url).pathname.split('/').at(-1)!;
    const { date } = JSON.parse(options.body) as { date?: { from: string; to: string } };
    if (date) requested.set(endpoint, date);
    return Promise.resolve(Response.json({ data: endpoint === 'transactions' ? [lifetimeTx] : [] }));
  });
  const record = await createNansenAnalysis(address, lifetimeDays(), 'mock-key');
  const todayUtc = record.data.asOf.slice(0, 10);
  const historyStart = new Date(Date.parse(todayUtc) - 89 * 86_400_000).toISOString().slice(0, 10);
  assert.deepEqual(requested.get('transactions'), { from: '2015-07-30', to: todayUtc });
  assert.deepEqual(requested.get('historical-balances'), { from: historyStart, to: todayUtc });
  assert.equal(lifetimeDays(new Date('2015-07-30T23:59:59Z')), 1);
  assert.equal(lifetimeDays(new Date('2015-07-31T00:00:00Z')), 2);
  assert.equal(record.data.transactions[0]?.timestamp, historyTimestamp);
  assert.equal(record.data.transactionCoverage?.complete, true);
  assert.equal(record.data.enrichmentCoverage.historicalBalances, true);
});

void test('Nansen reads and normalizes more than 100,000 lifetime transactions', async (t) => {
  let transactionPages = 0;
  const blockTimestamp = new Date(Date.now() - 60_000).toISOString();
  t.mock.method(globalThis, 'fetch', (url: string, options: RequestInit) => {
    if (!url.endsWith('/transactions')) return Promise.resolve(Response.json({ data: [] }));
    assert.ok(typeof options.body === 'string');
    const { pagination: { page, per_page } } = JSON.parse(options.body);
    assert.equal(page, ++transactionPages);
    assert.equal(per_page, 100);
    const lastPage = page === 1001;
    const rows = Array.from({ length: lastPage ? 1 : per_page }, (_, index) => ({
      transaction_hash: '0x' + ((page - 1) * per_page + index).toString(16).padStart(64, '0'),
      block_timestamp: blockTimestamp, method: 'Transfer', tokens_sent: [], tokens_received: [], volume_usd: 0,
    }));
    return Promise.resolve(Response.json({ data: rows, pagination: { is_last_page: lastPage } }));
  });

  const record = await createNansenAnalysis(address, lifetimeDays(), 'mock-key');
  assert.equal(transactionPages, 1001);
  assert.equal(record.data.transactions.length, 100_001);
  assert.deepEqual(record.data.transactionCoverage, {
    complete: true, limit: null, fetched: 100_001, timedOut: undefined,
  });
});

void test('Nansen historical balances retain records beyond the former 10,000-record limit', async (t) => {
  const pages: number[] = [];
  t.mock.method(globalThis, 'fetch', (url: string, options: RequestInit) => {
    if (!url.endsWith('/historical-balances')) return Promise.resolve(Response.json({ data: [] }));
    assert.ok(typeof options.body === 'string');
    const { pagination: { page, per_page } } = JSON.parse(options.body);
    pages.push(page);
    const lastPage = page === 11;
    const row = {
      block_timestamp: timestamp, token_address: address, token_symbol: 'TOKEN',
      token_amount: lastPage ? 11 : 1, value_usd: 1,
    };
    return Promise.resolve(Response.json({
      data: Array.from({ length: lastPage ? 1 : per_page }, () => row),
      pagination: { is_last_page: lastPage },
    }));
  });

  const record = await createNansenAnalysis(address, lifetimeDays(), 'mock-key');
  assert.deepEqual(pages, Array.from({ length: 11 }, (_, index) => index + 1));
  assert.equal(record.data.enrichmentCoverage.historicalBalances, true);
  assert.equal(record.data.historicalBalances.length, 10_001);
  assert.equal(record.data.historicalBalances.at(-1)?.amount, 11);
});

void test('Wallet analysis starts independent lookups before history finishes and verifies receipts as pages arrive', { timeout: 5_000 }, async (t) => {
  const firstHash = '0x' + 'a'.repeat(64);
  const secondHash = '0x' + 'b'.repeat(64);
  const discovered = new Set<string>();
  const receiptRequests: string[] = [];
  let markEarlyLookups!: () => void;
  const earlyLookups = new Promise<void>((resolve) => { markEarlyLookups = resolve; });
  let markFirstReceipt!: () => void;
  const firstReceipt = new Promise<void>((resolve) => { markFirstReceipt = resolve; });
  const timestamp = new Date(Date.now() - 60_000).toISOString();
  const row = (hash: string) => ({
    transaction_hash: hash, block_timestamp: timestamp, method: 'Transfer',
    tokens_sent: [], tokens_received: [], volume_usd: 0,
  });
  t.mock.method(globalThis, 'fetch', async (input: string | URL, options: RequestInit) => {
    const url = new URL(input);
    const endpoint = url.pathname.split('/').at(-1)!;
    discovered.add(endpoint);
    if (discovered.has('reports') && discovered.has('historical-balances') &&
        discovered.has('counterparties') && discovered.has('pnl-summary') &&
        discovered.has('defi-holdings') && discovered.has('dex-trades')) markEarlyLookups();

    if (url.hostname === 'api.chainabuse.com') return Response.json({ count: 0, reports: [] });
    if (url.hostname === 'rpc.example') {
      assert.ok(typeof options.body === 'string');
      const requests = JSON.parse(options.body) as Array<{ id: number; params: [string] }>;
      receiptRequests.push(...requests.map(({ params: [hash] }) => hash));
      if (receiptRequests.includes(firstHash)) markFirstReceipt();
      return Response.json(requests.map(({ id, params: [hash] }) => ({
        id, result: { transactionHash: hash, from: address, to: null, status: '0x1' },
      })));
    }
    if (endpoint !== 'transactions') return Response.json({ data: [] });
    assert.ok(typeof options.body === 'string');
    const { pagination } = JSON.parse(options.body) as { pagination: { page: number } };
    if (pagination.page === 1) {
      await earlyLookups;
      return Response.json({ data: [row(firstHash)], pagination: { is_last_page: false } });
    }
    await firstReceipt;
    return Response.json({ data: [row(firstHash), row(secondHash)], pagination: { is_last_page: true } });
  });
  const record = await createWalletAnalysis(address, lifetimeDays(), {
    nansenKey: 'mock-key', chainabuseKey: 'mock-key', ethereumRpcUrl: 'https://rpc.example',
  });
  assert.deepEqual(receiptRequests, [firstHash, secondHash]);
  assert.equal(record.data.verifiedTransactionCoverage, true);
  assert.equal(record.data.transactions.length, 2);
  assert.ok(record.data.transactions.every(({ successful }) => successful));
  assert.deepEqual(record.data.abuseScreening?.direct, { count: 0 });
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
    if (!url.endsWith('/transactions')) return Response.json({ data: [] });
    assert.ok(typeof options.body === 'string');
    const { pagination } = JSON.parse(options.body) as { pagination: { page: number } };
    if (pagination.page === 1) return Response.json({ data: [tx], pagination: { is_last_page: false } });
    controller.abort();
    throw controller.signal.reason;
  });
  const record = await createNansenAnalysis(address, 2, 'mock-key', 'https://rpc.example', controller.signal);
  assert.deepEqual(record.data.transactionCoverage, { complete: false, limit: null, fetched: 1, timedOut: true });
  assert.equal(record.data.balanceSnapshotAvailable, true);
  assert.equal(record.data.transactions[0]?.hash, tx.transaction_hash);
  assert.equal(record.data.transactions[0]?.successful, true);
});

function setup(options: {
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
  });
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
  const { api, store } = setup();
  const lookup = t.mock.method(store, 'get');
  const write = t.mock.method(store, 'put');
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
  const readsBeforeReload = lookup.mock.callCount();
  const bundle = await api.inject({ ...create, payload: { address, includeResults: true } });
  assert.equal(bundle.statusCode, 200);
  const result = bundle.json();
  assert.equal(result.reused, true);
  assert.equal(lookup.mock.callCount() - readsBeforeReload, 1);
  assert.equal(write.mock.callCount(), 1);
  assert.deepEqual(result.wallet, (await api.inject(`${route}/data`)).json().wallet);
  assert.deepEqual(result.profiles, (await api.inject(`${route}/profiles`)).json());
  assert.deepEqual(result.indicators, (await api.inject(`${route}/risk-indicators`)).json());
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

void test('BE-11 Redis applies TTL and falls back during a disconnect or stalled read', { timeout: 5_000 }, async (t) => {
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
  let stalling = false;
  const lookup = t.mock.method(client, 'get', (key: string) =>
    stalling ? new Promise<string | null>(() => {}) : Promise.resolve(remote.get(key) ?? null));
  t.mock.method(client, 'set', (key: string, value: string, options: { expiration: { value: number } }) => {
    if (stalling) return new Promise<string>(() => {});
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
  ready = true;
  assert.equal(await store.get(id), null);
  ready = false;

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
  stalling = true;
  const localOnly = { ...records[20], analysisId: 'f'.repeat(32) };
  await store.put(localOnly, 590);
  assert.deepEqual(await store.get(localOnly.analysisId), localOnly);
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
  assert.equal((await PDFDocument.load(pdf.rawPayload)).getPageCount(), 3);

  record.data.transactions = Array.from({ length: 8 }, (_, index) => ({
    hash: `0x${String(index + 1).padStart(64, '0')}`,
    timestamp: new Date(Date.parse(timestamp) + index * 1_000).toISOString(),
    type: 'Transfer', protocol: 'No protocol', movements: [], value: 0,
  }));
  record.profiles = [{
    name: 'Active trader', assigned: true, status: 'ASSIGNED', score: 80, threshold: 60,
    evidence: 'Verified trading activity met the assignment threshold.', dataCoverage: 'complete', missingInputs: [],
    matchedRules: [{ id: 'AT1', points: 30 }], variables: { dex_transactions: 10 },
    relatedTransactions: [{ hash: record.data.transactions[0].hash, timestamp, label: 'Verified swap' }],
  }];
  await store.put(record, 600);
  const detailed = await api.inject(`${route}/export?format=pdf`);
  assert.equal(detailed.statusCode, 200);
  const [overview, indicators, evidence] = (await PDFDocument.load(detailed.rawPayload)).getPages();
  assert.equal(overview.node.Annots()?.size(), 1);
  assert.equal(indicators.node.Annots()?.size() ?? 0, 0);
  assert.equal(evidence.node.Annots()?.size() ?? 0, 0);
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

void test('Risk endpoint returns the score, band and detected or unavailable signals', async (t) => {
  const { api, store } = setup();
  t.after(() => api.close());
  const record = snapshot();
  record.data.flows = [{ name: aave, incoming: 70, outgoing: 0 }, { name: address, incoming: 0, outgoing: 30 }];
  await store.put(record, 600);
  const response = await api.inject(`${route}/risk-indicators`);
  assert.equal(response.statusCode, 200);
  const risk = response.json<{ score: number; band: string; signals: ReturnType<typeof calculateIndicators>['signals'] }>();
  assert.equal(risk.score, 14);
  assert.equal(risk.band, 'Low');
  assert.equal(risk.signals.length, 7);
  assert.deepEqual(risk.signals.filter(({ detected }) => detected).map(({ name }) => name), ['Counterparty concentration']);
  assert.equal(risk.signals.find(({ name }) => name === 'Repeated transaction timing')?.assessed, false);
});

void test('Chainabuse screens only the entered address and applies a direct report once', async (t) => {
  const { api, store } = setup();
  t.after(() => api.close());
  const record = snapshot();
  const counterparty = '0x' + 'b'.repeat(40);
  record.data.flows = [{ name: counterparty, incoming: 1, outgoing: 0 }];
  let count = 3;
  let lookups = 0;
  t.mock.method(globalThis, 'fetch', async (url: string | URL, options: RequestInit) => {
    const request = new URL(url);
    assert.equal(request.hostname, 'api.chainabuse.com');
    assert.equal(request.searchParams.get('address'), address);
    assert.equal(request.searchParams.get('chain'), 'ETH');
    assert.equal(new Headers(options.headers).get('authorization'), 'Basic ' + Buffer.from('fixture:fixture').toString('base64'));
    lookups++;
    return Response.json({
      count, reports: count ? [{ id: 'fixture-report', scamCategory: 'Phishing', checked: false }] : [],
    });
  });
  record.data.abuseScreening = await assessAbuse(record.address, 'fixture');
  assert.equal(lookups, 1);
  await store.put(record, 600);
  const response = await api.inject(route + '/risk-indicators');
  assert.equal(response.statusCode, 200);
  const indicators = response.json<ReturnType<typeof calculateIndicators>>();
  assert.deepEqual(indicators.abuseScreening, record.data.abuseScreening);
  assert.equal(indicators.signals.length, 7);
  assert.equal(indicators.signals.at(-1)?.name, 'Direct Chainabuse report');
  assert.equal(indicators.signals.at(-1)?.detected, true);
  const otherHits = indicators.signals.slice(0, -1).filter(({ detected }) => detected).length;
  assert.equal(indicators.score, Math.round((otherHits + 1) * 100 / 7));
  assert.equal((await api.inject(route + '/export?format=pdf')).statusCode, 200);
  assert.equal(lookups, 1);

  count = 0;
  record.data.abuseScreening = await assessAbuse(record.address, 'fixture');
  assert.equal(lookups, 2);
  assert.equal(calculateIndicators(record.data).signals.at(-1)?.detected, false);
});

void test('Chainabuse tries the five configured keys in order and skips rate-limited keys until Retry-After', async (t) => {
  const keys = chainabuseKeysFromEnv({
    CHAINABUSE_API_KEY5: 'fixture-5',
    CHAINABUSE_API_KEY1: ' fixture-1 ',
    CHAINABUSE_API_KEY2: 'fixture-2',
    CHAINABUSE_API_KEY_3: 'fixture-3',
    CHAINABUSE_API_KEY4: 'fixture-4',
    CHAINABUSE_API_KEY6: 'fixture-5',
  });
  assert.deepEqual(keys, ['fixture-1', 'fixture-2', 'fixture-3', 'fixture-4', 'fixture-5']);
  const client = new ChainabuseClient(keys);
  const attempted: string[] = [];
  const start = Date.parse(timestamp);
  let now = start;
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'fetch', async (url: URL, options: RequestInit) => {
    assert.equal(url.searchParams.get('address'), address);
    const auth = new Headers(options.headers).get('Authorization')!;
    const key = Buffer.from(auth.slice('Basic '.length), 'base64').toString().split(':')[0];
    attempted.push(key);
    return key === keys[4] || now > start
      ? Response.json({ count: 0, reports: [] })
      : new Response(null, { status: 429, headers: { 'Retry-After': '120' } });
  });

  assert.deepEqual((await assessAbuse(address, client)).direct, { count: 0 });
  assert.deepEqual(attempted, keys);
  assert.deepEqual((await assessAbuse(address, client)).direct, { count: 0 });
  assert.equal(attempted.at(-1), keys[4]);
  assert.equal(attempted.length, 6);
  now += 120_000;
  assert.deepEqual((await assessAbuse(address, client)).direct, { count: 0 });
  assert.equal(attempted.at(-1), keys[0]);
  assert.equal(attempted.length, 7);
});

void test('A Chainabuse quota error adds no points and produces no screening result', async (t) => {
  const { data } = snapshot();
  let lookups = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    lookups++;
    return new Response(null, { status: 429 });
  });
  data.abuseScreening = await assessAbuse(data.address, 'fixture');
  assert.equal(lookups, 1);
  const risk = calculateIndicators(data);
  assert.equal(risk.score, 0);
  assert.equal(risk.abuseScreening, undefined);
  assert.equal(risk.signals.at(-1)?.detected, false);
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
