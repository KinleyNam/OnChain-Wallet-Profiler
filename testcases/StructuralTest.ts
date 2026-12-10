import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classify, isQualifyingHolding, type ClassificationEvidence, type RetainedHolding } from '../server/classification';
import { calculateIndicators } from '../server/indicators';
import type { Movement, Transaction } from '../lib/wallet-data';
import { address, daysAgo, id, timestamp, wallet } from './server-fixtures';

void test('ST-01 profile score thresholds and mandatory conditions', () => {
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

void test('ST-02 all six risk indicators at their trigger boundaries', () => {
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

void test('ST-03 a single transfer does not trigger repetition and token symbols do not identify contracts', () => {
  const data = wallet();
  data.transactions.push({ hash: id, timestamp, type: 'Transfer', protocol: 'No protocol', movements: [], value: 0 } satisfies Transaction);
  function movement(direction: Movement['direction'], tokenAddress: string): Movement {
    return { id, hash: id, timestamp, token: 'SAME', tokenAddress, direction, amount: 1, usd: 0, from: address, to: address, protocol: '', counterparty: '' };
  }
  data.movements = [movement('in', 'contract-a'), ...Array.from({ length: 3 }, () => movement('out', 'contract-b'))];
  assert.equal(calculateIndicators(data).score, 0);
});
