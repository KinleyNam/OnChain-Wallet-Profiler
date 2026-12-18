import { expect, type Page } from '@playwright/test';
import { address, analyzeWallet, evidenceRow, providerErrorDetail, publicHash, selectTab, test } from './browser-fixtures';

async function submitAddress(page: Page, value = address) {
  await page.goto('/profiler/Overview');
  await page.getByRole('textbox', { name: 'Ethereum wallet address' }).fill(value);
  await page.getByRole('button', { name: 'Analyze', exact: true }).click();
}

test('FE-01 analyzes a valid address and reloads the dashboard from a single cached response', async ({ page }) => {
  await analyzeWallet(page);
  await expect(page).toHaveURL(new RegExp(`/profiler/Overview\\?address=${address}`));
  await expect(page.getByRole('heading', { name: 'Behavioral profile' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Export Profile' })).toBeEnabled();
  const reloadRequests: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith('/api/v1/analyses')) reloadRequests.push(`${request.method()} ${path}`);
  });
  const cacheResponse = page.waitForResponse((response) =>
    new URL(response.url()).pathname === '/api/v1/analyses' && response.request().method() === 'POST');
  await page.reload();
  const response = await cacheResponse;
  expect(response.status()).toBe(200);
  expect(await response.json()).toMatchObject({ reused: true, wallet: { address: address.toLowerCase() } });
  await expect(page.getByRole('button', { name: 'Export Profile' })).toBeEnabled();
  expect(reloadRequests).toEqual(['POST /api/v1/analyses']);
});

