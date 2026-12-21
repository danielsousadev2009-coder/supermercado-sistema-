-- Zenira: diagnóstico read-only para SQL Editor.
-- Não usa service_role, não retorna valores de secrets e não altera dados.

-- Preparado para SQL Editor do Supabase.
-- Não é um script de alteração e não deve ser usado para migrations.

select current_database() as database_name,
       current_user as database_user,
       current_setting('server_version') as postgres_version;

select extname, extversion
from pg_extension
where extname in ('pgcrypto', 'uuid-ossp', 'vault')
order by extname;

select table_schema, table_name
from information_schema.tables
where table_schema in ('public', 'auth', 'storage')
  and table_name in (
    'stores','store_members','products','categories','stock_movements','sales',
    'sale_items','sale_payments','brands','customers','suppliers','purchases',
    'purchase_items','purchase_payments',
    'accounts_payable','accounts_payable_payments',
    'accounts_receivable','accounts_receivable_payments',
    'cash_register_sessions','cash_register_movements',
    'sale_idempotency_requests','fiscal_configurations','fiscal_documents',
    'fiscal_dfe_sync_state','incoming_fiscal_documents',
    'fiscal_audit_logs','product_nfe_sales_profiles',
    'nfe_sales_profile_history','product_nfe_sales_profile_revisions'
  )
order by table_schema, table_name;

select id, name
from storage.buckets
where name in ('fiscal-documents','fiscal_documents')
order by name;

select n.nspname as schema_name,
       c.relname as table_name,
       c.relrowsecurity as rls_enabled,
       c.relforcerowsecurity as force_rls
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relkind in ('r', 'p')
order by c.relname;

select schemaname, tablename, policyname, permissive, roles, cmd,
       coalesce(qual, '') as using_expression,
       coalesce(with_check, '') as with_check_expression
from pg_policies
where schemaname = 'public'
order by tablename, policyname;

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
    p.proname like '%sale%'
    or p.proname like '%cash%'
    or p.proname like '%nfe%'
    or p.proname like '%nfce%'
    or p.proname like '%fiscal%'
  )
order by n.nspname, p.proname,
         pg_get_function_identity_arguments(p.oid);

select
  'cash_register_sessions' as relation_name,
  to_regclass('public.cash_register_sessions') is not null as exists_in_public
union all
select 'cash_register_movements',
       to_regclass('public.cash_register_movements') is not null
union all
select 'sale_idempotency_requests',
       to_regclass('public.sale_idempotency_requests') is not null;

select
  '006 homologation columns' as check_name,
  (select count(*) = 3
   from information_schema.columns
   where table_schema='public'
     and table_name='fiscal_configurations'
     and column_name in (
       'nfe_homologation_enabled_at',
       'nfe_homologation_enabled_by',
       'nfe_nature_operation'
     )) as present;

select
  '005 protocol constraint' as check_name,
  exists (
    select 1
    from pg_constraint
    where conrelid='public.fiscal_documents'::regclass
      and conname='fiscal_documents_nfe_authorized_protocol_format_check'
  ) as present;

select
  '026 emission gate trigger' as check_name,
  exists (
    select 1
    from pg_trigger
    where tgname='fiscal_documents_nfe_emission_gate'
      and tgrelid='public.fiscal_documents'::regclass
      and not tgisinternal
  ) as present;

select
  '007 private schema' as check_name,
  to_regnamespace('zenira_private') is not null as present;

select n.nspname as schema_name,
       p.proname,
       pg_get_function_identity_arguments(p.oid) as arguments,
       has_function_privilege('anon', p.oid, 'EXECUTE') as anon_execute,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_execute,
       has_function_privilege('service_role', p.oid, 'EXECUTE') as service_role_execute
from pg_proc p
join pg_namespace n on n.oid=p.pronamespace
where n.nspname in ('public','zenira_private')
  and p.proname in (
    'save_fiscal_configuration',
    'save_nfce_configuration',
    'save_nfe_connection_profile'
  )
order by n.nspname, p.proname,
         pg_get_function_identity_arguments(p.oid);
