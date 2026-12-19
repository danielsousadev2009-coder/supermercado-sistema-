create table if not exists public.product_nfe_sales_profiles (
  product_id uuid primary key references public.products(id) on delete cascade,
  ncm text,
  cest text,
  cfop text,
  origin text,
  icms jsonb,
  pis jsonb,
  cofins jsonb,
  pis_st jsonb,
  cofins_st jsonb,
  ipi jsonb,
  ii jsonb,
  icms_uf_dest jsonb,
  ibs_cbs jsonb,
  imposto_seletivo jsonb,
  updated_at timestamptz not null default now(),
  check (ncm is null or ncm ~ '^[0-9]{8}$'),
  check (cest is null or cest ~ '^[0-9]{7}$'),
  check (cfop is null or cfop ~ '^[0-9]{4}$'),
  check (origin is null or origin ~ '^[0-8]$'),
  check (icms is null or jsonb_typeof(icms) = 'object'),
  check (pis is null or jsonb_typeof(pis) = 'object'),
  check (cofins is null or jsonb_typeof(cofins) = 'object'),
  check (pis_st is null or jsonb_typeof(pis_st) = 'object'),
  check (cofins_st is null or jsonb_typeof(cofins_st) = 'object'),
  check (ipi is null or jsonb_typeof(ipi) = 'object'),
  check (ii is null or jsonb_typeof(ii) = 'object'),
  check (icms_uf_dest is null or jsonb_typeof(icms_uf_dest) = 'object'),
  check (ibs_cbs is null or jsonb_typeof(ibs_cbs) = 'object'),
  check (imposto_seletivo is null or jsonb_typeof(imposto_seletivo) = 'object')
);

comment on table public.product_nfe_sales_profiles is
  'Perfil tributario proprio da venda NF-e. Nunca e preenchido a partir de notas de compra.';

alter table public.product_nfe_sales_profiles enable row level security;

drop policy if exists "store members view product NF-e sales profiles"
  on public.product_nfe_sales_profiles;
create policy "store members view product NF-e sales profiles"
  on public.product_nfe_sales_profiles for select
  using (exists (
    select 1
    from public.products p
    join public.store_members m on m.store_id = p.store_id
    where p.id = product_nfe_sales_profiles.product_id
      and m.user_id = auth.uid()
  ));

drop policy if exists "store managers manage product NF-e sales profiles"
  on public.product_nfe_sales_profiles;
create policy "store managers manage product NF-e sales profiles"
  on public.product_nfe_sales_profiles for all
  using (exists (
    select 1
    from public.products p
    join public.store_members m on m.store_id = p.store_id
    where p.id = product_nfe_sales_profiles.product_id
      and m.user_id = auth.uid()
      and m.role in ('owner', 'manager')
  ))
  with check (exists (
    select 1
    from public.products p
    join public.store_members m on m.store_id = p.store_id
    where p.id = product_nfe_sales_profiles.product_id
      and m.user_id = auth.uid()
      and m.role in ('owner', 'manager')
  ));

alter table public.fiscal_documents
  add column if not exists xml_signed text,
  add column if not exists danfe_storage_path text,
  add column if not exists sefaz_error_code text;

alter table public.fiscal_documents
  drop constraint if exists fiscal_documents_status_check;

alter table public.fiscal_documents
  add constraint fiscal_documents_status_check
  check (status in ('pending', 'transmitting', 'authorized', 'rejected', 'cancelled', 'contingency', 'not_transmitted'));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'fiscal-documents',
  'fiscal-documents',
  false,
  10485760,
  array['application/pdf', 'application/xml', 'text/xml']
)
on conflict (id) do update
set public = false,
    file_size_limit = 10485760,
    allowed_mime_types = array['application/pdf', 'application/xml', 'text/xml'];

drop policy if exists "store members read fiscal documents" on storage.objects;
create policy "store members read fiscal documents"
  on storage.objects for select
  using (
    bucket_id = 'fiscal-documents'
    and exists (
      select 1
      from public.store_members m
      where m.user_id = auth.uid()
        and (storage.foldername(name))[1] = m.store_id::text
    )
  );

