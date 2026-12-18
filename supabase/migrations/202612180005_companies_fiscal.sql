create extension if not exists pgcrypto;

alter table public.stores
  add column if not exists legal_name text,
  add column if not exists trade_name text,
  add column if not exists cnpj text,
  add column if not exists responsible_cpf text,
  add column if not exists responsible_name text,
  add column if not exists state_registration text,
  add column if not exists tax_regime text,
  add column if not exists email text,
  add column if not exists phone text,
  add column if not exists postal_code text,
  add column if not exists street text,
  add column if not exists number text,
  add column if not exists complement text,
  add column if not exists neighborhood text,
  add column if not exists city text,
  add column if not exists state_code text,
  add column if not exists country text not null default 'Brasil';

update public.stores
set legal_name = coalesce(legal_name, name),
    trade_name = coalesce(trade_name, name)
where legal_name is null or trade_name is null;

create unique index if not exists stores_cnpj_unique
  on public.stores(cnpj)
  where cnpj is not null;

create table if not exists public.fiscal_configurations (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null unique references public.stores(id) on delete cascade,
  environment text not null default 'homologacao'
    check (environment in ('homologacao', 'producao')),
  nfe_enabled boolean not null default false,
  nfce_enabled boolean not null default false,
  nfe_series integer not null default 1,
  nfe_next_number integer not null default 1,
  nfce_series integer not null default 1,
  nfce_next_number integer not null default 1,
  csc text,
  csc_id text,
  csc_secret_id uuid,
  certificate_path text,
  certificate_filename text,
  certificate_expires_at timestamptz,
  certificate_password_secret_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.fiscal_audit_logs (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  user_id uuid references auth.users(id),
  action text not null,
  document_type text,
  document_number text,
  status text,
  details text,
  created_at timestamptz not null default now()
);

alter table public.fiscal_configurations enable row level security;
alter table public.fiscal_audit_logs enable row level security;

drop policy if exists "store owners manage fiscal configuration" on public.fiscal_configurations;
create policy "store owners manage fiscal configuration"
  on public.fiscal_configurations for all
  using (store_id = public.current_store_id())
  with check (store_id = public.current_store_id());

drop policy if exists "store members view fiscal logs" on public.fiscal_audit_logs;
create policy "store members view fiscal logs"
  on public.fiscal_audit_logs for select
  using (store_id = public.current_store_id());

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'fiscal-certificates',
  'fiscal-certificates',
  false,
  2097152,
  array['application/x-pkcs12', 'application/pkcs12', 'application/octet-stream']
)
on conflict (id) do update
set public = false,
    file_size_limit = 2097152,
    allowed_mime_types = array['application/x-pkcs12', 'application/pkcs12', 'application/octet-stream'];

drop policy if exists "owners upload fiscal certificates" on storage.objects;
create policy "owners upload fiscal certificates"
  on storage.objects for insert
  with check (
    bucket_id = 'fiscal-certificates'
    and auth.uid() is not null
    and exists (
      select 1
      from public.store_members m
      where m.user_id = auth.uid()
        and m.role = 'owner'
        and (storage.foldername(name))[1] = m.store_id::text
    )
  );

drop policy if exists "owners read fiscal certificates" on storage.objects;
create policy "owners read fiscal certificates"
  on storage.objects for select
  using (
    bucket_id = 'fiscal-certificates'
    and exists (
      select 1
      from public.store_members m
      where m.user_id = auth.uid()
        and m.role = 'owner'
        and (storage.foldername(name))[1] = m.store_id::text
    )
  );

drop policy if exists "owners delete fiscal certificates" on storage.objects;
create policy "owners delete fiscal certificates"
  on storage.objects for delete
  using (
    bucket_id = 'fiscal-certificates'
    and exists (
      select 1
      from public.store_members m
      where m.user_id = auth.uid()
        and m.role = 'owner'
        and (storage.foldername(name))[1] = m.store_id::text
    )
  );

create or replace function public.only_digits(value text)
returns text
language sql
immutable
strict
as $$ select regexp_replace(coalesce(value, ''), '[^0-9]', '', 'g') $$;

create or replace function public.validate_cpf(value text)
returns boolean
language plpgsql
immutable
strict
as $$
declare
  cpf text := public.only_digits(value);
  sum1 integer := 0;
  sum2 integer := 0;
  digit1 integer;
  digit2 integer;
  index integer;
