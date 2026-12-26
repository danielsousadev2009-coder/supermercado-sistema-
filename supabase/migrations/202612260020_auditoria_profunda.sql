-- 202612260020 — correcoes da auditoria profunda (1.0.18)
--
-- Reserva fiscal: unicidade por ambiente (homologacao nao bloqueia
-- producao), duplicidade SEFAZ nao reciclavel, teto de numeracao sem
-- violar constraint (next = 1000000000 = esgotado).
-- DF-e: evento de cancelamento 110111 atualiza situacao e bloqueia a
-- entrada; manifestacao so com cStat de registro; duplicatas so geram
-- contas se somarem o total (senao conta unica); replay antigo nao
-- rebaixa nota/cursor nem muta entrada feita.
-- CSV: aliquotaCreditoSN no round-trip, merge jsonb preservando chaves
-- extras e a confirmacao tributaria, categoria/marca por caixa.
-- Catalogo: refrigerante CSOSN 500 + CFOP 5102 -> 5405.
-- RLS: financeiro/compras/fornecedores/DF-e/logs fiscais so
-- owner/manager; operador mantem PDV/produtos e clientes (id/nome) para
-- o fiado, sem telefone em massa. fiscal_documents e o perfil
-- tributario do produto continuam legiveis por membros porque o PDV do
-- operador emite NFC-e com eles (reserva e trava sao no servidor).
-- Policy residual de update do bucket legado fiscal-certificates fora.

-- Teto de numeracao: next pode ser 1000000000 (esgotado).
alter table public.fiscal_configurations
  drop constraint if exists fiscal_configurations_nfce_numbering_ceiling;
alter table public.fiscal_configurations
  add constraint fiscal_configurations_nfce_numbering_ceiling
  check (
    nfce_series_homologacao between 1 and 999
    and nfce_series_producao between 1 and 999
    and nfce_next_number_homologacao between 1 and 1000000000
    and nfce_next_number_producao between 1 and 1000000000
  ) not valid;

-- Seed do catalogo: CSOSN 500 exige CFOP 5405/5656/5667/5910.
update public.product_catalog
set cfop = '5405', updated_at = now()
where icms_code = '500' and cfop = '5102';
update public.store_product_catalog
set cfop = '5405', updated_at = now()
where icms_code = '500' and cfop = '5102';
-- Perfis ja criados a partir do seed errado: corrige o CFOP sem derrubar
-- a confirmacao (e correcao do nosso seed, nao mudanca do contador).
update public.product_nfe_sales_profiles
set cfop = '5405', updated_at = now()
where cfop = '5102' and icms->>'csosn' = '500';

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
#variable_conflict use_column
declare
  v_store_id uuid;
  v_config public.fiscal_configurations%rowtype;
  v_document_id uuid;
  v_series integer;
  v_next_number integer;
  v_recycled_id uuid;
  v_recycled_number integer;
  v_unconfirmed text;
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

  v_series := case when p_environment = 'producao'
    then v_config.nfce_series_producao else v_config.nfce_series_homologacao end;
  v_next_number := case when p_environment = 'producao'
    then v_config.nfce_next_number_producao else v_config.nfce_next_number_homologacao end;

  -- next = 1000000000 e o estado "esgotado" (depois de reservar o
  -- 999999999): nao viola constraint e ainda permite reciclar numero
  -- rejeitado; reserva nova nesse estado e barrada mais abaixo.
  if v_config.nfe_crt is null or v_series < 1 or v_series > 999
     or v_next_number < 1 or v_next_number > 1000000000 then
    raise exception
      'Configure CRT, serie (1 a 999) e proxima numeracao da NFC-e (1 a 999999999); numeracao esgotada exige nova serie';
  end if;

  -- A16: nenhum outro documento fiscal ativo/autorizado para a venda
  -- NESTE ambiente (qualquer modelo: NF-e 55 x NFC-e 65 continua
  -- bloqueando). Homologacao autorizada nao bloqueia a producao da
  -- mesma venda.
  if exists (
    select 1 from public.fiscal_documents d
    where d.store_id = v_store_id
      and d.sale_id = p_sale_id
      and d.environment = p_environment
      and d.status in ('pending', 'transmitting', 'authorized', 'contingency')
  ) then
    raise exception
      'Esta venda ja possui documento fiscal pendente ou autorizado; consulte os documentos fiscais';
  end if;

  -- C10: producao exige perfil tributario confirmado e CEST definido
  -- em todos os itens da venda.
  if p_environment = 'producao' then
    select string_agg(i.name, ', ' order by i.name)
      into v_unconfirmed
    from public.sale_items i
    left join public.product_nfe_sales_profiles p on p.product_id = i.product_id
    where i.sale_id = p_sale_id
      and (
        p.product_id is null
        or p.tax_confirmed_by is null
        or p.tax_confirmed_at is null
        or p.cest_applicable is null
        or (p.cest_applicable and coalesce(p.cest, '') !~ '^[0-9]{7}$')
      );
    if v_unconfirmed is not null then
      raise exception
        'Producao NFC-e bloqueada: perfil tributario nao confirmado ou CEST indefinido em: %',
        v_unconfirmed;
    end if;
  end if;

  -- A14: recicla o menor numero rejeitado/nao transmitido da serie/ambiente
  -- (denegado e autorizado nunca reciclam). A linha e reaproveitada para nao
  -- violar a unicidade de numeracao; o historico fica no log de auditoria.
  select d.id, d.number into v_recycled_id, v_recycled_number
  from public.fiscal_documents d
  where d.store_id = v_store_id
    and d.document_type = 'nfce'
    and d.environment = p_environment
    and d.series = v_series
    and d.status in ('rejected', 'not_transmitted')
    -- Denegado e duplicidade (204/205/241/539/573: a chave ja existe na
    -- SEFAZ) nunca reciclam: reusar o numero repetiria a rejeicao.
    and coalesce(d.sefaz_status, '') not in
      ('110', '301', '302', '303', '204', '205', '241', '539', '573')
  order by (d.sale_id = p_sale_id) desc, d.number asc
  limit 1
  for update;

  if v_recycled_id is not null then
    insert into public.fiscal_audit_logs(
      store_id, user_id, action, document_type, document_number, status, details
    )
    select v_store_id, auth.uid(), 'nfce_number_recycled', 'nfce',
           v_series::text || '/' || v_recycled_number::text, d.status,
           'Numero reciclado apos ' || d.status ||
             coalesce(' (cStat ' || d.sefaz_status || ')', '') ||
             '; venda anterior ' || coalesce(d.sale_id::text, 'desconhecida')
    from public.fiscal_documents d
    where d.id = v_recycled_id;

    update public.fiscal_documents
    set sale_id = p_sale_id,
        status = 'transmitting',
        access_key = null,
        protocol = null,
        qr_code = null,
        xml_signed = null,
        xml_authorized = null,
        xml_signature_status = 'not_signed',
        sefaz_status = 'not_transmitted',
        sefaz_message = null,
        sefaz_error_code = null,
        danfe_storage_path = null,
        authorization_attestation_hash = null,
        danfe_sha256 = null,
        sale_snapshot = public.fiscal_sale_snapshot(p_sale_id),
        reconciliation_status = 'not_reconciled',
        reconciled_at = null,
        reconciliation_source = null,
        transmitted_at = null,
        authorized_at = null,
        created_at = now()
    where id = v_recycled_id;

    return query select v_recycled_id, v_series, v_recycled_number;
    return;
  end if;

  if v_next_number > 999999999 then
    raise exception
      'Numeracao NFC-e esgotada nesta serie (999999999 ja reservado); configure uma nova serie';
  end if;

  if exists (
    select 1 from public.fiscal_documents d
    where d.store_id = v_store_id
      and d.document_type = 'nfce'
      and d.environment = p_environment
      and d.series = v_series
      and d.number = v_next_number
  ) then
    raise exception 'A numeracao NFC-e ja foi reservada; atualize o proximo numero antes de tentar novamente';
  end if;

  insert into public.fiscal_documents(
    store_id, sale_id, document_type, environment, status, series, number,
    xml_signature_status, sefaz_status, sale_snapshot
  )
  values (
    v_store_id, p_sale_id, 'nfce', p_environment, 'transmitting',
    v_series, v_next_number,
    'not_signed', 'not_transmitted', public.fiscal_sale_snapshot(p_sale_id)
  )
  returning id into v_document_id;

  update public.fiscal_configurations
  set nfce_next_number = v_next_number + 1,
      nfce_next_number_homologacao = case when p_environment = 'homologacao'
        then v_next_number + 1 else nfce_next_number_homologacao end,
      nfce_next_number_producao = case when p_environment = 'producao'
        then v_next_number + 1 else nfce_next_number_producao end,
      updated_at = now()
  where store_id = v_store_id;

  return query select v_document_id, v_series, v_next_number;
