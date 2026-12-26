-- Correcao urgente 25/12/2026: RETURNS TABLE(series, number) colidia com
-- colunas nao qualificadas de fiscal_documents na reserva, gerando
-- 'column reference "series" is ambiguous' ao emitir NFC-e real na loja.
-- Qualifica as consultas e fixa #variable_conflict use_column nas duas
-- RPCs de reserva (NFC-e e NF-e homologacao, mesmo padrao).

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

  if v_config.nfe_crt is null or v_series < 1 or v_series > 999
     or v_next_number < 1 or v_next_number > 999999999 then
    raise exception
      'Configure CRT, serie (1 a 999) e proxima numeracao da NFC-e (1 a 999999999); numeracao esgotada exige nova serie';
  end if;

  -- A16: nenhum outro documento fiscal ativo/autorizado para a venda,
  -- em qualquer modelo ou ambiente.
  if exists (
    select 1 from public.fiscal_documents d
    where d.store_id = v_store_id
      and d.sale_id = p_sale_id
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
    and coalesce(d.sefaz_status, '') not in ('110', '301', '302', '303')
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

revoke all on function public.reserve_nfce_document(uuid, text, boolean)
  from public, anon, service_role;
grant execute on function public.reserve_nfce_document(uuid, text, boolean)
  to authenticated;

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
  if exists (
    select 1 from public.fiscal_documents d
    where d.store_id = v_store_id
      and d.sale_id = p_sale_id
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
    and coalesce(d.sefaz_status, '') not in ('110', '301', '302', '303')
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

revoke all on function public.reserve_nfe_homologation_document(uuid)
  from public, anon, service_role;
grant execute on function public.reserve_nfe_homologation_document(uuid)
  to authenticated;

notify pgrst, 'reload schema';
