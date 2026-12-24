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

async function findVariant(page: Page) {
  const res = await page.request.get(`${BASE_URL}/api/store/products?limit=100`);
  expect(res.status()).toBe(200);
  const payload = await res.json();
  const products: Array<Record<string, unknown>> = Array.isArray(payload?.data)
    ? payload.data
    : payload?.data?.products ?? [];
  for (const product of products) {
    const detail = product.variants
      ? { data: product }
      : await (await page.request.get(`${BASE_URL}/api/store/products/${String(product.id)}`)).json();
    const variants = (detail?.data?.variants ?? product.variants ?? []) as Array<Record<string, unknown>>;
    const variant = variants.find((candidate) => Number(candidate.stockQuantity ?? 0) >= 5);
    if (variant) return { product: detail?.data ?? product, variant };
  }
  throw new Error('No variant with stock >= 5 found');
}

test.describe.configure({ timeout: 180_000 });

test('New customer phone fills delivery fields with +94 and delivery details save to profile', async ({
  page,
}) => {
  const stamp = Date.now().toString(36).slice(-6).toUpperCase();
  const localPhone = `077${String(Date.now()).slice(-7)}`;
  const normalizedPhone = `+94${localPhone.slice(1)}`;
  const customerName = `QA Sync ${stamp}`;

  await login(page);
  const fixture = await findVariant(page);

  const createCustomerRes = await page.request.post(`${BASE_URL}/api/store/customers`, {
    data: { name: customerName, phone: localPhone },
  });
  expect(createCustomerRes.status()).toBe(201);
  const customerJson = await createCustomerRes.json();
  const customerId = customerJson.data.id as string;
  expect(customerJson.data.phone).toBe(normalizedPhone);

  const lines = [{ variantId: String(fixture.variant.id), quantity: 1, discountPercent: 0 }];
  const quoteRes = await page.request.post(`${BASE_URL}/api/store/sales/quote`, {
    data: {
      lines,
      cartDiscountAmount: 0,
      manualCartDiscountAmount: 0,
      customerId,
      deliveryCharge: 100,
    },
  });
  expect(quoteRes.status()).toBe(200);
  const quote = await quoteRes.json();
  const total = Number(quote.data.total);

  const saleRes = await page.request.post(`${BASE_URL}/api/store/sales`, {
    data: {
      lines,
      cartDiscountAmount: 0,
      manualCartDiscountAmount: 0,
      expectedTotalAmount: total,
      customerId,
      saleDate: new Date().toISOString(),
      paymentMethod: 'BANK_TRANSFER',
      deliveryCharge: 100,
      deliverToCustomer: true,
      deliveryAddress: {
        fullName: customerName,
        phone: localPhone,
        phone2: '0712345678',
        addressLine1: 'No 12, QA Delivery Road',
        cityName: 'Colombo',
        districtName: 'Colombo',
      },
    },
  });
  expect(saleRes.status(), await saleRes.text()).toBe(201);

  const customerRes = await page.request.get(`${BASE_URL}/api/store/customers/${customerId}`);
  expect(customerRes.status()).toBe(200);
  const savedCustomer = (await customerRes.json()).data;
  expect(savedCustomer.address).toContain('No 12, QA Delivery Road');
  expect(savedCustomer.city).toBe('Colombo');
  expect(savedCustomer.phone).toBe(normalizedPhone);
  expect(savedCustomer.phone2).toBe('+94712345678');

  // Next sale: selecting the customer auto-fills delivery fields from the saved profile.
  await page.goto(`${BASE_URL}/sales`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'Sales' })).toBeVisible({ timeout: 45_000 });
  await page.getByRole('button', { name: /Record Sale/i }).first().click();
  const search = page.locator('#sale-customer-search');
  await expect(search).toBeVisible({ timeout: 45_000 });
  await search.fill(customerName);
  const option = page.getByRole('button', { name: new RegExp(customerName) }).first();
  await expect(option).toBeVisible({ timeout: 15_000 });
  await option.click();

  await page.locator('#deliver-to-customer').check();
  await expect(page.locator('#delivery-full-name')).toHaveValue(customerName);
  await expect(page.locator('#delivery-phone')).toHaveValue(normalizedPhone);
  await expect(page.locator('#delivery-phone-2')).toHaveValue('+94712345678');
  await expect(page.locator('#delivery-address-1')).toHaveValue('No 12, QA Delivery Road');
});

