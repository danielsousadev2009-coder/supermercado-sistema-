\echo '=== MIGRATIONS FISCAIS POR EVIDENCIA SQL ==='
select
  '006 homologation columns' as check_name,
  (
    select count(*) = 3
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'fiscal_configurations'
      and column_name in (
        'nfe_homologation_enabled_at',
        'nfe_homologation_enabled_by',
        'nfe_nature_operation'
      )
  ) as evidence;

select
  '006 nature constraint' as check_name,
  exists (
    select 1
    from pg_constraint
    where conrelid = 'public.fiscal_configurations'::regclass
      and conname = 'fiscal_configurations_nfe_nature_operation_length_check'
  ) as evidence;

select
  '005 protocol constraint' as check_name,
  exists (
    select 1
    from pg_constraint
    where conrelid = 'public.fiscal_documents'::regclass
      and conname = 'fiscal_documents_nfe_authorized_protocol_format_check'
  ) as evidence;

select
  '026 emission gate trigger' as check_name,
  exists (
    select 1
    from pg_trigger
    where tgname = 'fiscal_documents_nfe_emission_gate'
      and tgrelid = 'public.fiscal_documents'::regclass
      and not tgisinternal
      and tgenabled in ('O', 'A')
  ) as evidence;

select
  '004 reservation RPC' as check_name,
  to_regprocedure('public.reserve_nfe_homologation_document(uuid)') is not null as evidence;

select
  '006 activation RPC' as check_name,
  to_regprocedure('public.set_nfe_homologation_enabled(boolean)') is not null as evidence;

select
  '006 nature RPC' as check_name,
  to_regprocedure('public.save_nfe_nature_operation(text)') is not null as evidence;

select
  '007 private legacy schema' as check_name,
  to_regnamespace('zenira_private') is not null as evidence;

select
  '007 secret-free NF-e RPC' as check_name,
  to_regprocedure('public.save_nfe_connection_profile(text,integer,integer,text,text)') is not null
  as evidence;

select
  '002 cash register table' as check_name,
  to_regclass('public.cash_register_sessions') is not null as evidence;

select
  '002 cash movements table' as check_name,
  to_regclass('public.cash_register_movements') is not null as evidence;

select
  '003 idempotency table' as check_name,
  to_regclass('public.sale_idempotency_requests') is not null as evidence;
