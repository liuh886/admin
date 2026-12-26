-- Point OceanHub's shared nonbilling product catalog entry at the primary EU domain.
update public.billing_products
set app_url = 'https://oceanhub.zhihaol.eu.org/',
    metadata = coalesce(metadata, '{}'::jsonb) || '{"billing_enabled":false,"internal_access_requires_membership":true,"workspace_scopes_v1":true}'::jsonb,
    updated_at = now()
where product_code = 'oceanhub';
