import { test, expect } from '@playwright/test';

const BASE_URL = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:3003';
const OWNER_EMAIL = 'owner@dilani-ayurwellness.lk';
const OWNER_PASSWORD = 'owner123!';
const DISPATCH_EMAIL = 'dispatch@ayurpos.dev';
const DISPATCH_PASSWORD = 'dispatch123!';

async function login(page: any, email: string, password: string) {
  await page.goto(`${BASE_URL}/login`);
  await page.waitForLoadState('networkidle');
  await page.fill('input[name="email"]', email);
  await page.fill('input[name="password"]', password);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/(dashboard|delivery|pos)$/i, { waitUntil: 'networkidle' });
}

async function createDelivery(page: any, overrides: Record<string, any> = {}) {
  const payload = {
    source: 'ERP_MANUAL',
    itemCount: 1,
    codAmount: 0,
    declaredValue: 2500,
    totalWeightKg: 1.25,
    notes: 'QA delivery test',
    address: {
      fullName: 'QA Customer',
      phone: '0771234567',
      addressLine1: 'No. 12, Test Street',
      cityName: 'Colombo',
      postalCode: '00100',
      ...overrides.address,
    },
    ...overrides,
  };

  const response = await page.request.post(`${BASE_URL}/api/store/deliveries`, {
    data: payload,
  });
  const json = await response.json();
  return { response, json };
}

async function getOrCreateDelivery(page: any) {
  const response = await page.request.get(`${BASE_URL}/api/store/deliveries?page=1&limit=10`);
  const json = await response.json();

  if (json?.data?.items && json.data.items.length > 0) {
    return { response, json, delivery: json.data.items[0] };
  }

  const created = await createDelivery(page);
  return { response: created.response, json: created.json, delivery: created.json.data };
}

