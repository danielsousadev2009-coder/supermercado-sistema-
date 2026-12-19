drop policy if exists "store members view categories" on public.categories;
drop policy if exists "store managers manage categories" on public.categories;
create policy "store members view categories"
  on public.categories for select
  using (exists (
    select 1
    from public.store_members m
    where m.store_id = categories.store_id
      and m.user_id = auth.uid()
  ));
create policy "store managers manage categories"
  on public.categories for all
  using (exists (
    select 1
    from public.store_members m
    where m.store_id = categories.store_id
      and m.user_id = auth.uid()
      and m.role in ('owner', 'manager')
  ))
  with check (exists (
    select 1
    from public.store_members m
    where m.store_id = categories.store_id
      and m.user_id = auth.uid()
      and m.role in ('owner', 'manager')
  ));

drop policy if exists "store members view brands" on public.brands;
drop policy if exists "store managers manage brands" on public.brands;
create policy "store members view brands"
  on public.brands for select
  using (exists (
    select 1
    from public.store_members m
    where m.store_id = brands.store_id
      and m.user_id = auth.uid()
  ));
create policy "store managers manage brands"
  on public.brands for all
  using (exists (
    select 1
    from public.store_members m
    where m.store_id = brands.store_id
      and m.user_id = auth.uid()
      and m.role in ('owner', 'manager')
  ))
  with check (exists (
    select 1
    from public.store_members m
    where m.store_id = brands.store_id
      and m.user_id = auth.uid()
      and m.role in ('owner', 'manager')
  ));

drop policy if exists "store members view products" on public.products;
drop policy if exists "store members manage products" on public.products;
create policy "store members view products"
  on public.products for select
  using (exists (
    select 1
    from public.store_members m
    where m.store_id = products.store_id
      and m.user_id = auth.uid()
  ));
create policy "store members manage products"
  on public.products for all
  using (exists (
    select 1
    from public.store_members m
    where m.store_id = products.store_id
      and m.user_id = auth.uid()
      and m.role in ('owner', 'manager')
  ))
  with check (exists (
    select 1
    from public.store_members m
    where m.store_id = products.store_id
      and m.user_id = auth.uid()
      and m.role in ('owner', 'manager')
  ));

drop policy if exists "store members view fiscal" on public.product_fiscal;
drop policy if exists "store managers manage fiscal" on public.product_fiscal;
create policy "store members view fiscal"
  on public.product_fiscal for select
  using (exists (
    select 1
    from public.products p
    join public.store_members m on m.store_id = p.store_id
    where p.id = product_fiscal.product_id
      and m.user_id = auth.uid()
  ));
create policy "store managers manage fiscal"
  on public.product_fiscal for all
  using (exists (
    select 1
    from public.products p
    join public.store_members m on m.store_id = p.store_id
    where p.id = product_fiscal.product_id
      and m.user_id = auth.uid()
      and m.role in ('owner', 'manager')
  ))
  with check (exists (
    select 1
    from public.products p
    join public.store_members m on m.store_id = p.store_id
    where p.id = product_fiscal.product_id
      and m.user_id = auth.uid()
      and m.role in ('owner', 'manager')
  ));

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'categories_id_store_id_unique'
      and conrelid = 'public.categories'::regclass
  ) then
    alter table public.categories
      add constraint categories_id_store_id_unique unique (id, store_id);
  end if;
  if not exists (
    select 1
    from pg_constraint
    where conname = 'brands_id_store_id_unique'
      and conrelid = 'public.brands'::regclass
  ) then
    alter table public.brands
      add constraint brands_id_store_id_unique unique (id, store_id);
  end if;
  if not exists (
    select 1
    from pg_constraint
    where conname = 'products_category_same_store_fk'
      and conrelid = 'public.products'::regclass
  ) then
    alter table public.products
      add constraint products_category_same_store_fk
      foreign key (category_id, store_id)
      references public.categories (id, store_id)
      not valid;
  end if;
  if not exists (
    select 1
    from pg_constraint
    where conname = 'products_brand_same_store_fk'
      and conrelid = 'public.products'::regclass
  ) then
    alter table public.products
      add constraint products_brand_same_store_fk
      foreign key (brand_id, store_id)
      references public.brands (id, store_id)
      not valid;
  end if;
end;
$$;

