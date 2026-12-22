import { test, expect, type Page } from '@playwright/test';

const BASE_URL = process.env.PLAYWRIGHT_BASE_URL ?? 'http://localhost:3003';
const OWNER_EMAIL = 'owner@dilani-ayurwellness.lk';
const OWNER_PASSWORD = 'owner123!';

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

test('Sales row Print invoice opens the A4 invoice and Return opens Returns selected', async ({
  page,
}) => {
  await login(page);
  await page.goto(`${BASE_URL}/sales`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'Sales' })).toBeVisible({ timeout: 45_000 });

  const printButton = page.getByRole('button', { name: 'Print invoice' }).first();
  await expect(printButton).toBeVisible({ timeout: 45_000 });
  const printTestId = await printButton.getAttribute('data-testid');
  const saleId = printTestId?.replace('sale-print-invoice-', '');
  expect(saleId).toBeTruthy();

  // Avoid opening the OS print dialog while exercising the real print overlay.
  await page.evaluate(() => {
    window.print = () => {};
  });
  await printButton.click();

  const invoice = page.getByTestId('order-invoice');
  await expect(invoice).toBeVisible({ timeout: 45_000 });
  await expect(invoice).toContainText('Order / Shipping Invoice');
  await expect(invoice.getByTestId('invoice-lines').locator('tbody tr')).not.toHaveCount(0);
  await expect(invoice).toContainText('Grand Total');
  await expect(invoice).toContainText('Invoice No');
  await expect(invoice).toContainText('Grand Total');

  const printCss = await page.evaluate(() =>
    Array.from(document.querySelectorAll('style'))
      .map((style) => style.textContent ?? '')
      .join('\n'),
  );
  expect(printCss).toContain('size: A4 portrait');
  expect(printCss).toContain('width: 180mm');

  // Reload to clear the print overlay and test the Return action.
  await page.goto(`${BASE_URL}/sales`, { waitUntil: 'domcontentloaded' });
  const returnButton = page
    .locator('tbody tr button[aria-label="Return items"]:not([disabled])')
    .first();
  await expect(returnButton).toBeVisible({ timeout: 45_000 });
  const returnTestId = await returnButton.getAttribute('data-testid');
  const returnSaleId = returnTestId?.replace('sale-return-', '');
  expect(returnSaleId).toBeTruthy();

  await returnButton.click();
  await expect(page).toHaveURL(
    new RegExp(`/returns\\?saleId=${encodeURIComponent(returnSaleId!)}`),
    { timeout: 45_000 },
  );
  await expect(page.getByRole('heading', { name: 'Process Return' })).toBeVisible();
  await expect(page.locator('#sale-id-input')).toHaveValue(returnSaleId!);
  await expect(page.getByText(/Select items to return/)).toBeVisible({ timeout: 45_000 });
  await expect(page.getByText(/Refund preview/)).toBeVisible();
});
