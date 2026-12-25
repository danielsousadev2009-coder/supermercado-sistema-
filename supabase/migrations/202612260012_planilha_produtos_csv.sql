-- Fase 2: planilha de produtos em CSV (exportar/importar).
--
-- Regra do Daniel: "o valor não se mexe" — importar a planilha NUNCA altera
-- o preço de venda de produto que já existe. Produto novo entra com o preço
-- da planilha se preenchido, senão zerado/pendente. O perfil tributário
-- importado entra NÃO confirmado (C10); se a importação mudar dado fiscal de
-- perfil já confirmado, a confirmação cai e o contador revisa de novo.
-- Reimportar o mesmo arquivo não duplica: casa por EAN e depois por código
-- interno (id).

create or replace function public.import_products_spreadsheet(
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
  v_internal_code text;
  v_category_id uuid;
  v_brand_id uuid;
  v_product_id uuid;
  v_existing record;
  v_unit text;
  v_weighed boolean;
  v_created integer := 0;
  v_updated integer := 0;
  v_errors integer := 0;
  v_error_rows jsonb := '[]'::jsonb;
  v_icms jsonb;
  v_pis jsonb;
  v_cofins jsonb;
  v_has_fiscal boolean;
  v_profile record;
  v_fiscal_changed boolean;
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
  if jsonb_typeof(p_rows) is distinct from 'array'
     or jsonb_array_length(p_rows) = 0
     or jsonb_array_length(p_rows) > 10000 then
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
        raise exception 'Descrição obrigatória';
      end if;
      v_barcode := nullif(regexp_replace(coalesce(v_row->>'codigo_barras', ''), '\D', '', 'g'), '');
      if v_barcode is not null and v_barcode !~ '^[0-9]{8}$|^[0-9]{12,14}$' then
        raise exception 'EAN/código de barras inválido: %', v_barcode;
      end if;
      v_internal_code := nullif(btrim(v_row->>'codigo_interno'), '');
      v_weighed := lower(coalesce(v_row->>'produto_pesavel', ''))
        = any (array['1', 'true', 'sim', 's', 'kg']);
      v_unit := case
        when v_weighed then 'KG'
        else upper(coalesce(nullif(btrim(v_row->>'unidade'), ''), 'UN'))
      end;

      -- Casa por EAN e depois por código interno.
      v_existing := null;
      if v_barcode is not null then
        select * into v_existing
        from public.products p
        where p.store_id = v_store_id and p.barcode = v_barcode;
      end if;
      if v_existing.id is null and v_internal_code is not null then
        select * into v_existing
        from public.products p
        where p.store_id = v_store_id and p.id::text = v_internal_code;
      end if;

      v_category_id := null;
      if nullif(btrim(v_row->>'categoria'), '') is not null then
        insert into public.categories(store_id, name)
        values (v_store_id, btrim(v_row->>'categoria'))
        on conflict (store_id, name) do update set name = excluded.name
        returning id into v_category_id;
      end if;
      v_brand_id := null;
      if nullif(btrim(v_row->>'marca'), '') is not null then
        insert into public.brands(store_id, name)
        values (v_store_id, btrim(v_row->>'marca'))
        on conflict (store_id, name) do update set name = excluded.name
        returning id into v_brand_id;
      end if;

      if v_existing.id is not null then
        -- Atualiza cadastro/custo. Preço de venda e estoque NÃO se mexem.
        update public.products
        set name = v_name,
            description = coalesce(nullif(btrim(v_row->>'descricao'), ''), description),
            barcode = coalesce(v_barcode, barcode),
            category_id = coalesce(v_category_id, category_id),
            brand_id = coalesce(v_brand_id, brand_id),
            unit = v_unit,
            is_weighed = v_weighed,
            cost_price = coalesce(nullif(v_row->>'preco_custo', '')::numeric, cost_price),
            minimum_stock = coalesce(nullif(v_row->>'estoque_minimo', '')::numeric, minimum_stock),
            image_url = coalesce(nullif(btrim(v_row->>'imagem_url'), ''), image_url),
            updated_at = now()
        where id = v_existing.id;
        v_product_id := v_existing.id;
        v_updated := v_updated + 1;
      else
        insert into public.products (
          store_id, name, description, barcode, category_id, brand_id,
          unit, cost_price, sale_price, minimum_stock, is_weighed, status, image_url
        )
        values (
          v_store_id, v_name,
          nullif(btrim(v_row->>'descricao'), ''),
          v_barcode, v_category_id, v_brand_id, v_unit,
          coalesce(nullif(v_row->>'preco_custo', '')::numeric, 0),
          coalesce(nullif(v_row->>'preco_venda', '')::numeric, 0),
          coalesce(nullif(v_row->>'estoque_minimo', '')::numeric, 0),
          v_weighed, 'active',
          nullif(btrim(v_row->>'imagem_url'), '')
        )
        on conflict (store_id, barcode) where barcode is not null do nothing
        returning id into v_product_id;
        if v_product_id is null then
          raise exception 'Produto com este EAN já existe';
        end if;
        if coalesce(nullif(v_row->>'estoque', '')::numeric, 0) > 0 then
          perform public.adjust_product_stock(
            v_product_id,
            nullif(v_row->>'estoque', '')::numeric,
            'Estoque inicial da planilha de produtos',
            v_import_id::text
          );
        end if;
        v_created := v_created + 1;
      end if;

      -- Perfil tributário: pré-preenchido, sempre sem confirmação nova.
      v_icms := case
        when nullif(btrim(v_row->>'cst_csosn'), '') is null
         and nullif(v_row->>'aliquota_icms', '') is null then null
        else jsonb_strip_nulls(jsonb_build_object(
          case when length(btrim(v_row->>'cst_csosn')) = 3 then 'csosn' else 'cst' end,
            nullif(btrim(v_row->>'cst_csosn'), ''),
          'aliquota', nullif(v_row->>'aliquota_icms', '')::numeric
        ))
      end;
      v_pis := case
        when nullif(btrim(v_row->>'cst_pis'), '') is null
         and nullif(v_row->>'aliquota_pis', '') is null then null
        else jsonb_strip_nulls(jsonb_build_object(
          'cst', nullif(btrim(v_row->>'cst_pis'), ''),
          'aliquota', nullif(v_row->>'aliquota_pis', '')::numeric
        ))
      end;
      v_cofins := case
        when nullif(btrim(v_row->>'cst_cofins'), '') is null
         and nullif(v_row->>'aliquota_cofins', '') is null then null
        else jsonb_strip_nulls(jsonb_build_object(
          'cst', nullif(btrim(v_row->>'cst_cofins'), ''),
          'aliquota', nullif(v_row->>'aliquota_cofins', '')::numeric
        ))
      end;
      v_has_fiscal := nullif(btrim(v_row->>'ncm'), '') is not null
        or nullif(btrim(v_row->>'cest'), '') is not null
        or nullif(btrim(v_row->>'cfop'), '') is not null
        or v_icms is not null or v_pis is not null or v_cofins is not null;

      if v_has_fiscal then
        select * into v_profile
        from public.product_nfe_sales_profiles
        where product_id = v_product_id;
        v_fiscal_changed := v_profile.product_id is null
          or coalesce(v_profile.ncm, '') is distinct from coalesce(nullif(btrim(v_row->>'ncm'), ''), coalesce(v_profile.ncm, ''))
          or coalesce(v_profile.cest, '') is distinct from coalesce(nullif(btrim(v_row->>'cest'), ''), coalesce(v_profile.cest, ''))
          or coalesce(v_profile.cfop, '') is distinct from coalesce(nullif(btrim(v_row->>'cfop'), ''), coalesce(v_profile.cfop, ''))
          or (v_icms is not null and coalesce(v_profile.icms, '{}'::jsonb) is distinct from v_icms)
          or (v_pis is not null and coalesce(v_profile.pis, '{}'::jsonb) is distinct from v_pis)
          or (v_cofins is not null and coalesce(v_profile.cofins, '{}'::jsonb) is distinct from v_cofins);

        insert into public.product_nfe_sales_profiles (
          product_id, ncm, cest, cest_applicable, cfop, icms, pis, cofins,
          tax_confirmed_by, tax_confirmed_at
        )
        values (
          v_product_id,
          nullif(btrim(v_row->>'ncm'), ''),
          nullif(btrim(v_row->>'cest'), ''),
          nullif(btrim(v_row->>'cest'), '') is not null,
          nullif(btrim(v_row->>'cfop'), ''),
          v_icms, v_pis, v_cofins, null, null
        )
        on conflict (product_id) do update
        set ncm = coalesce(excluded.ncm, product_nfe_sales_profiles.ncm),
            cest = coalesce(excluded.cest, product_nfe_sales_profiles.cest),
            cest_applicable = case
              when excluded.cest is not null then true
              else product_nfe_sales_profiles.cest_applicable end,
            cfop = coalesce(excluded.cfop, product_nfe_sales_profiles.cfop),
            icms = coalesce(excluded.icms, product_nfe_sales_profiles.icms),
            pis = coalesce(excluded.pis, product_nfe_sales_profiles.pis),
            cofins = coalesce(excluded.cofins, product_nfe_sales_profiles.cofins),
            -- Mudou dado fiscal: confirmação cai (contador revisa, C10).
            tax_confirmed_by = case when v_fiscal_changed then null
              else product_nfe_sales_profiles.tax_confirmed_by end,
            tax_confirmed_at = case when v_fiscal_changed then null
              else product_nfe_sales_profiles.tax_confirmed_at end,
            updated_at = now();

        insert into public.product_fiscal(product_id, ncm, cest, cfop, tax_status)
        values (
          v_product_id,
          nullif(btrim(v_row->>'ncm'), ''),
          nullif(btrim(v_row->>'cest'), ''),
          nullif(btrim(v_row->>'cfop'), ''),
          nullif(btrim(v_row->>'cst_csosn'), '')
        )
        on conflict (product_id) do update
        set ncm = coalesce(excluded.ncm, product_fiscal.ncm),
            cest = coalesce(excluded.cest, product_fiscal.cest),
            cfop = coalesce(excluded.cfop, product_fiscal.cfop),
            tax_status = coalesce(excluded.tax_status, product_fiscal.tax_status),
            updated_at = now();
      end if;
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
      imported_rows = v_created + v_updated,
      skipped_rows = 0,
      error_rows = v_errors,
      completed_at = now()
  where id = v_import_id and store_id = v_store_id;

  return jsonb_build_object(
    'created_rows', v_created,
    'updated_rows', v_updated,
    'error_rows', v_errors,
    'errors', v_error_rows
  );
end;
$$;

revoke all on function public.import_products_spreadsheet(text, jsonb) from public, anon;
grant execute on function public.import_products_spreadsheet(text, jsonb) to authenticated;

comment on function public.import_products_spreadsheet(text, jsonb) is
  'Importa a planilha CSV de produtos. Nunca altera preco de venda de produto existente; perfil tributario importado entra nao confirmado (C10).';
