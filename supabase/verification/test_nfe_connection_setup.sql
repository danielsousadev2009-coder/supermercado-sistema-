-- Transactional smoke test for migration 202612180014_nfe_connection_setup.
-- Run after migrations 007, 010, and 014. All changes are rolled back.
begin;

do $$
declare
  v_owner_id uuid;
  v_manager_id uuid;
  v_store_id uuid;
  v_nfe_enabled boolean;
  v_authorization_mode text;
  v_crt text;
  v_series integer;
  v_next_number integer;
  v_rejected boolean;
begin
  if not has_function_privilege(
    'authenticated',
    'public.save_nfe_connection_configuration(text,integer,integer)',
    'EXECUTE'
  ) then
    raise exception 'Authenticated role cannot execute the NF-e setup RPC';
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
  perform set_config('request.jwt.claim.sub', v_owner_id::text, true);

  perform public.save_nfe_connection_configuration('3', 7, 42);
  select nfe_enabled, nfe_authorization_mode, nfe_crt, nfe_series, nfe_next_number
  into v_nfe_enabled, v_authorization_mode, v_crt, v_series, v_next_number
  from public.fiscal_configurations
  where store_id = v_store_id;
  if v_nfe_enabled is distinct from false
     or v_authorization_mode is distinct from 'blocked'
     or v_crt is distinct from '3'
     or v_series is distinct from 7
     or v_next_number is distinct from 42 then
    raise exception 'NF-e setup did not persist safely in blocked homologation mode';
  end if;

  v_rejected := false;
  begin
    perform public.save_nfe_connection_configuration('4', 7, 42);
  exception when others then
    if position('CRT NF-e invalido' in sqlerrm) = 0 then
      raise;
    end if;
    v_rejected := true;
  end;
  if not v_rejected then
    raise exception 'Unsupported CRT was unexpectedly accepted';
  end if;

  select user_id into v_manager_id
  from public.store_members
  where store_id = v_store_id and role = 'manager'
  limit 1;
  if v_manager_id is not null then
    perform set_config('request.jwt.claim.sub', v_manager_id::text, true);
    v_rejected := false;
    begin
      perform public.save_nfe_connection_configuration('3', 7, 42);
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

  raise notice 'NF-e setup smoke test passed; emission remains blocked.';
end;
$$;

rollback;
