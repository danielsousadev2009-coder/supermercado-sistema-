-- Read-only checks for migrations 010 and 011.
-- Run in the Supabase SQL editor after applying both migrations.

-- RLS must be enabled for tenant-owned data.
select
  c.relname as table_name,
  c.relrowsecurity as rls_enabled
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname in (
    'categories',
    'brands',
    'products',
    'product_fiscal',
    'product_imports',
    'sales',
    'sale_items',
    'sale_payments',
    'stock_movements',
    'fiscal_documents',
    'fiscal_configurations'
  )
order by c.relname;

-- Inspect the active tenant policies and their role/condition expressions.
select
  tablename,
  policyname,
  cmd,
  roles,
  qual,
  with_check
from pg_policies
where schemaname = 'public'
  and tablename in (
    'categories',
    'brands',
    'products',
    'product_fiscal',
    'product_imports',
    'fiscal_configurations'
  )
order by tablename, policyname;

-- These counts must be zero before validating the composite foreign keys.
select
  'category' as relationship,
  count(*) as cross_store_references
from public.products p
join public.categories c on c.id = p.category_id
where c.store_id <> p.store_id
union all
select
  'brand' as relationship,
  count(*) as cross_store_references
from public.products p
join public.brands b on b.id = p.brand_id
where b.store_id <> p.store_id;

-- NOT VALID means the constraint protects new writes but old rows are unchecked.
select
  conname as constraint_name,
  convalidated as validated
from pg_constraint
where conrelid = 'public.products'::regclass
  and conname in (
    'products_category_same_store_fk',
    'products_brand_same_store_fk'
  )
order by conname;

-- Authenticated users must not have direct stock-column write privileges.
select
  grantee,
  privilege_type,
  column_name
from information_schema.column_privileges
where table_schema = 'public'
  and table_name = 'products'
  and column_name = 'stock'
  and grantee = 'authenticated';

-- Direct product-import history writes must be revoked from authenticated.
select
  grantee,
  privilege_type
from information_schema.table_privileges
where table_schema = 'public'
  and table_name = 'product_imports'
  and grantee = 'authenticated'
  and privilege_type in ('INSERT', 'UPDATE', 'DELETE');

-- The RPC remains callable; it enforces owner/manager access internally.
select has_function_privilege(
  'authenticated',
  'public.adjust_product_stock(uuid,numeric,text,text)',
  'execute'
) as authenticated_can_call_stock_rpc;

select has_function_privilege(
  'authenticated',
  'public.import_products(text,jsonb)',
  'execute'
) as authenticated_can_call_import_rpc;

-- Role behavior must still be tested through the application with real
-- owner/manager/operator accounts; SQL Editor requests run with elevated access.
