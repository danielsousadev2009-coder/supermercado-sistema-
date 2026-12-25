-- NFC-e modelo 65: emissao em homologacao e producao com travas explicitas.
-- O CSC e o certificado A1 permanecem somente no aplicativo desktop local;
-- esta migration nao guarda nenhum segredo fiscal.

alter table public.fiscal_configurations
  add column if not exists nfce_environment text not null default 'homologacao'
    check (nfce_environment in ('homologacao', 'producao')),
  add column if not exists nfce_production_enabled_at timestamptz,
  add column if not exists nfce_production_enabled_by uuid references auth.users(id),
  add column if not exists nfce_nature_operation text
    check (nfce_nature_operation is null or char_length(nfce_nature_operation) <= 60);

-- nfce_authorization_mode passa a aceitar tambem 'producao'.
do $$
declare
  v_constraint text;
begin
  select conname into v_constraint
  from pg_constraint
  where conrelid = 'public.fiscal_configurations'::regclass
    and contype = 'c'
    and pg_get_constraintdef(oid) like '%nfce_authorization_mode%';
  if v_constraint is not null then
    execute format(
      'alter table public.fiscal_configurations drop constraint %I',
      v_constraint
    );
  end if;
end;
$$;

alter table public.fiscal_configurations
  add constraint fiscal_configurations_nfce_authorization_mode_check
    check (nfce_authorization_mode in ('blocked', 'homologacao', 'producao'));

create unique index if not exists fiscal_documents_nfce_access_key_unique
  on public.fiscal_documents(access_key)
  where document_type = 'nfce' and access_key is not null;

create unique index if not exists fiscal_documents_nfce_authorized_sale_unique
  on public.fiscal_documents(store_id, sale_id, environment)
  where document_type = 'nfce' and sale_id is not null and status = 'authorized';

