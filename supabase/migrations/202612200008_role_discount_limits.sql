create table if not exists public.store_discount_limits (
  store_id uuid not null references public.stores(id) on delete cascade,
  role text not null check (role in ('owner', 'manager', 'operator')),
  max_discount_percent numeric(5,2) not null
    check (max_discount_percent between 0 and 100),
  updated_at timestamptz not null default now(),
  primary key (store_id, role)
);

alter table public.store_discount_limits enable row level security;

insert into public.store_discount_limits(store_id, role, max_discount_percent)
select s.id, limits.role, limits.max_discount_percent
from public.stores s
cross join (
  values
    ('owner', 100::numeric),
    ('manager', 100::numeric),
    ('operator', 5::numeric)
) as limits(role, max_discount_percent)
on conflict (store_id, role) do nothing;

drop policy if exists "store managers read discount limits" on public.store_discount_limits;
create policy "store managers read discount limits"
  on public.store_discount_limits for select
  using (
    store_id = public.current_store_id()
    and exists (
      select 1
      from public.store_members m
      where m.store_id = public.store_discount_limits.store_id
        and m.user_id = auth.uid()
        and m.role in ('owner', 'manager', 'operator')
    )
  );

drop policy if exists "store managers manage discount limits" on public.store_discount_limits;
create policy "store managers manage discount limits"
  on public.store_discount_limits for all
  using (
    store_id = public.current_store_id()
    and exists (
      select 1
      from public.store_members m
      where m.store_id = public.store_discount_limits.store_id
        and m.user_id = auth.uid()
        and m.role in ('owner', 'manager')
    )
  )
  with check (
    store_id = public.current_store_id()
    and exists (
      select 1
      from public.store_members m
      where m.store_id = public.store_discount_limits.store_id
        and m.user_id = auth.uid()
        and m.role in ('owner', 'manager')
    )
  );

revoke all on public.store_discount_limits from public, anon, authenticated;
grant select, insert, update, delete on public.store_discount_limits to authenticated;

create or replace function public.check_sale_discount_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
  v_limit numeric;
begin
  if new.discount is null or new.discount < 0 then
    raise exception 'Desconto invalido';
  end if;
  if new.subtotal is null or new.subtotal < 0 then
    raise exception 'Subtotal invalido';
  end if;

  select m.role into v_role
  from public.store_members m
  where m.store_id = new.store_id
    and m.user_id = auth.uid()
  limit 1;

  if v_role is null then
    raise exception 'Usuario nao pertence a loja';
  end if;

  select l.max_discount_percent into v_limit
  from public.store_discount_limits l
  where l.store_id = new.store_id
    and l.role = v_role;

  if v_limit is null then
    v_limit := case v_role
      when 'operator' then 5
      else 100
    end;
  end if;

  if new.subtotal > 0
     and new.discount > round(new.subtotal * v_limit / 100, 2) then
    raise exception 'Desconto acima do limite permitido para o perfil (%)',
      v_limit;
  end if;

  return new;
end;
$$;

revoke all on function public.check_sale_discount_limit() from public, anon;
grant execute on function public.check_sale_discount_limit() to authenticated;

drop trigger if exists sales_role_discount_limit on public.sales;
create trigger sales_role_discount_limit
before insert or update of subtotal, discount, store_id on public.sales
for each row execute function public.check_sale_discount_limit();
