import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analysisIdFor, ETHEREUM_ADDRESS } from '../server/analysis';
import { parsePagination } from '../server/api';
import { buildClassificationEvidence } from '../server/classification-evidence';
import { createNansenAnalysis } from '../server/nansen';
import { extractDefiActions, extractStakingPositions, type PipelineTransaction } from '../server/profile-pipelines';
import { lifetimeDays } from '../lib/lifetime';
import { formatEvidenceValue, quantity, relativeTime, timestamp as formatTimestamp, usd } from '../lib/wallet-data';

const address = '0x' + 'a'.repeat(40);
const timestamp = '2026-11-28T12:00:00.000Z';
const id = analysisIdFor(address, 2);
const dayMs = 86_400_000;
const daysAgo = (days: number) => new Date(Date.parse(timestamp) - days * dayMs).toISOString();

void test('UT-01 Ethereum address validator', () => {
  for (const value of [address, '0x' + 'aB09'.repeat(10), '0x' + '0'.repeat(40)]) {
    assert.ok(ETHEREUM_ADDRESS.test(value), value);
  }
  for (const value of ['', '0x123', '0x' + 'a'.repeat(39), '0x' + 'a'.repeat(41), '0x' + 'g'.repeat(40), address.slice(2), ` ${address}`]) {
    assert.equal(ETHEREUM_ADDRESS.test(value), false, value);
  }
});

void test('UT-02 lifetime transaction range and recent balance window', async (t) => {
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
  const historyStart = new Date(Date.parse(todayUtc) - 89 * dayMs).toISOString().slice(0, 10);
  assert.deepEqual(requested.get('transactions'), { from: '2015-07-30', to: todayUtc });
  assert.deepEqual(requested.get('historical-balances'), { from: historyStart, to: todayUtc });
  assert.equal(lifetimeDays(new Date('2015-07-30T23:59:59Z')), 1);
  assert.equal(lifetimeDays(new Date('2015-07-31T00:00:00Z')), 2);
  assert.equal(record.data.transactions[0]?.timestamp, historyTimestamp);
  assert.equal(record.data.transactionCoverage?.complete, true);
  assert.equal(record.data.enrichmentCoverage.historicalBalances, true);
});

void test('UT-03 pagination defaults, boundaries and malformed values', () => {
  assert.deepEqual(parsePagination({}), { limit: 50, offset: 0 });
  assert.deepEqual(parsePagination({ limit: '1', offset: '0' }), { limit: 1, offset: 0 });
  assert.deepEqual(parsePagination({ limit: '100', offset: '250' }), { limit: 100, offset: 250 });
  for (const query of [
    { limit: '101' }, { limit: '0' }, { limit: '1.5' }, { limit: 'abc' }, { limit: '1e2' },
    { offset: '-1' }, { offset: '' }, { offset: ' ' }, { offset: '1.5' }, { offset: '9007199254740992' },
  ]) assert.equal(parsePagination(query), null, JSON.stringify(query));
});

void test('UT-04 classification evidence deduplicates hashes and qualifies verified wallet activity', () => {
  const tx: PipelineTransaction = {
    hash: '0xabc', timestamp: daysAgo(1), method: 'supply', protocol: 'Aave',
    successful: true, fromAddress: address, tokensSent: [], tokensReceived: [],
  };
  const defiActions = extractDefiActions(address, [
    tx, { ...tx, hash: '0xABC' }, { ...tx, hash: '0xunknown', protocol: 'Unknown' },
    { ...tx, hash: '0xunverified', successful: undefined }, { ...tx, hash: '0xfailed', successful: false },
    { ...tx, hash: '0xother', fromAddress: '0x' + 'b'.repeat(40) },
  ]);
  assert.deepEqual(defiActions.map(({ hash }) => hash), ['0xabc', '0xABC']);

  const evidence = buildClassificationEvidence({
    address, cutoff: timestamp,
    coverage: { transactions30d: true, transactions90d: true, lifetimeTransactions: true, dexTrades30d: true,
      defiActions30d: true, holdingHistory90d: false, stakingPositionsAndDeposits: false },
    transactions: ['0xabc', '0xABC'].map((hash) => ({ hash, timestamp: tx.timestamp, fromAddress: address, successful: true })),
    dexTrades: [], defiActions, holdings: [], stakingPositions: [],
  });
  assert.equal(evidence.activeTrader?.outgoingTransactions, 1);
  assert.deepEqual(evidence.defiParticipant, { transactions: 1, days: 1, protocolIds: ['aave'], actionTypes: ['supply'] });
});

void test('UT-05 formatting handles zero, unavailable values, large amounts and dates', () => {
  assert.equal(usd(0), '$0.00');
  assert.equal(usd(1_234_567.89), '$1,234,567.89');
  assert.equal(quantity(0), '0');
  assert.equal(quantity(1_234_567.125), '1,234,567.125');
  assert.equal(formatEvidenceValue(null), 'Unavailable');
  assert.equal(formatEvidenceValue(0), '0');
  assert.equal(formatEvidenceValue(false), 'No');
  assert.match(formatTimestamp('2026-11-28T15:05:00+03:00'), /^Nov 28, 12:05\sPM$/);
  assert.equal(formatTimestamp('invalid'), 'Invalid Date');
  assert.equal(relativeTime('invalid', Date.parse(timestamp)), 'Unknown');
  assert.equal(relativeTime(daysAgo(1), Date.parse(timestamp)), '1 day ago');
});

void test('UT-06 staking requires a successful wallet-initiated deposit, even when wstETH is held', () => {
  const wrap = {
    hash: id, timestamp: daysAgo(1), method: 'wrap(uint256)', protocol: 'Lido',
    successful: true, fromAddress: address, tokensSent: [], tokensReceived: [],
  };
  const fixture: Parameters<typeof extractStakingPositions>[0] = {
    wallet: address, cutoff: timestamp, historical: [], positions: [],
    balances: [{ tokenAddress: address, symbol: 'wstETH', amount: 1, priceUsd: 1, valueUsd: 1 }],
    transactions: [wrap, { ...wrap, method: 'submit', successful: false },
      { ...wrap, method: 'submit', fromAddress: '0x' + 'b'.repeat(40) }],
  };
  const [position] = extractStakingPositions(fixture);
  assert.equal(position.active, true);
  assert.equal(position.verifiedDepositAt, null);
  assert.equal(position.verifiedDepositHash, null);
  const [verified] = extractStakingPositions({ ...fixture, transactions: [{ ...wrap, method: 'submit' }] });
  assert.equal(verified.verifiedDepositAt, wrap.timestamp);
  assert.equal(verified.verifiedDepositHash, wrap.hash);
});
