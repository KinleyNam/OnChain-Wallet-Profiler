import { expect, type Page } from '@playwright/test';
import { address, analyzeWallet, evidenceRow, providerErrorDetail, publicHash, selectTab, test } from './browser-fixtures';

async function submitAddress(page: Page, value = address) {
  await page.goto('/profiler/Overview');
  await page.getByRole('textbox', { name: 'Ethereum wallet address' }).fill(value);
  await page.getByRole('button', { name: 'Analyze', exact: true }).click();
}

test('FE-01 submitting a valid Ethereum address loads the wallet dashboard', async ({ page }) => {
  await analyzeWallet(page);
  await expect(page).toHaveURL(new RegExp(`/profiler/Overview\\?address=${address}`));
  await expect(page.getByRole('heading', { name: 'Behavioral profile' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Export Profile' })).toBeEnabled();
});

test('FE-02 malformed addresses are rejected before sending an analysis request', async ({ page }) => {
  let requests = 0;
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/v1/analyses' && request.method() === 'POST') requests++;
  });
  for (const input of ['0x123', '0x' + 'g'.repeat(40)]) {
    await submitAddress(page, input);
    await expect(page.getByRole('alert')).toContainText('Enter a valid Ethereum address');
    await expect(page.getByText('Loading analysis')).toHaveCount(0);
  }
  expect(requests).toBe(0);
});

test('FE-03 the evidence view identifies lifetime scope and observed coverage', async ({ page }) => {
  await analyzeWallet(page);
  await selectTab(page, 'Profile evidence');
  await page.getByText('Data coverage and methodology', { exact: true }).click();
  await expect(page.getByText('Analysis scope', { exact: true })).toBeVisible();
  await expect(page.getByText(/Full lifetime · available records from Jun 14, 2026 to /)).toBeVisible();
  await expect(page.getByText('Balance snapshots (last 90 days)', { exact: true })).toBeVisible();
  expect(new URL(page.url()).searchParams.has('period')).toBe(false);
});

test('FE-04 a pending API request shows loading feedback until results arrive', async ({ page }) => {
  const gate = Promise.withResolvers<void>();
  await page.route('**/api/v1/analyses', async (route) => {
    await gate.promise;
    await route.fallback();
  });
  try {
    await submitAddress(page);
    await expect(page.getByText('Loading analysis', { exact: true })).toBeVisible();
    await expect(page.getByRole('tabpanel')).toHaveAttribute('aria-busy', 'true');
    await expect(page.getByRole('button', { name: 'Copy wallet address' })).toBeDisabled();
  } finally {
    gate.resolve();
  }
  await expect(page.getByText('Loading analysis', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Copy wallet address' })).toBeEnabled();
});

test('FE-05 the dashboard renders summary metrics, profiles, indicators and activity', async ({ page }) => {
  await analyzeWallet(page);
  await expect(page.getByText('Total balance', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Long-term holder', exact: true })).toBeVisible();
  await expect(page.getByText('Activity signals detected', { exact: true })).toBeVisible();
  await selectTab(page, 'Risk indicators');
  await expect(page.getByRole('heading', { name: 'Risk score' })).toBeVisible();
  await selectTab(page, 'Activity');
  await expect(page.getByRole('heading', { name: 'Transactions', exact: true })).toBeVisible();
  const deposit = page.getByRole('row').filter({ has: page.getByRole('cell', { name: 'Deposit', exact: true }) });
  await expect(deposit.getByRole('button', { name: 'Aave', exact: true })).toBeVisible();
});

test.describe('Confirmed dates on charts and in the ledger', () => {
  test.use({ scenario: 'recent' });

  test('FE-06 weekly activity, heatmap drill-down and ledger reflect multiple UTC dates', async ({ page }) => {
    await analyzeWallet(page);
    await expect(page.getByRole('heading', { name: 'Weekly transactions' })).toBeVisible();
    await expect(page.locator('.overview-weekly-chart .recharts-bar-rectangle').first()).toBeVisible();
    await page.getByRole('button', { name: 'USD volume' }).click();
    await expect(page.getByRole('heading', { name: 'Weekly volume' })).toBeVisible();
    await expect(page.locator('.overview-weekly-chart .recharts-bar-rectangle').first()).toBeVisible();

    await page.getByRole('button', { name: /^[A-Za-z]+ \d{4}: 2 transactions$/ }).click();
    await expect(page.getByTitle(/ 14, \d{4}: 1 transactions/)).toBeVisible();
    await expect(page.getByTitle(/ 21, \d{4}: 1 transactions/)).toBeVisible();
    await page.getByRole('button', { name: 'View daily activity' }).click();
    await expect(page.getByText(/^Showing .+ · UTC$/)).toBeVisible();
    const ledgerDates = page.getByRole('table').locator('time[datetime]');
    await expect(ledgerDates).toHaveCount(2);
    await expect(page.getByRole('table').locator('time[datetime*="-14T"][title$="UTC"]')).toBeVisible();
    await expect(page.getByRole('table').locator('time[datetime*="-21T"][title$="UTC"]')).toBeVisible();
  });
});

test.describe('Incomplete and empty snapshot', () => {
  test.use({ partial: true, scenario: 'empty' });

  test('FE-07 partial history and empty movements have visible warnings and empty states', async ({ page }) => {
    await analyzeWallet(page);
    await expect(page.getByText(/Transaction limit reached.*charts are partial/)).toBeVisible();
    await selectTab(page, 'Token movements');
    await expect(page.getByText('No token movements match these filters.')).toBeVisible();
    await expect(page.getByText('No token movements were returned.')).toBeVisible();
    await selectTab(page, 'Profile evidence');
    await expect(evidenceRow(page, 'Long-term holder').locator('.evidence-status')).toHaveText('Not enough data');
  });
});

test.describe('Provider unavailable', () => {
  test.use({ scenario: 'provider-error' });

  test('FE-08 a provider failure displays a safe error and allows retry', async ({ page }) => {
    const failed = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/v1/analyses'
      && response.request().method() === 'POST' && response.status() === 503);
    await submitAddress(page);
    await failed;
    const alert = page.getByRole('alert');
    await expect(alert.getByRole('heading', { name: 'Analysis unavailable' })).toBeVisible();
    await expect(alert).toContainText('Analysis service is temporarily unavailable.');
    await expect(alert).not.toContainText(providerErrorDetail);
    const retried = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/v1/analyses'
      && response.request().method() === 'POST' && response.status() === 503);
    await page.getByRole('button', { name: 'Try again' }).click();
    await retried;
  });
});

test('FE-09 analysis controls work on desktop and mobile without page overflow', async ({ page }) => {
  await analyzeWallet(page);
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.getByRole('textbox', { name: 'Ethereum wallet address' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Analyze', exact: true })).toBeVisible();
    await selectTab(page, 'Activity');
    await expect(page.getByRole('heading', { name: 'Transactions', exact: true })).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
    await selectTab(page, 'Overview');
  }
});

test('FE-10 wallet identity and its supporting transaction can be inspected', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await analyzeWallet(page);
  await expect(page.getByRole('heading', { name: address, exact: true })).toHaveAttribute('title', /Available history/);
  await page.getByRole('button', { name: 'Copy wallet address' }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(address);
  await selectTab(page, 'Profile evidence');
  const holder = evidenceRow(page, 'Long-term holder');
  await holder.locator('summary').first().click();
  const proof = holder.locator('.proof-transaction');
  await proof.locator('summary').click();
  await expect(proof.locator('.proof-transaction-body code').first()).toHaveText(publicHash);
  await expect(proof.locator('.proof-transaction-body')).toContainText(`From ${address}`);
});
