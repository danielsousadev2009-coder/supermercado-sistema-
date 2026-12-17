create table if not exists public.sales (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  user_id uuid not null references auth.users(id),
  number text not null,
  subtotal numeric(12,2) not null check (subtotal >= 0),
  discount numeric(12,2) not null default 0 check (discount >= 0),
  total numeric(12,2) not null check (total >= 0),
  status text not null default 'completed' check (status in ('completed', 'cancelled')),
  created_at timestamptz not null default now()
);

create table if not exists public.sale_items (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references public.sales(id) on delete cascade,
  product_id uuid not null references public.products(id),
  name text not null,
  quantity numeric(12,3) not null check (quantity > 0),
  unit_price numeric(12,2) not null check (unit_price >= 0),
  total numeric(12,2) not null check (total >= 0)
);

create table if not exists public.sale_payments (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references public.sales(id) on delete cascade,
  method text not null check (method in ('cash', 'debit', 'credit', 'pix')),
  amount numeric(12,2) not null check (amount >= 0)
);

create index if not exists sales_store_created_idx on public.sales(store_id, created_at desc);
create index if not exists sale_items_sale_idx on public.sale_items(sale_id);

alter table public.sales enable row level security;
alter table public.sale_items enable row level security;
alter table public.sale_payments enable row level security;

create policy "store members view sales" on public.sales for select
  using (store_id = public.current_store_id());
create policy "store members create sales" on public.sales for insert
  with check (store_id = public.current_store_id() and user_id = auth.uid());

create policy "store members view sale items" on public.sale_items for select
  using (exists (
    select 1 from public.sales s
    where s.id = sale_items.sale_id
      and s.store_id = public.current_store_id()
  ));

create policy "store members view payments" on public.sale_payments for select
  using (exists (
    select 1 from public.sales s
    where s.id = sale_payments.sale_id
      and s.store_id = public.current_store_id()
  ));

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
  v_item_total numeric(12,2);
begin
  v_store_id := public.current_store_id();
  if v_store_id is null then
    raise exception 'Estabelecimento não encontrado';
  end if;
  if coalesce(jsonb_array_length(p_items), 0) = 0 then
    raise exception 'Carrinho vazio';
  end if;
  if coalesce(jsonb_array_length(p_payments), 0) = 0 then
    raise exception 'Informe o pagamento';
  end if;
  if p_discount < 0 then
    raise exception 'Desconto inválido';
  end if;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    v_quantity := (v_item->>'quantity')::numeric;
    select id, name, sale_price, stock, status
    into v_product
    from public.products
    where id = (v_item->>'product_id')::uuid
      and store_id = v_store_id
    for update;
    if v_product.id is null then
      raise exception 'Produto não encontrado';
    end if;
    if v_product.status <> 'active' then
      raise exception 'Produto inativo: %', v_product.name;
    end if;
    if v_quantity <= 0 then
      raise exception 'Quantidade inválida';
    end if;
    if v_product.stock < v_quantity then
      raise exception 'Estoque insuficiente: %', v_product.name;
    end if;
    v_item_total := round(v_product.sale_price * v_quantity, 2);
    v_subtotal := v_subtotal + v_item_total;
  end loop;

  v_total := greatest(v_subtotal - p_discount, 0);
  for v_payment in select * from jsonb_array_elements(p_payments)
  loop
    if (v_payment->>'amount')::numeric < 0 then
      raise exception 'Pagamento inválido';
    end if;
    v_payment_total := v_payment_total + (v_payment->>'amount')::numeric;
  end loop;
  if round(v_payment_total, 2) <> round(v_total, 2) then
    raise exception 'Total recebido diferente do total da venda';
  end if;

  insert into public.sales(store_id, user_id, number, subtotal, discount, total)
  values (v_store_id, auth.uid(), to_char(now(), 'YYYYMMDD') || '-' || substr(gen_random_uuid()::text, 1, 8), v_subtotal, p_discount, v_total)
  returning id into v_sale_id;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    v_quantity := (v_item->>'quantity')::numeric;
    select id, name, sale_price
    into v_product
    from public.products
    where id = (v_item->>'product_id')::uuid
      and store_id = v_store_id
    for update;
    v_item_total := round(v_product.sale_price * v_quantity, 2);
    insert into public.sale_items(sale_id, product_id, name, quantity, unit_price, total)
    values (v_sale_id, v_product.id, v_product.name, v_quantity, v_product.sale_price, v_item_total);
    update public.products set stock = stock - v_quantity, updated_at = now()
    where id = v_product.id;
    insert into public.stock_movements(product_id, type, quantity, reason, reference, user_id)
    values (v_product.id, 'exit', v_quantity, 'Venda', v_sale_id::text, auth.uid());
  end loop;

  for v_payment in select * from jsonb_array_elements(p_payments)
  loop
    insert into public.sale_payments(sale_id, method, amount)
    values (v_sale_id, v_payment->>'method', (v_payment->>'amount')::numeric);
  end loop;
  return v_sale_id;
end;
$$;

revoke all on function public.finalize_sale(jsonb, jsonb, numeric) from public;
grant execute on function public.finalize_sale(jsonb, jsonb, numeric) to authenticated;