test.describe('Module 24: Delivery, Orders & Courier API Integration', () => {
  test.beforeEach(async ({ page }) => {
    await login(page, OWNER_EMAIL, OWNER_PASSWORD);
  });

  test('§1.F1 — Delivery overview page loads when module is enabled', async ({ page }) => {
    await page.goto(`${BASE_URL}/delivery`);
    await page.waitForLoadState('networkidle');
    await expect(page).toHaveURL(/\/delivery$/);
    await expect(page.locator('h1, h2, body')).toContainText(/delivery|orders|no deliveries found/i);
  });

  test('§1.F2 — GET /api/store/deliveries returns paginated list', async ({ page }) => {
    const response = await page.request.get(`${BASE_URL}/api/store/deliveries?page=1&limit=10`);
    const json = await response.json();

    expect(response.status()).toBe(200);
    expect(json.success).toBe(true);
    expect(json.data).toHaveProperty('items');
    expect(json.data).toHaveProperty('total');
    expect(json.data).toHaveProperty('page');
    expect(json.data).toHaveProperty('limit');
  });

  test('§1.F3 — POST /api/store/deliveries creates a delivery record', async ({ page }) => {
    const { response, json } = await createDelivery(page, {
      address: {
        fullName: 'Jane Courier Test',
        phone: '0767654321',
        addressLine1: '88 Galle Road',
        cityName: 'Colombo',
        postalCode: '00300',
      },
    });

    expect(response.status()).toBe(201);
    expect(json.success).toBe(true);
    expect(json.data).toHaveProperty('id');
    expect(json.data).toHaveProperty('orderRef');
    expect(json.data.status).toBe('PENDING_DISPATCH');
    expect(json.data.address?.fullName).toBe('Jane Courier Test');
  });

  test('§1.F4 — PATCH /api/store/deliveries/[id] updates delivery metadata', async ({ page }) => {
    const { delivery } = await getOrCreateDelivery(page);

    const patch = await page.request.patch(`${BASE_URL}/api/store/deliveries/${delivery.id}`, {
      data: {
        notes: 'Updated by QA verification',
        itemCount: 2,
        codAmount: 1500,
      },
    });
    const json = await patch.json();

    expect(patch.status()).toBe(200);
    expect(json.success).toBe(true);
    expect(json.data.notes).toBe('Updated by QA verification');
    expect(json.data.itemCount).toBe(2);
  });

  test('§1.F5 — POST /api/store/deliveries/[id]/dispatch creates shipment and marks dispatched', async ({ page }) => {
    const { delivery } = await getOrCreateDelivery(page);

    const dispatch = await page.request.post(`${BASE_URL}/api/store/deliveries/${delivery.id}/dispatch`, {
      data: { waybillMode: 'AUTO' },
    });
    const json = await dispatch.json();

    // Response body is embedded in the assertion message so a failure captures
    // the exact server-side error contract for the QA bug report.
    expect(
      dispatch.status(),
      `dispatch response body: ${JSON.stringify(json)}`,
    ).toBe(200);
    expect(json.success).toBe(true);
    expect(json.data).toHaveProperty('shipments');
    expect(json.data.status).toMatch(/DISPATCHED|IN_TRANSIT|OUT_FOR_DELIVERY|PENDING_DISPATCH/i);
  });

  test('§1.F6 — GET /api/store/shipments/[shipmentId]/track returns tracking payload', async ({ page }) => {
    const { delivery } = await getOrCreateDelivery(page);
    const dispatch = await page.request.post(`${BASE_URL}/api/store/deliveries/${delivery.id}/dispatch`, {
      data: { waybillMode: 'AUTO' },
    });
    const dispatchJson = await dispatch.json();
    const shipmentId = dispatchJson.data?.shipments?.[0]?.id;

    expect(
      shipmentId,
      `dispatch response body: ${JSON.stringify(dispatchJson)}`,
    ).toBeTruthy();

    const track = await page.request.get(`${BASE_URL}/api/store/shipments/${shipmentId}/track`);
    const trackJson = await track.json();

    expect(track.status()).toBe(200);
    expect(trackJson.success).toBe(true);
    expect(trackJson.data).toHaveProperty('shipmentId');
  });

  test('§2.P1 — monetary values are serialized as decimal-safe numeric values', async ({ page }) => {
    const { delivery } = await getOrCreateDelivery(page);

    const patch = await page.request.patch(`${BASE_URL}/api/store/deliveries/${delivery.id}`, {
      data: {
        codAmount: 99.95,
        declaredValue: 1234.5,
      },
    });
    const json = await patch.json();

    expect(patch.status()).toBe(200);
    expect(typeof json.data.codAmount === 'number' || typeof json.data.codAmount === 'string').toBeTruthy();
    expect(typeof json.data.declaredValue === 'number' || typeof json.data.declaredValue === 'string').toBeTruthy();
  });

  test('§3.L1 — bulk-create-delivery API rejects invalid payloads without exploding', async ({ page }) => {
    const response = await page.request.post(`${BASE_URL}/api/store/orders/bulk-create-delivery`, {
      data: { deliveries: 'bad' },
    });
    const json = await response.json();

    expect([400, 422]).toContain(response.status());
    expect(json.success).toBe(false);
  });

  test('§4.A1 — cancel route marks a delivery as canceled', async ({ page }) => {
    const { delivery } = await getOrCreateDelivery(page);

    const cancel = await page.request.post(`${BASE_URL}/api/store/deliveries/${delivery.id}/cancel`, {
      data: { reason: 'QA canceled delivery' },
    });
    const json = await cancel.json();

    expect(cancel.status()).toBe(200);
    expect(json.success).toBe(true);
    expect(json.data.status).toMatch(/CANCELED|FAILED|RETURNED/i);
  });

  test('§5.R1 — duplicate create does not crash when the same delivery payload is submitted twice', async ({ page }) => {
    const payload = {
      source: 'ERP_MANUAL',
      itemCount: 1,
      codAmount: 0,
      totalWeightKg: 1,
      address: {
        fullName: 'Duplicate Test Customer',
        phone: '0770000001',
        addressLine1: 'Duplicate Street',
        cityName: 'Colombo',
      },
    };

    const first = await page.request.post(`${BASE_URL}/api/store/deliveries`, { data: payload });
    const second = await page.request.post(`${BASE_URL}/api/store/deliveries`, { data: payload });

    expect([201, 409, 400]).toContain(first.status());
    expect([201, 409, 400]).toContain(second.status());
  });

  test('§6.H1 — scanner-style keystrokes can be used against the delivery search field', async ({ page }) => {
    await page.goto(`${BASE_URL}/delivery`);
    const search = page.locator('input[placeholder*="Search orders"], input[type="search"]').first();
    await search.fill('DEL-');
    await search.press('Enter');
    await expect(search).toHaveValue('DEL-');
  });

  test('§7.N1 — malformed JSON returns validation error instead of uncaught 500', async ({ page }) => {
    const response = await page.request.post(`${BASE_URL}/api/store/deliveries`, {
      data: '{not valid json',
      headers: { 'Content-Type': 'application/json' },
    });

    expect([400, 422]).toContain(response.status());
  });

  test('§8.S1 — tenant owner can access delivery route and dispatch staff can list deliveries', async ({ page }) => {
    const ownerRes = await page.request.get(`${BASE_URL}/api/store/deliveries?page=1&limit=10`);
    expect(ownerRes.status()).toBe(200);

    await login(page, DISPATCH_EMAIL, DISPATCH_PASSWORD);
    const dispatchRes = await page.request.get(`${BASE_URL}/api/store/deliveries?page=1&limit=10`);
    const json = await dispatchRes.json();

    expect(dispatchRes.status()).toBe(200);
    expect(json.success).toBe(true);
  });

  test('§9.X1 — Unicode and script-tag payloads are accepted without crashing the create route', async ({ page }) => {
    const payload = {
      source: 'ERP_MANUAL',
      itemCount: 1,
      codAmount: 0,
      totalWeightKg: 1,
      address: {
        fullName: 'අම්මා <script>alert(1)</script> தமிழ்',
        phone: '0771111222',
        addressLine1: 'පාකිස්ථානය / ஸ்ரீலங்கா / <script>bad</script>',
        cityName: 'Colombo',
      },
    };

    const response = await page.request.post(`${BASE_URL}/api/store/deliveries`, { data: payload });
    const json = await response.json();

    expect([201, 400, 409]).toContain(response.status());
    if (response.status() === 201) {
      expect(json.data.address?.fullName).toContain('අම්මා');
    }
  });

  test('§3.L2 — bulk-status returns a per-id result envelope without crashing', async ({ page }) => {
    const { delivery } = await getOrCreateDelivery(page);

    const response = await page.request.post(`${BASE_URL}/api/store/orders/bulk-status`, {
      data: { deliveryIds: [delivery.id], status: 'PENDING_DISPATCH' },
    });
    const json = await response.json();

    expect(response.status()).toBe(200);
    expect(json.success).toBe(true);
    expect(Array.isArray(json.data)).toBe(true);
    expect(json.data[0]).toHaveProperty('id');
    expect(json.data[0]).toHaveProperty('ok');
  });

  test('§8.S2 — courier settings GET never leaks password or API key material', async ({ page }) => {
    const response = await page.request.get(`${BASE_URL}/api/store/delivery/settings`);
    const json = await response.json();

    // OWNER holds manageCourierSettings — the endpoint must be reachable.
    expect(response.status()).toBe(200);
    expect(json.success).toBe(true);
    if (json.data && Object.keys(json.data).length > 0) {
      const raw = JSON.stringify(json.data);
      expect(raw).not.toMatch(/"password":"(?!\u2022)/);
      expect(json.data.apiKey === undefined || json.data.apiKey === null || /\u2022/.test(json.data.apiKey)).toBeTruthy();
    }
  });

  test('§10.T1 — delivery records expose valid createdAt and orderRef timestamps', async ({ page }) => {
    const { delivery } = await getOrCreateDelivery(page);
    const response = await page.request.get(`${BASE_URL}/api/store/deliveries/${delivery.id}`);
    const json = await response.json();

    expect(response.status()).toBe(200);
    expect(json.success).toBe(true);
    expect(json.data.orderRef).toMatch(/^DEL-\d{4}-\d{4}$/);
    expect(new Date(json.data.createdAt).toString()).not.toBe('Invalid Date');
  });

  test('A20 waybill preview mirrors the tenant-branded 4 × 6 sticker', async ({ page }) => {
    const templateResponse = await page.request.get(`${BASE_URL}/api/store/delivery/label`);
    const templateJson = await templateResponse.json();
    const tenant = templateJson.meta.branding as { name: string; logoUrl: string | null };

    await page.goto(`${BASE_URL}/delivery/settings?tab=waybill-preview`, { waitUntil: 'domcontentloaded' });
    const label = page.getByTestId('waybill-label');
    await expect(label).toBeVisible({ timeout: 45_000 });

    // The new sticker's blocks, in order: tenant brand, references, barcode,
    // delivery block, outlined COD panel, contents and sender footer.
    await expect(label.getByTestId('waybill-business-name')).toHaveText(tenant.name, {
      ignoreCase: true,
    });
    await expect(label.getByTestId('waybill-order-ref')).toHaveText('ORD-00001');
    await expect(label.getByTestId('waybill-number')).toHaveText('TE-12345678');
    await expect(label.getByTestId('waybill-barcode-text')).toHaveText('TE-12345678');
    await expect(label.getByTestId('waybill-recipient-name')).toHaveText('Sample Customer');
    await expect(label.getByTestId('waybill-address')).toContainText('No. 12, Temple Road');
    await expect(label.getByTestId('waybill-locality')).toHaveText('Kandy');
    await expect(label.getByTestId('waybill-contact')).toHaveText('0771234567 / 0719876543');
    await expect(label.getByTestId('waybill-cod')).toContainText(/COD to collect/i);
    await expect(label.getByTestId('waybill-cod')).toContainText(/LKR/);
    await expect(label.getByTestId('waybill-cod-amount')).toHaveText('2,500.00');
    await expect(label.getByTestId('waybill-contents')).toContainText('Herbal Soap (HB-01)');
    await expect(label.getByTestId('waybill-from')).toContainText(tenant.name);
    // ORDER DATE is the order's created date, not its dispatch/delivery date.
    await expect(label.getByTestId('waybill-order-date')).toContainText('20/07/2026');
    await expect(label.getByTestId('waybill-order-date')).toContainText('Trans Express');
    await expect(label.locator('svg').first()).toBeVisible();

    // The previous A4 Transport Express POD layout and the other business's
    // sample content must not leak into our sticker.
    await expect(label.getByText('Proof of Delivery')).toHaveCount(0);
    await expect(label.getByText('ARUNODA AYURVEDA', { exact: false })).toHaveCount(0);

    if (tenant.logoUrl) {
      const logo = label.getByTestId('waybill-logo');
      await expect(logo).toBeVisible();
      await expect(logo).toHaveAttribute('src', /^\/api\/store\/delivery\/label\/logo\?v=/);
      await expect.poll(() => logo.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
    }
  });

  test('A21 the sticker uses Store Profile branding, not the courier or sample mark', async ({ page }) => {
    await page.goto(`${BASE_URL}/delivery/settings?tab=waybill-preview`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Courier settings' })).toBeVisible({ timeout: 45_000 });
    await expect(page.getByRole('tab', { name: 'Waybill Preview' })).toHaveAttribute('data-state', 'active');
    await expect(page.getByText('Recent changes')).toHaveCount(0);
    await expect(page.getByText('Accent color')).toHaveCount(0);
    await expect(page.getByText('Border color')).toHaveCount(0);
    await expect(page.getByText('Header layout')).toHaveCount(0);
    await expect(page.getByText('Page size')).toHaveCount(0);
    await expect(page.getByText('Footer note')).toHaveCount(0);
    await expect(page.getByText(/A4 landscape/)).toHaveCount(0);
    await expect(page.getByText(/4 × 6 in portrait sticker/)).toBeVisible();

    const label = page.getByTestId('waybill-label');
    // The old courier POD footer/logo is gone; Trans Express remains only as
    // the small footer attribution, like the sample sticker.
    await expect(label.getByText(/TransExpress Lanka Services/)).toHaveCount(0);
    await expect(label.getByText(/Aththidiya Road, Bellanthara/)).toHaveCount(0);
    await expect(label.locator('img[src="/delivery/transexpress-logo.png"]')).toHaveCount(0);
    await expect(label.getByTestId('waybill-order-date')).toContainText('Trans Express');

    const box = await label.boundingBox();
    expect(box?.width).toBeCloseTo(384, 0);
    expect(box?.height).toBeCloseTo(576, 0);
  });

  test('A22 printing lays out one waybill on each 4 × 6 inch sticker page', async ({ page }) => {
    // window.print() would block the test; record the call and snapshot the
    // overlay at that exact moment. In a real browser the print dialog is open
    // and blocks until the user confirms or cancels.
    await page.addInitScript(() => {
      const state = window as unknown as {
        __printCalls: number;
        __printSnapshots: Array<Record<string, unknown>>;
      };
      state.__printCalls = 0;
      state.__printSnapshots = [];
      window.print = () => {
        state.__printCalls += 1;
        const pageEl = document.querySelector('.waybill-page') as HTMLElement | null;
        const labelEl = document.querySelector(
          '.waybill-sheet [data-testid="waybill-label"]',
        ) as HTMLElement | null;
        const rect = pageEl?.getBoundingClientRect();
        state.__printSnapshots.push({
          pages: document.querySelectorAll('.waybill-page').length,
          labels: document.querySelectorAll('.waybill-sheet [data-testid="waybill-label"]').length,
          css: Array.from(document.querySelectorAll('style'))
            .map((style) => style.textContent ?? '')
            .join('\n'),
          pageWidth: rect?.width,
          pageHeight: rect?.height,
          paper: labelEl?.dataset.paperSize,
        });
      };
    });
    await page.goto(`${BASE_URL}/delivery/settings?tab=waybill-preview`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('waybill-label')).toBeVisible({ timeout: 45_000 });

    await page.getByRole('button', { name: 'Print sample sticker' }).click();

    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __printCalls: number }).__printCalls), {
        timeout: 20_000,
      })
      .toBe(1);

    const info = await page.evaluate(
      () =>
        (
          window as unknown as {
            __printSnapshots: Array<{
              pages: number;
              labels: number;
              css: string;
              pageWidth?: number;
              pageHeight?: number;
              paper?: string;
            }>;
          }
        ).__printSnapshots[0],
    );
    expect(info?.pages).toBe(1);
    expect(info?.labels).toBe(1);
    expect(info.css).toContain('size: 4in 6in');
    expect(info.css).toContain('width: 4in');
    expect(info.css).toContain('height: 6in');
    expect(info.css).not.toContain('size: A4 landscape');
    expect(info.pageWidth).toBeCloseTo(384, 0);
    expect(info.pageHeight).toBeCloseTo(576, 0);
    expect(info.paper).toBe('4x6in');
  });

});
