import { expect, signIn, test, visit } from './fixtures';

/** The smallest valid WebAssembly module. */
const EMPTY_WASM = [0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00];
/** A 1×1 PNG, to feed the Chairs' Area WebP encoder. */
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

test.describe('public pages', () => {
  test('home: map marker, theme toggle, Where to today?, suggest form', async ({
    page,
    monitor,
  }) => {
    await visit(page, '/');

    // Map: open a venue's card from its pin.
    const pin = page.locator('.custom-ledger-pin:has(.ledger-pin-name)').first();
    await expect(pin).toBeVisible();
    await pin.click();
    await expect(page.locator('.pin-card')).toBeVisible();

    // Theme toggle (footer): the choice lands on <html>.
    await page.locator('[data-theme-toggle] label', { hasText: 'Dark' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.locator('[data-theme-toggle] label', { hasText: 'Light' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

    // Where to today?
    await page.locator('[data-open-where-today]:visible').first().click();
    const oracle = page.getByRole('dialog', { name: /Executive Decision Oracle/ });
    await expect(oracle).toBeVisible();
    await oracle.getByRole('button', { name: /Deliver the Uncontested Verdict/ }).click();
    await expect(oracle.getByRole('link').first()).toBeVisible({ timeout: 15_000 });
    await page.keyboard.press('Escape');
    await expect(oracle).toBeHidden();

    // Suggest form. The request is stubbed: the public form is rate-limited per sender, so repeated runs
    // (and any Preview) would otherwise fill the Chairs' inbox or be refused. The form and its CSP still run.
    await page.route('**/api/suggestions', (route) =>
      route.fulfill({ status: 201, contentType: 'application/json', body: '{}' })
    );
    await page.goto('/#suggest-a-venue');
    const form = page.getByRole('dialog', { name: /Petition the Chairs/ });
    await expect(form).toBeVisible();
    await form.getByLabel('Establishment name').fill('Smoke Test Cafe');
    await form.getByLabel(/Address or street/).fill('1 Deansgate, Manchester');
    await form.getByLabel('Why does it merit attention?').fill('Automated smoke test.');
    await form.getByRole('button', { name: /Submit petition/ }).click();
    await expect(page.getByText('Petition received')).toBeVisible();
    expect(monitor.errors).toEqual([]);
  });

  test('weather card: one request per page view, with sunny, night, stale and error states', async ({
    page,
    monitor,
  }) => {
    const point = (
      time: string,
      weatherCode: number,
      temperatureC: number,
      icon: string,
      condition: string
    ) => ({
      time,
      temperatureC,
      minimumTemperatureC: null,
      feelsLikeC: temperatureC - 2,
      precipitationProbability: 10,
      windSpeedMph: 7,
      weatherCode,
      condition,
      icon,
    });
    // The stub stands in for the Met Office, which a Preview would otherwise answer with a real forecast.
    const summary = (now: ReturnType<typeof point>, stale = false) => ({
      stale,
      now,
      hours: [now],
      days: [now],
    });
    const requests: string[] = [];
    page.on('request', (request) => {
      if (new URL(request.url()).pathname.startsWith('/api/weather')) requests.push(request.url());
    });

    const card = page.locator('.weather-card');
    const showCard = async (response: { status?: number; body: unknown }) => {
      requests.length = 0;
      await page.route('**/api/weather', (route) =>
        route.fulfill({
          status: response.status ?? 200,
          contentType: 'application/json',
          body: JSON.stringify(response.body),
        })
      );
      await visit(page, '/');
      await card.scrollIntoViewIfNeeded();
    };

    await showCard({ body: summary(point('2026-10-28T12:00Z', 1, 14, 'sunny', 'Sunny')) });
    await expect(card).toHaveClass(/theme-sunny/);
    await expect(card).toContainText('Solar Anomaly: Direct Glare');
    await expect(card).toContainText('14°C');
    await expect(card).toContainText('Wind: 7 mph');
    await expect(card).toContainText('Rain 10%');
    expect(requests).toHaveLength(1);

    await page.unroute('**/api/weather');
    await showCard({
      body: summary(point('2026-10-28T22:00Z', 0, 6, 'clear-night', 'Clear night')),
    });
    await expect(card).toHaveClass(/theme-night/);
    await expect(card).toContainText('Nocturnal Vault: Cloudless');

    await page.unroute('**/api/weather');
    await showCard({ body: summary(point('2026-10-28T12:00Z', 1, 14, 'sunny', 'Sunny'), true) });
    await expect(card).toContainText('Forecast out of date');

    // No key, or an upstream outage with nothing cached: the route answers 503/502 and the card says so.
    await page.unroute('**/api/weather');
    await showCard({ status: 503, body: { error: 'Weather is currently unavailable.' } });
    await expect(card).toContainText('Forecast unavailable');
    expect(requests).toHaveLength(1);
    expect(monitor.errors).toEqual([]);
  });

  test('home at phone width: Where to today? and search are on the page, the Bench follows the map', async ({
    page,
    monitor,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await visit(page, '/');

    // No menu or panel to open first.
    const cta = page.locator('.where-today-cta');
    await expect(cta).toBeVisible();
    await expect(page.locator('#ledger-search-input-phone')).toBeVisible();

    // Source order is the phone order: bench before the summons, the summons before the bulletin.
    const top = (selector: string) =>
      page
        .locator(selector)
        .first()
        .evaluate((el) => el.getBoundingClientRect().top + window.scrollY);
    const [map, bench, summons, bulletin] = await Promise.all([
      top('.home-map-stage'),
      top('.bench'),
      top('.weekly-summons'),
      top('.weekly-bulletin'),
    ]);
    expect(map).toBeLessThan(bench);
    expect(bench).toBeLessThan(summons);
    expect(summons).toBeLessThan(bulletin);

    await cta.click();
    await expect(page.getByRole('dialog', { name: /Executive Decision Oracle/ })).toBeVisible();
    await page.keyboard.press('Escape');

    // Search filters from the bar without opening the panel.
    await page.locator('#ledger-search-input-phone').fill('zzzz-no-such-venue');
    await expect(page.locator('.map-header-count')).toContainText(/^0 of/);
    expect(monitor.errors).toEqual([]);
  });

  test('Near Me, with location granted', async ({
    browser,
    baseURL,
    monitor: _unused,
  }, testInfo) => {
    void _unused;
    void testInfo;
    const context = await browser.newContext({
      baseURL,
      geolocation: { latitude: 53.4808, longitude: -2.2515 },
      permissions: ['geolocation'],
    });
    const page = await context.newPage();
    const violations: string[] = [];
    const errors: string[] = [];
    await page.exposeFunction('__reportCsp', (v: { directive: string; blocked: string }) =>
      violations.push(`${v.directive} ${v.blocked}`)
    );
    await page.addInitScript(() =>
      document.addEventListener('securitypolicyviolation', (e) =>
        (window as any).__reportCsp({
          directive: e.effectiveDirective,
          blocked: e.blockedURI || e.sample,
        })
      )
    );
    page.on('pageerror', (error) => errors.push(error.message));

    await visit(page, '/');
    await page.locator('#btn-near-me').click();
    await expect(page.getByRole('dialog', { name: 'Near Me Locate Mode' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Ranked Nearby Venues' })).toBeVisible();
    await page.waitForLoadState('networkidle');

    expect(violations).toEqual([]);
    expect(errors).toEqual([]);
    await context.close();
  });

  test('verdict, venue, hall of shame, manifesto, inspections, faqs', async ({ page, monitor }) => {
    await visit(page, '/verdicts/approved');
    const venuePath = await page.locator('a[href^="/venues/"]').first().getAttribute('href');
    expect(venuePath, 'a venue link on the Approved verdict page').toBeTruthy();

    await visit(page, venuePath!);
    // JSON-LD: every block parses and names a type.
    const blocks = await page
      .locator('script[type="application/ld+json"]')
      .evaluateAll((nodes) => nodes.map((node) => node.textContent ?? ''));
    expect(blocks.length, 'JSON-LD blocks on the venue page').toBeGreaterThan(0);
    const parsed = blocks.map((block) => JSON.parse(block));
    for (const data of parsed) expect(data['@type']).toBeTruthy();
    // The copy-link button puts this page's URL on the clipboard (installed apps have no address bar).
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.locator('[data-copy-link]').click();
    await expect(page.locator('[data-copy-link-status]')).toHaveText('Link copied');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(page.url());
    const trail = parsed.find((data) => data['@type'] === 'BreadcrumbList');
    expect(trail, 'BreadcrumbList JSON-LD on the venue page').toBeTruthy();
    expect(trail.itemListElement.map((item: { position: number }) => item.position)).toEqual([
      1, 2, 3, 4,
    ]);
    const crumbs = page.getByRole('navigation', { name: 'Breadcrumb' });
    await expect(crumbs.locator('[aria-current="page"]')).toBeVisible();

    for (const path of ['/hall-of-shame', '/manifesto', '/inspections', '/faqs']) {
      await visit(page, path);
      await expect(
        page.getByRole('navigation', { name: 'Breadcrumb' }).locator('[aria-current="page"]')
      ).toBeVisible();
    }
    await visit(page, '/verdicts/approved');
    expect(
      JSON.parse(
        (await page.locator('script[type="application/ld+json"]').first().textContent()) ?? '{}'
      )['@type']
    ).toBe('BreadcrumbList');
    expect(monitor.errors).toEqual([]);
  });

  test('404 page', async ({ page }) => {
    await visit(page, '/this-page-does-not-exist', 404);
    await expect(page.getByRole('heading').first()).toBeVisible();
  });
});

test.describe('Content-Security-Policy', () => {
  async function injectInline(page: import('@playwright/test').Page) {
    return page.evaluate(() => {
      const script = document.createElement('script');
      script.textContent = 'window.__inlineScriptRan = true';
      document.head.append(script);
      const style = document.createElement('style');
      style.textContent = 'body { outline: 7px solid rgb(1, 2, 3) !important }';
      document.head.append(style);
      return {
        scriptRan: Boolean((window as any).__inlineScriptRan),
        outline: getComputedStyle(document.body).outlineWidth,
      };
    });
  }

  test('an injected inline <script> and <style> are blocked', async ({ page, monitor }) => {
    await visit(page, '/');
    const result = await injectInline(page);
    expect(result.scriptRan).toBe(false);
    expect(result.outline).not.toBe('7px');
    await expect
      .poll(() => monitor.violations.map((v) => v.directive).sort())
      .toEqual(expect.arrayContaining(['script-src-elem', 'style-src-elem']));
    monitor.clear();
  });

  test('WebAssembly is blocked on public pages', async ({ page, monitor }) => {
    await visit(page, '/');
    const outcome = await page.evaluate(async (bytes) => {
      try {
        await WebAssembly.compile(new Uint8Array(bytes));
        return 'compiled';
      } catch (error) {
        return String(error);
      }
    }, EMPTY_WASM);
    expect(outcome).not.toBe('compiled');
    monitor.clear();
  });

  test('WebAssembly is allowed in the Chairs’ Area', async ({ page, monitor }) => {
    await signIn(page);
    const outcome = await page.evaluate(async (bytes) => {
      try {
        await WebAssembly.compile(new Uint8Array(bytes));
        return 'compiled';
      } catch (error) {
        return String(error);
      }
    }, EMPTY_WASM);
    expect(outcome).toBe('compiled');
    expect(monitor.violations).toEqual([]);
  });
});

test.describe('Chairs’ notifications', () => {
  test.skip(
    !process.env.VAPID_PUBLIC_KEY && !process.env.SMOKE_BASE_URL,
    'needs VAPID keys (pnpm push:keys) so the notification settings render'
  );

  // One sign-in for every state: Better Auth rate-limits sign-ins, and the other states open more
  // pages in the same (signed-in) browser context.
  test('the account page renders every device state', async ({ page, monitor }) => {
    // Playwright cannot receive a push, so the flow is covered up to the browser's permission prompt.
    // Headless Chromium starts at 'denied'; this is a browser that has not been asked yet, whose
    // Chair then refuses the prompt.
    await page.addInitScript(() => {
      let permission: NotificationPermission = 'default';
      Object.defineProperty(Notification, 'permission', { get: () => permission });
      Notification.requestPermission = async () => (permission = 'denied');
    });
    await signIn(page);
    await visit(page, '/admin/account');
    const section = page.locator('#notifications');
    await expect(
      section.getByRole('heading', { name: 'Notifications on this device' })
    ).toBeVisible();
    await expect(section.getByText('Off for this device.')).toBeVisible();
    await expect(section.getByRole('checkbox')).toHaveCount(5);

    await section.getByRole('button', { name: 'Enable notifications' }).click();
    await expect(section.getByText('Blocked for this device.')).toBeVisible();
    await expect(section.getByText(/allow notifications/)).toBeVisible();

    // A browser without the Push API (an in-app browser, an old iOS).
    const unsupported = await page.context().newPage();
    await unsupported.addInitScript(() => {
      delete (window as { PushManager?: unknown }).PushManager;
    });
    await visit(unsupported, '/admin/account');
    await expect(unsupported.getByText('This browser cannot receive notifications.')).toBeVisible();

    // iPhone Safari, not added to the Home Screen.
    const iphone = await page.context().newPage();
    await iphone.addInitScript(() => {
      Object.defineProperty(navigator, 'userAgent', {
        get: () =>
          'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
      });
    });
    await visit(iphone, '/admin/account');
    await expect(
      iphone.getByText('Add MCR Lunch Club to your Home Screen to get notifications.')
    ).toBeVisible();
    await expect(iphone.getByText(/Add to Home Screen/).first()).toBeVisible();
    expect(monitor.violations).toEqual([]);
  });
});

test('a photo that fails to load falls back, under the policy', async ({ page, monitor }) => {
  // The local venues have no photos, so two that can't load are added to the real page.
  const photo = (id: string, mode: string) =>
    `<div id="${id}"><img src="/brand/no-such-photo.webp" alt="" data-image-fallback="${mode}"></div>`;
  await page.route('**/faqs', async (route) => {
    const response = await route.fetch();
    const html = (await response.text()).replace(
      /<main[^>]*>/,
      (main) => main + photo('card', 'placeholder') + photo('photo', 'remove')
    );
    await route.fulfill({ response, body: html });
  });
  await visit(page, '/faqs');
  await expect(page.locator('#card')).toHaveClass(/is-placeholder/);
  await expect(page.locator('#photo img')).toHaveCount(0);
  expect(monitor.violations).toEqual([]);
});

test.describe('Chairs’ Area', () => {
  test('every page loads signed in, and the WebP encoder runs', async ({ page, monitor }) => {
    await signIn(page);

    await visit(page, '/admin/venues');
    const editPath = await page
      .locator('a[href^="/admin/venues/"]:not([href$="/new"]):not([href*="/history"])')
      .first()
      .getAttribute('href');
    expect(editPath, 'a venue edit link in the ledger').toBeTruthy();

    const briberyPath = await (async () => {
      await visit(page, '/admin/bribery');
      return page
        .locator('a[href^="/admin/bribery/"]:not([href$="/new"])')
        .first()
        .getAttribute('href');
    })();

    const paths = [
      '/admin',
      '/admin/venues/new',
      editPath!,
      `${editPath}/history`,
      '/admin/bribery/new',
      '/admin/golden-cut',
      '/admin/pending',
      '/admin/suggestions',
      '/admin/contact',
      '/admin/users',
      '/admin/account',
    ];
    if (briberyPath) paths.push(briberyPath);
    for (const path of paths) await visit(page, path);

    // The photo optimiser (WASM WebP encoder). The upload itself is stubbed: what matters is that
    // the encoder produced WebP, which it can only do while 'wasm-unsafe-eval' is allowed.
    await visit(page, editPath!);
    const picker = page.locator('input[type="file"]');
    expect(
      await picker.count(),
      'the photo picker (needs BLOB_READ_WRITE_TOKEN or BLOB_STORE_ID so uploads are enabled)'
    ).toBeGreaterThan(0);
    const upload = page.waitForRequest(
      (request) => request.method() === 'POST' && /\/images$/.test(request.url())
    );
    await page.route(/\/api\/admin\/venues\/[^/]+\/images$/, (route) =>
      route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: '{"error":"stubbed by the smoke test"}',
      })
    );
    await picker.setInputFiles({ name: 'smoke.png', mimeType: 'image/png', buffer: PNG_1X1 });
    const body = (await upload).postDataBuffer()?.toString('latin1') ?? '';
    expect(body).toContain('RIFF');
    expect(body).toContain('WEBP');
    await expect(page.getByText(/could not convert this photo/)).toHaveCount(0);
    monitor.errors.length = 0; // the stubbed 500 is logged by the page as a console error only
    expect(monitor.violations).toEqual([]);
  });
});

test.describe('Visits and field notes', () => {
  test('a save says which version it was edited from, and shows who changed the venue since', async ({
    page,
  }) => {
    await signIn(page);
    await visit(page, '/admin/venues');
    const editPath = await page
      .locator('a[href^="/admin/venues/"]:not([href$="/new"]):not([href*="/history"])')
      .first()
      .getAttribute('href');
    // Stubbed, so a smoke test against a deployment never changes a venue.
    let sent: { expectedUpdatedAt?: string } = {};
    await page.route(/\/api\/admin\/venues\/[^/]+$/, (route) => {
      sent = route.request().postDataJSON();
      return route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Smoke Chair changed this venue after you opened it.' }),
      });
    });
    await visit(page, editPath!);
    await page.locator('#venue-name').fill('An edit worth keeping');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByRole('alert')).toContainText('Smoke Chair changed this venue');
    expect(Date.parse(sent.expectedUpdatedAt ?? '')).not.toBeNaN();
    await expect(page.locator('#venue-name')).toHaveValue('An edit worth keeping');
    // Leaving with unsaved edits asks first; let the test go.
    page.on('dialog', (dialog) => dialog.accept());
  });

  test('the dossier lists visits, and a Chair can log one and write a note', async ({
    page,
    monitor,
  }) => {
    await signIn(page);
    const session = await (await page.request.get('/api/auth/get-session')).json();
    const chairId: string = session.user.id;
    await visit(page, '/admin/venues');
    const editPath = await page
      .locator('a[href^="/admin/venues/"]:not([href$="/new"]):not([href*="/history"])')
      .first()
      .getAttribute('href');
    await visit(page, editPath!);
    await expect(page.getByRole('heading', { name: 'Visits & Field Notes' })).toBeVisible();

    // Writes are stubbed: what matters is that the section renders and updates under the policy,
    // and a smoke test against a deployment must not add visits or notes to its data.
    const visitId = '00000000-0000-4000-8000-0000000000aa';
    await page.route(/\/api\/admin\/venues\/[^/]+\/visits$/, (route) =>
      route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          visit: {
            id: visitId,
            venueId: 'stub',
            visitDate: '2020-01-15',
            visitorId: chairId,
            visitorName: 'Smoke Chair',
            createdAt: '2020-01-15T12:00:00.000Z',
            inspectionId: null,
            statusLabel: 'Visit only',
            notes: [],
          },
        }),
      })
    );
    await page.route(/\/api\/admin\/visits\/[^/]+\/notes$/, (route) =>
      route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          note: {
            id: '00000000-0000-4000-8000-0000000000bb',
            visitId,
            body: route.request().postDataJSON().body.trim(),
            createdAt: '2020-01-18T12:00:00.000Z',
            editedAt: null,
            daysAfterVisit: 3,
          },
        }),
      })
    );
    await page.getByLabel('Log a visit').fill('2020-01-15');
    await page.getByRole('button', { name: 'Log visit' }).click();
    const card = page.locator(`#visit-${visitId}`);
    await expect(card.getByText('Smoke Chair')).toBeVisible();
    await expect(card.getByText('Visit only')).toBeVisible();

    // Logging opens the note editor on the new visit.
    await card.getByLabel('Field note').fill('Smoke note: <b>not bold</b>\nSecond line.');
    await card.getByRole('button', { name: 'Save note' }).click();
    await expect(card.getByText('3 days after the visit')).toBeVisible();
    await expect(card.locator('b')).toHaveCount(0);
    await expect(card.getByText('Smoke note: <b>not bold</b>')).toBeVisible();
    await expect(card.getByRole('button', { name: 'Edit' })).toBeVisible();
    expect(monitor.violations).toEqual([]);
    expect(monitor.errors).toEqual([]);
  });
});
