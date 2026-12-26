-- RECUPERADA DO BANCO em 26/12/2026 (varredura 1.0.28): esta migration ja
-- estava aplicada no Supabase real (versao 202612210001) mas o arquivo nao
-- existia no repositorio. Conteudo transcrito dos statements registrados em
-- supabase_migrations.schema_migrations, sem reaplicar efeito nenhum.
-- NAO executar de novo em producao: serve como historico/reproducao do schema.

alter table public.fiscal_configurations
  add column if not exists nfce_environment text not null default 'homologacao'
    check (nfce_environment in ('homologacao', 'producao')),
  add column if not exists nfce_production_series integer not null default 1,
  add column if not exists nfce_production_next_number integer not null default 1,
  add column if not exists nfce_production_enabled_at timestamptz,
  add column if not exists nfce_production_enabled_by uuid references auth.users(id);

alter table public.fiscal_configurations
  drop constraint if exists fiscal_configurations_nfce_authorization_mode_check;

alter table public.fiscal_configurations
  add constraint fiscal_configurations_nfce_authorization_mode_check
  check (nfce_authorization_mode in ('blocked', 'homologacao', 'producao'));

alter table public.fiscal_documents
  add column if not exists danfce_storage_path text,
  add column if not exists danfce_sha256 text;

create unique index if not exists fiscal_documents_nfce_access_key_unique
  on public.fiscal_documents(access_key)
  where document_type = 'nfce' and access_key is not null;

create unique index if not exists fiscal_documents_nfce_active_sale_unique
  on public.fiscal_documents(store_id, sale_id, environment)
  where document_type = 'nfce'
    and sale_id is not null
    and status in ('pending', 'transmitting', 'authorized', 'contingency');

drop function if exists public.create_pending_nfce(uuid);

