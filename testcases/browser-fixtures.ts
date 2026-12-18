import { expect, test as base, type Page } from '@playwright/test';
import { analysisIdFor, type AnalysisRecord } from '../server/analysis';
import { createApi } from '../server/api';
import { classify } from '../server/classification';
import { CLASSIFICATION_RULE_VERSION, MAPPING_VERSION } from '../server/classification-rules';
import { normalizeNansen } from '../server/nansen';
import type { AnalysisStore } from '../server/store';
import type { Movement, Transaction } from '../lib/wallet-data';

export const address = '0x742d35Cc6634C0532925a3b844Bc454e4438f44e';
export const publicHash = '0x6804c229762c56c8c3ce3ca81c484e6aef1b2bc8cd7b5e304f3f661bc8833c8d';
type Scenario = 'standard' | 'recent' | 'empty' | 'provider-error' | 'abuse-screened' | 'dormant';
export const providerErrorDetail = 'fixture-only provider detail';

function analysisFixture(analysisId: string, periodDays: number, partial: boolean, scenario: Scenario): AnalysisRecord {
  const cutoff = new Date().toISOString();
  // Use a public address and hash with controlled balances, activity and coverage.
  const month = new Date(cutoff);
  const previousMonth = (day: number) => new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() - 1, day, 12)).toISOString();
  const timestamp = scenario === 'recent' ? previousMonth(14) : scenario === 'dormant'
    ? new Date(Date.parse(cutoff) - 365 * 86_400_000).toISOString()
    : '2026-06-14T07:49:23.000Z';
  const counterparty = '0x' + 'a'.repeat(40);
  const movement: Movement = {
    id: publicHash + ':out:0', hash: publicHash, timestamp, token: 'ETH', direction: 'out',
    amount: 50_000, usd: 500, from: address, to: counterparty, protocol: 'No protocol', counterparty,
  };
  const transfer: Transaction = {
    hash: publicHash, timestamp, type: 'Transfer', protocol: 'No protocol', movements: [movement],
    value: 500, successful: true, fromAddress: address, toAddress: counterparty,
  };
  const protocolTransaction: Transaction = {
    hash: '0x' + 'b'.repeat(64), timestamp: scenario === 'recent' ? previousMonth(21) : timestamp, type: 'Supply', protocol: 'Aave', value: 100,
    successful: partial ? undefined : true, movements: [],
  };
  const balances = scenario === 'recent' ? [{
    token_address: 'eth', token_symbol: 'ETH', token_name: 'Ether',
    token_amount: 2, price_usd: 1_000, value_usd: 2_000,
  }] : [];
  const data = normalizeNansen(address.toLowerCase(), periodDays, cutoff, balances, []);
  if (scenario !== 'empty') {
    data.transactions = [transfer, protocolTransaction];
    data.movements = [movement];
    for (const transaction of data.transactions) {
      const day = Math.floor((Date.parse(transaction.timestamp) - Date.parse(data.start)) / 86_400_000);
      data.daily[day]++;
    }
    data.firstActivity = timestamp;
    data.lastActivity = protocolTransaction.timestamp;
    data.flows = [
      { name: counterparty, label: 'Centralized exchange', incoming: 0, outgoing: 500 },
      { name: 'Aave', label: 'Lending', incoming: 100, outgoing: 0 },
    ];
    data.protocols = [{ name: 'Aave', type: 'Lending', letter: 'A', color: '#8b74cc', count: 1, share: 100 }];
  }
  data.transactionCoverage = { complete: !partial, fetched: data.transactions.length, limit: partial ? data.transactions.length : 100_000 };
  data.verifiedTransactionCoverage = !partial;

  if (scenario === 'abuse-screened') {
    data.abuseScreening = {
      checkedAt: cutoff,
      direct: { count: 1, report: { id: 'fixture-direct', category: 'Phishing', checked: false } },
    };
  }

  const profiles = classify(scenario === 'dormant' ? {
    cutoff,
    activeTrader: { dexTransactions: 0, outgoingTransactions: 0, tradingDays: 0, tradedTokenIds: [] },
    dormantOrNew: {
      firstActivityKnown: true, firstActivityAt: timestamp,
      lifetimeInitiatedTransactions: 1, initiatedTransactions90d: 0,
    },
  } : partial ? { cutoff } : {
    cutoff,
    activeTrader: { dexTransactions: 0, outgoingTransactions: 1, tradingDays: 0, tradedTokenIds: [] },
    longTermHolder: {
      holdingHistoryComplete: true, recentOutgoingTransactions: 1, recentDexTrades: 0,
      holdings: [{ tokenId: 'ETH', recognised: true, reconstructable: true, startingBalance: 10,
        currentBalance: 10, startingPriceUsd: 100, grossOutgoingUnits: 0, minimumBalance: 10 }],
    },
  });
  const holder = profiles.find(({ name }) => name === 'Long-term holder');
  if (holder?.assigned) {
    holder.relatedTransactionCount = 1;
    holder.relatedTransactions = [{ hash: publicHash, timestamp, label: 'Recent outgoing transaction' }];
  }
  return {
    analysisId, address: data.address, periodDays, network: 'ethereum-mainnet', source: 'nansen',
    status: 'complete', generatedAt: cutoff, analysisCutoff: cutoff, providerDataCutoff: null,
    expiresAt: new Date(Date.parse(cutoff) + 600_000).toISOString(), ruleVersion: CLASSIFICATION_RULE_VERSION,
    mappingVersion: MAPPING_VERSION, primaryProfile: partial ? 'Not enough data to classify' : 'Long-term holder',
    data, profiles,
  };
}