drop policy if exists "store managers write fiscal documents" on storage.objects;
create policy "store managers write fiscal documents"
  on storage.objects for insert
  with check (
    bucket_id = 'fiscal-documents'
    and exists (
      select 1
      from public.store_members m
      where m.user_id = auth.uid()
        and m.role in ('owner', 'manager')
        and (storage.foldername(name))[1] = m.store_id::text
    )
  );

drop policy if exists "store managers update fiscal documents" on storage.objects;
create policy "store managers update fiscal documents"
  on storage.objects for update
  using (
    bucket_id = 'fiscal-documents'
    and exists (
      select 1
      from public.store_members m
      where m.user_id = auth.uid()
        and m.role in ('owner', 'manager')
        and (storage.foldername(name))[1] = m.store_id::text
    )
  )
  with check (
    bucket_id = 'fiscal-documents'
    and exists (
      select 1
      from public.store_members m
      where m.user_id = auth.uid()
        and m.role in ('owner', 'manager')
        and (storage.foldername(name))[1] = m.store_id::text
    )
  );

drop policy if exists "store managers delete fiscal documents" on storage.objects;
create policy "store managers delete fiscal documents"
  on storage.objects for delete
  using (
    bucket_id = 'fiscal-documents'
    and exists (
      select 1
      from public.store_members m
      where m.user_id = auth.uid()
        and m.role in ('owner', 'manager')
        and (storage.foldername(name))[1] = m.store_id::text
    )
  );

