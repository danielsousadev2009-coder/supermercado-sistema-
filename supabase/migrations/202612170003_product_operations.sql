create or replace function public.current_store_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select m.store_id
  from public.store_members m
  where m.user_id = auth.uid()
  order by m.created_at
  limit 1
$$;

revoke all on function public.current_store_id() from public;
grant execute on function public.current_store_id() to authenticated;

drop policy if exists "store members view fiscal" on public.product_fiscal;
create policy "store members view fiscal" on public.product_fiscal for all
  using (exists (
    select 1 from public.products p
    where p.id = product_fiscal.product_id
      and p.store_id = public.current_store_id()
  ))
  with check (exists (
    select 1 from public.products p
    where p.id = product_fiscal.product_id
      and p.store_id = public.current_store_id()
  ));

create policy "store members view movements" on public.stock_movements for all
  using (exists (
    select 1 from public.products p
    where p.id = stock_movements.product_id
      and p.store_id = public.current_store_id()
  ))
  with check (exists (
    select 1 from public.products p
    where p.id = stock_movements.product_id
      and p.store_id = public.current_store_id()
  ));

create policy "store members view imports" on public.product_imports for all
  using (store_id = public.current_store_id())
  with check (store_id = public.current_store_id());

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
  select store_id, stock into v_store_id, v_current
  from public.products
  where id = p_product_id
  for update;

  if v_store_id is null then
    raise exception 'Produto não encontrado';
  end if;
  if v_store_id <> public.current_store_id() then
    raise exception 'Produto fora do estabelecimento';
  end if;
  if v_current + p_quantity < 0 then
    raise exception 'Estoque insuficiente';
  end if;

  update public.products
  set stock = stock + p_quantity,
      updated_at = now()
  where id = p_product_id;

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

revoke all on function public.adjust_product_stock(uuid, numeric, text, text) from public;
grant execute on function public.adjust_product_stock(uuid, numeric, text, text) to authenticated;
