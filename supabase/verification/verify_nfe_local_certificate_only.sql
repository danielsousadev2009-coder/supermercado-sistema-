-- Read-only verification for 202612200007_a1_local_only_rpc.sql.
-- Does not read Vault secret values or modify database state.
do $$
declare
  v_function regprocedure;
  v_definition text;
  v_arguments text;
  v_role text;
begin
  if to_regnamespace('zenira_private') is null then
    raise exception 'Private schema is missing';
  end if;
  if has_schema_privilege('anon', 'zenira_private', 'USAGE')
     or has_schema_privilege('authenticated', 'zenira_private', 'USAGE')
     or has_schema_privilege('service_role', 'zenira_private', 'USAGE') then
    raise exception 'An API role can access the private legacy-function schema';
  end if;

  if to_regprocedure(
    'public.save_fiscal_configuration(text,boolean,boolean,integer,integer,integer,integer,text,text,text)'
  ) is not null
     or to_regprocedure(
       'public.save_nfce_configuration(text,boolean,text,text,text,integer,integer,text,text,text)'
     ) is not null
     or to_regprocedure(
       'public.save_nfe_connection_profile(text,integer,integer,text,text,text)'
     ) is not null then
    raise exception 'A password-bearing fiscal RPC remains exposed in public';
  end if;
  if exists (
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in (
        'save_fiscal_configuration',
        'save_nfce_configuration',
        'save_nfe_connection_profile'
      )
      and (
        coalesce(pg_get_function_arguments(p.oid), '') ilike '%certificate_password%'
        or coalesce(pg_get_functiondef(p.oid), '') ilike '%certificate_password%'
        or coalesce(pg_get_functiondef(p.oid), '') ilike '%vault.create_secret%'
        or coalesce(pg_get_functiondef(p.oid), '') ilike '%vault.update_secret%'
      )
  ) then
    raise exception 'An exposed public fiscal RPC overload still accepts or stores an A1 password';
  end if;

  foreach v_function in array array[
    to_regprocedure('public.save_fiscal_configuration(text,boolean,boolean,integer,integer,integer,integer,text,text)'),
    to_regprocedure('public.save_nfce_configuration(text,boolean,text,text,text,integer,integer,text,text)'),
    to_regprocedure('public.save_nfe_connection_profile(text,integer,integer,text,text)')
  ]
  loop
    if v_function is null then
      raise exception 'A secret-free fiscal configuration RPC is missing';
    end if;
    if not has_function_privilege('authenticated', v_function, 'EXECUTE')
       or has_function_privilege('anon', v_function, 'EXECUTE')
       or has_function_privilege('service_role', v_function, 'EXECUTE') then
      raise exception 'Fiscal RPC permissions are not restricted to authenticated users';
    end if;

    select pg_get_function_arguments(v_function::oid),
           pg_get_functiondef(v_function::oid)
    into v_arguments, v_definition;
    if v_arguments ilike '%certificate_password%'
       or v_definition ilike '%certificate_password%'
       or v_definition ilike '%vault.create_secret%'
       or v_definition ilike '%vault.update_secret%' then
      raise exception 'A public fiscal RPC still accepts or stores the A1 password';
    end if;
    if not exists (
      select 1
      from pg_proc p
      where p.oid = v_function::oid
        and p.prosecdef
    ) then
      raise exception 'A fiscal RPC lost its security-definer execution context';
    end if;
  end loop;

  foreach v_function in array array[
    to_regprocedure('zenira_private.save_fiscal_configuration_vault_legacy(text,boolean,boolean,integer,integer,integer,integer,text,text,text)'),
    to_regprocedure('zenira_private.save_nfce_configuration_vault_legacy(text,boolean,text,text,text,integer,integer,text,text,text)'),
    to_regprocedure('zenira_private.save_nfe_connection_profile_vault_legacy(text,integer,integer,text,text,text)')
  ]
  loop
    if v_function is null then
      raise exception 'A private legacy fiscal function is missing';
    end if;
    foreach v_role in array array['anon', 'authenticated', 'service_role']
    loop
      if has_function_privilege(v_role, v_function, 'EXECUTE') then
        raise exception 'An API role can execute a private legacy fiscal function';
      end if;
    end loop;
  end loop;

  raise notice 'Secret-free RPC signatures and API permissions verified; existing Vault data was not inspected.';
end;
$$;
