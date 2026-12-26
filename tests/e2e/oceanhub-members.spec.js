import { test, expect } from '@playwright/test';

const cors = {
  'Access-Control-Allow-Origin': 'http://127.0.0.1:4173',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};

const SCOPE_CATALOG = [
  { key: 'map_internal', labelZh: '内部机会地图' },
  { key: 'intel_layers', labelZh: '内部情报图层' },
  { key: 'kb', labelZh: 'Geotech 知识库' },
  { key: 'supplier_review', labelZh: '供应商评审' },
  { key: 'workspace_edit', labelZh: '数据导入与编辑' },
  { key: 'publish_review', labelZh: '审核与发布' },
  { key: 'member_manage', labelZh: '成员与权限管理' }
];

async function setup(page, actorRole = 'owner') {
  let members = [
    {
      user_id: 'admin-1',
      email: 'owner@example.com',
      role: 'admin',
      workspace_role: 'owner',
      global_role: 'owner',
      is_owner: true,
      protected: true,
      status: 'active',
      scopes: {},
      effective_scopes: Object.fromEntries(SCOPE_CATALOG.map(s => [s.key, true]))
    },
    {
      user_id: 'user-1',
      email: 'analyst@example.com',
      role: 'viewer',
      workspace_role: 'viewer',
      global_role: null,
      is_owner: false,
      protected: false,
      status: 'active',
      scopes: {},
      effective_scopes: {
        map_internal: true,
        intel_layers: true,
        kb: true,
        supplier_review: false,
        workspace_edit: false,
        publish_review: false,
        member_manage: false
      }
    }
  ];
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
      return reply({
        actor: { id: 'admin-1', email: 'owner@example.com', role: actorRole },
        products: [{ product_code: 'ownly', name: 'Ownly Pro' }, { product_code: 'oceanhub', name: 'OceanHub' }],
        mappings: [{ product_code: 'ownly', entitlement_code: 'ownly.pro' }],
        users: [{ id: 'user-1', email: 'analyst@example.com', display_name: 'Analyst', products: ['oceanhub'], active_entitlements: 0, active_subscriptions: 0 }],
        counts: { users: 2, active_subscriptions: 0, active_grants: 0, admin_actions: 0 },
        recent_actions: []
      });
    }
    if (request.url().endsWith('/membership-admin') && payload.action === 'search_user') {
      return reply({
        user: { id: 'user-1', email: 'analyst@example.com', created_at: '2026-12-01T00:00:00Z', last_sign_in_at: '2026-12-26T00:00:00Z' },
        customer: null, entitlements: [], grants: [], subscriptions: [], payments: [], actions: []
      });
    }
    if (request.url().endsWith('/oceanhub-data')) {
      expect(request.headers().authorization).toBe('Bearer admin-token');
      if (payload.action === 'members') {
        return reply({ members, globalAdmin: true, actorRole, scopeCatalog: SCOPE_CATALOG });
      }
      if (payload.action === 'set_member') {
        changes.push(payload);
        const idx = members.findIndex(m => m.user_id === payload.userId);
        const overrides = payload.scopes || {};
        members[idx] = {
          ...members[idx],
          role: payload.role,
          workspace_role: payload.role,
          status: payload.status,
          scopes: overrides,
          effective_scopes: {
            map_internal: overrides.map_internal ?? true,
            intel_layers: overrides.intel_layers ?? true,
            kb: overrides.kb ?? true,
            supplier_review: overrides.supplier_review ?? (payload.role === 'admin'),
            workspace_edit: overrides.workspace_edit ?? (payload.role !== 'viewer'),
            publish_review: overrides.publish_review ?? (payload.role === 'admin'),
            member_manage: false
          }
        };
        return reply({ membership: members[idx] });
      }
    }
    return reply({ error: 'Not used in this acceptance path' }, 503);
  });
  return changes;
}

test('OceanHub work access, module scopes, User 360 summary and logout clearing', async ({ page }) => {
  const changes = await setup(page, 'owner');
  await page.goto('/');
  await expect(page.locator('#console')).toBeVisible();
  await expect(page.locator('#oceanhub-members-list')).toContainText('OWNER');
  await expect(page.locator('#oceanhub-members-list')).toContainText('analyst@example.com');
  await expect(page.locator('#gift-product option[value="oceanhub"]')).toHaveCount(0);
  await expect(page.locator('#gift-product option[value="ownly"]')).toHaveCount(1);

  // Open User 360 and verify OceanHub workspace card renders inline.
  await page.locator('.user-summary[data-user-id="user-1"]').click();
  await expect(page.locator('#user-oceanhub-summary')).toContainText('Viewer · 只读 · active');
  await expect(page.locator('#user-oceanhub-summary')).toContainText('Geotech 知识库');

  // Switch user role first, then turn off map_internal & intel_layers overrides.
  await page.locator('#user-oceanhub-edit').click();
  await page.locator('#oceanhub-member-role').selectOption('analyst');
  await page.locator('[data-scope-key="map_internal"]').uncheck();
  await page.locator('[data-scope-key="intel_layers"]').uncheck();
  await page.locator('#oceanhub-member-status').selectOption('suspended');
  await page.locator('#oceanhub-member-reason').fill('Project access paused by administrator');
  await page.getByRole('button', { name: '保存工作权限' }).click();
  await expect(page.locator('#oceanhub-members-list')).toContainText('analyst · suspended · 自定义模块(2)');
  expect(changes).toEqual([{
    action: 'set_member',
    userId: 'user-1',
    role: 'analyst',
    status: 'suspended',
    reason: 'Project access paused by administrator',
    scopes: { map_internal: false, intel_layers: false }
  }]);

  await page.locator('#sign-out').click();
  await expect(page.locator('#console')).toBeHidden();
  await expect(page.locator('#oceanhub-members-list')).toBeEmpty();
  await expect(page.locator('#user-oceanhub-summary')).toBeEmpty();
});

test('global operator cannot modify protected Owner row', async ({ page }) => {
  await setup(page, 'operator');
  await page.goto('/');
  await expect(page.locator('#oceanhub-members-list')).toContainText('OWNER');
  await expect(page.getByRole('button', { name: '受保护 (Owner)' })).toBeDisabled();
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
