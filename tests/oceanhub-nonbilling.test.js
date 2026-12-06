import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { createHash } from 'node:crypto';

function checkoutHandler(product) {
  let serve;
  const source = fs.readFileSync('supabase/functions/create-checkout-session/index.ts', 'utf8').replace(/^import .*;\r?\n/gm, '');
  const accessedTables = [];
  vm.runInNewContext(stripTypeScriptTypes(source), {
    Request, Response, URL, URLSearchParams, console,
    Deno: {
      env: { get: key => ({ SUPABASE_URL: 'https://example.supabase.co', SUPABASE_ANON_KEY: 'public', SUPABASE_SERVICE_ROLE_KEY: 'private' })[key] },
      serve: callback => { serve = callback; }
    },
    createClient: (_url, key) => key === 'public' ? {
      auth: { getUser: async () => ({ data: { user: { id: 'user-1' } }, error: null }) }
    } : {
      from(table) {
        accessedTables.push(table);
        assert.equal(table, 'billing_products', 'Nonbilling products must stop before customer or price queries');
        const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: product, error: null }) };
        return query;
      }
    },
    fetch: () => { throw new Error('Nonbilling products must never contact Stripe'); }
  });
  return { accessedTables, call: () => serve(new Request('https://example.test', {
    method: 'POST', headers: { Authorization: 'Bearer user-token', 'Content-Type': 'application/json' }, body: JSON.stringify({ product_code: 'oceanhub' })
  })) };
}

for (const product of [
  { product_code: 'oceanhub', stripe_product_id: null, metadata: { billing_enabled: false } },
  { product_code: 'disabled', stripe_product_id: 'prod_existing', metadata: { billing_enabled: false } }
]) {
  test(`nonbilling ${product.product_code} stops before payment setup`, async () => {
    const { call, accessedTables } = checkoutHandler(product);
    const response = await call();
    assert.equal(response.status, 409);
    assert.equal((await response.json()).error, 'Billing is not enabled for this product');
    assert.deepEqual(accessedTables, ['billing_products']);
  });
}

const paidProduct = { product_code: 'paid', name: 'Paid Pro', active: true, stripe_product_id: 'prod_paid', app_url: 'https://example.test/paid/', metadata: {} };
const excludedProducts = [
  { product_code: 'oceanhub', name: 'OceanHub', active: true, stripe_product_id: null, metadata: { billing_enabled: false } },
  { product_code: 'disabled', name: 'Disabled', active: true, stripe_product_id: 'prod_disabled', metadata: { billing_enabled: false } },
  { product_code: 'unconfigured', name: 'Unconfigured', active: true, stripe_product_id: null, metadata: {} },
  { product_code: 'inactive', name: 'Inactive', active: false, stripe_product_id: 'prod_inactive', metadata: {} }
];

