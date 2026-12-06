import { test, expect } from '@playwright/test';

test('private console starts at the administrator login gate', async ({ page }) => {
  await page.route('https://cdn.jsdelivr.net/**', (route) => route.fulfill({
    contentType: 'application/javascript',
    body: `
      export function createClient() {
        return {
          auth: {
            getSession: async () => ({ data: { session: null }, error: null }),
            onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
            signInWithOAuth: async ({ options }) => {
              window.__redirectTo = options.redirectTo;
              window.__oauthOptions = options;
              return { error: null };
            },
            signOut: async () => ({ error: null })
          }
        };
      }
    `
  }));

  await page.goto('/');
  await expect(page).toHaveTitle('Hao Apps · Private Operations');
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex,nofollow,noarchive');
  await expect(page.getByRole('heading', { name: '运营控制台' })).toBeVisible();
  await expect(page.locator('#console')).toBeHidden();
  await expect(page.locator('#business-overview')).toBeHidden();

  await page.getByRole('button', { name: '使用 Google 登录' }).click();
  const redirectTo = await page.evaluate(() => window.__redirectTo ?? '');
  expect(redirectTo).toBe('https://liuh886.github.io/admin/');
  expect(await page.evaluate(() => window.__oauthOptions)).toEqual({ redirectTo });
});


for (const status of [401, 403]) {
  test(`server rejection ${status} keeps the console closed`, async ({ page }) => {
    await page.route('https://cdn.jsdelivr.net/**', route => route.fulfill({
      contentType: 'application/javascript',
      body: `export function createClient() { return { auth: {
        getSession: async () => ({ data: { session: { access_token: 'token', user: { id: 'non-admin' } } }, error: null }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } })
      } }; }`
    }));
    await page.route('https://blgwlycfcwvsupmqyqwn.supabase.co/functions/v1/**', route => route.fulfill({
      status: route.request().method() === 'OPTIONS' ? 204 : status,
      headers: {
        'Access-Control-Allow-Origin': `http://127.0.0.1:${process.env.ADMIN_TEST_PORT || 4173}`,
        'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
      },
      contentType: 'application/json',
      body: route.request().method() === 'OPTIONS' ? '' : JSON.stringify({ error: 'Administrator access denied.' }),
    }));
    await page.goto('/');
    await expect(page.locator('#auth-status')).toHaveText('Administrator access denied.');
    await expect(page.locator('#console')).toBeHidden();
    await expect(page.locator('#google-login')).toBeVisible();
  });
}

test('logout invalidates an in-flight administrator bootstrap', async ({ page }) => {
  let releaseBootstrap;
  const pending = new Promise(resolve => { releaseBootstrap = resolve; });
  let started = false;
  let completed = false;
  await page.route('https://cdn.jsdelivr.net/**', route => route.fulfill({
    contentType: 'application/javascript',
    body: `
      const fixture = window.__adminAuthFixture = {
        session: { access_token: 'old-owner-token', user: { id: 'old-owner' } },
        listeners: [],
        signOut() { this.session = null; this.listeners.forEach(fn => fn('SIGNED_OUT', null)); }
      };
      export function createClient() { return { auth: {
        getSession: async () => ({ data: { session: fixture.session }, error: null }),
        onAuthStateChange: fn => { fixture.listeners.push(fn); return { data: { subscription: { unsubscribe() {} } } }; },
        signOut: async () => { fixture.signOut(); return { error: null }; }
      } }; }
    `
  }));
  await page.route('https://blgwlycfcwvsupmqyqwn.supabase.co/functions/v1/**', async route => {
    const headers = {
      'Access-Control-Allow-Origin': route.request().headers().origin || `http://127.0.0.1:${process.env.ADMIN_TEST_PORT || 4173}`,
      'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
      'Access-Control-Allow-Methods': 'POST, OPTIONS'
    };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const payload = route.request().postDataJSON();
    if (route.request().url().endsWith('/membership-admin') && payload.action === 'bootstrap') {
      started = true;
      await pending;
      await route.fulfill({ status: 200, headers, contentType: 'application/json', body: JSON.stringify({
        actor: { id: 'old-owner', email: 'old-owner@example.test', role: 'owner' },
        users: [{ id: 'old-private-user', email: 'old-private@example.test' }], products: [], mappings: [],
        counts: { users: 1, active_subscriptions: 0, active_grants: 0, admin_actions: 0 }, recent_actions: []
      }) });
      completed = true;
      return;
    }
    return route.fulfill({ status: 401, headers, contentType: 'application/json', body: JSON.stringify({ error: 'Signed out' }) });
  });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect.poll(() => started).toBe(true);
  await page.evaluate(() => window.__adminAuthFixture.signOut());
  await expect(page.locator('#console')).toBeHidden();
  releaseBootstrap();
  await expect.poll(() => completed).toBe(true);
  await page.waitForTimeout(100);
  await expect(page.locator('#console')).toBeHidden();
  await expect(page.locator('#auth-gate')).toBeVisible();
  await expect(page.locator('#oceanhub-members-list')).toBeEmpty();
  await expect(page.locator('#user-360-list')).not.toContainText('old-private@example.test');
});
