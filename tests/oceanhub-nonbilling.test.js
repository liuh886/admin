import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';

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