revoke insert, update, delete on public.sales from authenticated;
revoke insert, update, delete on public.sale_items from authenticated;
revoke insert, update, delete on public.sale_payments from authenticated;
revoke insert, update, delete on public.stock_movements from authenticated;

revoke insert, update, delete on public.fiscal_documents from authenticated;
revoke insert, update, delete on public.fiscal_configurations from authenticated;
revoke update on public.products from authenticated;
revoke insert on public.products from authenticated;

grant insert (
  store_id, name, description, barcode, brand_id, category_id, unit,
  cost_price, sale_price, minimum_stock, is_weighed, status, image_url
) on public.products to authenticated;
grant update (
  name, description, barcode, brand_id, category_id, unit,
  cost_price, sale_price, minimum_stock, is_weighed, status, image_url
) on public.products to authenticated;

create or replace function public.adjust_product_stock(
  p_product_id uuid,
  p_quantity numeric,
  p_reason text default 'Ajuste manual',
  p_reference text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store_id uuid;
  v_current numeric;
begin
  v_store_id := public.current_store_id();
  if v_store_id is null or not exists (
    select 1
    from public.store_members m
    where m.store_id = v_store_id
      and m.user_id = auth.uid()
      and m.role in ('owner', 'manager')
  ) then
    raise exception 'Ajuste de estoque permitido apenas para proprietários e gerentes';
  end if;
  if p_quantity is null or p_quantity = 0 then
    raise exception 'Quantidade de ajuste inválida';
  end if;

  select stock into v_current
  from public.products
  where id = p_product_id
    and store_id = v_store_id
  for update;
  if not found then
    raise exception 'Produto não encontrado';
  end if;
  if v_current + p_quantity < 0 then
    raise exception 'Estoque insuficiente';
  end if;

  update public.products
  set stock = stock + p_quantity,
      updated_at = now()
  where id = p_product_id
    and store_id = v_store_id;

  insert into public.stock_movements (
    product_id, type, quantity, reason, reference, user_id
  ) values (
    p_product_id,
    case when p_quantity > 0 then 'entry' else 'exit' end,
    abs(p_quantity),
    p_reason,
    p_reference,
    auth.uid()
  );
end;
$$;

drop policy if exists "store owners manage fiscal configuration" on public.fiscal_configurations;
create policy "store owners read fiscal configuration"
  on public.fiscal_configurations for select
  using (exists (
    select 1
    from public.store_members m
    where m.store_id = fiscal_configurations.store_id
      and m.user_id = auth.uid()
      and m.role = 'owner'
  ));

drop policy if exists "owners update fiscal certificates" on storage.objects;
create policy "owners update fiscal certificates"
  on storage.objects for update
  using (
    bucket_id = 'fiscal-certificates'
    and exists (
      select 1
      from public.store_members m
      where m.user_id = auth.uid()
        and m.role = 'owner'
        and (storage.foldername(name))[1] = m.store_id::text
    )
  )
  with check (
    bucket_id = 'fiscal-certificates'
    and exists (
      select 1
      from public.store_members m
      where m.user_id = auth.uid()
        and m.role = 'owner'
        and (storage.foldername(name))[1] = m.store_id::text
    )
  );

create or replace function public.finalize_sale(
  p_items jsonb,
  p_payments jsonb,
  p_discount numeric default 0
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store_id uuid;
  v_sale_id uuid;
  v_item jsonb;
  v_payment jsonb;
  v_product record;
  v_subtotal numeric(12,2) := 0;
  v_total numeric(12,2);
  v_payment_total numeric(12,2) := 0;
  v_quantity numeric(12,3);
  v_payment_amount numeric(12,2);
  v_item_total numeric(12,2);
  v_product_id uuid;
begin
  v_store_id := public.current_store_id();
  if v_store_id is null then
    raise exception 'Estabelecimento não encontrado';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'Itens da venda inválidos';
  end if;
  if jsonb_array_length(p_items) = 0 then
    raise exception 'Carrinho vazio';
  end if;
  if jsonb_typeof(p_payments) is distinct from 'array' then
    raise exception 'Informe o pagamento';
  end if;
  if jsonb_array_length(p_payments) = 0 then
    raise exception 'Informe o pagamento';
  end if;
  if p_discount is null or p_discount < 0 then
    raise exception 'Desconto inválido';
  end if;

  for v_item in select value from jsonb_array_elements(p_items)
  loop
    if jsonb_typeof(v_item) is distinct from 'object'
       or nullif(v_item->>'product_id', '') is null
       or nullif(v_item->>'quantity', '') is null then
      raise exception 'Item da venda inválido';
    end if;
    v_product_id := (v_item->>'product_id')::uuid;
    v_quantity := (v_item->>'quantity')::numeric;
    if v_quantity <= 0 then
      raise exception 'Quantidade inválida';
    end if;
  end loop;

  for v_item in
    select jsonb_build_object(
      'product_id', items.product_id,
      'quantity', sum(items.quantity)
    )
    from (
      select
        (value->>'product_id')::uuid as product_id,
        (value->>'quantity')::numeric as quantity
      from jsonb_array_elements(p_items)
    ) items
    group by items.product_id
    order by items.product_id
  loop
    v_product_id := (v_item->>'product_id')::uuid;
    v_quantity := (v_item->>'quantity')::numeric;

    select id, name, sale_price, stock, status
    into v_product
    from public.products
    where id = v_product_id
      and store_id = v_store_id
    for update;
    if not found then
      raise exception 'Produto não encontrado';
    end if;
    if v_product.status <> 'active' then
      raise exception 'Produto inativo: %', v_product.name;
    end if;
    if v_product.stock < v_quantity then
      raise exception 'Estoque insuficiente: %', v_product.name;
    end if;

    v_item_total := round(v_product.sale_price * v_quantity, 2);
    v_subtotal := v_subtotal + v_item_total;
  end loop;

  if p_discount > v_subtotal then
    raise exception 'Desconto maior que o subtotal';
  end if;
  v_total := round(v_subtotal - p_discount, 2);

  for v_payment in select value from jsonb_array_elements(p_payments)
  loop
    if jsonb_typeof(v_payment) is distinct from 'object'
       or coalesce(v_payment->>'method', '') not in ('cash', 'debit', 'credit', 'pix')
       or nullif(v_payment->>'amount', '') is null then
      raise exception 'Pagamento inválido';
    end if;
    v_payment_amount := (v_payment->>'amount')::numeric;
    if v_payment_amount < 0 then
      raise exception 'Pagamento inválido';
    end if;
    v_payment_total := v_payment_total + v_payment_amount;
  end loop;
  if round(v_payment_total, 2) <> v_total then
    raise exception 'Total recebido diferente do total da venda';
  end if;

  insert into public.sales(store_id, user_id, number, subtotal, discount, total)
  values (
    v_store_id,
    auth.uid(),
    to_char(now(), 'YYYYMMDD') || '-' || substr(gen_random_uuid()::text, 1, 8),
    v_subtotal,
    p_discount,
    v_total
  )
  returning id into v_sale_id;

  for v_item in
    select jsonb_build_object(
      'product_id', items.product_id,
      'quantity', sum(items.quantity)
    )
    from (
      select
        (value->>'product_id')::uuid as product_id,
        (value->>'quantity')::numeric as quantity
      from jsonb_array_elements(p_items)
    ) items
    group by items.product_id
    order by items.product_id
  loop
    v_product_id := (v_item->>'product_id')::uuid;
    v_quantity := (v_item->>'quantity')::numeric;

    select id, name, sale_price
    into v_product
    from public.products
    where id = v_product_id
      and store_id = v_store_id
    for update;
    v_item_total := round(v_product.sale_price * v_quantity, 2);
    insert into public.sale_items(sale_id, product_id, name, quantity, unit_price, total)
    values (v_sale_id, v_product.id, v_product.name, v_quantity, v_product.sale_price, v_item_total);
    update public.products
    set stock = stock - v_quantity, updated_at = now()
    where id = v_product.id;
    insert into public.stock_movements(product_id, type, quantity, reason, reference, user_id)
    values (v_product.id, 'exit', v_quantity, 'Venda', v_sale_id::text, auth.uid());
  end loop;

  for v_payment in select value from jsonb_array_elements(p_payments)
  loop
    insert into public.sale_payments(sale_id, method, amount)
    values (v_sale_id, v_payment->>'method', (v_payment->>'amount')::numeric);
  end loop;

  return v_sale_id;
end;
$$;