export const test = base.extend<{ partial: boolean; scenario: Scenario; analysisApi: void }>({
  partial: [false, { option: true }],
  scenario: ['standard', { option: true }],
  analysisApi: [async ({ page, partial, scenario }, runTest) => {
    const records = new Map<string, AnalysisRecord>();
    const store: AnalysisStore = {
      get: (id) => Promise.resolve(records.get(id) ?? null),
      put: (record) => { records.set(record.analysisId, record); return Promise.resolve(); },
      ping: () => Promise.resolve(true),
      close: () => Promise.resolve(),
    };
    const api = createApi(store, undefined, {
      idFor: analysisIdFor,
      create: (wallet, days) => {
        expect(wallet.toLowerCase()).toBe(address.toLowerCase());
        if (scenario === 'provider-error') return Promise.reject(new Error(providerErrorDetail));
        return Promise.resolve(analysisFixture(analysisIdFor(wallet, days), days, partial, scenario));
      },
    });
    try {
      await page.route('**/api/v1/**', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        const response = await api.inject({
          method: request.method() === 'POST' ? 'POST' : 'GET',
          url: url.pathname + url.search,
          headers: request.headers(),
          payload: request.postData() ?? undefined,
        });
        await route.fulfill({
          status: response.statusCode,
          contentType: String(response.headers['content-type'] ?? 'application/json'),
          body: response.rawPayload,
        });
      });
      await runTest();
    } finally {
      await api.close();
    }
  }, { auto: true }],
});

export async function analyzeWallet(page: Page) {
  await page.goto('/profiler/Overview');
  await page.getByRole('textbox', { name: 'Ethereum wallet address' }).fill(address);
  const response = page.waitForResponse((item) =>
    new URL(item.url()).pathname === '/api/v1/analyses' && item.request().method() === 'POST');
  await page.getByRole('button', { name: 'Analyze', exact: true }).click();
  expect((await response).ok()).toBe(true);
  await expect(page.getByRole('heading', { name: address, exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy wallet address' })).toBeEnabled();
}

export const selectTab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true }).click();
export const evidenceRow = (page: Page, name: string) =>
  page.getByRole('region', { name: 'Profile evidence' }).locator('details.profile-evidence-row').filter({ hasText: name });

