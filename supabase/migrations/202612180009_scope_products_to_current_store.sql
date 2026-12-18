drop policy if exists "store members view products" on public.products;
create policy "store members view products" on public.products for select
  using (store_id = public.current_store_id());

drop policy if exists "store members manage products" on public.products;
create policy "store members manage products" on public.products for all
  using (store_id = public.current_store_id())
  with check (store_id = public.current_store_id());
