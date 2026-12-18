alter table public.fiscal_configurations
  add column if not exists uf text,
  add column if not exists ibge_municipality_code text,
  add column if not exists municipal_registration text,
  add column if not exists nfe_authorization_mode text not null default 'blocked'
    check (nfe_authorization_mode in ('blocked', 'homologacao')),
  add column if not exists nfce_authorization_mode text not null default 'blocked'
    check (nfce_authorization_mode in ('blocked', 'homologacao'));

create table if not exists public.fiscal_documents (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  sale_id uuid references public.sales(id),
  document_type text not null check (document_type in ('nfce', 'nfe')),
  environment text not null check (environment in ('homologacao', 'producao')),
  status text not null default 'pending'
    check (status in ('pending', 'transmitting', 'authorized', 'rejected', 'cancelled', 'contingency')),
  series integer not null,
  number integer not null,
  access_key text,
  protocol text,
  qr_code text,
  xml_authorized text,
  xml_signature_status text,
  sefaz_status text,
  sefaz_message text,
  contingency_reason text,
  created_at timestamptz not null default now(),
  transmitted_at timestamptz,
  authorized_at timestamptz,
  cancelled_at timestamptz,
  unique (store_id, document_type, environment, series, number)
);

create index if not exists fiscal_documents_store_created_idx
  on public.fiscal_documents(store_id, created_at desc);
create index if not exists fiscal_documents_sale_idx
  on public.fiscal_documents(sale_id);

alter table public.fiscal_documents enable row level security;

drop policy if exists "store members view fiscal documents" on public.fiscal_documents;
create policy "store members view fiscal documents"
  on public.fiscal_documents for select
  using (store_id = public.current_store_id());

create or replace function public.save_nfce_configuration(
  p_environment text,
  p_enabled boolean,
  p_uf text,
  p_ibge_municipality_code text,
  p_municipal_registration text,
  p_series integer,
  p_next_number integer,
  p_csc_id text,
  p_csc text,
  p_certificate_password text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store_id uuid;
  v_csc_secret_id uuid;
  v_certificate_secret_id uuid;
  v_existing_csc_secret_id uuid;
  v_existing_certificate_secret_id uuid;
  v_existing_certificate_path text;
begin
  v_store_id := public.current_store_id();
  if v_store_id is null then
    raise exception 'Estabelecimento nao encontrado';
  end if;
  if not exists (
    select 1
    from public.store_members
    where store_id = v_store_id
      and user_id = auth.uid()
      and role = 'owner'
  ) then
    raise exception 'Apenas o proprietario pode configurar o NFC-e';
  end if;
  if p_environment <> 'homologacao' then
    raise exception 'Emissao em producao bloqueada ate homologacao fiscal';
  end if;
  if upper(coalesce(p_uf, '')) not in (
    'AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS',
    'MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC',
    'SP','SE','TO'
  ) then
    raise exception 'UF invalida';
  end if;
  select csc_secret_id, certificate_password_secret_id, certificate_path
  into v_existing_csc_secret_id, v_existing_certificate_secret_id, v_existing_certificate_path
  from public.fiscal_configurations
  where store_id = v_store_id;

  if p_enabled and (
    not (public.only_digits(p_ibge_municipality_code) ~ '^[0-9]{7}$')
    or p_csc_id is null
    or btrim(p_csc_id) = ''
    or (
      (p_csc is null or btrim(p_csc) = '')
      and v_existing_csc_secret_id is null
    )
    or (
      v_existing_certificate_path is null
      and p_certificate_password is null
    )
  ) then
    raise exception 'NFC-e exige UF, codigo IBGE de 7 digitos, CSC e identificador CSC';
  end if;
  if p_series < 1 or p_next_number < 1 then
    raise exception 'Serie e numeracao invalidas';
  end if;

  if p_csc is not null and btrim(p_csc) <> '' then
    if to_regnamespace('vault') is null then
      raise exception 'Vault nao disponivel';
    end if;
    select vault.create_secret(
      p_csc,
      'csc-' || v_store_id::text,
      'CSC NFC-e'
    ) into v_csc_secret_id;
  end if;

  if p_certificate_password is not null and btrim(p_certificate_password) <> '' then
    if to_regnamespace('vault') is null then
      raise exception 'Vault nao disponivel';
    end if;
    select vault.create_secret(
      p_certificate_password,
      'fiscal-' || v_store_id::text,
      'Senha do certificado A1'
    ) into v_certificate_secret_id;
  end if;

  insert into public.fiscal_configurations(store_id)
  values (v_store_id)
  on conflict (store_id) do nothing;

  update public.fiscal_configurations
  set environment = 'homologacao',
      nfce_enabled = p_enabled,
      nfce_series = p_series,
      nfce_next_number = p_next_number,
      uf = upper(p_uf),
      ibge_municipality_code = public.only_digits(p_ibge_municipality_code),
      municipal_registration = nullif(btrim(coalesce(p_municipal_registration, '')), ''),
      nfce_authorization_mode = case when p_enabled then 'homologacao' else 'blocked' end,
      csc_id = nullif(btrim(coalesce(p_csc_id, '')), ''),
      csc_secret_id = coalesce(v_csc_secret_id, csc_secret_id),
      certificate_password_secret_id = coalesce(v_certificate_secret_id, certificate_password_secret_id),
      updated_at = now()
  where store_id = v_store_id;
end;
$$;

revoke all on function public.save_nfce_configuration(text,boolean,text,text,text,integer,integer,text,text,text) from public;
grant execute on function public.save_nfce_configuration(text,boolean,text,text,text,integer,integer,text,text,text) to authenticated;

create or replace function public.create_pending_nfce(p_sale_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store_id uuid;
  v_config record;
  v_document_id uuid;
begin
  v_store_id := public.current_store_id();
  if v_store_id is null then
    raise exception 'Estabelecimento nao encontrado';
  end if;
  if not exists (
    select 1
    from public.sales
    where id = p_sale_id
      and store_id = v_store_id
  ) then
    raise exception 'Venda nao encontrada';
  end if;

  select *
  into v_config
  from public.fiscal_configurations
  where store_id = v_store_id;

  if v_config.nfce_enabled is not true
     or v_config.environment <> 'homologacao'
     or v_config.nfce_authorization_mode <> 'homologacao' then
    return null;
  end if;
  if v_config.uf is null
     or v_config.ibge_municipality_code is null
     or v_config.csc_id is null
     or v_config.csc_secret_id is null
     or v_config.certificate_path is null then
    raise exception 'Configuracao NFC-e incompleta';
  end if;

  insert into public.fiscal_documents(
    store_id, sale_id, document_type, environment,
    status, series, number, xml_signature_status, sefaz_status
  )
  values (
    v_store_id, p_sale_id, 'nfce', 'homologacao',
    'pending', v_config.nfce_series, v_config.nfce_next_number,
    'not_signed', 'not_transmitted'
  )
  returning id into v_document_id;

  update public.fiscal_configurations
  set nfce_next_number = nfce_next_number + 1,
      updated_at = now()
  where store_id = v_store_id;

  return v_document_id;
end;
$$;

revoke all on function public.create_pending_nfce(uuid) from public;
grant execute on function public.create_pending_nfce(uuid) to authenticated;
