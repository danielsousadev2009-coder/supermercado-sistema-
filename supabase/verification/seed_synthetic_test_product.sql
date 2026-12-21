-- Synthetic-only seed. Run only in an isolated/non-production database.
-- It does not create or claim fiscal classification data.
-- Replace v_store_id by a synthetic store or adapt the script in staging.
begin;

do $$
declare
  v_store_id uuid;
begin
  select id into v_store_id
  from public.stores
  order by created_at
  limit 1;

  if v_store_id is null then
    raise exception 'Synthetic test store not found';
  end if;

  insert into public.products (
    store_id,
    name,
    description,
    barcode,
    unit,
    cost_price,
    sale_price,
    minimum_stock,
    stock,
    is_weighed,
    status
  )
  values (
    v_store_id,
    'PRODUTO TESTE - NAO FISCAL',
    'Produto sintético para testes locais; não usar em emissão real.',
    'TESTE-' || substr(gen_random_uuid()::text, 1, 8),
    'UN',
    1,
    1,
    0,
    100,
    false,
    'active'
  )
  on conflict do nothing;
end;
$$;

rollback;