end;
$$;

create or replace function public.reserve_nfe_homologation_document(p_sale_id uuid)
returns table(document_id uuid, series integer, number integer)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_store_id uuid;
  v_config public.fiscal_configurations%rowtype;
  v_document_id uuid;
  v_recycled_id uuid;
  v_recycled_number integer;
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
  -- Unicidade por ambiente: producao NFC-e nao bloqueia o teste NF-e de
  -- homologacao (e vice-versa); mesmo ambiente continua bloqueando.
  if exists (
    select 1 from public.fiscal_documents d
    where d.store_id = v_store_id
      and d.sale_id = p_sale_id
      and d.environment = 'homologacao'
      and d.status in ('pending', 'transmitting', 'authorized', 'contingency')
  ) then
    raise exception
      'Esta venda ja possui documento fiscal pendente ou autorizado; consulte os documentos fiscais';
  end if;

  select d.id, d.number into v_recycled_id, v_recycled_number
  from public.fiscal_documents d
  where d.store_id = v_store_id
    and d.document_type = 'nfe'
    and d.environment = 'homologacao'
    and d.series = v_config.nfe_series
    and d.status in ('rejected', 'not_transmitted')
    and coalesce(d.sefaz_status, '') not in
      ('110', '301', '302', '303', '204', '205', '241', '539', '573')
  order by (d.sale_id = p_sale_id) desc, d.number asc
  limit 1
  for update;

  if v_recycled_id is not null then
    insert into public.fiscal_audit_logs(
      store_id, user_id, action, document_type, document_number, status, details
    )
    select v_store_id, auth.uid(), 'nfe_number_recycled', 'nfe',
           v_config.nfe_series::text || '/' || v_recycled_number::text, d.status,
           'Numero reciclado apos ' || d.status ||
             coalesce(' (cStat ' || d.sefaz_status || ')', '')
    from public.fiscal_documents d
    where d.id = v_recycled_id;

    update public.fiscal_documents
    set sale_id = p_sale_id,
        status = 'transmitting',
        access_key = null,
        protocol = null,
        qr_code = null,
        xml_signed = null,
        xml_authorized = null,
        xml_signature_status = 'not_signed',
        sefaz_status = 'not_transmitted',
        sefaz_message = null,
        sefaz_error_code = null,
        danfe_storage_path = null,
        authorization_attestation_hash = null,
        danfe_sha256 = null,
        sale_snapshot = public.fiscal_sale_snapshot(p_sale_id),
        reconciliation_status = 'not_reconciled',
        reconciled_at = null,
        reconciliation_source = null,
        transmitted_at = null,
        authorized_at = null,
        created_at = now()
    where id = v_recycled_id;

    return query select v_recycled_id, v_config.nfe_series, v_recycled_number;
    return;
  end if;

  if exists (
    select 1 from public.fiscal_documents d
    where d.store_id = v_store_id
      and d.document_type = 'nfe'
      and d.environment = 'homologacao'
      and d.series = v_config.nfe_series
      and d.number = v_config.nfe_next_number
  ) then
    raise exception 'A numeracao NF-e ja foi reservada; atualize o proximo numero antes de tentar novamente';
  end if;

  insert into public.fiscal_documents(
    store_id, sale_id, document_type, environment, status, series, number,
    xml_signature_status, sefaz_status, sale_snapshot
  )
  values (
    v_store_id, p_sale_id, 'nfe', 'homologacao', 'transmitting',
    v_config.nfe_series, v_config.nfe_next_number,
    'not_signed', 'not_transmitted', public.fiscal_sale_snapshot(p_sale_id)
  )
  returning id into v_document_id;

  update public.fiscal_configurations
  set nfe_next_number = nfe_next_number + 1,
      updated_at = now()
  where store_id = v_store_id;

  return query select v_document_id, v_config.nfe_series, v_config.nfe_next_number;
end;
$$;