begin
  if length(cpf) <> 11 or cpf ~ '^([0-9])\1{10}$' then
    return false;
  end if;
  for index in 1..9 loop
    sum1 := sum1 + (substr(cpf, index, 1)::integer * (11 - index));
  end loop;
  digit1 := (sum1 * 10) % 11;
  if digit1 = 10 then digit1 := 0; end if;
  if digit1 <> substr(cpf, 10, 1)::integer then
    return false;
  end if;

  for index in 1..10 loop
    sum2 := sum2 + (substr(cpf, index, 1)::integer * (12 - index));
  end loop;
  digit2 := (sum2 * 10) % 11;
  if digit2 = 10 then digit2 := 0; end if;
  return digit2 = substr(cpf, 11, 1)::integer;
end;
$$;

create or replace function public.validate_cnpj(value text)
returns boolean
language plpgsql
immutable
strict
as $$
declare
  cnpj text := public.only_digits(value);
  weights1 integer[] := array[5,4,3,2,9,8,7,6,5,4,3,2];
  weights2 integer[] := array[6,5,4,3,2,9,8,7,6,5,4,3,2];
  sum integer := 0;
  digit integer;
  index integer;
begin
  if length(cnpj) <> 14 or cnpj ~ '^([0-9])\1{13}$' then
    return false;
  end if;
  for index in 1..12 loop
    sum := sum + (substr(cnpj, index, 1)::integer * weights1[index]);
  end loop;
  digit := 11 - (sum % 11);
  if digit >= 10 then digit := 0; end if;
  if digit <> substr(cnpj, 13, 1)::integer then
    return false;
  end if;

  sum := 0;
  for index in 1..13 loop
    sum := sum + (substr(cnpj, index, 1)::integer * weights2[index]);
  end loop;
  digit := 11 - (sum % 11);
  if digit >= 10 then digit := 0; end if;
  return digit = substr(cnpj, 14, 1)::integer;
end;
$$;

