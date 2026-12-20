create table if not exists public.product_nfe_sales_profile_revisions (
  revision_id bigint generated always as identity primary key,
  store_id uuid not null,
  product_id uuid not null,
  product_name text not null,
  operation text not null check (operation in ('insert', 'update')),
  changed_by uuid references auth.users(id) on delete set null,
  changed_at timestamptz not null default now(),
  old_profile jsonb,
  new_profile jsonb not null
);

create index if not exists product_nfe_sales_profile_revisions_product_history_idx
  on public.product_nfe_sales_profile_revisions (store_id, product_id, changed_at desc);

alter table public.product_nfe_sales_profile_revisions enable row level security;

revoke all on table public.product_nfe_sales_profile_revisions from public, anon, authenticated;
grant select on table public.product_nfe_sales_profile_revisions to authenticated;

drop policy if exists product_nfe_sales_profile_revisions_read_managers
  on public.product_nfe_sales_profile_revisions;

create policy product_nfe_sales_profile_revisions_read_managers
  on public.product_nfe_sales_profile_revisions
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.products p
      join public.store_members m on m.store_id = p.store_id
      where p.id = public.product_nfe_sales_profile_revisions.product_id
        and p.store_id = public.product_nfe_sales_profile_revisions.store_id
        and m.user_id = auth.uid()
        and m.role in ('owner', 'manager')
    )
  );

create or replace function public.record_nfe_sales_profile_revision()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  profile_store_id uuid;
  profile_product_name text;
begin
  if tg_op = 'UPDATE'
    and (to_jsonb(new) - 'updated_at') is not distinct from (to_jsonb(old) - 'updated_at') then
    return new;
  end if;

  select p.store_id, p.name
    into profile_store_id, profile_product_name
    from public.products p
    where p.id = new.product_id;

  if not found then
    raise exception 'Produto do perfil fiscal não encontrado';
  end if;

  insert into public.product_nfe_sales_profile_revisions (
    store_id,
    product_id,
    product_name,
    operation,
    changed_by,
    old_profile,
    new_profile
  )
  values (
    profile_store_id,
    new.product_id,
    profile_product_name,
    lower(tg_op),
    auth.uid(),
    case when tg_op = 'UPDATE' then to_jsonb(old) else null end,
    to_jsonb(new)
  );

  return new;
end;
$$;

revoke all on function public.record_nfe_sales_profile_revision() from public, anon, authenticated;

drop trigger if exists product_nfe_sales_profile_revision
  on public.product_nfe_sales_profiles;

create trigger product_nfe_sales_profile_revision
after insert or update on public.product_nfe_sales_profiles
for each row
execute function public.record_nfe_sales_profile_revision();
