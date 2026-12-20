-- Transactional smoke test for the secret-free NF-e profile RPC.
-- Run after the fiscal migrations and 202612200007_a1_local_only_rpc.sql.
-- All data changes are rolled back.
begin;

do $$
declare
  v_owner_id uuid;
  v_manager_id uuid;
  v_store_id uuid;
  v_rejected boolean;
  v_nfe_enabled boolean;
  v_authorization_mode text;
  v_crt text;
  v_series integer;
  v_next_number integer;
  v_uf text;
  v_ibge_code text;
  v_nfce_enabled boolean;
  v_nfce_series integer;
  v_nfce_next_number integer;
  v_csc_id text;
begin
  if not has_function_privilege(
    'authenticated',
    'public.save_nfe_connection_profile(text,integer,integer,text,text)',
    'EXECUTE'
  ) then
    raise exception 'Authenticated role cannot execute the NF-e profile RPC';
  end if;
  if to_regprocedure(
    'public.save_nfe_connection_profile(text,integer,integer,text,text,text)'
  ) is not null then
    raise exception 'The password-bearing NF-e RPC is still exposed in public';
  end if;
  if has_function_privilege(
    'authenticated',
    'zenira_private.save_nfe_connection_profile_vault_legacy(text,integer,integer,text,text,text)',
    'EXECUTE'
  ) then
    raise exception 'Authenticated role can execute the private legacy NF-e RPC';
  end if;

  select store_id, user_id
  into v_store_id, v_owner_id
  from public.store_members
  where role = 'owner'
  order by created_at
  limit 1;
  if v_owner_id is null then
    raise exception 'Test requires an existing store owner';
  end if;

  insert into public.fiscal_configurations (
    store_id, environment, nfce_enabled, nfce_series, nfce_next_number,
    csc_id, csc, nfe_enabled, nfe_authorization_mode, nfce_authorization_mode
  )
  values (
    v_store_id, 'homologacao', true, 8, 90,
    'smoke-test-csc-id', 'smoke-test-csc', false, 'blocked', 'blocked'
  )
  on conflict (store_id) do update
  set nfce_enabled = excluded.nfce_enabled,
      nfce_series = excluded.nfce_series,
      nfce_next_number = excluded.nfce_next_number,
      csc_id = excluded.csc_id,
      csc = excluded.csc;

  perform set_config('request.jwt.claim.sub', v_owner_id::text, true);
  perform public.save_nfe_connection_profile('3', 7, 42, 'MA', '2100055');

  select nfe_enabled, nfe_authorization_mode, nfe_crt, nfe_series,
         nfe_next_number, uf, ibge_municipality_code, nfce_enabled,
         nfce_series, nfce_next_number, csc_id
  into v_nfe_enabled, v_authorization_mode, v_crt, v_series,
       v_next_number, v_uf, v_ibge_code, v_nfce_enabled,
       v_nfce_series, v_nfce_next_number, v_csc_id
  from public.fiscal_configurations
  where store_id = v_store_id;

  if v_nfe_enabled is distinct from false
     or v_authorization_mode is distinct from 'blocked'
     or v_crt is distinct from '3'
     or v_series is distinct from 7
     or v_next_number is distinct from 42
     or v_uf is distinct from 'MA'
     or v_ibge_code is distinct from '2100055' then
    raise exception 'NF-e profile did not persist safely in blocked homologation mode';
  end if;
  if v_nfce_enabled is distinct from true
     or v_nfce_series is distinct from 8
     or v_nfce_next_number is distinct from 90
     or v_csc_id is distinct from 'smoke-test-csc-id' then
    raise exception 'Saving the NF-e profile changed NFC-e configuration';
  end if;

  v_rejected := false;
  begin
    perform public.save_nfe_connection_profile('4', 7, 42, 'MA', '2100055');
  exception when others then
    if position('CRT NF-e invalido' in sqlerrm) = 0 then
      raise;
    end if;
    v_rejected := true;
  end;
  if not v_rejected then
    raise exception 'Unsupported CRT was unexpectedly accepted';
  end if;

  v_rejected := false;
  begin
    perform public.save_nfe_connection_profile('3', 7, 42, 'SP', '3550308');
  exception when others then
    if position('somente o Maranhao' in sqlerrm) = 0 then
      raise;
    end if;
    v_rejected := true;
  end;
  if not v_rejected then
    raise exception 'Unsupported UF was unexpectedly accepted';
  end if;

  select user_id into v_manager_id
  from public.store_members
  where store_id = v_store_id and role = 'manager'
  limit 1;
  if v_manager_id is not null then
    perform set_config('request.jwt.claim.sub', v_manager_id::text, true);
    v_rejected := false;
    begin
      perform public.save_nfe_connection_profile('3', 7, 42, 'MA', '2100055');
    exception when others then
      if position('Apenas o proprietario' in sqlerrm) = 0 then
        raise;
      end if;
      v_rejected := true;
    end;
    if not v_rejected then
      raise exception 'Manager was unexpectedly allowed to configure NF-e';
    end if;
  end if;

  raise notice 'NF-e connection profile smoke test passed; emission remains blocked.';
end;
$$;

rollback;