create or replace function public.reserve_nfe_homologation_document(p_sale_id uuid)
returns table(document_id uuid, series integer, number integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store_id uuid;
  v_config public.fiscal_configurations%rowtype;
  v_document_id uuid;
begin
  v_store_id := public.current_store_id();
  if v_store_id is null then
    raise exception 'Estabelecimento nao encontrado';
  end if;
  if not exists (
    select 1 from public.store_members
    where store_id = v_store_id and user_id = auth.uid() and role = 'owner'
  ) then
    raise exception 'Apenas o proprietario pode emitir NF-e de teste';
  end if;
  if not exists (
    select 1 from public.sales
    where id = p_sale_id
      and store_id = v_store_id
      and status = 'completed'
  ) then
    raise exception 'Selecione uma venda concluida deste estabelecimento';
  end if;

  select * into v_config
  from public.fiscal_configurations
  where store_id = v_store_id
  for update;

  if not found or v_config.environment <> 'homologacao' then
    raise exception 'Configure a NF-e em homologacao antes de reservar uma numeracao';
  end if;
  if v_config.nfe_crt is null or v_config.nfe_series < 1 or v_config.nfe_next_number < 1 then
    raise exception 'Configure CRT, serie e proxima numeracao da NF-e';
  end if;
  if exists (
    select 1 from public.fiscal_documents
    where store_id = v_store_id
      and document_type = 'nfe'
      and environment = 'homologacao'
      and series = v_config.nfe_series
      and number = v_config.nfe_next_number
  ) then
    raise exception 'A numeracao NF-e ja foi reservada; atualize o proximo numero antes de tentar novamente';
  end if;

  insert into public.fiscal_documents(
    store_id, sale_id, document_type, environment, status, series, number,
    xml_signature_status, sefaz_status
  )
  values (
    v_store_id, p_sale_id, 'nfe', 'homologacao', 'transmitting',
    v_config.nfe_series, v_config.nfe_next_number,
    'not_signed', 'not_transmitted'
  )
  returning id into v_document_id;

  update public.fiscal_configurations
  set nfe_next_number = nfe_next_number + 1,
      updated_at = now()
  where store_id = v_store_id;

  return query select v_document_id, v_config.nfe_series, v_config.nfe_next_number;
end;
$$;

revoke all on function public.reserve_nfe_homologation_document(uuid) from public;
grant execute on function public.reserve_nfe_homologation_document(uuid) to authenticated;

create or replace function public.record_nfe_homologation_result(
  p_document_id uuid,
  p_status text,
  p_access_key text default null,
  p_protocol text default null,
  p_xml_signed text default null,
  p_xml_authorized text default null,
  p_sefaz_status text default null,
  p_sefaz_message text default null,
  p_danfe_storage_path text default null,
  p_authorized_at timestamptz default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store_id uuid;
  v_xml_key text;
  v_xml_protocol text;
begin
  v_store_id := public.current_store_id();
  if v_store_id is null then
    raise exception 'Estabelecimento nao encontrado';
  end if;
  if not exists (
    select 1 from public.store_members
    where store_id = v_store_id and user_id = auth.uid() and role = 'owner'
  ) then
    raise exception 'Apenas o proprietario pode registrar o resultado da NF-e de teste';
  end if;
  if p_status is null or p_status not in ('authorized', 'rejected', 'transmitting', 'not_transmitted') then
    raise exception 'Situacao NF-e invalida';
  end if;
  if p_status = 'authorized' then
    if p_access_key is null or p_access_key !~ '^[0-9]{44}$' or p_protocol is null or
       p_sefaz_status is null or p_sefaz_status not in ('100', '150') or
       p_xml_signed is null or p_xml_authorized is null or
       p_danfe_storage_path is null then
      raise exception 'Autorizacao exige chave, protocolo, XML assinado, XML autorizado e DANFE armazenado';
    end if;
    if position('<cStat>' || p_sefaz_status || '</cStat>' in p_xml_authorized) = 0 or
       position('<nfeProc' in p_xml_authorized) = 0 then
      raise exception 'XML protocolado nao confirma cStat 100 da SEFAZ';
    end if;
    v_xml_key := substring(p_xml_authorized from '<chNFe>([0-9]{44})</chNFe>');
    v_xml_protocol := substring(p_xml_authorized from '<nProt>([^<]+)</nProt>');
    if v_xml_key is distinct from p_access_key or v_xml_protocol is distinct from p_protocol then
      raise exception 'Chave ou protocolo nao correspondem ao XML retornado pela SEFAZ';
    end if;
    if position('Id="NFe' || p_access_key || '"' in p_xml_signed) = 0 then
      raise exception 'XML assinado nao corresponde a chave autorizada';
    end if;
    if p_danfe_storage_path is distinct from (v_store_id::text || '/nfe/' || p_access_key || '/danfe.pdf') then
      raise exception 'Caminho DANFE fora do estabelecimento';
    end if;
  elsif p_status = 'rejected' and (
    p_xml_authorized is not null or p_protocol is not null or p_danfe_storage_path is not null
  ) then
    raise exception 'Uma NF-e rejeitada nao pode armazenar protocolo autorizado nem DANFE autorizado';
  end if;

  update public.fiscal_documents
  set status = p_status,
      access_key = p_access_key,
      protocol = p_protocol,
      xml_signed = p_xml_signed,
      xml_authorized = p_xml_authorized,
      xml_signature_status = case when p_xml_signed is null then 'not_signed' else 'signed' end,
      sefaz_status = p_sefaz_status,
      sefaz_message = p_sefaz_message,
      sefaz_error_code = case when p_status = 'rejected' then p_sefaz_status else null end,
      danfe_storage_path = p_danfe_storage_path,
      transmitted_at = case
        when p_status = 'not_transmitted' then null
        else coalesce(transmitted_at, now())
      end,
      authorized_at = case when p_status = 'authorized' then coalesce(p_authorized_at, now()) else null end
  where id = p_document_id
    and store_id = v_store_id
    and document_type = 'nfe'
    and environment = 'homologacao'
    and status in ('transmitting', 'rejected', 'not_transmitted');

  if not found then
    raise exception 'Documento NF-e de teste nao encontrado ou ja finalizado';
  end if;
end;
$$;

revoke all on function public.record_nfe_homologation_result(uuid,text,text,text,text,text,text,text,text,timestamptz) from public;
grant execute on function public.record_nfe_homologation_result(uuid,text,text,text,text,text,text,text,text,timestamptz) to authenticated;
