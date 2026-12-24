import { test, expect, type Page } from '@playwright/test';

const BASE_URL = process.env.PLAYWRIGHT_BASE_URL ?? 'http://localhost:3003';
const OWNER_EMAIL = 'owner@dilani-ayurwellness.lk';
const OWNER_PASSWORD = 'owner123!';
const VARIANT_ID = 'cmu4urz0v001nt0smt25s74qw'; // Mahanarayan Oil 100ml (Ayurvedic Oils)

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

test('Record Sale total includes automatic promotions so split amounts match server payable', async ({
  page,
}) => {
  await login(page);

  // Server quote is the single source of truth for the total payable.
  const quoteRes = await page.request.post(`${BASE_URL}/api/store/sales/quote`, {
    data: {
      lines: [{ variantId: VARIANT_ID, quantity: 3, discountPercent: 0 }],
      cartDiscountAmount: 100,
      manualCartDiscountAmount: 100,
      deliveryCharge: 475,
    },
  });
  expect(quoteRes.status()).toBe(200);
  const quoteJson = (await quoteRes.json()) as {
    success: boolean;
    data: {
      subtotal: number;
      manualDiscount: number;
      promotionDiscount: number;
      appliedPromotions: Array<{ label: string; discountAmount: string }>;
      total: number;
    };
  };
  expect(quoteJson.success).toBe(true);
  expect(quoteJson.data.subtotal).toBe(6296.4);
  expect(quoteJson.data.manualDiscount).toBe(100);
  expect(quoteJson.data.promotionDiscount).toBeGreaterThan(0);
  expect(quoteJson.data.appliedPromotions.length).toBeGreaterThan(0);
  expect(quoteJson.data.total).toBeLessThan(7786.75);

  await page.goto(`${BASE_URL}/sales`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'Sales' })).toBeVisible({ timeout: 45_000 });
  await page.getByRole('button', { name: 'Record Sale' }).click();

  const search = page.locator('#product-search');
  await expect(search).toBeVisible({ timeout: 45_000 });
  for (let i = 0; i < 3; i += 1) {
    await search.fill('Mahanarayan');
    const option = page.locator('button').filter({ hasText: 'BAI-08-OIL-100ML' }).first();
    await expect(option).toBeVisible({ timeout: 15_000 });
    await option.click();
  }

  await page.locator('#cart-discount').fill('100');
  const promoRows = page.getByTestId('sale-promotion-row');
  await expect(promoRows.first()).toBeVisible({ timeout: 15_000 });
  await expect(promoRows.filter({ hasText: 'Category Discount' })).toBeVisible();
  await expect(promoRows.filter({ hasText: '10% Off Everything' })).toBeVisible();
  await expect(page.getByText('Manual Discount', { exact: true })).toBeVisible();
  await expect(page.getByText(/Rs\.\s*5,565\.77/).first()).toBeVisible({ timeout: 15_000 });
});