// Execute the real consumers with a small query boundary. Every excluded product
// deliberately has a stale Pro mapping and price, so those cannot bypass the
// authoritative active/billing configuration. No request leaves this VM.
function billingConsumer(name, targetCode = 'oceanhub') {
  let serve;
  const mutations = [];
  const stripeRequests = [];
  const products = [paidProduct, ...excludedProducts];
  const tables = {
    membership_admins: [{ user_id: 'user-1', role: 'owner', active: true }],
    billing_products: products,
    billing_product_entitlements: products.map(product => ({ product_code: product.product_code, entitlement_code: `${product.product_code}.pro` })),
    billing_prices: products.map(product => ({ product_code: product.product_code, price_id: `price_${product.product_code}`, active: true, is_default: true })),
    membership_invites: [{ id: 'invite-1', token_hash: createHash('sha256').update('a'.repeat(64)).digest('hex'), product_codes: [targetCode], duration_days: 30, redeemed_by: null, redeemed_at: null }],
    product_referral_codes: [{ user_id: 'inviter-1', product_code: targetCode, referral_code: 'R-123456ABCDEF' }],
    product_referral_attributions: [],
    subscriptions: [],
  };
  function query(table) {
    assert.ok(table in tables, `Unexpected table before eligibility check: ${table}`);
    let rows = tables[table];
    const q = {
      select: () => q,
      eq(column, value) { rows = rows.filter(row => row[column] === value); return q; },
      in(column, values) { rows = rows.filter(row => values.includes(row[column])); return q; },
      like: () => q,
      order: () => q,
      limit: () => q,
      is(column, value) { rows = rows.filter(row => row[column] === value); return q; },
      insert(payload) { mutations.push({ table, operation: 'insert', payload }); return q; },
      update(payload) { mutations.push({ table, operation: 'update', payload }); return q; },
      maybeSingle: async () => ({ data: rows[0] || null, error: null }),
      single: async () => ({ data: rows[0] || null, error: null }),
      then(resolve, reject) { return Promise.resolve({ data: rows, error: null, count: rows.length }).then(resolve, reject); }
    };
    return q;
  }
  const source = fs.readFileSync(`supabase/functions/${name}/index.ts`, 'utf8').replace(/^import .*;\r?\n/gm, '');
  vm.runInNewContext(stripTypeScriptTypes(source), {
    Request, Response, URL, URLSearchParams, crypto, TextEncoder, console: { error() {}, warn() {} }, sdkCorsHeaders: {},
    Deno: {
      env: { get: key => ({ SUPABASE_URL: 'https://example.supabase.co', SUPABASE_ANON_KEY: 'public', SUPABASE_SERVICE_ROLE_KEY: 'private', STRIPE_SECRET_KEY: 'test-only' })[key] },
      serve: callback => { serve = callback; }
    },
    createClient: (_url, key) => key === 'public' ? {
      auth: { getUser: async () => ({ data: { user: { id: 'user-1' } }, error: null }) }
    } : {
      from: query,
      rpc(name) { mutations.push({ operation: 'rpc', name }); throw new Error('Referral benefit must not be granted'); }
    },
    fetch: async (url, options = {}) => {
      stripeRequests.push({ url, method: options.method || 'GET' });
      assert.equal(options.method || 'GET', 'GET', 'Ineligible products must never cause a Stripe mutation');
      return new Response(JSON.stringify({ data: [], has_more: false }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
  });
  return {
    mutations, stripeRequests,
    call: body => serve(new Request('https://example.test', { method: 'POST',
      headers: { Authorization: 'Bearer user-token', apikey: 'public', 'Content-Type': 'application/json' }, body: JSON.stringify(body) }))
  };
}

for (const [name, action] of [['promotion-code', 'catalog'], ['product-referral', 'admin_catalog'], ['membership-invite', 'catalog']]) {
  test(`${name}: paid catalog excludes nonbilling/disabled/inactive entries`, async () => {
    const consumer = billingConsumer(name);
    const response = await consumer.call({ action });
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).products.map(product => product.product_code), ['paid']);
    assert.deepEqual(consumer.mutations, []);
    assert.ok(consumer.stripeRequests.every(request => request.method === 'GET'));
  });
}

for (const product of excludedProducts) {
  test(`promotion-code: explicit ${product.product_code} cannot create a promotion`, async () => {
    const consumer = billingConsumer('promotion-code');
    const response = await consumer.call({ action: 'create', code: 'QAONLY', product_codes: [product.product_code],
      pay_percent: 50, discount_duration: { type: 'forever' }, campaign_expires_at: '2099-01-01T00:00:00Z' });
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /unavailable for Stripe promotions/);
    assert.deepEqual(consumer.mutations, []);
    assert.deepEqual(consumer.stripeRequests, []);
  });
  for (const action of ['set_policy', 'get_or_create', 'redeem']) {
    test(`product-referral/${action}: explicit ${product.product_code} cannot grant a paid benefit`, async () => {
      const consumer = billingConsumer('product-referral', product.product_code);
      const response = await consumer.call({ action, product_code: product.product_code, referral_code: 'R-123456ABCDEF', referral_trial_days: 30 });
      assert.equal(response.status, 400);
      assert.equal((await response.json()).error, 'Referral product is unavailable.');
      assert.deepEqual(consumer.mutations, []);
      assert.deepEqual(consumer.stripeRequests, []);
    });
  }
  for (const action of ['create', 'redeem']) {
    test(`membership-invite/${action}: explicit ${product.product_code} cannot create a trial or claim`, async () => {
      const consumer = billingConsumer('membership-invite', product.product_code);
      const response = await consumer.call({ action, product_codes: [product.product_code], duration_days: 30, token: 'a'.repeat(64) });
      assert.equal(response.status, 400);
      assert.match((await response.json()).error, /Unavailable Pro product|not fully configured for billing/);
      assert.deepEqual(consumer.mutations, []);
      assert.deepEqual(consumer.stripeRequests, []);
    });
  }
  test(`create-portal-session: explicit ${product.product_code} cannot create a Stripe customer or portal`, async () => {
    const consumer = billingConsumer('create-portal-session', product.product_code);
    const response = await consumer.call({ product_code: product.product_code });
    assert.equal(response.status, product.active ? 409 : 404);
    assert.match((await response.json()).error, /Billing is not enabled|Unknown or inactive/);
    assert.deepEqual(consumer.mutations, []);
    assert.deepEqual(consumer.stripeRequests, []);
  });
}
