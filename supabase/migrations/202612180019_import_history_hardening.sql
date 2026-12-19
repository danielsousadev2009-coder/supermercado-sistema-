drop policy if exists "store members view imports" on public.product_imports;
create policy "store members view imports"
  on public.product_imports for select
  using (exists (
    select 1
    from public.store_members m
    where m.store_id = product_imports.store_id
      and m.user_id = auth.uid()
  ));

revoke insert, update, delete on public.product_imports from authenticated;

create or replace function public.import_products(
  p_filename text,
  p_rows jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store_id uuid;
  v_import_id uuid;
  v_item record;
  v_row jsonb;
  v_row_number integer;
  v_name text;
  v_barcode text;
  v_category_name text;
  v_brand_name text;
  v_category_id uuid;
  v_brand_id uuid;
  v_product_id uuid;
  v_unit text;
  v_weighed boolean;
  v_cost numeric;
  v_sale_price numeric;
  v_minimum_stock numeric;
  v_initial_stock numeric;
  v_imported integer := 0;
  v_skipped integer := 0;
  v_errors integer := 0;
  v_error_rows jsonb := '[]'::jsonb;
begin
  v_store_id := public.current_store_id();
  if v_store_id is null or not exists (
    select 1
    from public.store_members m
    where m.store_id = v_store_id
      and m.user_id = auth.uid()
      and m.role in ('owner', 'manager')
  ) then
    raise exception 'Somente proprietários e gerentes podem importar produtos';
  end if;
  if p_filename is null or btrim(p_filename) = '' then
    raise exception 'Nome do arquivo obrigatório';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'Linhas de importação inválidas';
  end if;
  if jsonb_array_length(p_rows) = 0 or jsonb_array_length(p_rows) > 10000 then
    raise exception 'A importação deve conter entre 1 e 10000 linhas';
  end if;

  insert into public.product_imports(store_id, filename, status, total_rows, user_id)
  values (v_store_id, btrim(p_filename), 'processing', jsonb_array_length(p_rows), auth.uid())
  returning id into v_import_id;

  for v_item in
    select rows.value, rows.ordinality
    from jsonb_array_elements(p_rows) with ordinality as rows(value, ordinality)
  loop
    v_row := v_item.value;
    v_row_number := v_item.ordinality::integer + 1;

    begin
      if jsonb_typeof(v_row) is distinct from 'object' then
        raise exception 'Linha deve ser um objeto';
      end if;

      v_name := nullif(btrim(v_row->>'nome'), '');
      if v_name is null then
        raise exception 'Nome obrigatório';
      end if;
      v_barcode := nullif(btrim(v_row->>'codigo_barras'), '');
      v_category_name := nullif(btrim(v_row->>'categoria'), '');
      v_brand_name := nullif(btrim(v_row->>'marca'), '');
      v_weighed := lower(coalesce(v_row->>'produto_pesavel', ''))
        = any (array['1', 'true', 'sim', 's', 'kg']);
      v_unit := case
        when v_weighed then 'KG'
        else upper(coalesce(nullif(btrim(v_row->>'unidade'), ''), 'UN'))
      end;
      v_cost := coalesce(nullif(btrim(v_row->>'preco_custo'), '')::numeric, 0);
      v_sale_price := coalesce(nullif(btrim(v_row->>'preco_venda'), '')::numeric, 0);
      v_minimum_stock := coalesce(nullif(btrim(v_row->>'estoque_minimo'), '')::numeric, 0);
      v_initial_stock := coalesce(nullif(btrim(v_row->>'estoque_inicial'), '')::numeric, 0);
      if v_cost < 0 or v_sale_price < 0 or v_minimum_stock < 0 or v_initial_stock < 0
         or v_cost::text in ('NaN', 'Infinity', '-Infinity')
         or v_sale_price::text in ('NaN', 'Infinity', '-Infinity')
         or v_minimum_stock::text in ('NaN', 'Infinity', '-Infinity')
         or v_initial_stock::text in ('NaN', 'Infinity', '-Infinity') then
        raise exception 'Preço e estoque devem ser valores finitos e não negativos';
      end if;
      if v_barcode is not null and exists (
        select 1
        from public.products p
        where p.store_id = v_store_id
          and p.barcode = v_barcode
      ) then
        v_skipped := v_skipped + 1;
        continue;
      end if;

      v_category_id := null;
      if v_category_name is not null then
        insert into public.categories(store_id, name)
        values (v_store_id, v_category_name)
        on conflict (store_id, name) do update set name = excluded.name
        returning id into v_category_id;
      end if;
      v_brand_id := null;
      if v_brand_name is not null then
        insert into public.brands(store_id, name)
        values (v_store_id, v_brand_name)
        on conflict (store_id, name) do update set name = excluded.name
        returning id into v_brand_id;
      end if;

      insert into public.products (
        store_id, name, description, barcode, category_id, brand_id,
        unit, cost_price, sale_price, minimum_stock, is_weighed, status
      )
      values (
        v_store_id,
        v_name,
        nullif(btrim(v_row->>'descricao'), ''),
        v_barcode,
        v_category_id,
        v_brand_id,
        v_unit,
        v_cost,
        v_sale_price,
        v_minimum_stock,
        v_weighed,
        'active'
      )
      on conflict (store_id, barcode) where barcode is not null do nothing
      returning id into v_product_id;

      if v_product_id is null then
        v_skipped := v_skipped + 1;
        continue;
      end if;

      insert into public.product_fiscal(product_id, ncm, cest, cfop, tax_status)
      values (
        v_product_id,
        nullif(btrim(v_row->>'ncm'), ''),
        nullif(btrim(v_row->>'cest'), ''),
        nullif(btrim(v_row->>'cfop'), ''),
        nullif(btrim(v_row->>'cst_csosn'), '')
      )
      on conflict (product_id) do update
      set ncm = excluded.ncm,
          cest = excluded.cest,
          cfop = excluded.cfop,
          tax_status = excluded.tax_status,
          updated_at = now();

      if v_initial_stock > 0 then
        perform public.adjust_product_stock(
          v_product_id,
          v_initial_stock,
          'Estoque inicial da importação',
          v_import_id::text
        );
      end if;
      v_imported := v_imported + 1;
    exception when others then
      v_errors := v_errors + 1;
      v_error_rows := v_error_rows || jsonb_build_array(jsonb_build_object(
        'row', v_row_number,
        'reason', sqlerrm,
        'code', sqlstate
      ));
    end;
  end loop;

  update public.product_imports
  set status = case when v_errors > 0 then 'completed_with_errors' else 'completed' end,
      imported_rows = v_imported,
      skipped_rows = v_skipped,
      error_rows = v_errors,
      completed_at = now()
  where id = v_import_id
    and store_id = v_store_id;

  return jsonb_build_object(
    'import_id', v_import_id,
    'total_rows', jsonb_array_length(p_rows),
    'imported_rows', v_imported,
    'skipped_rows', v_skipped,
    'error_rows', v_errors,
    'errors', v_error_rows
  );
end;
$$;

revoke all on function public.import_products(text, jsonb) from public;
grant execute on function public.import_products(text, jsonb) to authenticated;