create or replace function public.create_company(
  p_legal_name text,
  p_trade_name text,
  p_cnpj text,
  p_responsible_name text,
  p_responsible_cpf text,
  p_state_registration text,
  p_tax_regime text,
  p_email text default null,
  p_phone text default null,
  p_postal_code text default null,
  p_street text default null,
  p_number text default null,
  p_complement text default null,
  p_neighborhood text default null,
  p_city text default null,
  p_state_code text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store_id uuid;
  v_cnpj text;
  v_cpf text;
begin
  if auth.uid() is null then
    raise exception 'Usuario nao autenticado';
  end if;
  if exists (select 1 from public.store_members where user_id = auth.uid()) then
    raise exception 'Usuario ja vinculado a uma empresa';
  end if;

  v_cnpj := public.only_digits(p_cnpj);
  v_cpf := public.only_digits(p_responsible_cpf);
  if not public.validate_cnpj(v_cnpj) then
    raise exception 'CNPJ invalido';
  end if;
  if v_cpf <> '' and not public.validate_cpf(v_cpf) then
    raise exception 'CPF invalido';
  end if;
  if p_legal_name is null or btrim(p_legal_name) = '' then
    raise exception 'Razao social obrigatoria';
  end if;
  if p_trade_name is null or btrim(p_trade_name) = '' then
    raise exception 'Nome fantasia obrigatorio';
  end if;
  if p_tax_regime not in ('mei','simples','presumido','real') then
    raise exception 'Regime tributario invalido';
  end if;
  if exists (select 1 from public.stores where cnpj = v_cnpj) then
    raise exception 'CNPJ ja cadastrado';
  end if;

  insert into public.stores (
    name, legal_name, trade_name, cnpj, responsible_name, responsible_cpf,
    state_registration, tax_regime, email, phone, postal_code, street, number,
    complement, neighborhood, city, state_code
  )
  values (
    btrim(p_trade_name), btrim(p_legal_name), btrim(p_trade_name), v_cnpj,
    nullif(btrim(coalesce(p_responsible_name, '')), ''),
    nullif(v_cpf, ''), nullif(btrim(coalesce(p_state_registration, '')), ''),
    p_tax_regime, nullif(btrim(coalesce(p_email, '')), ''),
    nullif(btrim(coalesce(p_phone, '')), ''),
    nullif(public.only_digits(p_postal_code), ''),
    nullif(btrim(coalesce(p_street, '')), ''),
    nullif(btrim(coalesce(p_number, '')), ''),
    nullif(btrim(coalesce(p_complement, '')), ''),
    nullif(btrim(coalesce(p_neighborhood, '')), ''),
    nullif(btrim(coalesce(p_city, '')), ''),
    nullif(upper(btrim(coalesce(p_state_code, ''))), '')
  )
  returning id into v_store_id;

  insert into public.store_members(store_id, user_id, role)
  values (v_store_id, auth.uid(), 'owner');

  insert into public.fiscal_configurations(store_id)
  values (v_store_id);

  return v_store_id;
end;
$$;

revoke all on function public.create_company(text,text,text,text,text,text,text,text,text,text,text,text,text,text,text,text) from public;
grant execute on function public.create_company(text,text,text,text,text,text,text,text,text,text,text,text,text,text,text,text) to authenticated;

create or replace function public.save_fiscal_configuration(
  p_environment text,
  p_nfe_enabled boolean,
  p_nfce_enabled boolean,
  p_nfe_series integer,
  p_nfe_next_number integer,
  p_nfce_series integer,
  p_nfce_next_number integer,
  p_csc text default null,
  p_csc_id text default null,
  p_certificate_password text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store_id uuid;
  v_secret_id uuid;
  v_csc_secret_id uuid;
begin
  v_store_id := public.current_store_id();
  if v_store_id is null then
    raise exception 'Estabelecimento nao encontrado';
  end if;
  if not exists (
    select 1 from public.store_members
    where store_id = v_store_id and user_id = auth.uid() and role = 'owner'
  ) then
    raise exception 'Apenas o proprietario pode configurar dados fiscais';
  end if;
  if p_environment not in ('homologacao', 'producao') then
    raise exception 'Ambiente fiscal invalido';
  end if;
  if p_environment = 'producao' then
    raise exception 'Ativacao em producao bloqueada ate homologacao fiscal';
  end if;
  if p_nfe_series < 1 or p_nfce_series < 1
     or p_nfe_next_number < 1 or p_nfce_next_number < 1 then
    raise exception 'Serie e numeracao invalidas';
  end if;

  if p_certificate_password is not null and btrim(p_certificate_password) <> '' then
    if to_regnamespace('vault') is null then
      raise exception 'Vault nao disponivel para guardar a senha do certificado';
    end if;
    select vault.create_secret(
      p_certificate_password,
      'fiscal-' || v_store_id::text,
      'Senha do certificado A1'
    ) into v_secret_id;
  end if;

  if p_csc is not null and btrim(p_csc) <> '' then
    if to_regnamespace('vault') is null then
      raise exception 'Vault nao disponivel para guardar o CSC';
    end if;
    select vault.create_secret(
      p_csc,
      'csc-' || v_store_id::text,
      'CSC NFC-e'
    ) into v_csc_secret_id;
  end if;

  update public.fiscal_configurations
  set environment = p_environment,
      nfe_enabled = p_nfe_enabled,
      nfce_enabled = p_nfce_enabled,
      nfe_series = p_nfe_series,
      nfe_next_number = p_nfe_next_number,
      nfce_series = p_nfce_series,
      nfce_next_number = p_nfce_next_number,
      csc_id = nullif(btrim(coalesce(p_csc_id, '')), ''),
      csc_secret_id = coalesce(v_csc_secret_id, csc_secret_id),
      certificate_password_secret_id = coalesce(v_secret_id, certificate_password_secret_id),
      updated_at = now()
  where store_id = v_store_id;
end;
$$;

revoke all on function public.save_fiscal_configuration(text,boolean,boolean,integer,integer,integer,integer,text,text,text) from public;
grant execute on function public.save_fiscal_configuration(text,boolean,boolean,integer,integer,integer,integer,text,text,text) to authenticated;

create or replace function public.save_fiscal_certificate_metadata(
  p_path text,
  p_filename text,
  p_expires_at timestamptz default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store_id uuid;
begin
  v_store_id := public.current_store_id();
  if v_store_id is null then
    raise exception 'Estabelecimento nao encontrado';
  end if;
  if not exists (
    select 1 from public.store_members
    where store_id = v_store_id and user_id = auth.uid() and role = 'owner'
  ) then
    raise exception 'Apenas o proprietario pode configurar o certificado';
  end if;
  if p_path is null or btrim(p_path) = ''
     or position(v_store_id::text || '/' in p_path) <> 1 then
    raise exception 'Caminho de certificado invalido';
  end if;

  update public.fiscal_configurations
  set certificate_path = p_path,
      certificate_filename = p_filename,
      certificate_expires_at = p_expires_at,
      updated_at = now()
  where store_id = v_store_id;
end;
$$;

revoke all on function public.save_fiscal_certificate_metadata(text,text,timestamptz) from public;
grant execute on function public.save_fiscal_certificate_metadata(text,text,timestamptz) to authenticated;