create or replace function public.reserve_nfce_document(p_sale_id uuid)
returns table(document_id uuid, environment text, series integer, number integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store_id uuid;
  v_config public.fiscal_configurations%rowtype;
  v_sale public.sales%rowtype;
  v_document public.fiscal_documents%rowtype;
  v_series integer;
  v_number integer;
begin
  v_store_id := public.current_store_id();
  if v_store_id is null or auth.uid() is null or not exists (
    select 1 from public.store_members
    where store_id = v_store_id and user_id = auth.uid()
  ) then
    raise exception 'Sessao autenticada e estabelecimento sao obrigatorios';
  end if;

  select * into v_sale
  from public.sales
  where id = p_sale_id and store_id = v_store_id and status = 'completed'
  for update;
  if not found then
    raise exception 'Selecione uma venda concluida deste estabelecimento';
  end if;

  select * into v_config
  from public.fiscal_configurations
  where store_id = v_store_id
  for update;
  if not found or v_config.nfce_enabled is not true or
     v_config.nfce_authorization_mode not in ('homologacao', 'producao') or
     v_config.nfce_environment <> v_config.nfce_authorization_mode then
    raise exception 'NFC-e nao esta habilitada no ambiente selecionado';
  end if;
  if v_config.nfce_environment = 'producao' and
     v_config.nfce_production_enabled_at is null then
    raise exception 'A emissao NFC-e em producao ainda nao foi liberada pelo proprietario';
  end if;
  if v_config.nfe_crt is null or v_config.nfe_crt not in ('1', '2', '3') or
     v_config.uf is distinct from 'MA' or
     v_config.ibge_municipality_code !~ '^[0-9]{7}$' then
    raise exception 'Complete CRT, UF e codigo IBGE antes de reservar NFC-e';
  end if;

  select * into v_document
  from public.fiscal_documents
  where store_id = v_store_id
    and sale_id = p_sale_id
    and document_type = 'nfce'
    and environment = v_config.nfce_environment
    and status in ('pending', 'transmitting', 'authorized', 'contingency')
  order by created_at desc
  limit 1
  for update;
  if found then
    if v_document.status = 'pending' then
      return query select v_document.id, v_document.environment,
        v_document.series, v_document.number;
      return;
    end if;
    raise exception 'Esta venda ja tem NFC-e autorizada ou pendente; consulte o documento antes de tentar novamente';
  end if;

  if v_config.nfce_environment = 'producao' then
    v_series := v_config.nfce_production_series;
    v_number := v_config.nfce_production_next_number;
  else
    v_series := v_config.nfce_series;
    v_number := v_config.nfce_next_number;
  end if;
  if v_series < 1 or v_series > 999 or v_number < 1 then
    raise exception 'Serie ou proxima numeracao NFC-e invalida';
  end if;
  if not exists (select 1 from public.sale_items where sale_id = p_sale_id) or
     not exists (select 1 from public.sale_payments where sale_id = p_sale_id) then
    raise exception 'A venda precisa conter itens e pagamentos para emitir NFC-e';
  end if;
  if exists (
    select 1
    from public.sale_payments
    where sale_id = p_sale_id and method = 'store_credit'
  ) then
    raise exception 'Venda fiado nao pode ser emitida automaticamente como NFC-e';
  end if;

  insert into public.fiscal_documents(
    store_id, sale_id, document_type, environment, status, series, number,
    xml_signature_status, sefaz_status
  )
  values (
    v_store_id, p_sale_id, 'nfce', v_config.nfce_environment, 'pending',
    v_series, v_number, 'not_signed', 'not_transmitted'
  )
  returning * into v_document;

  if v_config.nfce_environment = 'producao' then
    update public.fiscal_configurations
    set nfce_production_next_number = nfce_production_next_number + 1,
        updated_at = now()
    where store_id = v_store_id;
  else
    update public.fiscal_configurations
    set nfce_next_number = nfce_next_number + 1,
        updated_at = now()
    where store_id = v_store_id;
  end if;

  return query select v_document.id, v_document.environment,
    v_document.series, v_document.number;
end;
$$;

create or replace function public.begin_nfce_transmission(p_document_id uuid)
returns table(document_id uuid, sale_id uuid, environment text, series integer, number integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store_id uuid;
  v_config public.fiscal_configurations%rowtype;
  v_document public.fiscal_documents%rowtype;
begin
  v_store_id := public.current_store_id();
  if v_store_id is null or auth.uid() is null or not exists (
    select 1 from public.store_members
    where store_id = v_store_id and user_id = auth.uid()
  ) then
    raise exception 'Sessao autenticada e estabelecimento sao obrigatorios';
  end if;

  select * into v_config
  from public.fiscal_configurations
  where store_id = v_store_id
  for update;
  if not found or v_config.nfce_enabled is not true or
     v_config.nfce_authorization_mode <> v_config.nfce_environment then
    raise exception 'A emissao NFC-e foi bloqueada ou o ambiente mudou';
  end if;

  update public.fiscal_documents
  set status = 'transmitting',
      transmitted_at = now()
  where id = p_document_id
    and store_id = v_store_id
    and document_type = 'nfce'
    and environment = v_config.nfce_environment
    and status = 'pending'
  returning * into v_document;
  if not found then
    raise exception 'Reserva NFC-e inexistente, ja iniciada ou em outro ambiente';
  end if;
  return query select v_document.id, v_document.sale_id, v_document.environment,
    v_document.series, v_document.number;
end;
$$;

create or replace function public.record_nfce_non_authorized_result(
  p_document_id uuid,
  p_status text,
  p_access_key text default null,
  p_xml_signed text default null,
  p_sefaz_status text default null,
  p_sefaz_message text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store_id uuid;
  v_document public.fiscal_documents%rowtype;
  v_store_cnpj text;
  v_key text;
  v_index integer;
  v_sum integer := 0;
  v_weight integer := 2;
  v_check_digit integer;
begin
  if p_status is null or p_status not in ('rejected', 'not_transmitted') then
    raise exception 'Resultado NFC-e invalido';
  end if;
  v_store_id := public.current_store_id();
  if v_store_id is null or auth.uid() is null or not exists (
    select 1 from public.store_members
    where store_id = v_store_id and user_id = auth.uid()
  ) then
    raise exception 'Somente membro autenticado da loja pode registrar resultado NFC-e';
  end if;

  select * into v_document
  from public.fiscal_documents
  where id = p_document_id
    and store_id = v_store_id
    and document_type = 'nfce'
  for update;
  if not found or v_document.status <> 'transmitting' then
    raise exception 'Documento NFC-e inexistente ou nao esta em transmissao';
  end if;
  if p_status = 'rejected' then
    if p_sefaz_status is null or p_sefaz_status !~ '^[0-9]{3}$' or
       p_sefaz_status in ('100', '150') then
      raise exception 'Rejeicao exige cStat SEFAZ valido e diferente de autorizacao';
    end if;
    if p_access_key is not null then
      if p_access_key !~ '^[0-9]{44}$' or substring(p_access_key from 21 for 2) <> '65' then
        raise exception 'Chave de rejeicao nao corresponde a NFC-e modelo 65';
      end if;
      for v_index in reverse 43..1 loop
        v_sum := v_sum + substring(p_access_key from v_index for 1)::integer * v_weight;
        v_weight := case when v_weight = 9 then 2 else v_weight + 1 end;
      end loop;
      v_check_digit := case when v_sum % 11 < 2 then 0 else 11 - (v_sum % 11) end;
      if substring(p_access_key from 44 for 1)::integer <> v_check_digit or
         substring(p_access_key from 23 for 3)::integer <> v_document.series or
         substring(p_access_key from 26 for 9)::integer <> v_document.number then
        raise exception 'Chave rejeitada diverge da reserva NFC-e';
      end if;
      select regexp_replace(coalesce(cnpj, ''), '[^0-9]', '', 'g')
        into v_store_cnpj
      from public.stores where id = v_store_id;
      if substring(p_access_key from 7 for 14) <> v_store_cnpj then
        raise exception 'Chave rejeitada diverge do CNPJ do estabelecimento';
      end if;
    end if;
  elsif p_sefaz_status in ('100', '150') then
    raise exception 'Autorizacao NFC-e deve passar pelo verificador server-side';
  end if;

  update public.fiscal_documents
  set status = p_status,
      access_key = p_access_key,
      xml_signed = p_xml_signed,
      xml_signature_status = case when p_xml_signed is null then 'not_signed' else 'signed' end,
      sefaz_status = p_sefaz_status,
      sefaz_message = left(coalesce(p_sefaz_message, ''), 2000),
      sefaz_error_code = case when p_status = 'rejected' then p_sefaz_status else null end
  where id = p_document_id;
end;
$$;

create or replace function public.record_nfce_authorized_result(
  p_document_id uuid,
  p_access_key text,
  p_protocol text,
  p_xml_signed text,
  p_xml_authorized text,
  p_sefaz_status text,
  p_sefaz_message text,
  p_danfce_storage_path text,
  p_authorized_at timestamptz,
  p_authorization_attestation_hash text,
  p_danfce_sha256 text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_document public.fiscal_documents%rowtype;
  v_store_cnpj text;
  v_signed_nfc text;
  v_authorized_nfc text;
  v_signed_info text;
  v_signed_ide text;
  v_signed_emit text;
  v_protocol text;
  v_key text := p_access_key;
  v_model text;
  v_series integer;
  v_number integer;
  v_tp_amb text;
  v_expected_tp_amb text;
  v_cstat text;
  v_digest text;
  v_protocol_digest text;
  v_digit_sum integer := 0;
  v_weight integer := 2;
  v_expected_digit integer;
  v_index integer;
  v_base_path text;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Somente o verificador servidor pode registrar NFC-e autorizada';
  end if;
  if p_access_key is null or p_access_key !~ '^[0-9]{44}$' or
     p_protocol is null or p_protocol !~ '^[0-9]{15}$' or
     p_sefaz_status is null or p_sefaz_status not in ('100', '150') or
     p_xml_signed is null or p_xml_authorized is null or
     p_authorization_attestation_hash is null or
     p_authorization_attestation_hash !~ '^[0-9a-f]{64}$' or
     p_danfce_sha256 is null or p_danfce_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'Atestacao, protocolo, XML ou DANFCE autorizados incompletos';
  end if;

  select * into v_document
  from public.fiscal_documents
  where id = p_document_id
    and document_type = 'nfce'
  for update;
  if not found or v_document.status <> 'transmitting' or
     v_document.environment not in ('homologacao', 'producao') then
    raise exception 'Documento NFC-e inexistente ou nao esta pendente de autorizacao';
  end if;

  select regexp_replace(coalesce(cnpj, ''), '[^0-9]', '', 'g')
    into v_store_cnpj
  from public.stores
  where id = v_document.store_id;
  v_signed_nfc := substring(p_xml_signed from '(<NFe[^>]*>[\s\S]*?</NFe>)');
  v_authorized_nfc := substring(p_xml_authorized from '(<NFe[^>]*>[\s\S]*?</NFe>)');
  v_signed_info := substring(p_xml_signed from '(<infNFe[^>]*>[\s\S]*?</infNFe>)');
  v_signed_ide := substring(v_signed_info from '<ide>([\s\S]*?)</ide>');
  v_signed_emit := substring(v_signed_info from '<emit>([\s\S]*?)</emit>');
  v_protocol := substring(p_xml_authorized from '(<infProt[^>]*>[\s\S]*?</infProt>)');
  v_model := substring(v_signed_ide from '<mod>([^<]+)</mod>');
  v_series := substring(v_signed_ide from '<serie>([^<]+)</serie>')::integer;
  v_number := substring(v_signed_ide from '<nNF>([^<]+)</nNF>')::integer;
  v_tp_amb := substring(v_signed_ide from '<tpAmb>([^<]+)</tpAmb>');
  v_expected_tp_amb := case when v_document.environment = 'producao' then '1' else '2' end;
  v_digest := substring(p_xml_signed from '<DigestValue>([^<]+)</DigestValue>');
  v_protocol_digest := substring(v_protocol from '<digVal>([^<]+)</digVal>');
  v_cstat := substring(v_protocol from '<cStat>([^<]+)</cStat>');

  for v_index in reverse 43..1 loop
    v_digit_sum := v_digit_sum
      + substring(v_key from v_index for 1)::integer * v_weight;
    v_weight := case when v_weight = 9 then 2 else v_weight + 1 end;
  end loop;
  v_expected_digit := case when v_digit_sum % 11 < 2 then 0 else 11 - (v_digit_sum % 11) end;
  v_base_path := v_document.store_id::text || '/nfce/' || v_key;

  if v_store_cnpj is null or v_signed_nfc is null or v_authorized_nfc is null or
     v_signed_info is null or v_signed_ide is null or v_signed_emit is null or
     v_protocol is null or v_model is null or v_series is null or v_number is null or
     v_tp_amb is null or v_cstat is null or v_digest is null or v_protocol_digest is null or
     substring(v_key from 21 for 2) <> '65' or
     substring(v_key from 44 for 1)::integer <> v_expected_digit or
     substring(v_key from 7 for 14) <> v_store_cnpj or
     substring(v_signed_emit from '<CNPJ>([0-9]{14})</CNPJ>') <> v_store_cnpj or
     substring(p_xml_signed from 'Id="NFe([0-9]{44})"') <> v_key or
     substring(v_protocol from '<chNFe>([0-9]{44})</chNFe>') <> v_key or
     v_model <> '65' or v_tp_amb <> v_expected_tp_amb or
     substring(v_protocol from '<tpAmb>([^<]+)</tpAmb>') <> v_expected_tp_amb or
     v_series <> v_document.series or v_number <> v_document.number or
     substring(v_key from 23 for 3)::integer <> v_document.series or
     substring(v_key from 26 for 9)::integer <> v_document.number or
     substring(v_protocol from '<nProt>([^<]+)</nProt>') <> p_protocol or
     v_cstat <> p_sefaz_status or v_digest <> v_protocol_digest or
     v_signed_nfc <> v_authorized_nfc or position('<nfeProc' in p_xml_authorized) = 0 or
     position('<infNFeSupl>' in v_signed_nfc) = 0 or
     position('<qrCode>' in v_signed_nfc) = 0 then
    raise exception 'Resposta SEFAZ nao corresponde a chave, emitente, ambiente, reserva ou XML assinado';
  end if;

  if p_danfce_storage_path is distinct from (v_base_path || '/danfce.pdf') or
     not exists (
       select 1 from storage.objects
       where bucket_id = 'fiscal-documents' and name = v_base_path || '/assinado.xml'
     ) or
     not exists (
       select 1 from storage.objects
       where bucket_id = 'fiscal-documents' and name = v_base_path || '/autorizado.xml'
     ) or
     not exists (
       select 1 from storage.objects
       where bucket_id = 'fiscal-documents' and name = p_danfce_storage_path
     ) then
    raise exception 'XML ou DANFCE nao encontrado no armazenamento fiscal';
  end if;

  update public.fiscal_documents
  set status = 'authorized',
      access_key = p_access_key,
      protocol = p_protocol,
      xml_signed = p_xml_signed,
      xml_authorized = p_xml_authorized,
      xml_signature_status = 'signed',
      sefaz_status = p_sefaz_status,
      sefaz_message = left(coalesce(p_sefaz_message, ''), 2000),
      danfce_storage_path = p_danfce_storage_path,
      authorization_attestation_hash = p_authorization_attestation_hash,
      danfce_sha256 = p_danfce_sha256,
      authorized_at = coalesce(p_authorized_at, now())
  where id = p_document_id;
end;
$$;

create or replace function public.set_nfce_homologation_enabled(p_enabled boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store_id uuid;
  v_config public.fiscal_configurations%rowtype;
  v_cnpj text;
begin
  if p_enabled is null then
    raise exception 'Informe se a homologacao NFC-e deve ser habilitada ou bloqueada';
  end if;
  v_store_id := public.current_store_id();
  if v_store_id is null or auth.uid() is null or not exists (
    select 1 from public.store_members
    where store_id = v_store_id and user_id = auth.uid() and role = 'owner'
  ) then
    raise exception 'Somente o proprietario pode habilitar NFC-e em homologacao';
  end if;
  select * into v_config
  from public.fiscal_configurations
  where store_id = v_store_id
  for update;
  if not found then
    raise exception 'Configuracao fiscal nao encontrada';
  end if;
  if p_enabled is false then
    if exists (
      select 1 from public.fiscal_documents
      where store_id = v_store_id
        and document_type = 'nfce'
        and environment = 'homologacao'
        and status in ('pending', 'transmitting', 'contingency')
    ) then
      raise exception 'Resolva os documentos NFC-e pendentes antes de bloquear homologacao';
    end if;
    update public.fiscal_configurations
    set nfce_enabled = false,
        nfce_environment = 'homologacao',
        nfce_authorization_mode = 'blocked',
        updated_at = now()
    where store_id = v_store_id;
    insert into public.fiscal_audit_logs(store_id, user_id, action, document_type, status, details)
    values (v_store_id, auth.uid(), 'nfce_homologation_blocked', 'nfce', 'blocked',
      'Homologacao NFC-e bloqueada explicitamente pelo proprietario.');
    return;
  end if;

  if v_config.nfe_crt is null or v_config.nfe_crt not in ('1', '2', '3') or
     v_config.nfce_series < 1 or v_config.nfce_next_number < 1 or
     v_config.uf is distinct from 'MA' or
     v_config.ibge_municipality_code !~ '^[0-9]{7}$' then
    raise exception 'Complete CRT, serie, numeracao, UF e codigo IBGE antes de habilitar homologacao';
  end if;
  select regexp_replace(coalesce(cnpj, ''), '[^0-9]', '', 'g')
    into v_cnpj
  from public.stores
  where id = v_store_id
    and nullif(btrim(legal_name), '') is not null
    and nullif(btrim(state_registration), '') is not null
    and nullif(btrim(street), '') is not null
    and nullif(btrim(number), '') is not null
    and nullif(btrim(neighborhood), '') is not null
    and nullif(btrim(city), '') is not null
    and regexp_replace(coalesce(postal_code, ''), '[^0-9]', '', 'g') ~ '^[0-9]{8}$'
    and upper(coalesce(state_code, '')) = 'MA';
  if v_cnpj is null or v_cnpj !~ '^[0-9]{14}$' then
    raise exception 'Complete o cadastro do emitente antes de habilitar homologacao';
  end if;
  if not exists (
    select 1 from public.products p
    where p.store_id = v_store_id and p.status = 'active'
  ) then
    raise exception 'Cadastre pelo menos um produto ativo antes de habilitar homologacao';
  end if;
  if exists (
    select 1
    from public.products p
    left join public.product_nfe_sales_profiles profile on profile.product_id = p.id
    where p.store_id = v_store_id
      and p.status = 'active'
      and (
        profile.product_id is null
        or profile.tax_confirmed_by is null
        or profile.tax_confirmed_at is null
      )
  ) then
    raise exception 'Todos os produtos ativos precisam de perfil fiscal revisado e confirmado';
  end if;
  if exists (
    select 1 from public.fiscal_documents
    where store_id = v_store_id
      and document_type = 'nfce'
      and environment = 'homologacao'
      and status in ('pending', 'transmitting', 'contingency')
  ) then
    raise exception 'Resolva os documentos NFC-e pendentes antes de habilitar homologacao';
  end if;

  update public.fiscal_configurations
  set nfce_enabled = true,
      nfce_environment = 'homologacao',
      nfce_authorization_mode = 'homologacao',
      nfce_production_enabled_at = null,
      nfce_production_enabled_by = null,
      updated_at = now()
  where store_id = v_store_id;
  insert into public.fiscal_audit_logs(store_id, user_id, action, document_type, status, details)
  values (v_store_id, auth.uid(), 'nfce_homologation_enabled', 'nfce', 'homologacao',
    'Proprietario habilitou homologacao NFC-e apos validar cadastro e perfis fiscais.');
end;
$$;

create or replace function public.set_nfce_production_enabled(
  p_enabled boolean,
  p_production_series integer default null,
  p_production_next_number integer default null,
  p_local_production_credentials_confirmed boolean default false
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store_id uuid;
  v_config public.fiscal_configurations%rowtype;
  v_cnpj text;
begin
  if p_enabled is null then
    raise exception 'Informe se a producao NFC-e deve ser habilitada ou bloqueada';
  end if;
  v_store_id := public.current_store_id();
  if v_store_id is null or auth.uid() is null or not exists (
    select 1 from public.store_members
    where store_id = v_store_id and user_id = auth.uid() and role = 'owner'
  ) then
    raise exception 'Somente o proprietario pode alterar o ambiente NFC-e';
  end if;
  select * into v_config
  from public.fiscal_configurations
  where store_id = v_store_id
  for update;
  if not found then
    raise exception 'Configuracao fiscal nao encontrada';
  end if;

  if p_enabled is false then
    if exists (
      select 1 from public.fiscal_documents
      where store_id = v_store_id
        and document_type = 'nfce'
        and environment = 'producao'
        and status in ('pending', 'transmitting', 'contingency')
    ) then
      raise exception 'Resolva os documentos NFC-e pendentes antes de bloquear producao';
    end if;
    update public.fiscal_configurations
    set nfce_authorization_mode = 'blocked',
        nfce_enabled = false,
        nfce_environment = 'homologacao',
        nfce_production_enabled_at = null,
        nfce_production_enabled_by = null,
        updated_at = now()
    where store_id = v_store_id;
    insert into public.fiscal_audit_logs(store_id, user_id, action, document_type, status, details)
    values (v_store_id, auth.uid(), 'nfce_production_blocked', 'nfce', 'blocked',
      'Producao NFC-e bloqueada explicitamente pelo proprietario.');
    return;
  end if;

  if p_local_production_credentials_confirmed is not true or
     p_production_series is null or p_production_series < 1 or p_production_series > 999 or
     p_production_next_number is null or p_production_next_number < 1 then
    raise exception 'Confirme o A1 e CSC de producao local e informe serie e numeracao';
  end if;
  if v_config.nfe_crt is null or v_config.nfe_crt not in ('1', '2', '3') or
     v_config.uf is distinct from 'MA' or
     v_config.ibge_municipality_code !~ '^[0-9]{7}$' then
    raise exception 'CRT, UF MA e codigo IBGE precisam estar configurados';
  end if;

  select regexp_replace(coalesce(cnpj, ''), '[^0-9]', '', 'g')
    into v_cnpj
  from public.stores
  where id = v_store_id
    and nullif(btrim(legal_name), '') is not null
    and nullif(btrim(state_registration), '') is not null
    and nullif(btrim(street), '') is not null
    and nullif(btrim(number), '') is not null
    and nullif(btrim(neighborhood), '') is not null
    and nullif(btrim(city), '') is not null
    and regexp_replace(coalesce(postal_code, ''), '[^0-9]', '', 'g') ~ '^[0-9]{8}$'
    and upper(coalesce(state_code, '')) = 'MA';
  if v_cnpj is null or v_cnpj !~ '^[0-9]{14}$' then
    raise exception 'Complete o cadastro do emitente antes de liberar producao';
  end if;
  if not exists (
    select 1 from public.products p
    where p.store_id = v_store_id and p.status = 'active'
  ) then
    raise exception 'Cadastre pelo menos um produto ativo antes de liberar producao';
  end if;
  if not exists (
    select 1 from public.fiscal_documents
    where store_id = v_store_id
      and document_type = 'nfce'
      and environment = 'homologacao'
      and status = 'authorized'
      and sefaz_status in ('100', '150')
      and authorization_attestation_hash ~ '^[0-9a-f]{64}$'
      and danfce_sha256 ~ '^[0-9a-f]{64}$'
  ) then
    raise exception 'E necessaria uma NFC-e de homologacao autorizada e verificada neste sistema';
  end if;
  if exists (
    select 1 from public.fiscal_documents
    where store_id = v_store_id
      and document_type = 'nfce'
      and environment = 'homologacao'
      and status in ('pending', 'transmitting', 'contingency')
  ) then
    raise exception 'Resolva todos os documentos NFC-e pendentes de homologacao';
  end if;
  if exists (
    select 1 from public.products p
    left join public.product_nfe_sales_profiles profile on profile.product_id = p.id
    where p.store_id = v_store_id
      and p.status = 'active'
      and (
        profile.product_id is null
        or profile.tax_confirmed_by is null
        or profile.tax_confirmed_at is null
      )
  ) then
    raise exception 'Todos os produtos ativos precisam de perfil fiscal revisado e confirmado';
  end if;
  raise exception 'Producao NFC-e bloqueada: o Local Bridge ainda nao valida diretamente a reserva fiscal no Supabase';
end;
$$;

revoke all on function public.reserve_nfce_document(uuid) from public, anon;

revoke all on function public.begin_nfce_transmission(uuid) from public, anon;

revoke all on function public.record_nfce_non_authorized_result(uuid,text,text,text,text,text) from public, anon;

revoke all on function public.record_nfce_authorized_result(uuid,text,text,text,text,text,text,text,timestamptz,text,text) from public, anon, authenticated;

revoke all on function public.set_nfce_homologation_enabled(boolean) from public, anon;

revoke all on function public.set_nfce_production_enabled(boolean,integer,integer,boolean) from public, anon;

grant execute on function public.reserve_nfce_document(uuid) to authenticated;

grant execute on function public.begin_nfce_transmission(uuid) to authenticated;

grant execute on function public.record_nfce_non_authorized_result(uuid,text,text,text,text,text) to authenticated;

grant execute on function public.record_nfce_authorized_result(uuid,text,text,text,text,text,text,text,timestamptz,text,text) to service_role;

grant execute on function public.set_nfce_homologation_enabled(boolean) to authenticated;

grant execute on function public.set_nfce_production_enabled(boolean,integer,integer,boolean) to authenticated;

notify pgrst, 'reload schema';
