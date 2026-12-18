import { expect } from '@playwright/test';
import { analyzeWallet, evidenceRow, publicHash, selectTab, test } from './browser-fixtures';

test('UAT-01 submit a wallet and inspect the analysis and evidence', async ({ page }) => {
  await analyzeWallet(page);
  await expect(page.getByRole('heading', { name: 'Behavioral profile' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Long-term holder', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'View all rules' }).click();
  const holder = evidenceRow(page, 'Long-term holder');
  await holder.locator('summary').first().click();
  await expect(holder.getByText(/Matched rules.*LH1/)).toBeVisible();
});

test('UAT-02 navigate between analysis views and inspect their content', async ({ page }) => {
  await analyzeWallet(page);
  for (const [tab, route, content] of [
    ['Activity', 'Activity', 'Transactions'],
    ['Token movements', 'Token-movements', 'Movement summary'],
    ['Counterparties', 'Counterparties', 'Centralized exchange'],
    ['Profile evidence', 'Profile-evidence', 'Profile evidence'],
    ['Overview', 'Overview', 'Behavioral profile'],
  ]) {
    await selectTab(page, tab);
    await expect(page).toHaveURL(new RegExp(`/profiler/${route}\\?address=`));
    await expect(page.getByRole('tab', { name: tab, exact: true })).toHaveAttribute('aria-selected', 'true');
    const panel = page.getByRole('tabpanel');
    await expect(panel.getByText(content, { exact: true }).first()).toBeVisible();
    if (tab === 'Counterparties') {
      await expect(panel.getByRole('row')).toHaveCount(2);
      await expect(panel.getByRole('cell', { name: '1', exact: true })).toBeVisible();
      await panel.getByRole('button', { name: /^View transactions for 0x/ }).click();
      const dialog = page.getByRole('dialog', { name: 'Centralized exchange' });
      const transaction = dialog.getByRole('button', { name: `Inspect transaction ${publicHash}` });
      await transaction.hover();
      await expect(transaction).toHaveAttribute('aria-expanded', 'true');
      await expect(dialog.getByText('Transaction details', { exact: true })).toBeVisible();
      await dialog.getByRole('heading', { name: 'Centralized exchange' }).hover();
      await expect(transaction).toHaveAttribute('aria-expanded', 'false');
      await expect(dialog.getByText('Transaction details', { exact: true })).toBeHidden();
      await page.keyboard.press('Escape');
    }
  }
  await page.goto(`/profiler/Protocols-used${new URL(page.url()).search}`);
  await expect(page).toHaveURL(/\/profiler\/Counterparties\?address=/);
  await expect(page.getByRole('tabpanel').getByText('Centralized exchange', { exact: true })).toBeVisible();
});

test('UAT-03 display assigned, not assigned and not assessed statuses with evidence', async ({ page }) => {
  await analyzeWallet(page);
  await selectTab(page, 'Profile evidence');
  await expect(evidenceRow(page, 'Long-term holder').locator('.evidence-status')).toHaveText('100/100 · Assigned');
  const trader = evidenceRow(page, 'Active trader');
  await expect(trader.locator('.evidence-status')).toHaveText('0/100 · Not assigned');
  await expect(trader.getByText(/0 verified swaps on 0 days/)).toBeVisible();
  const staking = evidenceRow(page, 'Staking participant');
  await expect(staking.locator('.evidence-status')).toHaveText('Not enough data');
  await staking.locator('summary').first().click();
  await expect(staking.getByText(/Missing inputs:/)).toBeVisible();
});

test('UAT-04 show the risk band and all detected, passed and unassessed signals', async ({ page }) => {
  await analyzeWallet(page);
  await selectTab(page, 'Risk indicators');
  await expect(page.getByRole('heading', { name: 'Risk score' })).toBeVisible();
  await expect(page.locator('.risk-score-gauge .overview-count-final')).toHaveText('14');
  await expect(page.locator('.risk-score-badge')).toHaveText('Low risk');
  await expect(page.locator('.risk-score-count')).toContainText('of 7 indicators triggered');
  await expect(page.locator('.risk-triggered-list li')).toHaveText([/Counterparty concentration.*83%/]);
  await expect(page.locator('.risk-checks-list li')).toHaveText([
    /Transaction burst/, /Rapid movement of received funds/, /Daily volume increase/,
  ]);
  await expect(page.getByRole('heading', { name: 'Insufficient data' })).toBeVisible();
  await expect(page.locator('.risk-unassessed li')).toHaveText(['Repetitive transaction pattern', 'Repeated transaction timing']);
});

test('UAT-05 open a related transaction and compare the hash and explanation', async ({ page }) => {
  await analyzeWallet(page);
  await selectTab(page, 'Profile evidence');
  const holder = evidenceRow(page, 'Long-term holder');
  await holder.locator('summary').first().click();
  await expect(holder.getByRole('heading', { name: 'Supporting transactions (1)' })).toBeVisible();
  const proof = holder.locator('details.proof-transaction');
  await expect(proof.locator('summary')).toContainText('Recent outgoing transaction');
  await proof.locator('summary').click();
  const details = proof.locator('.proof-transaction-body');
  await expect(details.locator('code').first()).toHaveText(publicHash);
  await expect(details).toContainText('Successful receipt');
  await expect(details).toContainText('Sent 50,000 ETH');
});

test.describe('Partial analysis', () => {
  test.use({ partial: true });

  test('UAT-06 disclose capped history and show the unassessed profile status', async ({ page }) => {
    await analyzeWallet(page);
    await expect(page.getByText(/Transaction limit reached.*2 fetched transactions.*charts are partial/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Not enough data to classify' })).toBeVisible();
    await selectTab(page, 'Profile evidence');
    const holder = evidenceRow(page, 'Long-term holder');
    await expect(holder.locator('.evidence-status')).toHaveText('Not enough data');
    await expect(holder.getByText(/Not enough data to verify historical token balances/)).toBeVisible();
    await holder.locator('summary').first().click();
    await expect(holder.getByText(/Missing inputs:.*holdings/)).toBeVisible();
  });
});

// After the client demonstration, record the release version, reviewer, date,
// acceptance decision, any conditions or open issues, and the client's sign-off.
test.skip('UAT-07 client demonstration, acceptance conditions and sign-off require a reviewer', () => {});