create or replace function public.record_incoming_nfe_manifestation(
  p_note_id uuid,
  p_type text,
  p_cstat text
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
  if v_store_id is null or not exists (
    select 1 from public.store_members m
    where m.store_id = v_store_id and m.user_id = auth.uid() and m.role = 'owner'
  ) then
    raise exception 'Somente o proprietário pode manifestar notas recebidas';
  end if;
  if p_type not in ('ciencia', 'confirmacao', 'desconhecimento', 'naoRealizada') then
    raise exception 'Tipo de manifestação inválido';
  end if;
  -- So cStat de registro (135/136) ou duplicidade do mesmo evento (573,
  -- sucesso idempotente) grava manifestacao; outro cStat nao marca a nota.
  if coalesce(btrim(p_cstat), '') not in ('135', '136', '573') then
    raise exception
      'Manifestação não registrada pela SEFAZ (cStat %); a nota não foi marcada como manifestada',
      coalesce(nullif(btrim(p_cstat), ''), 'sem resposta');
  end if;
  update public.incoming_nfe_notes
  set manifestation_status = p_type,
      manifestation_cstat = nullif(btrim(coalesce(p_cstat, '')), ''),
      manifestation_at = now(),
      status = case when p_type in ('desconhecimento', 'naoRealizada')
                      and status in ('pendente', 'conferida')
                    then 'ignorada' else status end,
      updated_at = now()
  where id = p_note_id and store_id = v_store_id;
  if not found then
    raise exception 'Nota recebida não encontrada nesta loja';
  end if;
end;
$$;

create or replace function public.store_incoming_nfe_distribution(
  p_environment text,
  p_ult_nsu text,
  p_max_nsu text,
  p_tem_mais boolean,
  p_items jsonb,
  p_update_sync boolean default true
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store_id uuid;
  v_inserted integer := 0;
  v_item jsonb;
  v_parsed jsonb;
  v_note_id uuid;
  v_line jsonb;
begin
  v_store_id := public.current_store_id();
  if v_store_id is null then
    raise exception 'Estabelecimento nao encontrado';
  end if;
  if not exists (
    select 1 from public.store_members
    where store_id = v_store_id and user_id = auth.uid() and role = 'owner'
  ) then
    raise exception 'Apenas o proprietario pode sincronizar documentos fiscais';
  end if;
  if p_environment not in ('homologacao', 'producao') then
    raise exception 'Ambiente DF-e invalido';
  end if;
  if p_ult_nsu is null or p_ult_nsu !~ '^[0-9]{15}$'
     or p_max_nsu is null or p_max_nsu !~ '^[0-9]{15}$' then
    raise exception 'NSU retornado pela SEFAZ invalido';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array'
     or jsonb_array_length(p_items) > 50 or p_tem_mais is null then
    raise exception 'Pagina DF-e invalida';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_items) as entries(item)
    where coalesce(item->>'nsu', '') !~ '^[0-9]{1,15}$'
       or coalesce(item->>'schema', '') not in ('resNFe', 'procNFe', 'resEvento', 'procEventoNFe')
       or coalesce(item->>'xmlComprimido', '') !~ '^[A-Za-z0-9+/]+={0,2}$'
  ) then
    raise exception 'A pagina contem documento DF-e invalido';
  end if;

  insert into public.incoming_fiscal_documents (
    store_id, environment, nsu, document_schema, access_key, model,
    issuer_cnpj, issuer_name, total, issued_at, situation,
    event_type, event_description, event_at, compressed_xml
  )
  select
    v_store_id, p_environment, lpad(item->>'nsu', 15, '0'), item->>'schema',
    nullif(item->>'chaveNfe', ''), nullif(item->>'mod', ''),
    nullif(item->>'emitenteCnpj', ''), nullif(item->>'emitenteNome', ''),
    case when coalesce(item->>'valorTotal', '') ~ '^[0-9]+([.][0-9]+)?$'
      then (item->>'valorTotal')::numeric(14,2) else null end,
    nullif(item->>'dataEmissao', ''), nullif(item->>'situacao', ''),
    nullif(item->>'tipoEvento', ''), nullif(item->>'descricaoEvento', ''),
    nullif(item->>'dataEvento', ''), item->>'xmlComprimido'
  from jsonb_array_elements(p_items) as entries(item)
  on conflict (store_id, environment, nsu) do nothing;
  get diagnostics v_inserted = row_count;

  for v_item in select value from jsonb_array_elements(p_items)
  loop
    v_parsed := v_item->'parsed';
    if v_parsed is null or jsonb_typeof(v_parsed) <> 'object'
       or coalesce(v_parsed->>'accessKey', '') !~ '^[0-9]{44}$' then
      continue;
    end if;

    -- Evento de cancelamento do emitente (110111): atualiza a situacao
    -- da nota (bloqueia a entrada) mesmo se a nota ja entrou; nunca
    -- mexe em itens/compra. Se a nota ainda nao existe, o documento do
    -- evento fica em incoming_fiscal_documents e a nota nasce cancelada
    -- quando o resumo/XML chegar (ver insert abaixo).
    if coalesce(v_item->>'schema', '') in ('resEvento', 'procEventoNFe') then
      if v_parsed->>'eventType' = '110111' then
        update public.incoming_nfe_notes
        set situation = '3', updated_at = now()
        where store_id = v_store_id
          and environment = p_environment
          and access_key = v_parsed->>'accessKey';
      end if;
      continue;
    end if;
    if coalesce(v_item->>'schema', '') not in ('resNFe', 'procNFe') then
      continue;
    end if;

    insert into public.incoming_nfe_notes (
      store_id, environment, access_key, nsu, document_schema, situation,
      issuer_cnpj, issuer_name, recipient_cnpj, number, series, issued_at,
      total, products_total, freight, discount, installments,
      summary_xml_compressed, full_xml_compressed
    ) values (
      v_store_id, p_environment, v_parsed->>'accessKey',
      lpad(v_item->>'nsu', 15, '0'), v_item->>'schema',
      case when exists (
        select 1 from public.incoming_fiscal_documents ev
        where ev.store_id = v_store_id
          and ev.environment = p_environment
          and ev.access_key = v_parsed->>'accessKey'
          and ev.event_type = '110111'
      ) then '3' else nullif(v_parsed->>'situation', '') end,
      nullif(v_parsed->>'issuerCnpj', ''), nullif(v_parsed->>'issuerName', ''),
      nullif(v_parsed->>'recipientCnpj', ''),
      nullif(v_parsed->>'number', ''), nullif(v_parsed->>'series', ''),
      case when coalesce(v_parsed->>'issuedAt', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
        then (v_parsed->>'issuedAt')::timestamptz else null end,
      nullif(v_parsed->>'total', '')::numeric(14,2),
      nullif(v_parsed->>'productsTotal', '')::numeric(14,2),
      coalesce(nullif(v_parsed->>'freight', '')::numeric(14,2), 0),
      coalesce(nullif(v_parsed->>'discount', '')::numeric(14,2), 0),
      coalesce(v_parsed->'installments', '[]'::jsonb),
      case when v_item->>'schema' = 'resNFe' then v_item->>'xmlComprimido' end,
      case when v_item->>'schema' = 'procNFe' then v_item->>'xmlComprimido' end
    )
    on conflict (store_id, environment, access_key) do update
    set nsu = greatest(incoming_nfe_notes.nsu, excluded.nsu),
        document_schema = case
          when incoming_nfe_notes.status = 'entrada_feita'
            then incoming_nfe_notes.document_schema
          when excluded.document_schema = 'procNFe' then 'procNFe'
          else incoming_nfe_notes.document_schema end,
        -- Cancelada (3) nunca volta a autorizada por replay; replay com
        -- NSU menor nao rebaixa a situacao conhecida.
        situation = case
          when incoming_nfe_notes.situation = '3' then '3'
          when excluded.situation = '3' then '3'
          when excluded.nsu < incoming_nfe_notes.nsu
            then incoming_nfe_notes.situation
          else coalesce(excluded.situation, incoming_nfe_notes.situation) end,
        issuer_cnpj = coalesce(excluded.issuer_cnpj, incoming_nfe_notes.issuer_cnpj),
        issuer_name = coalesce(excluded.issuer_name, incoming_nfe_notes.issuer_name),
        recipient_cnpj = coalesce(excluded.recipient_cnpj, incoming_nfe_notes.recipient_cnpj),
        number = coalesce(excluded.number, incoming_nfe_notes.number),
        series = coalesce(excluded.series, incoming_nfe_notes.series),
        issued_at = coalesce(excluded.issued_at, incoming_nfe_notes.issued_at),
        total = coalesce(excluded.total, incoming_nfe_notes.total),
        products_total = coalesce(excluded.products_total, incoming_nfe_notes.products_total),
        freight = case
          when incoming_nfe_notes.status = 'entrada_feita'
            or excluded.nsu < incoming_nfe_notes.nsu
            then incoming_nfe_notes.freight else excluded.freight end,
        discount = case
          when incoming_nfe_notes.status = 'entrada_feita'
            or excluded.nsu < incoming_nfe_notes.nsu
            then incoming_nfe_notes.discount else excluded.discount end,
        installments = case when jsonb_array_length(excluded.installments) > 0
          then excluded.installments else incoming_nfe_notes.installments end,
        summary_xml_compressed = coalesce(
          excluded.summary_xml_compressed, incoming_nfe_notes.summary_xml_compressed),
        full_xml_compressed = coalesce(
          excluded.full_xml_compressed, incoming_nfe_notes.full_xml_compressed),
        updated_at = now()
    returning id into v_note_id;

    if v_item->>'schema' = 'procNFe'
       and jsonb_typeof(v_parsed->'items') = 'array'
       and not exists (
         select 1 from public.incoming_nfe_notes done
         where done.id = v_note_id
           and (done.status = 'entrada_feita'
                or lpad(v_item->>'nsu', 15, '0') < done.nsu)
       ) then
      for v_line in select value from jsonb_array_elements(v_parsed->'items')
      loop
        insert into public.incoming_nfe_items (
          store_id, note_id, item_number, supplier_code, ean, description,
          ncm, cest, cfop, unit, quantity, unit_cost, total, discount, tax
        ) values (
          v_store_id, v_note_id,
          coalesce(nullif(v_line->>'itemNumber', '')::integer, 1),
          nullif(v_line->>'supplierCode', ''),
          case when coalesce(v_line->>'ean', '') ~ '^[0-9]{8}$|^[0-9]{12,14}$'
            then v_line->>'ean' end,
          coalesce(nullif(v_line->>'description', ''), 'Produto sem descrição'),
          case when coalesce(v_line->>'ncm', '') ~ '^[0-9]{8}$' then v_line->>'ncm' end,
          case when coalesce(v_line->>'cest', '') ~ '^[0-9]{7}$' then v_line->>'cest' end,
          case when coalesce(v_line->>'cfop', '') ~ '^[0-9]{4}$' then v_line->>'cfop' end,
          coalesce(nullif(v_line->>'unit', ''), 'UN'),
          greatest(coalesce(nullif(v_line->>'quantity', '')::numeric, 0), 0.0001),
          greatest(coalesce(nullif(v_line->>'unitCost', '')::numeric, 0), 0),
          greatest(coalesce(nullif(v_line->>'total', '')::numeric, 0), 0),
          coalesce(nullif(v_line->>'discount', '')::numeric, 0),
          coalesce(v_line->'tax', '{}'::jsonb)
        )
        on conflict (note_id, item_number) do update
        set supplier_code = excluded.supplier_code,
            ean = excluded.ean,
            description = excluded.description,
            ncm = excluded.ncm,
            cest = excluded.cest,
            cfop = excluded.cfop,
            unit = excluded.unit,
            quantity = excluded.quantity,
            unit_cost = excluded.unit_cost,
            total = excluded.total,
            discount = excluded.discount,
            tax = excluded.tax;
      end loop;
    end if;
  end loop;

  -- Download por chave (ciencia) nao toca o cursor NSU nem o cooldown.
  if coalesce(p_update_sync, true) then
  insert into public.fiscal_dfe_sync_state (
    store_id, environment, last_nsu, max_nsu, has_more, last_synced_at,
    last_cstat, last_error, next_allowed_at
  ) values (
    v_store_id, p_environment, p_ult_nsu, p_max_nsu, p_tem_mais, now(),
    case when jsonb_array_length(p_items) = 0 and not p_tem_mais
      then '137' else '138' end,
    null,
    case when jsonb_array_length(p_items) = 0 and not p_tem_mais
      then now() + interval '1 hour' else null end
  )
  on conflict (store_id, environment) do update
  set last_nsu = greatest(fiscal_dfe_sync_state.last_nsu, excluded.last_nsu),
      max_nsu = greatest(fiscal_dfe_sync_state.max_nsu, excluded.max_nsu),
      -- Replay de pagina antiga nao rebaixa o cursor nem o cooldown.
      has_more = case when excluded.last_nsu >= fiscal_dfe_sync_state.last_nsu
        then excluded.has_more else fiscal_dfe_sync_state.has_more end,
      last_synced_at = case when excluded.last_nsu >= fiscal_dfe_sync_state.last_nsu
        then now() else fiscal_dfe_sync_state.last_synced_at end,
      last_cstat = case when excluded.last_nsu >= fiscal_dfe_sync_state.last_nsu
        then excluded.last_cstat else fiscal_dfe_sync_state.last_cstat end,
      last_error = case when excluded.last_nsu >= fiscal_dfe_sync_state.last_nsu
        then null else fiscal_dfe_sync_state.last_error end,
      next_allowed_at = case when excluded.last_nsu >= fiscal_dfe_sync_state.last_nsu
        then excluded.next_allowed_at else fiscal_dfe_sync_state.next_allowed_at end,
      updated_at = now();
  end if;

  return v_inserted;
end;
$$;

create or replace function public.confirm_incoming_nfe_entry(
  p_note_id uuid,
  p_item_matches jsonb default '[]'::jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store_id uuid;
  v_note public.incoming_nfe_notes%rowtype;
  v_supplier_id uuid;
  v_purchase_id uuid;
  v_item public.incoming_nfe_items%rowtype;
  v_match jsonb;
  v_product_id uuid;
  v_product record;
  v_quantity numeric(12,3);
  v_unit_cost numeric(12,2);
  v_line_total numeric(12,2);
  v_total numeric(12,2) := 0;
  v_installment jsonb;
  v_installments_total numeric(12,2) := 0;
  v_installments_invalid integer := 0;
  v_installments_first_due date;
begin
  v_store_id := public.current_store_id();
  if v_store_id is null or not exists (
    select 1 from public.store_members m
    where m.store_id = v_store_id and m.user_id = auth.uid()
      and m.role in ('owner', 'manager')
  ) then
    raise exception 'Somente proprietários e gerentes podem dar entrada em notas recebidas';
  end if;
  if p_item_matches is null or jsonb_typeof(p_item_matches) <> 'array' then
    raise exception 'Vínculos de produtos inválidos';
  end if;

  select * into v_note
  from public.incoming_nfe_notes
  where id = p_note_id and store_id = v_store_id
  for update;
  if not found then
    raise exception 'Nota recebida não encontrada nesta loja';
  end if;
  if v_note.status = 'entrada_feita' and v_note.purchase_id is not null then
    return v_note.purchase_id;
  end if;
  if v_note.status = 'ignorada' then
    raise exception 'Esta nota foi ignorada; volte o status para pendente antes da entrada';
  end if;
  if v_note.document_schema <> 'procNFe' then
    raise exception 'Baixe o XML completo da nota (ciência da operação) antes da entrada';
  end if;
  if v_note.environment <> 'producao' then
    raise exception 'Nota de homologação não entra em estoque nem no financeiro real';
  end if;
  if v_note.situation is distinct from '1' then
    raise exception 'Nota sem situação autorizada confirmada (cancelada, denegada ou desconhecida) não pode entrar em estoque';
  end if;
  if v_note.recipient_cnpj is not null and exists (
    select 1 from public.stores st
    where st.id = v_store_id
      and regexp_replace(coalesce(st.cnpj, ''), '[^0-9]', '', 'g')
          <> regexp_replace(v_note.recipient_cnpj, '[^0-9]', '', 'g')
  ) then
    raise exception 'O destinatário desta nota não é o CNPJ da loja';
  end if;
  if not exists (select 1 from public.incoming_nfe_items where note_id = v_note.id) then
    raise exception 'A nota não tem itens interpretados para entrada';
  end if;

  -- Fornecedor: casa pelo CNPJ; cria se ainda não existir.
  select id into v_supplier_id
  from public.suppliers
  where store_id = v_store_id
    and document = v_note.issuer_cnpj
  limit 1;
  if v_supplier_id is null then
    insert into public.suppliers (store_id, name, document)
    values (
      v_store_id,
      coalesce(nullif(btrim(v_note.issuer_name), ''), 'Fornecedor ' || coalesce(v_note.issuer_cnpj, '')),
      nullif(v_note.issuer_cnpj, '')
    )
    returning id into v_supplier_id;
  end if;

  insert into public.purchases (
    store_id, supplier_id, invoice_number, total, paid_amount, notes, user_id
  ) values (
    v_store_id, v_supplier_id,
    coalesce(v_note.number, right(v_note.access_key, 9)),
    0, 0,
    'Entrada automática DF-e — chave ' || v_note.access_key,
    auth.uid()
  )
  returning id into v_purchase_id;

  for v_item in
    select * from public.incoming_nfe_items
    where note_id = v_note.id
    order by item_number
  loop
    select value into v_match
    from jsonb_array_elements(p_item_matches)
    where value->>'item_id' = v_item.id::text
    limit 1;
    v_product_id := nullif(coalesce(v_match->>'product_id', ''), '')::uuid;

    if v_product_id is null and v_item.ean is not null then
      select id into v_product_id
      from public.products
      where store_id = v_store_id and barcode = v_item.ean
      limit 1;
    end if;
    if v_product_id is null and v_item.supplier_code is not null then
      select product_id into v_product_id
      from public.supplier_product_links
      where store_id = v_store_id
        and supplier_id = v_supplier_id
        and supplier_code = v_item.supplier_code;
    end if;

    if v_product_id is null then
      if coalesce((v_match->>'create_product')::boolean, true) is not true then
        raise exception 'Item "%" sem produto vinculado; vincule ou autorize o cadastro',
          v_item.description;
      end if;
      insert into public.products (
        store_id, name, barcode, unit, cost_price, sale_price, stock, status
      ) values (
        v_store_id, v_item.description, v_item.ean,
        coalesce(nullif(v_item.unit, ''), 'UN'),
        round(v_item.unit_cost, 2), 0, 0, 'active'
      )
      returning id into v_product_id;
      -- Perfil pré-preenchido da nota, sempre sem confirmação (C10).
      insert into public.product_nfe_sales_profiles (
        product_id, ncm, cest, cest_applicable, cfop, origin,
        icms, pis, cofins, ipi, tax_confirmed_by, tax_confirmed_at
      ) values (
        v_product_id, v_item.ncm, v_item.cest, v_item.cest is not null, null,
        nullif(v_item.tax->'icms'->>'origem', ''),
        case when jsonb_typeof(v_item.tax->'icms') = 'object' then v_item.tax->'icms' end,
        case when jsonb_typeof(v_item.tax->'pis') = 'object' then v_item.tax->'pis' end,
        case when jsonb_typeof(v_item.tax->'cofins') = 'object' then v_item.tax->'cofins' end,
        case when jsonb_typeof(v_item.tax->'ipi') = 'object' then v_item.tax->'ipi' end,
        null, null
      )
      on conflict (product_id) do nothing;
      update public.incoming_nfe_items
      set product_id = v_product_id, match_via = 'created'
      where id = v_item.id;
    else
      update public.incoming_nfe_items
      set product_id = v_product_id,
          match_via = case
            when v_match->>'product_id' is not null then 'manual'
            when v_item.ean is not null then 'ean'
            else 'supplier_code' end
      where id = v_item.id;
    end if;

    if v_item.supplier_code is not null then
      insert into public.supplier_product_links (
        store_id, supplier_id, supplier_code, product_id
      ) values (v_store_id, v_supplier_id, v_item.supplier_code, v_product_id)
      on conflict (store_id, supplier_id, supplier_code) do update
      set product_id = excluded.product_id, updated_at = now();
    end if;

    select id, stock, cost_price, status into v_product
    from public.products
    where id = v_product_id and store_id = v_store_id
    for update;
    if not found then
      raise exception 'Produto vinculado não encontrado nesta loja';
    end if;
    if v_product.status <> 'active' then
      raise exception 'Não é possível dar entrada em produto inativo';
    end if;
    if v_product.stock < 0 then
      raise exception 'Corrija o estoque negativo do produto antes da entrada';
    end if;

    v_quantity := round(v_item.quantity, 3);
    v_unit_cost := round(v_item.unit_cost, 2);
    v_line_total := round(v_quantity * v_unit_cost, 2);
    v_total := v_total + v_line_total;

    insert into public.purchase_items (
      store_id, purchase_id, product_id, quantity, unit_cost, line_total
    ) values (
      v_store_id, v_purchase_id, v_product_id, v_quantity, v_unit_cost, v_line_total
    )
    on conflict (purchase_id, product_id) do update
    set quantity = purchase_items.quantity + excluded.quantity,
        line_total = purchase_items.line_total + excluded.line_total,
        unit_cost = round(
          (purchase_items.line_total + excluded.line_total)
          / (purchase_items.quantity + excluded.quantity), 2);

    -- Estoque e custo médio; preço de venda nunca muda na entrada.
    update public.products
    set stock = stock + v_quantity,
        cost_price = case
          when stock = 0 then v_unit_cost
          else round(((stock * cost_price) + (v_quantity * v_unit_cost))
                     / (stock + v_quantity), 2)
        end,
        updated_at = now()
    where id = v_product_id and store_id = v_store_id;

    insert into public.stock_movements (
      product_id, type, quantity, unit_cost, reason, reference, user_id
    ) values (
      v_product_id, 'entry', v_quantity, v_unit_cost,
      'Entrada de nota DF-e', v_purchase_id::text, auth.uid()
    );
  end loop;

  -- Total da compra e o da nota (vNF, com frete/desconto), nao so a soma
  -- dos itens; sem vNF, fica a soma dos itens.
  v_total := round(coalesce(nullif(v_note.total, 0), v_total), 2);
  update public.purchases set total = v_total where id = v_purchase_id;

  -- Duplicatas so viram contas a pagar se TODAS forem validas (valor > 0,
  -- vencimento valido) e somarem o total da nota. Divergiu ou nao ha
  -- duplicata: conta unica do total (nunca parcela impagavel nem compra
  -- sem conta), com aviso nas observacoes da compra.
  select coalesce(sum(case
           when coalesce(value->>'amount', '') ~ '^[0-9]+([.][0-9]{1,2})?$'
             then (value->>'amount')::numeric else 0 end), 0),
         count(*) filter (where
           coalesce(value->>'amount', '') !~ '^[0-9]+([.][0-9]{1,2})?$'
           or (value->>'amount')::numeric <= 0
           or coalesce(value->>'dueDate', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
         min(case when coalesce(value->>'dueDate', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
           then (value->>'dueDate')::date end)
  into v_installments_total, v_installments_invalid, v_installments_first_due
  from jsonb_array_elements(coalesce(v_note.installments, '[]'::jsonb));
  if v_total > 0 and v_installments_total = v_total
     and v_installments_invalid = 0
     and jsonb_array_length(coalesce(v_note.installments, '[]'::jsonb)) > 0 then
    for v_installment in select value from jsonb_array_elements(v_note.installments)
    loop
      insert into public.accounts_payable (
        store_id, purchase_id, due_date, amount
      ) values (
        v_store_id, v_purchase_id,
        (v_installment->>'dueDate')::date,
        (v_installment->>'amount')::numeric
      );
    end loop;
  elsif v_total > 0 then
    insert into public.accounts_payable (
      store_id, purchase_id, due_date, amount
    ) values (
      v_store_id, v_purchase_id,
      coalesce(v_installments_first_due, current_date),
      v_total
    );
    update public.purchases
    set notes = trim(both ' ' from coalesce(notes, '') ||
      ' Conta única gerada: duplicatas da nota ausentes ou divergentes do total; confira o vencimento.')
    where id = v_purchase_id;
  end if;

  update public.incoming_nfe_notes
  set status = 'entrada_feita',
      supplier_id = v_supplier_id,
      purchase_id = v_purchase_id,
      entry_confirmed_by = auth.uid(),
      entry_confirmed_at = now(),
      updated_at = now()
  where id = v_note.id;

  return v_purchase_id;
end;
$$;

create or replace function public.import_products_spreadsheet(
  p_filename text,
  p_rows jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store_id uuid;
  v_import_id uuid;
  v_item record;
  v_row jsonb;
  v_row_number integer;
  v_name text;
  v_barcode text;
  v_internal_code text;
  v_category_id uuid;
  v_brand_id uuid;
  v_product_id uuid;
  v_existing_id uuid;
  v_unit text;
  v_weighed boolean;
  v_origin text;
  v_created integer := 0;
  v_updated integer := 0;
  v_errors integer := 0;
  v_error_rows jsonb := '[]'::jsonb;
  v_icms jsonb;
  v_pis jsonb;
  v_cofins jsonb;
  v_has_fiscal boolean;
  v_profile record;
  v_fiscal_changed boolean;
begin
  v_store_id := public.current_store_id();
  if v_store_id is null or not exists (
    select 1
    from public.store_members m
    where m.store_id = v_store_id
      and m.user_id = auth.uid()
      and m.role in ('owner', 'manager')
  ) then
    raise exception 'Somente proprietários e gerentes podem importar produtos';
  end if;
  if p_filename is null or btrim(p_filename) = '' then
    raise exception 'Nome do arquivo obrigatório';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array'
     or jsonb_array_length(p_rows) = 0
     or jsonb_array_length(p_rows) > 10000 then
    raise exception 'A importação deve conter entre 1 e 10000 linhas';
  end if;

  insert into public.product_imports(store_id, filename, status, total_rows, user_id)
  values (v_store_id, btrim(p_filename), 'processing', jsonb_array_length(p_rows), auth.uid())
  returning id into v_import_id;

  for v_item in
    select rows.value, rows.ordinality
    from jsonb_array_elements(p_rows) with ordinality as rows(value, ordinality)
  loop
    v_row := v_item.value;
    v_row_number := coalesce(nullif(v_row->>'linha', '')::integer,
      v_item.ordinality::integer + 1);
    begin
      if jsonb_typeof(v_row) is distinct from 'object' then
        raise exception 'Linha deve ser um objeto';
      end if;
      v_name := nullif(btrim(v_row->>'nome'), '');
      if v_name is null then
        raise exception 'Descrição obrigatória';
      end if;
      v_barcode := nullif(regexp_replace(coalesce(v_row->>'codigo_barras', ''), '\D', '', 'g'), '');
      if v_barcode is not null and v_barcode !~ '^[0-9]{8}$|^[0-9]{12,14}$' then
        raise exception 'EAN/código de barras inválido: %', v_barcode;
      end if;
      v_internal_code := nullif(btrim(v_row->>'codigo_interno'), '');
      v_origin := nullif(btrim(coalesce(v_row->>'origem_mercadoria', '')), '');
      if v_origin is not null and v_origin !~ '^[0-8]$' then
        raise exception 'Origem da mercadoria deve ser um código de 0 a 8: %', v_origin;
      end if;
      if coalesce(nullif(v_row->>'preco_custo', '')::numeric, 0) < 0
         or coalesce(nullif(v_row->>'preco_venda', '')::numeric, 0) < 0
         or coalesce(nullif(v_row->>'estoque', '')::numeric, 0) < 0
         or coalesce(nullif(v_row->>'estoque_minimo', '')::numeric, 0) < 0 then
        raise exception 'Preço e estoque não podem ser negativos';
      end if;
      if coalesce(nullif(v_row->>'aliquota_icms', '')::numeric, 0) not between 0 and 100
         or coalesce(nullif(v_row->>'aliquota_credito_sn', '')::numeric, 0) not between 0 and 100
         or coalesce(nullif(v_row->>'aliquota_pis', '')::numeric, 0) not between 0 and 100
         or coalesce(nullif(v_row->>'aliquota_cofins', '')::numeric, 0) not between 0 and 100 then
        raise exception 'Alíquota deve ficar entre 0 e 100';
      end if;
      v_weighed := case
        when nullif(btrim(coalesce(v_row->>'produto_pesavel', '')), '') is null
          then null
        else lower(btrim(v_row->>'produto_pesavel'))
          = any (array['1', 'true', 'sim', 's', 'kg'])
      end;
      v_unit := case
        when v_weighed then 'KG'
        else upper(nullif(btrim(coalesce(v_row->>'unidade', '')), ''))
      end;

      -- Categoria/marca duplicada so por caixa reaproveita a existente.
      v_category_id := null;
      if nullif(btrim(v_row->>'categoria'), '') is not null then
        select id into v_category_id from public.categories
        where store_id = v_store_id
          and lower(btrim(name)) = lower(btrim(v_row->>'categoria'))
        order by created_at limit 1;
        if v_category_id is null then
          insert into public.categories(store_id, name)
          values (v_store_id, btrim(v_row->>'categoria'))
          on conflict (store_id, name) do update set name = excluded.name
          returning id into v_category_id;
        end if;
      end if;
      v_brand_id := null;
      if nullif(btrim(v_row->>'marca'), '') is not null then
        select id into v_brand_id from public.brands
        where store_id = v_store_id
          and lower(btrim(name)) = lower(btrim(v_row->>'marca'))
        order by created_at limit 1;
        if v_brand_id is null then
          insert into public.brands(store_id, name)
          values (v_store_id, btrim(v_row->>'marca'))
          on conflict (store_id, name) do update set name = excluded.name
          returning id into v_brand_id;
        end if;
      end if;

      -- Casa por EAN, depois código interno e, sem os dois, por
      -- nome+marca únicos (reimportar não duplica produto sem código).
      v_existing_id := null;
      if v_barcode is not null then
        select p.id into v_existing_id
        from public.products p
        where p.store_id = v_store_id and p.barcode = v_barcode;
      end if;
      if v_existing_id is null and v_internal_code is not null then
        select p.id into v_existing_id
        from public.products p
        where p.store_id = v_store_id and p.id::text = v_internal_code;
      end if;
      if v_existing_id is null and v_barcode is null and v_internal_code is null then
        select p.id into v_existing_id
        from public.products p
        where p.store_id = v_store_id
          and lower(btrim(p.name)) = lower(v_name)
          and p.brand_id is not distinct from v_brand_id
        limit 2;
        if (select count(*) from public.products p
            where p.store_id = v_store_id
              and lower(btrim(p.name)) = lower(v_name)
              and p.brand_id is not distinct from v_brand_id) <> 1 then
          v_existing_id := null;
        end if;
      end if;
      if v_existing_id is not null and v_barcode is not null
         and exists (
           select 1 from public.products p
           where p.store_id = v_store_id and p.barcode = v_barcode
             and p.id <> v_existing_id
         ) then
        raise exception 'Já existe outro produto com este EAN na loja';
      end if;

      if v_existing_id is not null then
        -- Atualiza cadastro/custo. Preço de venda e estoque NÃO se mexem.
        update public.products
        set name = v_name,
            description = coalesce(nullif(btrim(v_row->>'descricao'), ''), description),
            barcode = coalesce(v_barcode, barcode),
            category_id = coalesce(v_category_id, category_id),
            brand_id = coalesce(v_brand_id, brand_id),
            unit = coalesce(v_unit, unit),
            is_weighed = coalesce(v_weighed, is_weighed),
            cost_price = coalesce(nullif(v_row->>'preco_custo', '')::numeric, cost_price),
            minimum_stock = coalesce(nullif(v_row->>'estoque_minimo', '')::numeric, minimum_stock),
            image_url = coalesce(nullif(btrim(v_row->>'imagem_url'), ''), image_url),
            updated_at = now()
        where id = v_existing_id;
        v_product_id := v_existing_id;
        v_updated := v_updated + 1;
      else
        insert into public.products (
          store_id, name, description, barcode, category_id, brand_id,
          unit, cost_price, sale_price, minimum_stock, is_weighed, status, image_url
        )
        values (
          v_store_id, v_name,
          nullif(btrim(v_row->>'descricao'), ''),
          v_barcode, v_category_id, v_brand_id, coalesce(v_unit, 'UN'),
          coalesce(nullif(v_row->>'preco_custo', '')::numeric, 0),
          coalesce(nullif(v_row->>'preco_venda', '')::numeric, 0),
          coalesce(nullif(v_row->>'estoque_minimo', '')::numeric, 0),
          coalesce(v_weighed, false), 'active',
          nullif(btrim(v_row->>'imagem_url'), '')
        )
        on conflict (store_id, barcode) where barcode is not null do nothing
        returning id into v_product_id;
        if v_product_id is null then
          raise exception 'Produto com este EAN já existe';
        end if;
        if coalesce(nullif(v_row->>'estoque', '')::numeric, 0) > 0 then
          perform public.adjust_product_stock(
            v_product_id,
            nullif(v_row->>'estoque', '')::numeric,
            'Estoque inicial da planilha de produtos',
            v_import_id::text
          );
        end if;
        v_created := v_created + 1;
      end if;

      -- Perfil tributário: pré-preenchido, sempre sem confirmação nova.
      v_icms := case
        when nullif(btrim(v_row->>'cst_csosn'), '') is null
         and nullif(v_row->>'aliquota_icms', '') is null
         and nullif(v_row->>'aliquota_credito_sn', '') is null then null
        else jsonb_strip_nulls(jsonb_build_object(
          case when length(btrim(v_row->>'cst_csosn')) = 3 then 'csosn' else 'cst' end,
            nullif(btrim(v_row->>'cst_csosn'), ''),
          'aliquota', nullif(v_row->>'aliquota_icms', '')::numeric,
          'aliquotaCreditoSN', nullif(v_row->>'aliquota_credito_sn', '')::numeric
        ))
      end;
      v_pis := case
        when nullif(btrim(v_row->>'cst_pis'), '') is null
         and nullif(v_row->>'aliquota_pis', '') is null then null
        else jsonb_strip_nulls(jsonb_build_object(
          'cst', nullif(btrim(v_row->>'cst_pis'), ''),
          'aliquota', nullif(v_row->>'aliquota_pis', '')::numeric
        ))
      end;
      v_cofins := case
        when nullif(btrim(v_row->>'cst_cofins'), '') is null
         and nullif(v_row->>'aliquota_cofins', '') is null then null
        else jsonb_strip_nulls(jsonb_build_object(
          'cst', nullif(btrim(v_row->>'cst_cofins'), ''),
          'aliquota', nullif(v_row->>'aliquota_cofins', '')::numeric
        ))
      end;
      v_has_fiscal := nullif(btrim(v_row->>'ncm'), '') is not null
        or nullif(btrim(v_row->>'cest'), '') is not null
        or nullif(btrim(v_row->>'cfop'), '') is not null
        or v_origin is not null
        or v_icms is not null or v_pis is not null or v_cofins is not null;

      if v_has_fiscal then
        select * into v_profile
        from public.product_nfe_sales_profiles
        where product_id = v_product_id;
        v_fiscal_changed := v_profile.product_id is null
          or coalesce(v_profile.ncm, '') is distinct from coalesce(nullif(btrim(v_row->>'ncm'), ''), coalesce(v_profile.ncm, ''))
          or coalesce(v_profile.cest, '') is distinct from coalesce(nullif(btrim(v_row->>'cest'), ''), coalesce(v_profile.cest, ''))
          or coalesce(v_profile.cfop, '') is distinct from coalesce(nullif(btrim(v_row->>'cfop'), ''), coalesce(v_profile.cfop, ''))
          or coalesce(v_profile.origin, '') is distinct from coalesce(v_origin, coalesce(v_profile.origin, ''))
          or (v_icms is not null and
              (coalesce(v_profile.icms, '{}'::jsonb) || v_icms)
                is distinct from coalesce(v_profile.icms, '{}'::jsonb))
          or (v_pis is not null and
              (coalesce(v_profile.pis, '{}'::jsonb) || v_pis)
                is distinct from coalesce(v_profile.pis, '{}'::jsonb))
          or (v_cofins is not null and
              (coalesce(v_profile.cofins, '{}'::jsonb) || v_cofins)
                is distinct from coalesce(v_profile.cofins, '{}'::jsonb));

        insert into public.product_nfe_sales_profiles (
          product_id, ncm, cest, cest_applicable, cfop, origin, icms, pis, cofins,
          tax_confirmed_by, tax_confirmed_at
        )
        values (
          v_product_id,
          nullif(btrim(v_row->>'ncm'), ''),
          nullif(btrim(v_row->>'cest'), ''),
          case when nullif(btrim(v_row->>'cest'), '') is not null
            then true else null end,
          nullif(btrim(v_row->>'cfop'), ''),
          v_origin,
          v_icms, v_pis, v_cofins, null, null
        )
        on conflict (product_id) do update
        set ncm = coalesce(excluded.ncm, product_nfe_sales_profiles.ncm),
            cest = coalesce(excluded.cest, product_nfe_sales_profiles.cest),
            cest_applicable = case
              when excluded.cest is not null then true
              else product_nfe_sales_profiles.cest_applicable end,
            cfop = coalesce(excluded.cfop, product_nfe_sales_profiles.cfop),
            origin = coalesce(excluded.origin, product_nfe_sales_profiles.origin),
            -- Merge jsonb: chaves extras do perfil (ex.: aliquotaCreditoSN,
            -- reducao de base) sobrevivem ao round-trip da planilha.
            icms = case when excluded.icms is null
              then product_nfe_sales_profiles.icms
              else coalesce(product_nfe_sales_profiles.icms, '{}'::jsonb)
                   || excluded.icms end,
            pis = case when excluded.pis is null
              then product_nfe_sales_profiles.pis
              else coalesce(product_nfe_sales_profiles.pis, '{}'::jsonb)
                   || excluded.pis end,
            cofins = case when excluded.cofins is null
              then product_nfe_sales_profiles.cofins
              else coalesce(product_nfe_sales_profiles.cofins, '{}'::jsonb)
                   || excluded.cofins end,
            -- Mudou dado fiscal: confirmação cai (contador revisa, C10).
            tax_confirmed_by = case when v_fiscal_changed then null
              else product_nfe_sales_profiles.tax_confirmed_by end,
            tax_confirmed_at = case when v_fiscal_changed then null
              else product_nfe_sales_profiles.tax_confirmed_at end,
            updated_at = now();

        insert into public.product_fiscal(product_id, ncm, cest, cfop, tax_status)
        values (
          v_product_id,
          nullif(btrim(v_row->>'ncm'), ''),
          nullif(btrim(v_row->>'cest'), ''),
          nullif(btrim(v_row->>'cfop'), ''),
          nullif(btrim(v_row->>'cst_csosn'), '')
        )
        on conflict (product_id) do update
        set ncm = coalesce(excluded.ncm, product_fiscal.ncm),
            cest = coalesce(excluded.cest, product_fiscal.cest),
            cfop = coalesce(excluded.cfop, product_fiscal.cfop),
            tax_status = coalesce(excluded.tax_status, product_fiscal.tax_status),
            updated_at = now();
      end if;
      if v_barcode is not null then
        begin
          perform public.remember_product_in_catalog(v_product_id);
        exception when others then
          null; -- catalogo e conveniencia: nunca derruba a importacao
        end;
      end if;
    exception when others then
      v_errors := v_errors + 1;
      v_error_rows := v_error_rows || jsonb_build_array(jsonb_build_object(
        'row', v_row_number,
        'reason', case
          when sqlstate = '23505' then 'Já existe produto com este EAN na loja'
          when sqlstate in ('23514', '22P02', '22003')
            then 'Valor fora do formato ou do limite permitido nesta linha'
          else sqlerrm
        end,
        'code', sqlstate
      ));
    end;
  end loop;

  update public.product_imports
  set status = case when v_errors > 0 then 'completed_with_errors' else 'completed' end,
      imported_rows = v_created + v_updated,
      skipped_rows = 0,
      error_rows = v_errors,
      completed_at = now()
  where id = v_import_id and store_id = v_store_id;

  return jsonb_build_object(
    'created_rows', v_created,
    'updated_rows', v_updated,
    'error_rows', v_errors,
    'errors', v_error_rows
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- RLS por papel: financeiro, compras, fornecedores, DF-e e logs fiscais
-- so para owner/manager. Operador continua com PDV, produtos e clientes
-- (id/nome) para o fiado.
-- ---------------------------------------------------------------------------
create or replace function public.current_store_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select m.role
  from public.store_members m
  where m.user_id = auth.uid()
  order by m.created_at
  limit 1
$$;
revoke all on function public.current_store_role() from public;
grant execute on function public.current_store_role() to authenticated;

-- Financeiro e compras
drop policy if exists "store members view accounts payable" on public.accounts_payable;
create policy "store managers view accounts payable"
  on public.accounts_payable for select
  using (store_id = public.current_store_id()
    and public.current_store_role() in ('owner', 'manager'));
drop policy if exists "store members view accounts payable payments" on public.accounts_payable_payments;
create policy "store managers view accounts payable payments"
  on public.accounts_payable_payments for select
  using (store_id = public.current_store_id()
    and public.current_store_role() in ('owner', 'manager'));
drop policy if exists "store members view accounts receivable" on public.accounts_receivable;
create policy "store managers view accounts receivable"
  on public.accounts_receivable for select
  using (store_id = public.current_store_id()
    and public.current_store_role() in ('owner', 'manager'));
drop policy if exists "store members view accounts receivable payments" on public.accounts_receivable_payments;
create policy "store managers view accounts receivable payments"
  on public.accounts_receivable_payments for select
  using (store_id = public.current_store_id()
    and public.current_store_role() in ('owner', 'manager'));
drop policy if exists "store members view purchases" on public.purchases;
create policy "store managers view purchases"
  on public.purchases for select
  using (store_id = public.current_store_id()
    and public.current_store_role() in ('owner', 'manager'));
drop policy if exists "store members view purchase payments" on public.purchase_payments;
create policy "store managers view purchase payments"
  on public.purchase_payments for select
  using (store_id = public.current_store_id()
    and public.current_store_role() in ('owner', 'manager'));
drop policy if exists "store members view purchase items" on public.purchase_items;
create policy "store managers view purchase items"
  on public.purchase_items for select
  using (store_id = public.current_store_id()
    and public.current_store_role() in ('owner', 'manager'));
drop policy if exists "store members view suppliers" on public.suppliers;
create policy "store managers view suppliers"
  on public.suppliers for select
  using (store_id = public.current_store_id()
    and public.current_store_role() in ('owner', 'manager'));

-- DF-e e logs fiscais
drop policy if exists "store members view incoming nfe notes" on public.incoming_nfe_notes;
create policy "store managers view incoming nfe notes"
  on public.incoming_nfe_notes for select
  using (store_id = public.current_store_id()
    and public.current_store_role() in ('owner', 'manager'));
drop policy if exists "store members view incoming nfe items" on public.incoming_nfe_items;
create policy "store managers view incoming nfe items"
  on public.incoming_nfe_items for select
  using (store_id = public.current_store_id()
    and public.current_store_role() in ('owner', 'manager'));
drop policy if exists "store members view incoming fiscal documents" on public.incoming_fiscal_documents;
create policy "store managers view incoming fiscal documents"
  on public.incoming_fiscal_documents for select
  using (store_id = public.current_store_id()
    and public.current_store_role() in ('owner', 'manager'));
drop policy if exists "store members view dfe sync state" on public.fiscal_dfe_sync_state;
create policy "store managers view dfe sync state"
  on public.fiscal_dfe_sync_state for select
  using (store_id = public.current_store_id()
    and public.current_store_role() in ('owner', 'manager'));
drop policy if exists "store members view supplier product links" on public.supplier_product_links;
create policy "store managers view supplier product links"
  on public.supplier_product_links for select
  using (store_id = public.current_store_id()
    and public.current_store_role() in ('owner', 'manager'));
drop policy if exists "store members view fiscal logs" on public.fiscal_audit_logs;
create policy "store managers view fiscal logs"
  on public.fiscal_audit_logs for select
  using (store_id = public.current_store_id()
    and public.current_store_role() in ('owner', 'manager'));

-- Clientes: operador mantem id/nome para o fiado; telefone nao sai em
-- massa pela API (continua gravado pela RPC da venda a prazo).
revoke select on public.customers from authenticated;
grant select (id, store_id, name, created_at) on public.customers to authenticated;

-- Bucket legado de certificados: sem policy residual de update.
drop policy if exists "owners update fiscal certificates" on storage.objects;

notify pgrst, 'reload schema';
