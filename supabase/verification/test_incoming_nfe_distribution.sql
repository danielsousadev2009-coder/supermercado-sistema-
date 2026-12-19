-- Transactional smoke test for migration 202612180016_incoming_nfe_distribution.
-- Run after migrations 007 and 016. All changes are rolled back.
begin;

do $$
declare
  v_owner_id uuid;
  v_manager_id uuid;
  v_store_id uuid;
  v_inserted integer;
  v_saved_nsu text;
  v_saved_max_nsu text;
  v_saved_count integer;
  v_rejected boolean;
  v_page jsonb := jsonb_build_array(jsonb_build_object(
    'nsu', '1',
    'schema', 'resNFe',
    'xmlComprimido', 'eA==',
    'chaveNfe', '12345678901234567890123456789012345678901234',
    'mod', '55',
    'emitenteCnpj', '12345678000199',
    'emitenteNome', 'Fornecedor Teste',
    'valorTotal', 4.00,
    'dataEmissao', '2026-01-01T10:00:00-03:00',
    'situacao', '1'
  ));
begin
  if not has_function_privilege(
    'authenticated',
    'public.store_incoming_nfe_distribution(text,text,text,boolean,jsonb)',
    'EXECUTE'
  ) then
    raise exception 'Authenticated role cannot execute the DFe persistence RPC';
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

  v_inserted := public.store_incoming_nfe_distribution(
    'homologacao',
    '000000000000001',
    '000000000000001',
    false,
    v_page
  );
  if v_inserted is distinct from 1 then
    raise exception 'Expected one new incoming document, got %', v_inserted;
  end if;

  v_inserted := public.store_incoming_nfe_distribution(
    'homologacao',
    '000000000000001',
    '000000000000001',
    false,
    v_page
  );
  if v_inserted is distinct from 0 then
    raise exception 'Duplicate NSU was inserted again';
  end if;

  select last_nsu, max_nsu
  into v_saved_nsu, v_saved_max_nsu
  from public.fiscal_dfe_sync_state
  where store_id = v_store_id and environment = 'homologacao';
  if v_saved_nsu is distinct from '000000000000001'
     or v_saved_max_nsu is distinct from '000000000000001' then
    raise exception 'DFe sync cursor was not persisted';
  end if;

  select count(*) into v_saved_count
  from public.incoming_fiscal_documents
  where store_id = v_store_id
    and environment = 'homologacao'
    and nsu = '000000000000001';
  if v_saved_count is distinct from 1 then
    raise exception 'Incoming document was not stored exactly once';
  end if;

  v_rejected := false;
  begin
    perform public.store_incoming_nfe_distribution(
      'producao',
      '000000000000002',
      '000000000000002',
      false,
      '[]'::jsonb
    );
  exception when others then
    if position('restrita a homologacao' in sqlerrm) = 0 then
      raise;
    end if;
    v_rejected := true;
  end;
  if not v_rejected then
    raise exception 'Production DFe sync was unexpectedly accepted';
  end if;

  select user_id into v_manager_id
  from public.store_members
  where store_id = v_store_id and role = 'manager'
  limit 1;
  if v_manager_id is not null then
    perform set_config('request.jwt.claim.sub', v_manager_id::text, true);
    v_rejected := false;
    begin
      perform public.store_incoming_nfe_distribution(
        'homologacao',
        '000000000000002',
        '000000000000002',
        false,
        '[]'::jsonb
      );
    exception when others then
      if position('Apenas o proprietario' in sqlerrm) = 0 then
        raise;
      end if;
      v_rejected := true;
    end;
    if not v_rejected then
      raise exception 'Manager was unexpectedly allowed to sync DFe documents';
    end if;
  end if;

  raise notice 'Incoming DFe persistence smoke test passed.';
end;
$$;

rollback;
