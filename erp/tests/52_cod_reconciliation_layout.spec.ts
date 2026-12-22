import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';

const BASE_URL = process.env.PLAYWRIGHT_BASE_URL ?? 'http://localhost:3003';
const OWNER_EMAIL = 'owner@dilani-ayurwellness.lk';
const OWNER_PASSWORD = 'owner123!';
const FIXTURE = path.resolve('tests', 'fixtures', 'reconciliation', 'trans-express-invoice-selected.csv');

async function login(page: Page) {
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => {
    const form = document.querySelector('form');
    return !!form && Object.getOwnPropertyNames(form).some((k) => k.startsWith('__reactProps$'));
  });
  await page.getByLabel('Email address').fill(OWNER_EMAIL);
  await page.getByLabel('Password').fill(OWNER_PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL(/\/dashboard/, { timeout: 60_000 });
}

test.describe.configure({ timeout: 180_000 });

test('COD Reconciliation checks and settles from one upload and keeps the COD Ledger tab', async ({
  page,
}) => {
  await login(page);
  await page.goto(`${BASE_URL}/delivery/reconciliation`, { waitUntil: 'domcontentloaded' });

  await expect(page.getByRole('heading', { name: 'COD Reconciliation' })).toBeVisible({
    timeout: 45_000,
  });
  await expect(page.getByTestId('recon-tab-check')).toHaveAttribute('data-state', 'active');
  await expect(page.getByTestId('recon-tab-ledger')).toBeVisible();
  await expect(page.getByText('Statement check & settle', { exact: true })).toBeVisible();
  await expect(page.getByText('Prerequisites', { exact: true })).toBeVisible();
  await expect(page.getByText('Pending COD', { exact: true })).toBeVisible();
  await expect(page.getByText('COD accounts', { exact: true })).toBeVisible();

  // One upload runs both the parse preview and the dry-run compare.
  await page.locator('#reconciliation-statement-file').setInputFiles(FIXTURE);
  await expect(page.getByText(/11 parsed rows/i)).toBeVisible({ timeout: 45_000 });
  await expect(page.getByText('System deliveries', { exact: true })).toBeVisible();
  await expect(page.getByText(/Sheet covers 2026-07-02/)).toBeVisible();
  await expect(page.getByText(/1 duplicate/)).toBeVisible();
  await expect(page.getByText('Matched', { exact: true }).first()).toBeVisible();
  await expect(page.getByLabel('Filter comparison by status')).toBeVisible();
  const notInSystemGroup = page
    .getByTestId('comparison-cards')
    .getByTestId('comparison-group-MISSING_IN_SYSTEM');
  await expect(notInSystemGroup).toBeVisible();
  await expect(notInSystemGroup).toHaveAttribute('aria-expanded', 'true');
  await notInSystemGroup.click();
  await expect(notInSystemGroup).toHaveAttribute('aria-expanded', 'false');
  await notInSystemGroup.click();
  await expect(notInSystemGroup).toHaveAttribute('aria-expanded', 'true');
  await page.getByLabel('Filter comparison by status').selectOption('DUPLICATE_IN_STATEMENT');
  await expect(
    page.getByTestId('comparison-cards').getByText(/Waybill appears more than once/),
  ).toBeVisible();
  await page.getByLabel('Filter comparison by status').selectOption('ALL');
  await expect(page.getByRole('button', { name: 'Confirm import & settle' })).toBeVisible();
  await expect(page.getByText('Recent imports', { exact: true })).toBeVisible();
  await expect(page.getByText('Latest import', { exact: true })).toBeVisible();
  await expect(page.getByText(/Older imports \(\d+\)/)).toBeVisible();

  // Nothing is settled until the operator explicitly confirms the import.
  await page.getByTestId('recon-tab-ledger').click();
  await expect(page).toHaveURL(/tab=ledger/);
  await expect(page.getByTestId('recon-tab-ledger')).toHaveAttribute('data-state', 'active');
  await expect(page.getByRole('textbox', { name: 'Search COD ledger' })).toBeVisible();
  await expect(page.getByLabel('Ledger status filter')).toBeVisible();
  await expect(page.getByLabel('Ledger status filter')).toContainText('All statuses');
  await expect(page.getByLabel('Ledger category filter')).toBeVisible();
  await expect(page.getByText('Breakdown and quality checks', { exact: true })).toBeVisible();
  await expect(page.getByText('Overall totals for all ledger entries')).toBeVisible();
  const breakdownToggle = page.getByRole('button', { name: 'Breakdown and quality checks' });
  await expect(breakdownToggle).toHaveAttribute('aria-expanded', 'true');
  await breakdownToggle.click();
  await expect(breakdownToggle).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByText('Overall totals for all ledger entries')).toHaveCount(0);
  await breakdownToggle.click();
  await expect(page.getByText('Overall totals for all ledger entries')).toBeVisible();

  // Ledger URL survives a reload and back/forward navigation keeps the tab.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('recon-tab-ledger')).toHaveAttribute('data-state', 'active', {
    timeout: 45_000,
  });
  await page.getByTestId('recon-tab-check').click();
  await expect(page).not.toHaveURL(/tab=ledger/);
  await expect(page.getByTestId('recon-tab-check')).toHaveAttribute('data-state', 'active');
});

