create policy "members view their memberships" on public.store_members for select
  using (user_id = auth.uid());

create policy "members view their stores" on public.stores for select
  using (exists (
    select 1
    from public.store_members m
    where m.store_id = stores.id
      and m.user_id = auth.uid()
  ));

create or replace function public.create_store(store_name text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  new_store_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Usuário não autenticado';
  end if;

  if btrim(coalesce(store_name, '')) = '' then
    raise exception 'Informe o nome do estabelecimento';
  end if;

  insert into public.stores (name)
  values (btrim(store_name))
  returning id into new_store_id;

  insert into public.store_members (store_id, user_id, role)
  values (new_store_id, auth.uid(), 'owner');

  return new_store_id;
end;
$$;

revoke all on function public.create_store(text) from public;
grant execute on function public.create_store(text) to authenticated;