test('Add new customer from the Record Sale form fills delivery phone with +94', async ({
  page,
}) => {
  const stamp = Date.now().toString(36).slice(-6).toUpperCase();
  const localPhone = `075${String(Date.now()).slice(-7)}`;
  const normalizedPhone = `+94${localPhone.slice(1)}`;
  const customerName = `QA New ${stamp}`;

  await login(page);
  await page.goto(`${BASE_URL}/sales`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'Sales' })).toBeVisible({ timeout: 45_000 });
  await expect(page.locator('tbody tr').first()).toBeVisible({ timeout: 45_000 });
  await page.getByRole('button', { name: /Record Sale/i }).first().click();
  await expect(page.getByRole('button', { name: 'Add new customer' }).first()).toBeVisible({
    timeout: 45_000,
  });
  await page.getByRole('button', { name: 'Add new customer' }).first().click();
  await expect(page.getByRole('heading', { name: 'Add new customer' })).toBeVisible({
    timeout: 45_000,
  });
  await page.locator('#new-customer-name').fill(customerName);
  await page.locator('#new-customer-phone').fill(localPhone);
  await page.getByRole('button', { name: 'Add and link customer' }).click();
  await expect(page.getByText(normalizedPhone).first()).toBeVisible({ timeout: 45_000 });

  await page.locator('#deliver-to-customer').check();
  await expect(page.locator('#delivery-full-name')).toHaveValue(customerName);
  await expect(page.locator('#delivery-phone')).toHaveValue(normalizedPhone);
});

test('Edit sale opens the same full Record Sale form and saves an accounting-consistent edit', async ({
  page,
}) => {
  const stamp = Date.now().toString(36).slice(-6).toUpperCase();
  const localPhone = `076${String(Date.now()).slice(-7)}`;
  const customerName = `QA Edit ${stamp}`;

  await login(page);
  const fixture = await findVariant(page);

  const customerRes = await page.request.post(`${BASE_URL}/api/store/customers`, {
    data: { name: customerName, phone: localPhone },
  });
  expect(customerRes.status()).toBe(201);
  const customerId = (await customerRes.json()).data.id as string;

  const lines = [{ variantId: String(fixture.variant.id), quantity: 1, discountPercent: 0 }];
  const quoteRes = await page.request.post(`${BASE_URL}/api/store/sales/quote`, {
    data: { lines, cartDiscountAmount: 0, manualCartDiscountAmount: 0, customerId, deliveryCharge: 0 },
  });
  const quote = await quoteRes.json();
  const total = Number(quote.data.total);

  const saleRes = await page.request.post(`${BASE_URL}/api/store/sales`, {
    data: {
      lines,
      cartDiscountAmount: 0,
      manualCartDiscountAmount: 0,
      expectedTotalAmount: total,
      customerId,
      saleDate: new Date().toISOString(),
      paymentMethod: 'BANK_TRANSFER',
      deliveryCharge: 0,
    },
  });
  expect(saleRes.status(), await saleRes.text()).toBe(201);
  const sale = (await saleRes.json()).data;
  const shortRef = String(sale.id).slice(0, 8).toUpperCase();

  await page.goto(`${BASE_URL}/sales`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'Sales' })).toBeVisible({ timeout: 45_000 });
  const row = page.locator('tbody tr').filter({ hasText: shortRef }).first();
  await expect(row).toBeVisible({ timeout: 45_000 });
  await row.getByRole('button', { name: 'Edit sale details' }).click();

  await expect(page.getByRole('heading', { name: 'Edit Sale' })).toBeVisible({ timeout: 45_000 });
  await expect(page.locator('#cart-discount')).toBeVisible({ timeout: 45_000 });
  await expect(page.locator('#sale-customer-search')).toHaveCount(0);
  await expect(page.getByText(customerName).first()).toBeVisible();

  const editedQuoteRes = await page.request.post(`${BASE_URL}/api/store/sales/quote`, {
    data: {
      lines,
      cartDiscountAmount: 10,
      manualCartDiscountAmount: 10,
      customerId,
      deliveryCharge: 0,
    },
  });
  const editedQuote = await editedQuoteRes.json();
  const expectedDiscount = Number(editedQuote.data.discountAmount);
  const expectedTotal = Number(editedQuote.data.total);

  await page.locator('#cart-discount').fill('10');
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await expect(page.getByText(/Sale updated successfully/i)).toBeVisible({ timeout: 45_000 });

  const detailRes = await page.request.get(`${BASE_URL}/api/store/sales/${sale.id}`);
  expect(detailRes.status()).toBe(200);
  const updated = (await detailRes.json()).data;
  expect(Number(updated.discountAmount)).toBeCloseTo(expectedDiscount, 2);
  expect(Number(updated.totalAmount)).toBeCloseTo(expectedTotal, 2);
  const paymentTotal = updated.payments.reduce(
    (sum: number, payment: { amount: string | number }) => sum + Number(payment.amount),
    0,
  );
  expect(paymentTotal).toBeCloseTo(expectedTotal, 2);
});