test('Import history reopens the saved comparison layout after a reload', async ({ page }) => {
  const stamp = Date.now().toString(36);
  const waybill = `BAH${stamp}`.toUpperCase();
  const csv = [
    'waybill,amount,fees,status,date',
    `${waybill},1000,475,Delivered,2026-07-13 10:00:00`,
  ].join('\n');

  await login(page);
  await page.goto(`${BASE_URL}/delivery/reconciliation`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('recon-tab-check')).toHaveAttribute('data-state', 'active', {
    timeout: 45_000,
  });

  const input = page.locator('#reconciliation-statement-file');
  await expect(input).toBeEnabled({ timeout: 45_000 });
  await input.setInputFiles({
    name: `history-report-${stamp}.csv`,
    mimeType: 'text/csv',
    buffer: Buffer.from(csv),
  });

  const confirmButton = page.getByRole('button', { name: 'Confirm import & settle' });
  await expect(confirmButton).toBeVisible({ timeout: 45_000 });
  await expect(page.getByTestId('comparison-cards').getByText(waybill).first()).toBeVisible();
  await confirmButton.click();
  await expect(page.getByText(/Statement imported:/).first()).toBeVisible({ timeout: 45_000 });

  // The newly imported statement appears first in history with a saved report button.
  const viewReport = page.getByRole('button', { name: 'View saved report' }).first();
  await expect(viewReport).toBeVisible({ timeout: 45_000 });
  await viewReport.click();
  const savedPanel = page.locator('[data-testid^="saved-comparison-"]');
  await expect(savedPanel).toBeVisible({ timeout: 45_000 });
  await expect(savedPanel.getByText(waybill).first()).toBeVisible();
  await expect(savedPanel.getByLabel('Filter comparison by status')).toBeVisible();
  await expect(savedPanel.getByRole('button', { name: 'Export CSV' })).toBeVisible();
  await expect(
    savedPanel.getByTestId('comparison-group-MISSING_IN_SYSTEM').first(),
  ).toBeVisible();

  // Reload and open the same saved snapshot from history again.
  await page.reload({ waitUntil: 'domcontentloaded' });
  const reloadedViewReport = page.getByRole('button', { name: 'View saved report' }).first();
  await expect(reloadedViewReport).toBeVisible({ timeout: 45_000 });
  await reloadedViewReport.click();
  const reloadedPanel = page.locator('[data-testid^="saved-comparison-"]');
  await expect(reloadedPanel).toBeVisible({ timeout: 45_000 });
  await expect(reloadedPanel.getByText(waybill).first()).toBeVisible();
  await expect(reloadedPanel.getByLabel('Filter comparison by status')).toBeVisible();
});
