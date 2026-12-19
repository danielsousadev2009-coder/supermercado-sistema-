alter table public.fiscal_documents
  add column if not exists authorization_attestation_hash text,
  add column if not exists danfe_sha256 text;

create unique index if not exists fiscal_documents_nfe_access_key_unique
  on public.fiscal_documents(access_key)
  where document_type = 'nfe' and access_key is not null;

create unique index if not exists fiscal_documents_nfe_authorized_sale_unique
  on public.fiscal_documents(store_id, sale_id, environment)
  where document_type = 'nfe' and sale_id is not null and status = 'authorized';

drop policy if exists "store managers update fiscal documents" on storage.objects;

drop policy if exists "store managers delete fiscal documents" on storage.objects;

drop function if exists public.record_nfe_homologation_result(
  uuid, text, text, text, text, text, text, text, text, timestamptz
);
drop function if exists public.record_nfe_homologation_result(
  uuid, text, text, text, text, text, text, text, text, timestamptz, text, text
);

create function public.record_nfe_homologation_result(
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
  p_danfe_sha256 text default null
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
  v_key_cnpj text;
  v_xml_cnpj text;
  v_model text;
  v_series integer;
  v_number integer;
  v_tp_amb text;
  v_cstat text;
  v_digest text;
  v_protocol_digest text;
  v_digit_sum integer := 0;
  v_weight integer := 2;
  v_expected_digit integer;
  v_index integer;
begin
  if p_status is null or p_status not in ('authorized', 'rejected', 'transmitting', 'not_transmitted') then
    raise exception 'Situacao NF-e invalida';
  end if;

  if v_role = 'service_role' then
    select store_id into v_store_id
    from public.fiscal_documents
    where id = p_document_id
      and document_type = 'nfe'
      and environment = 'homologacao';
  else
    if p_status = 'authorized' then
      raise exception 'Somente o verificador servidor pode registrar uma NF-e autorizada';
    end if;
    v_store_id := public.current_store_id();
    if not exists (
      select 1 from public.store_members
      where store_id = v_store_id and user_id = auth.uid() and role = 'owner'
    ) then
      raise exception 'Apenas o proprietario pode registrar o resultado da NF-e de teste';
    end if;
  end if;

  if v_store_id is null then
    raise exception 'Estabelecimento ou documento NF-e nao encontrado';
  end if;

  select * into v_document
  from public.fiscal_documents
  where id = p_document_id
    and store_id = v_store_id
    and document_type = 'nfe'
    and environment = 'homologacao'
  for update;

  if not found or v_document.status <> 'transmitting' then
    raise exception 'Documento NF-e inexistente, duplicado ou em estado final';
  end if;

  if p_status = 'authorized' then
    if p_access_key is null or p_access_key !~ '^[0-9]{44}$' or
       p_protocol is null or p_protocol !~ '^[0-9]+$' or
       p_sefaz_status is null or p_sefaz_status not in ('100', '150') or
       p_xml_signed is null or p_xml_authorized is null or
       p_danfe_storage_path is null or
       p_authorization_attestation_hash is null or
       p_authorization_attestation_hash !~ '^[0-9a-f]{64}$' or
       p_danfe_sha256 is null or p_danfe_sha256 !~ '^[0-9a-f]{64}$' then
      raise exception 'Atestacao, protocolo, XML ou DANFE autorizados incompletos';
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
    v_key_cnpj := substring(v_key from 7 for 14);
    v_signed_nfe := substring(p_xml_signed from '(<NFe[^>]*>[\s\S]*?</NFe>)');
    v_authorized_nfe := substring(p_xml_authorized from '(<NFe[^>]*>[\s\S]*?</NFe>)');
    v_signed_info := substring(p_xml_signed from '(<infNFe[^>]*>[\s\S]*?</infNFe>)');
    v_signed_ide := substring(v_signed_info from '<ide>([\s\S]*?)</ide>');
    v_signed_emit := substring(v_signed_info from '<emit>([\s\S]*?)</emit>');
    v_protocol := substring(p_xml_authorized from '(<infProt[^>]*>[\s\S]*?</infProt>)');
    v_model := substring(v_signed_ide from '<mod>([^<]+)</mod>');
    v_series := substring(v_signed_ide from '<serie>([^<]+)</serie>')::integer;
    v_number := substring(v_signed_ide from '<nNF>([^<]+)</nNF>')::integer;
    v_tp_amb := substring(v_signed_ide from '<tpAmb>([^<]+)</tpAmb>');
    v_xml_cnpj := substring(v_signed_emit from '<CNPJ>([0-9]{14})</CNPJ>');
    v_digest := substring(p_xml_signed from '<DigestValue>([^<]+)</DigestValue>');
    v_protocol_digest := substring(v_protocol from '<digVal>([^<]+)</digVal>');
    v_cstat := substring(v_protocol from '<cStat>([^<]+)</cStat>');

    for v_index in reverse 43..1 loop
      v_digit_sum := v_digit_sum
        + substring(v_key from v_index for 1)::integer * v_weight;
      v_weight := case when v_weight = 9 then 2 else v_weight + 1 end;
    end loop;
    v_expected_digit := case when v_digit_sum % 11 < 2 then 0 else 11 - (v_digit_sum % 11) end;

    if v_store_cnpj is null or v_signed_nfe is null or v_authorized_nfe is null or
       v_signed_info is null or v_signed_ide is null or v_signed_emit is null or
       v_protocol is null or v_model is null or v_series is null or v_number is null or
       v_tp_amb is null or v_xml_cnpj is null or v_cstat is null or
       v_digest is null or v_protocol_digest is null or
       substring(v_key from 21 for 2) <> '55' or
       substring(v_key from 44 for 1)::integer <> v_expected_digit or
       v_key_cnpj <> v_store_cnpj or v_xml_cnpj <> v_store_cnpj or
       substring(p_xml_signed from 'Id="NFe([0-9]{44})"') <> v_key or
       substring(v_protocol from '<chNFe>([0-9]{44})</chNFe>') <> v_key or
       v_model <> '55' or v_tp_amb <> '2' or
       substring(v_protocol from '<tpAmb>([^<]+)</tpAmb>') <> '2' or
       v_series <> v_document.series or v_number <> v_document.number or
       substring(v_key from 23 for 3)::integer <> v_document.series or
       substring(v_key from 26 for 9)::integer <> v_document.number or
       substring(v_protocol from '<nProt>([^<]+)</nProt>') <> p_protocol or
       v_cstat <> p_sefaz_status or v_digest <> v_protocol_digest or
       v_signed_nfe <> v_authorized_nfe or
       position('<nfeProc' in p_xml_authorized) = 0 then
      raise exception 'Resposta SEFAZ nao corresponde a chave, emitente, ambiente, reserva ou XML assinado';
    end if;

    if p_danfe_storage_path is distinct from (v_store_id::text || '/nfe/' || v_key || '/danfe.pdf') or
       not exists (
         select 1 from storage.objects
         where bucket_id = 'fiscal-documents'
           and name = v_store_id::text || '/nfe/' || v_key || '/assinado.xml'
       ) or
       not exists (
         select 1 from storage.objects
         where bucket_id = 'fiscal-documents'
           and name = v_store_id::text || '/nfe/' || v_key || '/autorizado.xml'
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

revoke all on function public.record_nfe_homologation_result(
  uuid, text, text, text, text, text, text, text, text, timestamptz, text, text
) from public;
grant execute on function public.record_nfe_homologation_result(
  uuid, text, text, text, text, text, text, text, text, timestamptz, text, text
) to authenticated, service_role;