test.describe('Condition-based profile in the Overview', () => {
  test.use({ scenario: 'dormant' });

  test('Show the assigned dormant profile when there are no positive profile scores', async ({ page }) => {
    await analyzeWallet(page);
    const profileCard = page.locator('.overview-profile-card');
    await expect(profileCard.getByRole('heading', { name: 'Dormant or new wallet' })).toBeVisible();
    await expect(profileCard.getByText('Assigned', { exact: true })).toBeVisible();
    await expect(profileCard.getByText(/No wallet-initiated transactions in 90 days/)).toBeVisible();
    await expect(profileCard.locator('.profile-donut')).toHaveCount(0);
  });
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
    const placeholder = page.locator('.wallet-loading .loading-value').first();
    await expect(placeholder).toHaveCSS('animation-name', 'none');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await expect(placeholder).toHaveCSS('animation-name', 'wallet-loading-shimmer');
    await selectTab(page, 'Risk indicators');
    const gauge = page.locator('.wallet-loading .risk-score-arc');
    await expect.poll(() => gauge.evaluate((arc) => getComputedStyle(arc, '::after').animationName))
      .toBe('wallet-loading-shimmer');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect.poll(() => gauge.evaluate((arc) => getComputedStyle(arc, '::after').animationName)).toBe('none');
  } finally {
    gate.resolve();
  }
  await expect(page.getByText('Loading analysis', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Copy wallet address' })).toBeEnabled();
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

    const month = page.getByRole('button', { name: /^[A-Za-z]+ \d{4}: 2 transactions$/ });
    await month.scrollIntoViewIfNeeded();
    await expect(month).toHaveCSS('animation-name', 'none');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await expect(month).toHaveCSS('animation-name', 'overview-heat-cell-enter');
    await expect(page.locator('.overview-monthly-heatmap')).toHaveCSS('animation-name', 'none');
    const delays = await page.locator('.overview-heat-months > .heat').evaluateAll((cells) =>
      [...new Set(cells.map((cell) => getComputedStyle(cell).animationDelay))]);
    expect(delays.length).toBeGreaterThan(1);
    await month.click();
    await expect(page.getByTitle(/ 14, \d{4}: 1 transactions/)).toHaveCSS('animation-name', 'overview-heat-cell-enter');
    await expect(page.getByTitle(/ 14, \d{4}: 1 transactions/)).toBeVisible();
    await expect(page.getByTitle(/ 21, \d{4}: 1 transactions/)).toBeVisible();
    await page.getByRole('button', { name: 'View daily activity' }).click();
    await expect(page.getByText(/^Showing .+ · UTC$/)).toBeVisible();
    const activityHeatmap = page.locator('.activity-view .overview-monthly-heatmap');
    const activityDay = activityHeatmap.getByTitle(/ 14, \d{4}: 1 transactions/);
    await activityDay.scrollIntoViewIfNeeded();
    await expect(activityHeatmap).toHaveCSS('animation-name', 'none');
    await expect(activityDay).toHaveCSS('animation-name', 'overview-heat-cell-enter');
    const ledgerDates = page.getByRole('table').locator('time[datetime]');
    await expect(ledgerDates).toHaveCount(2);
    await expect(page.getByRole('table').locator('time[datetime*="-14T"][title$="UTC"]')).toBeVisible();
    await expect(page.getByRole('table').locator('time[datetime*="-21T"][title$="UTC"]')).toBeVisible();

    const transactionButton = page.getByRole('table').getByRole('button', { name: /^Inspect transaction / }).first();
    const transactionRow = transactionButton.locator('xpath=ancestor::tr');
    const details = transactionRow.locator('xpath=following-sibling::tr[1]').locator('.transaction-detail');
    await transactionRow.hover();
    await expect(transactionButton).toHaveAttribute('aria-expanded', 'true');
    await expect(details).toBeVisible();
    await details.hover();
    await expect(details).toBeVisible();
    await page.getByRole('heading', { name: 'Transactions', exact: true }).hover();
    await expect(details).toBeHidden();
    await transactionButton.press('Enter');
    await expect(details).toBeVisible();
    await transactionButton.press('Enter');
    await expect(details).toBeHidden();

    await selectTab(page, 'Balances');
    const holding = page.getByRole('button', { name: 'Inspect holding ETH' });
    const holdingPreview = page.locator('.holdings-panel .ledger-preview');
    await holding.hover();
    await expect(holding).toHaveAttribute('aria-expanded', 'true');
    await expect(holdingPreview).toHaveCSS('transition-property', /grid-template-rows/);
    await expect(holdingPreview.getByText('Native ETH')).toBeVisible();
    await page.getByRole('heading', { name: 'Current holdings' }).hover();
    await expect(holdingPreview).toBeHidden();

    await selectTab(page, 'Token movements');
    const movement = page.getByRole('button', { name: /^Inspect ETH transfer / });
    const movementPreview = page.locator('.movements-panel .ledger-preview');
    await movement.hover();
    await expect(movement).toHaveAttribute('aria-expanded', 'true');
    await expect(movementPreview.getByText(publicHash, { exact: true })).toBeVisible();
    await page.getByRole('heading', { name: 'Token movements', exact: true }).hover();
    await expect(movementPreview).toBeHidden();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(movementPreview).toHaveCSS('transition-duration', '0s');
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

test.describe('Chainabuse screening', () => {
  test.use({ scenario: 'abuse-screened' });

  test('Show the entered wallet report and include it in the score', async ({ page }) => {
    await analyzeWallet(page);
    await selectTab(page, 'Risk indicators');
    const screening = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Chainabuse screening' }) });
    await expect(screening.getByText('1 public report found')).toBeVisible();
    await expect(screening.getByText(/fixture-direct.*Unchecked/)).toBeVisible();
    await expect(page.locator('.risk-score-count')).toContainText('2 of 7 indicators triggered');
    await expect(page.getByText('Direct Chainabuse report', { exact: true })).toBeVisible();
    await selectTab(page, 'Profile evidence');
    await expect(evidenceRow(page, 'Direct Chainabuse report').locator('.evidence-alert')).toHaveText('!');
    await expect(evidenceRow(page, 'Long-term holder').locator('.evidence-alert')).toHaveCount(0);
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
