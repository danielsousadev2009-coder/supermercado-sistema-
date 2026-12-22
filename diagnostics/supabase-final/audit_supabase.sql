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
  case when to_regclass('public.' || t.table_name) is not null
    then has_table_privilege('anon', to_regclass('public.' || t.table_name)::oid, 'SELECT')
    else false
  end as anon_select,
  case when to_regclass('public.' || t.table_name) is not null
    then has_table_privilege('authenticated', to_regclass('public.' || t.table_name)::oid, 'SELECT')
    else false
  end as authenticated_select,
  case when to_regclass('public.' || t.table_name) is not null
    then has_table_privilege('authenticated', to_regclass('public.' || t.table_name)::oid, 'INSERT')
    else false
  end as authenticated_insert,
  case when to_regclass('public.' || t.table_name) is not null
    then has_table_privilege('authenticated', to_regclass('public.' || t.table_name)::oid, 'UPDATE')
    else false
  end as authenticated_update,
  case when to_regclass('public.' || t.table_name) is not null
    then has_table_privilege('authenticated', to_regclass('public.' || t.table_name)::oid, 'DELETE')
    else false
  end as authenticated_delete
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
    ('product_nfe_sales_profile_revisions'),
    ('store_discount_limits')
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
    'product_nfe_sales_profiles','product_nfe_sales_profile_revisions',
    'store_discount_limits'
  )
order by c.relname;

\echo '=== COLUNAS DE TABELAS PUBLICAS ==='
select table_name,
       ordinal_position,
       column_name,
       data_type,
       is_nullable,
       column_default
from information_schema.columns
where table_schema = 'public'
  and table_name in (
    'fiscal_configurations',
    'fiscal_documents',
    'product_nfe_sales_profiles',
    'product_nfe_sales_profile_revisions',
    'store_discount_limits',
    'sale_idempotency_requests'
  )
order by table_name, ordinal_position;

\echo '=== HISTORICO DE MIGRATIONS ==='
select to_regclass('supabase_migrations.schema_migrations') is not null
       as schema_migrations_table_exists;

select table_schema, table_name, column_name, data_type
from information_schema.columns
where table_schema = 'supabase_migrations'
  and table_name = 'schema_migrations'
order by ordinal_position;

\echo '=== BUCKETS STORAGE ==='
select id, name, public, file_size_limit, allowed_mime_types
from storage.buckets
order by id;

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