-- Habilita/bloqueia a emissao NFC-e num ambiente. Producao exige confirmacao
-- explicita do proprietario; nada e habilitado por padrao.
create or replace function public.set_nfce_emission_enabled(
  p_environment text,
  p_enabled boolean,
  p_production_confirmed boolean default false,
  p_series integer default null,
  p_next_number integer default null,
  p_nature_operation text default null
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
    raise exception 'Apenas o proprietario pode habilitar ou bloquear a emissao NFC-e';
  end if;
  if p_environment not in ('homologacao', 'producao') then
    raise exception 'Ambiente NFC-e invalido';
  end if;
  if p_enabled and p_environment = 'producao' and p_production_confirmed is not true then
    raise exception 'Producao NFC-e exige confirmacao explicita do proprietario';
  end if;
  if p_series is not null and (p_series < 1 or p_series > 999) then
    raise exception 'Serie NFC-e invalida';
  end if;
  if p_next_number is not null and p_next_number < 1 then
    raise exception 'Proximo numero NFC-e invalido';
  end if;
  if p_nature_operation is not null and char_length(p_nature_operation) > 60 then
    raise exception 'Natureza da operacao NFC-e invalida';
  end if;

  insert into public.fiscal_configurations(store_id)
  values (v_store_id)
  on conflict (store_id) do nothing;

  update public.fiscal_configurations
  set nfce_enabled = p_enabled,
      nfce_environment = p_environment,
      nfce_authorization_mode = case when p_enabled then p_environment else 'blocked' end,
      nfce_series = coalesce(p_series, nfce_series),
      nfce_next_number = coalesce(p_next_number, nfce_next_number),
      nfce_nature_operation = coalesce(
        nullif(btrim(coalesce(p_nature_operation, '')), ''),
        nfce_nature_operation
      ),
      nfce_production_enabled_at = case
        when p_enabled and p_environment = 'producao' then now()
        when not p_enabled then null
        else nfce_production_enabled_at
      end,
      nfce_production_enabled_by = case
        when p_enabled and p_environment = 'producao' then auth.uid()
        when not p_enabled then null
        else nfce_production_enabled_by
      end,
      updated_at = now()
  where store_id = v_store_id;
end;
$$;

revoke all on function public.set_nfce_emission_enabled(text, boolean, boolean, integer, integer, text)
  from public, anon, service_role;
grant execute on function public.set_nfce_emission_enabled(text, boolean, boolean, integer, integer, text)
  to authenticated;

-- Reserva atomica de numeracao NFC-e (serie/numero proprios, por ambiente).
create or replace function public.reserve_nfce_document(
  p_sale_id uuid,
  p_environment text,
  p_production_confirmed boolean default false
)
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
    raise exception 'Apenas o proprietario pode emitir NFC-e';
  end if;
  if p_environment not in ('homologacao', 'producao') then
    raise exception 'Ambiente NFC-e invalido';
  end if;
  if p_environment = 'producao' and p_production_confirmed is not true then
    raise exception 'Producao NFC-e exige confirmacao explicita';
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

  if not found
     or v_config.nfce_enabled is not true
     or v_config.nfce_environment <> p_environment
     or v_config.nfce_authorization_mode <> p_environment then
    raise exception 'Habilite explicitamente a emissao NFC-e neste ambiente antes de reservar numeracao';
  end if;
  if p_environment = 'producao' and v_config.nfce_production_enabled_at is null then
    raise exception 'Producao NFC-e nao foi habilitada pelo proprietario';
  end if;
  if v_config.nfe_crt is null or v_config.nfce_series < 1 or v_config.nfce_next_number < 1 then
    raise exception 'Configure CRT, serie e proxima numeracao da NFC-e';
  end if;
  if exists (
    select 1 from public.fiscal_documents d
    where d.store_id = v_store_id
      and d.sale_id = p_sale_id
      and d.document_type = 'nfce'
      and d.environment = p_environment
      and d.status = 'authorized'
  ) then
    raise exception 'Esta venda ja possui NFC-e autorizada neste ambiente; consulte os documentos fiscais';
  end if;
  if exists (
    select 1 from public.fiscal_documents d
    where d.store_id = v_store_id
      and d.sale_id = p_sale_id
      and d.document_type = 'nfce'
      and d.environment = p_environment
      and d.status = 'transmitting'
  ) then
    raise exception 'Esta venda possui transmissao NFC-e pendente; consulte a situacao antes de tentar novamente';
  end if;
  if exists (
    select 1 from public.fiscal_documents
    where store_id = v_store_id
      and document_type = 'nfce'
      and environment = p_environment
      and series = v_config.nfce_series
      and number = v_config.nfce_next_number
  ) then
    raise exception 'A numeracao NFC-e ja foi reservada; atualize o proximo numero antes de tentar novamente';
  end if;

  insert into public.fiscal_documents(
    store_id, sale_id, document_type, environment, status, series, number,
    xml_signature_status, sefaz_status
  )
  values (
    v_store_id, p_sale_id, 'nfce', p_environment, 'transmitting',
    v_config.nfce_series, v_config.nfce_next_number,
    'not_signed', 'not_transmitted'
  )
  returning id into v_document_id;

  update public.fiscal_configurations
  set nfce_next_number = nfce_next_number + 1,
      updated_at = now()
  where store_id = v_store_id;

  return query select v_document_id, v_config.nfce_series, v_config.nfce_next_number;
end;
$$;

revoke all on function public.reserve_nfce_document(uuid, text, boolean)
  from public, anon, service_role;
grant execute on function public.reserve_nfce_document(uuid, text, boolean)
  to authenticated;

-- Registro do resultado NFC-e. Autorizacao somente pelo verificador servidor
-- (service_role via edge function com atestacao), como na NF-e 55.
create or replace function public.record_nfce_result(
  p_document_id uuid,
  p_status text,
  p_access_key text default null,
  p_protocol text default null,
  p_xml_signed text default null,
  p_xml_authorized text default null,
  p_sefaz_status text default null,
  p_sefaz_message text default null,
  p_danfe_storage_path text default null,
  p_authorized_at timestamptz default null,
  p_authorization_attestation_hash text default null,
  p_danfe_sha256 text default null,
  p_qr_code text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store_id uuid;
  v_role text := auth.role();
  v_document public.fiscal_documents%rowtype;
  v_store_cnpj text;
  v_signed_nfe text;
  v_authorized_nfe text;
  v_signed_info text;
  v_signed_ide text;
  v_signed_emit text;
  v_protocol text;
  v_key text;
  v_expected_tp_amb text;
  v_digit_sum integer := 0;
  v_weight integer := 2;
  v_expected_digit integer;
  v_index integer;
begin
  if p_status is null or p_status not in ('authorized', 'rejected', 'transmitting', 'not_transmitted') then
    raise exception 'Situacao NFC-e invalida';
  end if;

  if v_role = 'service_role' then
    select store_id into v_store_id
    from public.fiscal_documents
    where id = p_document_id and document_type = 'nfce';
  else
    if p_status = 'authorized' then
      raise exception 'Somente o verificador servidor pode registrar uma NFC-e autorizada';
    end if;
    v_store_id := public.current_store_id();
    if not exists (
      select 1 from public.store_members
      where store_id = v_store_id and user_id = auth.uid() and role = 'owner'
    ) then
      raise exception 'Apenas o proprietario pode registrar o resultado da NFC-e';
    end if;
  end if;

  if v_store_id is null then
    raise exception 'Estabelecimento ou documento NFC-e nao encontrado';
  end if;

  select * into v_document
  from public.fiscal_documents
  where id = p_document_id
    and store_id = v_store_id
    and document_type = 'nfce'
  for update;

  if not found or v_document.status <> 'transmitting' then
    raise exception 'Documento NFC-e inexistente, duplicado ou em estado final';
  end if;

  v_expected_tp_amb := case when v_document.environment = 'producao' then '1' else '2' end;

  if p_status = 'authorized' then
    if p_access_key is null or p_access_key !~ '^[0-9]{44}$' or
       p_protocol is null or p_protocol !~ '^[0-9]{15}$' or
       p_sefaz_status is null or p_sefaz_status not in ('100', '150') or
       p_xml_signed is null or p_xml_authorized is null or
       p_danfe_storage_path is null or
       p_authorization_attestation_hash is null or
       p_authorization_attestation_hash !~ '^[0-9a-f]{64}$' or
       p_danfe_sha256 is null or p_danfe_sha256 !~ '^[0-9a-f]{64}$' or
       p_qr_code is null or btrim(p_qr_code) = '' then
      raise exception 'Atestacao, protocolo, QR Code, XML ou DANFE autorizados incompletos';
    end if;
    if (v_document.access_key is not null and v_document.access_key <> p_access_key) or
       (v_document.xml_signed is not null and v_document.xml_signed <> p_xml_signed) then
      raise exception 'A resposta autorizada diverge do XML ou da chave ja vinculados ao documento';
    end if;

    select regexp_replace(coalesce(cnpj, ''), '[^0-9]', '', 'g')
      into v_store_cnpj
    from public.stores
    where id = v_store_id;

    v_key := p_access_key;
    v_signed_nfe := substring(p_xml_signed from '(<NFe[^>]*>[\s\S]*?</NFe>)');
    v_authorized_nfe := substring(p_xml_authorized from '(<NFe[^>]*>[\s\S]*?</NFe>)');
    v_signed_info := substring(p_xml_signed from '(<infNFe[^>]*>[\s\S]*?</infNFe>)');
    v_signed_ide := substring(v_signed_info from '<ide>([\s\S]*?)</ide>');
    v_signed_emit := substring(v_signed_info from '<emit>([\s\S]*?)</emit>');
    v_protocol := substring(p_xml_authorized from '(<infProt[^>]*>[\s\S]*?</infProt>)');

    for v_index in reverse 43..1 loop
      v_digit_sum := v_digit_sum
        + substring(v_key from v_index for 1)::integer * v_weight;
      v_weight := case when v_weight = 9 then 2 else v_weight + 1 end;
    end loop;
    v_expected_digit := case when v_digit_sum % 11 < 2 then 0 else 11 - (v_digit_sum % 11) end;

    if v_store_cnpj is null or v_signed_nfe is null or v_authorized_nfe is null or
       v_signed_info is null or v_signed_ide is null or v_signed_emit is null or
       v_protocol is null or
       substring(v_key from 21 for 2) <> '65' or
       substring(v_key from 44 for 1)::integer <> v_expected_digit or
       substring(v_key from 7 for 14) <> v_store_cnpj or
       substring(v_signed_emit from '<CNPJ>([0-9]{14})</CNPJ>') <> v_store_cnpj or
       substring(p_xml_signed from 'Id="NFe([0-9]{44})"') <> v_key or
       substring(v_protocol from '<chNFe>([0-9]{44})</chNFe>') <> v_key or
       substring(v_signed_ide from '<mod>([^<]+)</mod>') <> '65' or
       substring(v_signed_ide from '<tpAmb>([^<]+)</tpAmb>') <> v_expected_tp_amb or
       substring(v_protocol from '<tpAmb>([^<]+)</tpAmb>') <> v_expected_tp_amb or
       substring(v_signed_ide from '<serie>([^<]+)</serie>')::integer <> v_document.series or
       substring(v_signed_ide from '<nNF>([^<]+)</nNF>')::integer <> v_document.number or
       substring(v_key from 23 for 3)::integer <> v_document.series or
       substring(v_key from 26 for 9)::integer <> v_document.number or
       substring(v_protocol from '<nProt>([^<]+)</nProt>') <> p_protocol or
       substring(v_protocol from '<cStat>([^<]+)</cStat>') <> p_sefaz_status or
       substring(p_xml_signed from '<DigestValue>([^<]+)</DigestValue>') <>
         substring(v_protocol from '<digVal>([^<]+)</digVal>') or
       position('<infNFeSupl>' in p_xml_signed) = 0 or
       v_signed_nfe <> v_authorized_nfe or
       position('<nfeProc' in p_xml_authorized) = 0 then
      raise exception 'Resposta SEFAZ nao corresponde a chave, emitente, ambiente, reserva ou XML assinado';
    end if;

    if p_danfe_storage_path is distinct from (v_store_id::text || '/nfce/' || v_key || '/danfe.pdf') or
       not exists (
         select 1 from storage.objects
         where bucket_id = 'fiscal-documents'
           and name = v_store_id::text || '/nfce/' || v_key || '/assinado.xml'
       ) or
       not exists (
         select 1 from storage.objects
         where bucket_id = 'fiscal-documents'
           and name = v_store_id::text || '/nfce/' || v_key || '/autorizado.xml'
       ) or
       not exists (
         select 1 from storage.objects
         where bucket_id = 'fiscal-documents'
           and name = p_danfe_storage_path
       ) then
      raise exception 'XML ou DANFE nao encontrado no armazenamento fiscal';
    end if;
  elsif p_status = 'rejected' then
    if p_sefaz_status is null or p_sefaz_status !~ '^[0-9]{3}$' or
       p_sefaz_status in ('100', '150') or p_protocol is not null or
       p_xml_authorized is not null or p_danfe_storage_path is not null or
       p_authorization_attestation_hash is not null or p_danfe_sha256 is not null then
      raise exception 'Retorno rejeitado contem dados de autorizacao invalidos';
    end if;
  elsif p_protocol is not null or p_xml_authorized is not null or
        p_danfe_storage_path is not null or
        coalesce(p_sefaz_status, '') in ('100', '150') or
        p_authorization_attestation_hash is not null or p_danfe_sha256 is not null then
    raise exception 'Documento pendente nao pode conter dados de autorizacao';
  end if;

  update public.fiscal_documents
  set status = p_status,
      access_key = coalesce(p_access_key, v_document.access_key),
      protocol = case when p_status = 'authorized' then p_protocol else null end,
      qr_code = coalesce(p_qr_code, v_document.qr_code),
      xml_signed = coalesce(p_xml_signed, v_document.xml_signed),
      xml_authorized = case when p_status = 'authorized' then p_xml_authorized else null end,
      xml_signature_status = case
        when coalesce(p_xml_signed, v_document.xml_signed) is null then 'not_signed'
        else 'signed'
      end,
      sefaz_status = p_sefaz_status,
      sefaz_message = p_sefaz_message,
      sefaz_error_code = case when p_status = 'rejected' then p_sefaz_status else null end,
      danfe_storage_path = case when p_status = 'authorized' then p_danfe_storage_path else null end,
      authorization_attestation_hash = case
        when p_status = 'authorized' then p_authorization_attestation_hash else null
      end,
      danfe_sha256 = case when p_status = 'authorized' then p_danfe_sha256 else null end,
      transmitted_at = case
        when p_status = 'not_transmitted' then null
        else coalesce(v_document.transmitted_at, now())
      end,
      authorized_at = case
        when p_status = 'authorized' then coalesce(p_authorized_at, now())
        else null
      end
  where id = p_document_id;
end;
$$;

revoke all on function public.record_nfce_result(
  uuid, text, text, text, text, text, text, text, text, timestamptz, text, text, text
) from public, anon;
grant execute on function public.record_nfce_result(
  uuid, text, text, text, text, text, text, text, text, timestamptz, text, text, text
) to authenticated, service_role;

-- Trava no insert: NFC-e so nasce com emissao habilitada no mesmo ambiente;
-- producao exige habilitacao explicita registrada.
create or replace function public.guard_nfce_emission()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.document_type = 'nfce' then
    if not exists (
      select 1
      from public.fiscal_configurations
      where store_id = new.store_id
        and nfce_enabled = true
        and nfce_environment = new.environment
        and nfce_authorization_mode = new.environment
        and (new.environment <> 'producao' or nfce_production_enabled_at is not null)
    ) then
      raise exception 'Habilite explicitamente a emissao NFC-e neste ambiente';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.guard_nfce_emission() from public, anon, authenticated, service_role;

drop trigger if exists fiscal_documents_nfce_emission_gate
  on public.fiscal_documents;

create trigger fiscal_documents_nfce_emission_gate
before insert on public.fiscal_documents
for each row
execute function public.guard_nfce_emission();

-- create_pending_nfce legado: CSC e A1 sao locais ao desktop; nao exigir mais
-- segredo no Vault nem caminho de certificado no Supabase.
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
    select 1 from public.sales
    where id = p_sale_id and store_id = v_store_id
  ) then
    raise exception 'Venda nao encontrada';
  end if;

  select * into v_config
  from public.fiscal_configurations
  where store_id = v_store_id
  for update;

  if v_config.nfce_enabled is not true
     or v_config.nfce_environment <> 'homologacao'
     or v_config.nfce_authorization_mode <> 'homologacao' then
    return null;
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

revoke all on function public.create_pending_nfce(uuid) from public, anon, service_role;
grant execute on function public.create_pending_nfce(uuid) to authenticated;

notify pgrst, 'reload schema';
