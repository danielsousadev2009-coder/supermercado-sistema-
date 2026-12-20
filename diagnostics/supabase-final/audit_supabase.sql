\echo '=== IDENTIDADE E EXTENSOES ==='
select current_database() as database_name,
       current_user as database_user,
       current_setting('server_version') as postgres_version;

select extname, extversion
from pg_extension
where extname in ('pgcrypto', 'vault', 'uuid-ossp')
order by extname;

\echo '=== TABELAS OPERACIONAIS NECESSARIAS ==='
select
  t.table_name,
  to_regclass('public.' || t.table_name) is not null as exists_in_public,
  exists (
    select 1
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname = t.table_name
      and c.relkind in ('r', 'p')
  ) as exists_as_relation,
  has_table_privilege('anon', 'public.' || t.table_name, 'SELECT') as anon_select,
  has_table_privilege('authenticated', 'public.' || t.table_name, 'SELECT') as authenticated_select,
  has_table_privilege('authenticated', 'public.' || t.table_name, 'INSERT') as authenticated_insert,
  has_table_privilege('authenticated', 'public.' || t.table_name, 'UPDATE') as authenticated_update,
  has_table_privilege('authenticated', 'public.' || t.table_name, 'DELETE') as authenticated_delete
from (
  values
    ('stores'),
    ('store_members'),
    ('products'),
    ('categories'),
    ('stock_movements'),
    ('sales'),
    ('sale_items'),
    ('customers'),
    ('accounts_payable'),
    ('accounts_receivable'),
    ('cash_register_sessions'),
    ('cash_register_movements'),
    ('sale_idempotency_requests'),
    ('fiscal_configurations'),
    ('fiscal_documents'),
    ('fiscal_audit_logs'),
    ('product_nfe_sales_profiles'),
    ('nfe_sales_profile_history')
) as t(table_name)
order by t.table_name;

\echo '=== RLS ==='
select n.nspname as schema_name,
       c.relname as table_name,
       c.relrowsecurity as rls_enabled,
       c.relforcerowsecurity as force_rls
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relkind in ('r', 'p')
  and c.relname in (
    'stores','store_members','products','categories','stock_movements','sales',
    'sale_items','customers','accounts_payable','accounts_receivable',
    'cash_register_sessions','cash_register_movements','sale_idempotency_requests',
    'fiscal_configurations','fiscal_documents','fiscal_audit_logs',
    'product_nfe_sales_profiles','nfe_sales_profile_history'
  )
order by c.relname;

\echo '=== POLICIES ==='
select schemaname,
       tablename,
       policyname,
       permissive,
       roles,
       cmd,
       coalesce(qual, '') as using_expression,
       coalesce(with_check, '') as with_check_expression
from pg_policies
where schemaname = 'public'
order by tablename, policyname;

\echo '=== TRIGGERS ==='
select n.nspname as schema_name,
       c.relname as table_name,
       t.tgname,
       t.tgenabled,
       pg_get_triggerdef(t.oid) as definition
from pg_trigger t
join pg_class c on c.oid = t.tgrelid
join pg_namespace n on n.oid = c.relnamespace
where not t.tgisinternal
  and n.nspname = 'public'
order by c.relname, t.tgname;

\echo '=== INDICES ==='
select schemaname,
       tablename,
       indexname,
       indexdef
from pg_indexes
where schemaname = 'public'
order by tablename, indexname;

\echo '=== CONSTRAINTS ==='
select n.nspname as schema_name,
       c.relname as table_name,
       con.conname,
       con.contype,
       pg_get_constraintdef(con.oid) as definition
from pg_constraint con
join pg_class c on c.oid = con.conrelid
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
order by c.relname, con.conname;

\echo '=== FUNCOES PUBLICAS RELEVANTES ==='
select n.nspname as schema_name,
       p.proname,
       pg_get_function_identity_arguments(p.oid) as arguments,
       p.prosecdef as security_definer,
       has_function_privilege('anon', p.oid, 'EXECUTE') as anon_execute,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_execute,
       has_function_privilege('service_role', p.oid, 'EXECUTE') as service_role_execute
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname in ('public', 'zenira_private')
  and (
    p.proname like '%nfe%'
    or p.proname like '%nfce%'
    or p.proname like '%cash%'
    or p.proname like '%sale%'
    or p.proname like '%fiscal%'
  )
order by n.nspname, p.proname, pg_get_function_identity_arguments(p.oid);

\echo '=== VIEWS PUBLICAS ==='
select table_name
from information_schema.views
where table_schema = 'public'
order by table_name;
