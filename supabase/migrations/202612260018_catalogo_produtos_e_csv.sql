-- Catalogo de produtos comuns por codigo de barras (pedido do Daniel,
-- 25/12/2026) + correcoes da importacao CSV conferida ponta a ponta.
--
-- Catalogo: produtos comuns de mercearia do Maranhao/Brasil com EAN real
-- fundamentado em fonte publica (Open Food Facts, varejistas, Systax) e
-- digito verificador conferido. River 2L/1L e outros sem fonte limpa
-- ficaram de fora: bipar na loja e cadastrar pelo codigo real, que entra
-- no catalogo da propria loja e passa a preencher nas proximas vezes.
-- Fiscal do catalogo e SUGESTAO (NCM/CFOP/origem/CSOSN/PIS/COFINS/CEST):
-- entra nao confirmado e quem valida e o contador. Preco nunca vem do
-- catalogo.
--
-- CSV: origem da mercadoria importada de verdade, CEST sem afirmar
-- "nao aplicavel" sem contador, unidade/pesavel em branco nao resetam o
-- produto existente, erro aponta a linha real da planilha, valores
-- negativos recusados com mensagem clara e reimportar sem EAN casa por
-- nome+marca em vez de duplicar.

create table if not exists public.product_catalog (
  ean text primary key check (ean ~ '^[0-9]{8}$|^[0-9]{12,14}$'),
  name text not null,
  brand text,
  category text,
  unit text not null default 'UN',
  ncm text check (ncm is null or ncm ~ '^[0-9]{8}$'),
  cest text check (cest is null or cest ~ '^[0-9]{7}$'),
  cest_applicable boolean,
  cfop text not null default '5102' check (cfop ~ '^[0-9]{4}$'),
  origin text not null default '0' check (origin ~ '^[0-8]$'),
  icms_code text,
  pis_cst text,
  cofins_cst text,
  source text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.product_catalog is
  'Catalogo comum de produtos por EAN para preencher o cadastro. Fiscal e sugestao nao confirmada; preco nunca vem daqui.';

create table if not exists public.store_product_catalog (
  store_id uuid not null references public.stores(id) on delete cascade,
  ean text not null check (ean ~ '^[0-9]{8}$|^[0-9]{12,14}$'),
  name text not null,
  brand text,
  category text,
  unit text not null default 'UN',
  ncm text check (ncm is null or ncm ~ '^[0-9]{8}$'),
  cest text check (cest is null or cest ~ '^[0-9]{7}$'),
  cest_applicable boolean,
  cfop text check (cfop is null or cfop ~ '^[0-9]{4}$'),
  origin text check (origin is null or origin ~ '^[0-8]$'),
  icms_code text,
  pis_cst text,
  cofins_cst text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (store_id, ean)
);

comment on table public.store_product_catalog is
  'Catalogo aprendido dos produtos cadastrados na propria loja, por EAN.';

alter table public.product_catalog enable row level security;
alter table public.store_product_catalog enable row level security;

drop policy if exists "authenticated read product catalog" on public.product_catalog;
create policy "authenticated read product catalog"
  on public.product_catalog for select
  to authenticated
  using (true);

drop policy if exists "store members read store catalog" on public.store_product_catalog;
create policy "store members read store catalog"
  on public.store_product_catalog for select
  to authenticated
  using (exists (
    select 1 from public.store_members m
    where m.store_id = store_product_catalog.store_id
      and m.user_id = auth.uid()
  ));

drop policy if exists "store managers write store catalog" on public.store_product_catalog;
create policy "store managers write store catalog"
  on public.store_product_catalog for all
  to authenticated
  using (exists (
    select 1 from public.store_members m
    where m.store_id = store_product_catalog.store_id
      and m.user_id = auth.uid()
      and m.role in ('owner', 'manager')
  ))
  with check (exists (
    select 1 from public.store_members m
    where m.store_id = store_product_catalog.store_id
      and m.user_id = auth.uid()
      and m.role in ('owner', 'manager')
  ));

revoke all on table public.product_catalog from public, anon;
grant select on table public.product_catalog to authenticated;
revoke all on table public.store_product_catalog from public, anon;
grant select, insert, update, delete on table public.store_product_catalog to authenticated;

-- Seed: EAN fundamentado em fonte publica, digito verificador conferido.
-- Refrigerante: CSOSN 500 (ST) e PIS/COFINS 04 (monofasico) como sugestao;
-- CEST aplicavel mas codigo a confirmar com o contador (nao inventar).
insert into public.product_catalog
  (ean, name, brand, category, unit, ncm, cest, cest_applicable, cfop, origin, icms_code, pis_cst, cofins_cst, source)
values
  ('7894900011517', 'Refrigerante Coca-Cola Original PET 2L', 'Coca-Cola', 'Bebidas', 'UN', '22021000', null, true, '5102', '0', '500', '04', '04', 'openfoodfacts'),
  ('7894900011715', 'Refrigerante Coca-Cola Original PET 1L', 'Coca-Cola', 'Bebidas', 'UN', '22021000', null, true, '5102', '0', '500', '04', '04', 'varejo/sefaz'),
  ('7894900010015', 'Refrigerante Coca-Cola Lata 350ml', 'Coca-Cola', 'Bebidas', 'UN', '22021000', null, true, '5102', '0', '500', '04', '04', 'varejo'),
  ('7894900031515', 'Refrigerante Fanta Laranja PET 2L', 'Fanta', 'Bebidas', 'UN', '22021000', null, true, '5102', '0', '500', '04', '04', 'varejo'),
  ('7891991001342', 'Refrigerante Guaraná Antarctica PET 2L', 'Antarctica', 'Bebidas', 'UN', '22021000', null, true, '5102', '0', '500', '04', '04', 'varejo'),
  ('7894900941517', 'Refrigerante Guaraná Jesus PET 2L', 'Guaraná Jesus', 'Bebidas', 'UN', '22021000', null, true, '5102', '0', '500', '04', '04', 'systax'),
  ('7894900027419', 'Refrigerante Guaraná Jesus PET 2L', 'Guaraná Jesus', 'Bebidas', 'UN', '22021000', null, true, '5102', '0', '500', '04', '04', 'si5'),
  ('7898004130099', 'Refrigerante Mini River Guaraná 250ml', 'River', 'Bebidas', 'UN', '22021000', null, true, '5102', '0', '500', '04', '04', 'si5'),
  ('7896022200756', 'Macarrão de Sêmola Espaguete Nº 8 Galo 500g', 'Galo', 'Mercearia', 'UN', '19021900', null, null, '5102', '0', '102', '07', '07', 'openfoodfacts'),
  ('7896022200534', 'Macarrão de Sêmola Parafuso Galo 500g', 'Galo', 'Mercearia', 'UN', '19021900', null, null, '5102', '0', '102', '07', '07', 'openfoodfacts'),
  ('7896022200695', 'Macarrão de Sêmola Ninho 3 Galo 500g', 'Galo', 'Mercearia', 'UN', '19021900', null, null, '5102', '0', '102', '07', '07', 'si5'),
  ('7893500018513', 'Arroz Branco Tipo 1 Tio João 5kg', 'Tio João', 'Mercearia', 'UN', '10063021', null, null, '5102', '0', '102', '07', '07', 'varejo'),
  ('7896006711117', 'Arroz Branco Tipo 1 Camil 1kg', 'Camil', 'Mercearia', 'UN', '10063021', null, null, '5102', '0', '102', '07', '07', 'varejo'),
  ('7896006716150', 'Arroz Parboilizado Tipo 1 Camil 5kg', 'Camil', 'Mercearia', 'UN', '10063011', null, null, '5102', '0', '102', '07', '07', 'varejo'),
  ('7896006716112', 'Feijão Carioca Tipo 1 Camil 1kg', 'Camil', 'Mercearia', 'UN', '07133399', null, null, '5102', '0', '102', '07', '07', 'varejo'),
  ('7896006751113', 'Feijão Preto Camil 1kg', 'Camil', 'Mercearia', 'UN', '07133319', null, null, '5102', '0', '102', '07', '07', 'varejo'),
  ('7891910001972', 'Açúcar Refinado União 1kg', 'União', 'Mercearia', 'UN', '17019900', null, null, '5102', '0', '102', '07', '07', 'openfoodfacts'),
  ('7896089012019', 'Café Torrado e Moído Tradicional Pilão 500g', 'Pilão', 'Mercearia', 'UN', '09012100', null, null, '5102', '0', '102', '06', '06', 'varejo'),
  ('7896005800010', 'Café Torrado e Moído Tradicional 3 Corações 500g', '3 Corações', 'Mercearia', 'UN', '09012100', null, null, '5102', '0', '102', '06', '06', 'openfoodfacts'),
  ('7891107101621', 'Óleo de Soja Soya 900ml', 'Soya', 'Mercearia', 'UN', '15121911', null, null, '5102', '0', '102', '07', '07', 'normasbrasil'),
  ('7896036090244', 'Óleo de Soja Liza 900ml', 'Liza', 'Mercearia', 'UN', '15121911', null, null, '5102', '0', '102', '07', '07', 'normasbrasil'),
  ('7896005202074', 'Farinha de Trigo Dona Benta 1kg', 'Dona Benta', 'Mercearia', 'UN', '11010010', null, null, '5102', '0', '102', '07', '07', 'varejo'),
  ('7891095300389', 'Farinha de Mandioca Torrada Yoki 500g', 'Yoki', 'Mercearia', 'UN', '11062000', null, null, '5102', '0', '102', '07', '07', 'varejo'),
  ('7898366930023', 'Farinha de Milho Flocada (Flocão) Vitamilho 500g', 'Vitamilho', 'Mercearia', 'UN', '11041900', null, null, '5102', '0', '102', '07', '07', 'openfoodfacts'),
  ('7898080640611', 'Leite UHT Integral Italac 1L', 'Italac', 'Laticínios', 'UN', '04012010', null, null, '5102', '0', '102', '06', '06', 'varejo'),
  ('7898215157205', 'Leite UHT Integral Piracanjuba 1L', 'Piracanjuba', 'Laticínios', 'UN', '04012010', null, null, '5102', '0', '102', '06', '06', 'openfoodfacts'),
  ('7891000241356', 'Biscoito Recheado Chocolate Passatempo 130g', 'Passatempo', 'Biscoitos', 'UN', '19053100', null, null, '5102', '0', '102', '07', '07', 'varejo'),
  ('7622210592750', 'Biscoito Recheado Chocolate Trakinas 126g', 'Trakinas', 'Biscoitos', 'UN', '19053100', null, null, '5102', '0', '102', '07', '07', 'varejo'),
  ('7896003703238', 'Biscoito Cream Cracker Manteiga Marilan 400g', 'Marilan', 'Biscoitos', 'UN', '19059020', null, null, '5102', '0', '102', '07', '07', 'openfoodfacts'),
  ('7896035210001', 'Sal Refinado Cisne 1kg', 'Cisne', 'Mercearia', 'UN', '25010020', null, null, '5102', '0', '102', '07', '07', 'openfoodfacts'),
  ('7891167021020', 'Sardinha com Molho de Tomate Gomes da Costa Lata 125g', 'Gomes da Costa', 'Enlatados', 'UN', '16041310', null, null, '5102', '0', '102', '07', '07', 'varejo'),
  ('7896036000717', 'Extrato de Tomate Elefante Tradicional Pote 300g', 'Elefante', 'Enlatados', 'UN', '20029000', null, null, '5102', '0', '102', '07', '07', 'catalogo fabricante'),
  ('7893000394209', 'Margarina Cremosa com Sal Qualy 500g', 'Qualy', 'Laticínios', 'UN', '15171000', null, null, '5102', '0', '102', '07', '07', 'varejo'),
  ('7891000379691', 'Achocolatado em Pó Nescau 2.0 370g', 'Nescau', 'Mercearia', 'UN', '18069000', null, null, '5102', '0', '102', '07', '07', 'varejo')
on conflict (ean) do update
set name = excluded.name,
    brand = excluded.brand,
    category = excluded.category,
    unit = excluded.unit,
    ncm = excluded.ncm,
    cest = excluded.cest,
    cest_applicable = excluded.cest_applicable,
    cfop = excluded.cfop,
    origin = excluded.origin,
    icms_code = excluded.icms_code,
    pis_cst = excluded.pis_cst,
    cofins_cst = excluded.cofins_cst,
    source = excluded.source,
    updated_at = now();

-- Busca da lupinha: primeiro o catalogo aprendido da loja, depois o comum.
-- Avisa se ja existe produto cadastrado com o EAN. Nunca devolve preco.
create or replace function public.lookup_product_catalog(p_ean text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store_id uuid;
  v_ean text;
  v_row record;
  v_source text;
  v_registered text;
begin
  v_store_id := public.current_store_id();
  if v_store_id is null or not exists (
    select 1 from public.store_members m
    where m.store_id = v_store_id and m.user_id = auth.uid()
  ) then
    raise exception 'Entre com a conta da loja para buscar no catálogo';
  end if;
  v_ean := regexp_replace(coalesce(p_ean, ''), '\D', '', 'g');
  if v_ean !~ '^[0-9]{8}$|^[0-9]{12,14}$' then
    raise exception 'Código de barras inválido';
  end if;

  select name into v_registered
  from public.products
  where store_id = v_store_id and barcode = v_ean
  limit 1;

  select * into v_row
  from public.store_product_catalog
  where store_id = v_store_id and ean = v_ean;
  v_source := 'loja';
  if v_row.ean is null then
    select * into v_row
    from public.product_catalog
    where ean = v_ean;
    v_source := 'catalogo';
  end if;
  if v_row.ean is null then
    return null;
  end if;

  return jsonb_build_object(
    'ean', v_row.ean,
    'name', v_row.name,
    'brand', v_row.brand,
    'category', v_row.category,
    'unit', v_row.unit,
    'ncm', v_row.ncm,
    'cest', v_row.cest,
    'cest_applicable', v_row.cest_applicable,
    'cfop', v_row.cfop,
    'origin', v_row.origin,
    'icms_code', v_row.icms_code,
    'pis_cst', v_row.pis_cst,
    'cofins_cst', v_row.cofins_cst,
    'source', v_source,
    'already_registered_name', v_registered
  );
end;
$$;

revoke all on function public.lookup_product_catalog(text) from public, anon;
grant execute on function public.lookup_product_catalog(text) to authenticated;

-- O catalogo da loja cresce: produto cadastrado com EAN alimenta a busca
-- das proximas vezes (nome/marca/categoria/unidade/fiscal, sem preco).
create or replace function public.remember_product_in_catalog(p_product_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store_id uuid;
  v_product record;
  v_profile record;
begin
  v_store_id := public.current_store_id();
  if v_store_id is null or not exists (
    select 1 from public.store_members m
    where m.store_id = v_store_id
      and m.user_id = auth.uid()
      and m.role in ('owner', 'manager')
  ) then
    raise exception 'Somente proprietários e gerentes podem alimentar o catálogo da loja';
  end if;

  select p.*, c.name as category_name, b.name as brand_name
  into v_product
  from public.products p
  left join public.categories c on c.id = p.category_id
  left join public.brands b on b.id = p.brand_id
  where p.id = p_product_id and p.store_id = v_store_id;
  if v_product.id is null
     or coalesce(v_product.barcode, '') !~ '^[0-9]{8}$|^[0-9]{12,14}$' then
    return false;
  end if;

  select * into v_profile
  from public.product_nfe_sales_profiles
  where product_id = v_product.id;

  insert into public.store_product_catalog (
    store_id, ean, name, brand, category, unit,
    ncm, cest, cest_applicable, cfop, origin, icms_code, pis_cst, cofins_cst
  )
  values (
    v_store_id, v_product.barcode, v_product.name,
    v_product.brand_name, v_product.category_name,
    coalesce(nullif(v_product.unit, ''), 'UN'),
    v_profile.ncm, v_profile.cest, v_profile.cest_applicable,
    v_profile.cfop, v_profile.origin,
    coalesce(v_profile.icms->>'csosn', v_profile.icms->>'cst'),
    v_profile.pis->>'cst', v_profile.cofins->>'cst'
  )
  on conflict (store_id, ean) do update
  set name = excluded.name,
      brand = coalesce(excluded.brand, store_product_catalog.brand),
      category = coalesce(excluded.category, store_product_catalog.category),
      unit = excluded.unit,
      ncm = coalesce(excluded.ncm, store_product_catalog.ncm),
      cest = coalesce(excluded.cest, store_product_catalog.cest),
      cest_applicable = coalesce(excluded.cest_applicable, store_product_catalog.cest_applicable),
      cfop = coalesce(excluded.cfop, store_product_catalog.cfop),
      origin = coalesce(excluded.origin, store_product_catalog.origin),
      icms_code = coalesce(excluded.icms_code, store_product_catalog.icms_code),
      pis_cst = coalesce(excluded.pis_cst, store_product_catalog.pis_cst),
      cofins_cst = coalesce(excluded.cofins_cst, store_product_catalog.cofins_cst),
      updated_at = now();
  return true;
end;
$$;

revoke all on function public.remember_product_in_catalog(uuid) from public, anon;
grant execute on function public.remember_product_in_catalog(uuid) to authenticated;


-- Importacao CSV corrigida (substitui a da migration 202612260012).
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
  v_existing_id uuid;
  v_unit text;
  v_weighed boolean;
  v_origin text;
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
    v_row_number := coalesce(nullif(v_row->>'linha', '')::integer,
      v_item.ordinality::integer + 1);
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
      v_origin := nullif(btrim(coalesce(v_row->>'origem_mercadoria', '')), '');
      if v_origin is not null and v_origin !~ '^[0-8]$' then
        raise exception 'Origem da mercadoria deve ser um código de 0 a 8: %', v_origin;
      end if;
      if coalesce(nullif(v_row->>'preco_custo', '')::numeric, 0) < 0
         or coalesce(nullif(v_row->>'preco_venda', '')::numeric, 0) < 0
         or coalesce(nullif(v_row->>'estoque', '')::numeric, 0) < 0
         or coalesce(nullif(v_row->>'estoque_minimo', '')::numeric, 0) < 0 then
        raise exception 'Preço e estoque não podem ser negativos';
      end if;
      if coalesce(nullif(v_row->>'aliquota_icms', '')::numeric, 0) not between 0 and 100
         or coalesce(nullif(v_row->>'aliquota_pis', '')::numeric, 0) not between 0 and 100
         or coalesce(nullif(v_row->>'aliquota_cofins', '')::numeric, 0) not between 0 and 100 then
        raise exception 'Alíquota deve ficar entre 0 e 100';
      end if;
      v_weighed := case
        when nullif(btrim(coalesce(v_row->>'produto_pesavel', '')), '') is null
          then null
        else lower(btrim(v_row->>'produto_pesavel'))
          = any (array['1', 'true', 'sim', 's', 'kg'])
      end;
      v_unit := case
        when v_weighed then 'KG'
        else upper(nullif(btrim(coalesce(v_row->>'unidade', '')), ''))
      end;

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

      -- Casa por EAN, depois código interno e, sem os dois, por
      -- nome+marca únicos (reimportar não duplica produto sem código).
      v_existing_id := null;
      if v_barcode is not null then
        select p.id into v_existing_id
        from public.products p
        where p.store_id = v_store_id and p.barcode = v_barcode;
      end if;
      if v_existing_id is null and v_internal_code is not null then
        select p.id into v_existing_id
        from public.products p
        where p.store_id = v_store_id and p.id::text = v_internal_code;
      end if;
      if v_existing_id is null and v_barcode is null and v_internal_code is null then
        select p.id into v_existing_id
        from public.products p
        where p.store_id = v_store_id
          and lower(btrim(p.name)) = lower(v_name)
          and p.brand_id is not distinct from v_brand_id
        limit 2;
        if (select count(*) from public.products p
            where p.store_id = v_store_id
              and lower(btrim(p.name)) = lower(v_name)
              and p.brand_id is not distinct from v_brand_id) <> 1 then
          v_existing_id := null;
        end if;
      end if;
      if v_existing_id is not null and v_barcode is not null
         and exists (
           select 1 from public.products p
           where p.store_id = v_store_id and p.barcode = v_barcode
             and p.id <> v_existing_id
         ) then
        raise exception 'Já existe outro produto com este EAN na loja';
      end if;

      if v_existing_id is not null then
        -- Atualiza cadastro/custo. Preço de venda e estoque NÃO se mexem.
        update public.products
        set name = v_name,
            description = coalesce(nullif(btrim(v_row->>'descricao'), ''), description),
            barcode = coalesce(v_barcode, barcode),
            category_id = coalesce(v_category_id, category_id),
            brand_id = coalesce(v_brand_id, brand_id),
            unit = coalesce(v_unit, unit),
            is_weighed = coalesce(v_weighed, is_weighed),
            cost_price = coalesce(nullif(v_row->>'preco_custo', '')::numeric, cost_price),
            minimum_stock = coalesce(nullif(v_row->>'estoque_minimo', '')::numeric, minimum_stock),
            image_url = coalesce(nullif(btrim(v_row->>'imagem_url'), ''), image_url),
            updated_at = now()
        where id = v_existing_id;
        v_product_id := v_existing_id;
        v_updated := v_updated + 1;
      else
        insert into public.products (
          store_id, name, description, barcode, category_id, brand_id,
          unit, cost_price, sale_price, minimum_stock, is_weighed, status, image_url
        )
        values (
          v_store_id, v_name,
          nullif(btrim(v_row->>'descricao'), ''),
          v_barcode, v_category_id, v_brand_id, coalesce(v_unit, 'UN'),
          coalesce(nullif(v_row->>'preco_custo', '')::numeric, 0),
          coalesce(nullif(v_row->>'preco_venda', '')::numeric, 0),
          coalesce(nullif(v_row->>'estoque_minimo', '')::numeric, 0),
          coalesce(v_weighed, false), 'active',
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
        or v_origin is not null
        or v_icms is not null or v_pis is not null or v_cofins is not null;

      if v_has_fiscal then
        select * into v_profile
        from public.product_nfe_sales_profiles
        where product_id = v_product_id;
        v_fiscal_changed := v_profile.product_id is null
          or coalesce(v_profile.ncm, '') is distinct from coalesce(nullif(btrim(v_row->>'ncm'), ''), coalesce(v_profile.ncm, ''))
          or coalesce(v_profile.cest, '') is distinct from coalesce(nullif(btrim(v_row->>'cest'), ''), coalesce(v_profile.cest, ''))
          or coalesce(v_profile.cfop, '') is distinct from coalesce(nullif(btrim(v_row->>'cfop'), ''), coalesce(v_profile.cfop, ''))
          or coalesce(v_profile.origin, '') is distinct from coalesce(v_origin, coalesce(v_profile.origin, ''))
          or (v_icms is not null and coalesce(v_profile.icms, '{}'::jsonb) is distinct from v_icms)
          or (v_pis is not null and coalesce(v_profile.pis, '{}'::jsonb) is distinct from v_pis)
          or (v_cofins is not null and coalesce(v_profile.cofins, '{}'::jsonb) is distinct from v_cofins);

        insert into public.product_nfe_sales_profiles (
          product_id, ncm, cest, cest_applicable, cfop, origin, icms, pis, cofins,
          tax_confirmed_by, tax_confirmed_at
        )
        values (
          v_product_id,
          nullif(btrim(v_row->>'ncm'), ''),
          nullif(btrim(v_row->>'cest'), ''),
          case when nullif(btrim(v_row->>'cest'), '') is not null
            then true else null end,
          nullif(btrim(v_row->>'cfop'), ''),
          v_origin,
          v_icms, v_pis, v_cofins, null, null
        )
        on conflict (product_id) do update
        set ncm = coalesce(excluded.ncm, product_nfe_sales_profiles.ncm),
            cest = coalesce(excluded.cest, product_nfe_sales_profiles.cest),
            cest_applicable = case
              when excluded.cest is not null then true
              else product_nfe_sales_profiles.cest_applicable end,
            cfop = coalesce(excluded.cfop, product_nfe_sales_profiles.cfop),
            origin = coalesce(excluded.origin, product_nfe_sales_profiles.origin),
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
      if v_barcode is not null then
        begin
          perform public.remember_product_in_catalog(v_product_id);
        exception when others then
          null; -- catalogo e conveniencia: nunca derruba a importacao
        end;
      end if;
    exception when others then
      v_errors := v_errors + 1;
      v_error_rows := v_error_rows || jsonb_build_array(jsonb_build_object(
        'row', v_row_number,
        'reason', case
          when sqlstate = '23505' then 'Já existe produto com este EAN na loja'
          when sqlstate in ('23514', '22P02', '22003')
            then 'Valor fora do formato ou do limite permitido nesta linha'
          else sqlerrm
        end,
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
