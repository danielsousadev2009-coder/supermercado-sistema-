-- Integration smoke test for migration 202612180011_import_history_hardening.
-- Run only after applying migrations 010 and 011.
-- Uses an existing manager and rolls all inserted data back at the end.
begin;

do $$
declare
  v_manager_id uuid;
  v_store_id uuid;
  v_operator_id uuid;
  v_duplicate_barcode text := 'AUDIT-DUPLICATE-' || gen_random_uuid()::text;
  v_failed_category text := 'AUDIT-FAILED-' || gen_random_uuid()::text;
  v_result jsonb;
  v_denied boolean := false;
begin
  select m.user_id, m.store_id
  into v_manager_id, v_store_id
  from public.store_members m
  where m.role in ('owner', 'manager')
  order by m.created_at
  limit 1;
  if v_manager_id is null then
    raise exception 'Test requires an existing owner or manager';
  end if;

  perform set_config('request.jwt.claim.sub', v_manager_id::text, true);
  v_result := public.import_products(
    'transaction-smoke-test.csv',
    jsonb_build_array(
      jsonb_build_object(
        'nome', 'Produto de teste transacional',
        'codigo_barras', 'AUDIT-' || gen_random_uuid()::text,
        'categoria', 'Categoria de teste',
        'marca', 'Marca de teste',
        'preco_custo', '2.50',
        'preco_venda', '4.00',
        'estoque_inicial', '2'
      ),
      jsonb_build_object(
        'nome', 'Produto duplicado no lote',
        'codigo_barras', v_duplicate_barcode,
        'preco_venda', '1'
      ),
      jsonb_build_object(
        'nome', 'Produto duplicado no lote',
        'codigo_barras', v_duplicate_barcode,
        'preco_venda', '1'
      ),
      jsonb_build_object(
        'nome', 'Produto com preço acima do limite',
        'codigo_barras', 'AUDIT-OVERFLOW-' || gen_random_uuid()::text,
        'categoria', v_failed_category,
        'marca', v_failed_category,
        'preco_custo', '10000000000.00'
      ),
      jsonb_build_object('nome', '', 'codigo_barras', 'AUDIT-INVALID')
    )
  );

  if (v_result->>'imported_rows')::integer <> 2
     or (v_result->>'skipped_rows')::integer <> 1
     or (v_result->>'error_rows')::integer <> 2 then
    raise exception 'Unexpected import result: %', v_result;
  end if;
  if exists (
    select 1
    from public.categories
    where store_id = v_store_id
      and name = v_failed_category
  ) then
    raise exception 'Failed row left a category behind';
  end if;

  select m.user_id
  into v_operator_id
  from public.store_members m
  where m.store_id = v_store_id
    and m.role = 'operator'
  order by m.created_at
  limit 1;
  if v_operator_id is not null then
    perform set_config('request.jwt.claim.sub', v_operator_id::text, true);
    begin
      perform public.import_products(
        'must-be-denied.csv',
        jsonb_build_array(jsonb_build_object('nome', 'Não importar'))
      );
    exception when others then
      if position('proprietários e gerentes' in sqlerrm) = 0 then
        raise;
      end if;
      v_denied := true;
    end;
    if not v_denied then
      raise exception 'Operator unexpectedly imported products';
    end if;
  end if;

  raise notice 'Import smoke test passed; operator check: %',
    case when v_operator_id is null then 'skipped (no operator account)' else 'passed' end;
end;
$$;

rollback;
