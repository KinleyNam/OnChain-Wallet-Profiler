import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ETHEREUM_ADDRESS } from '../server/analysis';
import { parsePagination } from '../server/api';
import { buildClassificationEvidence } from '../server/classification-evidence';
import { extractDefiActions, extractStakingPositions, type PipelineTransaction } from '../server/profile-pipelines';
import { decodeAnalysis, encodeAnalysis } from '../server/store';
import { formatEvidenceValue, quantity, relativeTime, timestamp as formatTimestamp, usd } from '../lib/wallet-data';
import { address, daysAgo, id, snapshot, timestamp } from './server-fixtures';

void test('UT-01 Ethereum address validator', () => {
  for (const value of [address, '0x' + 'aB09'.repeat(10), '0x' + '0'.repeat(40)]) {
    assert.ok(ETHEREUM_ADDRESS.test(value), value);
  }
  for (const value of ['', '0x123', '0x' + 'a'.repeat(39), '0x' + 'a'.repeat(41), '0x' + 'g'.repeat(40), address.slice(2), ` ${address}`]) {
    assert.equal(ETHEREUM_ADDRESS.test(value), false, value);
  }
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

void test('UT-08 cache compression round-trips optional fields and Unicode', () => {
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
