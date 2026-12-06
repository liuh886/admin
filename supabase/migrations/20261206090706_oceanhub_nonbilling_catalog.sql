-- Register OceanHub in the shared product catalog without creating a paid plan.
alter table public.billing_products alter column stripe_product_id drop not null;
alter table public.billing_products
  add constraint billing_products_nonbilling_stripe_check
  check (stripe_product_id is not null or metadata @> '{"billing_enabled":false}'::jsonb);

insert into public.billing_products(product_code,name,stripe_product_id,app_url,active,metadata)
values (
  'oceanhub','OceanHub',null,'https://liuh886.github.io/OceanHub/',true,
  '{"billing_enabled":false,"internal_access_requires_membership":true}'::jsonb
)
on conflict(product_code) do update
set name = excluded.name,
    app_url = excluded.app_url,
    metadata = public.billing_products.metadata || excluded.metadata,
    updated_at = now();

-- No Stripe price or entitlement mapping is created. Internal workspace roles
-- are granted explicitly through OceanHub's protected membership API.
