alter table public.product_nfe_sales_profiles
  add column if not exists cest_applicable boolean,
  add column if not exists tax_confirmed_by uuid references auth.users(id) on delete set null,
  add column if not exists tax_confirmed_at timestamptz;

create or replace function public.stamp_nfe_sales_profile_review()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if new.tax_confirmed_by is null then
    new.tax_confirmed_at := null;
  elsif auth.uid() is null or new.tax_confirmed_by <> auth.uid() then
    raise exception 'A confirmação fiscal deve pertencer ao usuário autenticado';
  else
    new.tax_confirmed_at := now();
  end if;

  return new;
end;
$$;

revoke all on function public.stamp_nfe_sales_profile_review() from public;

drop trigger if exists product_nfe_sales_profiles_review_stamp
  on public.product_nfe_sales_profiles;

create trigger product_nfe_sales_profiles_review_stamp
before insert or update on public.product_nfe_sales_profiles
for each row
execute function public.stamp_nfe_sales_profile_review();
