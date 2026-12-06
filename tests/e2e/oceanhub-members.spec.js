import { test, expect } from '@playwright/test';

const cors = {
  'Access-Control-Allow-Origin': 'http://127.0.0.1:4173',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};

async function setup(page, actorRole = 'owner') {
  let members = [{ user_id: 'user-1', email: 'analyst@example.com', role: 'viewer', status: 'active' }];
  const changes = [];
  await page.route('https://cdn.jsdelivr.net/**', route => route.fulfill({ contentType: 'application/javascript', body: `
    export function createClient() { return { auth: {
      getSession: async () => ({ data: { session: { access_token: 'admin-token', user: { id: 'admin-1' } } }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      signOut: async () => ({ error: null })
    } }; }
  ` }));
  await page.route('https://blgwlycfcwvsupmqyqwn.supabase.co/functions/v1/**', async route => {
    const request = route.request();
    const headers = { ...cors, 'Access-Control-Allow-Origin': request.headers().origin || cors['Access-Control-Allow-Origin'] };
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const reply = (body, status = 200) => route.fulfill({ status, headers, contentType: 'application/json', body: JSON.stringify(body) });
    const payload = request.postDataJSON();
    if (request.url().endsWith('/membership-admin') && payload.action === 'bootstrap') {
      return reply({ actor: { id: 'admin-1', email: 'owner@example.com', role: actorRole },
        products: [{ product_code: 'ownly', name: 'Ownly Pro' }, { product_code: 'oceanhub', name: 'OceanHub' }],
        mappings: [{ product_code: 'ownly', entitlement_code: 'ownly.pro' }],
        users: [], counts: { users: 1, active_subscriptions: 0, active_grants: 0, admin_actions: 0 }, recent_actions: [] });
    }
    if (request.url().endsWith('/oceanhub-data')) {
      expect(request.headers().authorization).toBe('Bearer admin-token');
      if (payload.action === 'members') return reply({ members, globalAdmin: true });
      if (payload.action === 'set_member') {
        changes.push(payload);
        members = [{ ...members[0], role: payload.role, status: payload.status }];
        return reply({ membership: members[0] });
      }
    }
    return reply({ error: 'Not used in this acceptance path' }, 503);
  });
  return changes;
}

test('OceanHub work access is managed separately from Pro gifts and cleared on logout', async ({ page }) => {
  const changes = await setup(page);
  await page.goto('/');
  await expect(page.locator('#console')).toBeVisible();
  await expect(page.locator('#oceanhub-members-list')).toContainText('analyst@example.com');
  await expect(page.locator('#gift-product option[value="oceanhub"]')).toHaveCount(0);
  await expect(page.locator('#gift-product option[value="ownly"]')).toHaveCount(1);
  await page.getByRole('button', { name: '选择成员' }).click();
  await page.locator('#oceanhub-member-role').selectOption('analyst');
  await page.locator('#oceanhub-member-status').selectOption('suspended');
  await page.locator('#oceanhub-member-reason').fill('Project access paused by administrator');
  await page.getByRole('button', { name: '保存工作权限' }).click();
  await expect(page.locator('#oceanhub-members-list')).toContainText('analyst · suspended');
  expect(changes).toEqual([{ action: 'set_member', userId: 'user-1', role: 'analyst', status: 'suspended', reason: 'Project access paused by administrator' }]);
  await page.locator('#sign-out').click();
  await expect(page.locator('#console')).toBeHidden();
  await expect(page.locator('#oceanhub-members-list')).toBeEmpty();
});

test('global viewer can inspect OceanHub members but cannot submit grants', async ({ page }) => {
  const changes = await setup(page, 'viewer');
  await page.goto('/');
  await expect(page.locator('#oceanhub-members-list')).toContainText('analyst@example.com');
  await expect(page.locator('#oceanhub-member-save')).toBeDisabled();
  await expect(page.locator('#oceanhub-member-role')).toBeDisabled();
  await expect(page.locator('#oceanhub-members-status')).toContainText('仅可查看');
  expect(changes).toHaveLength(0);
});
