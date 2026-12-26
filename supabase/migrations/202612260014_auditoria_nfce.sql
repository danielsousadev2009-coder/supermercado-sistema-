-- Auditoria NFC-e 25/12/2026: teto de numeracao nas RPCs, bloquear sem
-- alterar contador, recuperacao guardada de pendente sem XML e proibicao de
-- 'not_transmitted' com XML/chave vinculados.
-- Aplicar DEPOIS de 202612260013. Nenhum segredo fiscal no Supabase.

-- ---------------------------------------------------------------------------
-- set_nfce_emission_enabled: teto 999.999.999 e bloqueio que nao altera
-- serie/numero/natureza de nenhum ambiente.
-- ---------------------------------------------------------------------------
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
  v_config public.fiscal_configurations%rowtype;
  v_current_series integer;
  v_current_next integer;
  v_max_consumed integer;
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
  -- Bloquear nunca altera serie/numero/natureza: os parametros de numeracao
  -- sao ignorados quando p_enabled = false (cliente antigo que os enviava
  -- nao copia mais o contador de um ambiente para o outro ao bloquear).
  if p_enabled and p_series is not null and (p_series < 1 or p_series > 999) then
    raise exception 'Serie NFC-e invalida';
  end if;
  if p_enabled and p_next_number is not null
     and (p_next_number < 1 or p_next_number > 999999999) then
    raise exception 'Proximo numero NFC-e invalido (1 a 999999999)';
  end if;
  if p_enabled and p_nature_operation is not null
     and char_length(p_nature_operation) > 60 then
    raise exception 'Natureza da operacao NFC-e invalida';
  end if;

  insert into public.fiscal_configurations(store_id)
  values (v_store_id)
  on conflict (store_id) do nothing;

  select * into v_config
  from public.fiscal_configurations
  where store_id = v_store_id
  for update;

  v_current_series := case when p_environment = 'producao'
    then v_config.nfce_series_producao else v_config.nfce_series_homologacao end;
  v_current_next := case when p_environment = 'producao'
    then v_config.nfce_next_number_producao else v_config.nfce_next_number_homologacao end;

  if p_enabled and p_series is not null and p_series <> v_current_series and exists (
    select 1 from public.fiscal_documents
    where store_id = v_store_id
      and document_type = 'nfce'
      and environment = p_environment
  ) then
    raise exception
      'A serie NFC-e de % ja foi utilizada e nao pode ser alterada', p_environment;
  end if;

  select max(number) into v_max_consumed
  from public.fiscal_documents
  where store_id = v_store_id
    and document_type = 'nfce'
    and environment = p_environment
    and series = coalesce(p_series, v_current_series)
    and status in ('transmitting', 'authorized', 'denied', 'contingency');
  if p_enabled and p_next_number is not null
     and p_next_number <= coalesce(v_max_consumed, 0) then
    raise exception
      'O proximo numero NFC-e nao pode retroceder sobre numeracao ja consumida (%)',
      v_max_consumed;
  end if;
  if p_enabled and p_next_number is not null and p_next_number < v_current_next
     and exists (
       select 1 from public.fiscal_documents
       where store_id = v_store_id
         and document_type = 'nfce'
         and environment = p_environment
         and series = coalesce(p_series, v_current_series)
         and number >= p_next_number
         and status in ('transmitting', 'authorized', 'denied', 'contingency')
     ) then
    raise exception 'O proximo numero NFC-e colide com documento ja emitido ou pendente';
  end if;

  update public.fiscal_configurations
  set nfce_enabled = p_enabled,
      nfce_environment = p_environment,
      nfce_authorization_mode = case when p_enabled then p_environment else 'blocked' end,
      nfce_series = case when p_enabled
        then coalesce(p_series, v_current_series) else nfce_series end,
      nfce_next_number = case when p_enabled
        then coalesce(p_next_number, v_current_next) else nfce_next_number end,
      nfce_series_homologacao = case when p_enabled and p_environment = 'homologacao'
        then coalesce(p_series, nfce_series_homologacao) else nfce_series_homologacao end,
      nfce_next_number_homologacao = case when p_enabled and p_environment = 'homologacao'
        then coalesce(p_next_number, nfce_next_number_homologacao)
        else nfce_next_number_homologacao end,
      nfce_series_producao = case when p_enabled and p_environment = 'producao'
        then coalesce(p_series, nfce_series_producao) else nfce_series_producao end,
      nfce_next_number_producao = case when p_enabled and p_environment = 'producao'
        then coalesce(p_next_number, nfce_next_number_producao)
        else nfce_next_number_producao end,
      nfce_nature_operation = case when p_enabled then coalesce(
        nullif(btrim(coalesce(p_nature_operation, '')), ''),
        nfce_nature_operation
      ) else nfce_nature_operation end,
      nfce_production_enabled_at = case
        when p_enabled and p_environment = 'producao' then now()
        when not p_enabled and p_environment = 'producao' then null
        else nfce_production_enabled_at
      end,
      nfce_production_enabled_by = case
        when p_enabled and p_environment = 'producao' then auth.uid()
        when not p_enabled and p_environment = 'producao' then null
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

-- ---------------------------------------------------------------------------
-- reserve_nfce_document: teto de serie/numero na reserva.
-- ---------------------------------------------------------------------------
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
    select 1 from public.fiscal_documents
    where store_id = v_store_id
      and document_type = 'nfce'
      and environment = p_environment
      and series = v_series
      and number = v_next_number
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

-- ---------------------------------------------------------------------------
-- Recuperacao guiada: libera documento preso em 'transmitting' SOMENTE com
-- prova estrutural de nao transmissao (sem chave, sem XML assinado, sem QR
-- Code, sem protocolo). O XML e vinculado ao documento antes do envio a
-- SEFAZ (attach_fiscal_signed_xml); sem vinculo, nada foi transmitido.
-- A corrida com uma transmissao em voo e segura: se liberar primeiro, o
-- attach posterior falha (status nao e mais 'transmitting') e nada sai; se
-- o attach acontecer primeiro, esta RPC recusa por existir XML/chave.
-- ---------------------------------------------------------------------------
create or replace function public.release_untransmitted_nfce_document(
  p_document_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store_id uuid;
  v_document public.fiscal_documents%rowtype;
begin
  v_store_id := public.current_store_id();
  if v_store_id is null then
    raise exception 'Estabelecimento nao encontrado';
  end if;
  if not exists (
    select 1 from public.store_members
    where store_id = v_store_id and user_id = auth.uid() and role = 'owner'
  ) then
    raise exception 'Apenas o proprietario pode liberar documento NFC-e pendente';
  end if;

  select * into v_document
  from public.fiscal_documents
  where id = p_document_id
    and store_id = v_store_id
    and document_type = 'nfce'
  for update;

  if not found then
    raise exception 'Documento NFC-e nao encontrado';
  end if;
  if v_document.status not in ('transmitting', 'pending') then
    raise exception 'Documento NFC-e nao esta pendente (status %)', v_document.status;
  end if;
  if v_document.access_key is not null
     or v_document.xml_signed is not null
     or v_document.qr_code is not null
     or v_document.protocol is not null then
    raise exception
      'Documento com chave/XML vinculado pode ter sido transmitido; consulte a SEFAZ em vez de liberar';
  end if;

  insert into public.fiscal_audit_logs(
    store_id, user_id, action, document_type, document_number, status, details
  ) values (
    v_store_id, auth.uid(), 'nfce_pending_released_untransmitted', 'nfce',
    v_document.series::text || '/' || v_document.number::text,
    'not_transmitted',
    'Pendente sem chave/XML liberado como nao transmitido pelo proprietario; ambiente '
      || v_document.environment
  );

  update public.fiscal_documents
  set status = 'not_transmitted',
      sefaz_status = 'not_transmitted',
      sefaz_message =
        'Liberado como nao transmitido: documento sem chave nem XML assinado (nada foi enviado a SEFAZ).',
      transmitted_at = null,
      reconciliation_status = 'not_reconciled',
      reconciled_at = null,
      reconciliation_source = null
  where id = p_document_id;
end;
$$;

revoke all on function public.release_untransmitted_nfce_document(uuid)
  from public, anon, service_role;
grant execute on function public.release_untransmitted_nfce_document(uuid)
  to authenticated;

-- ---------------------------------------------------------------------------
-- Com XML assinado ou chave vinculados, 'not_transmitted' e proibido em
-- qualquer caminho (record_*, liberacao, ajuste manual): a transmissao pode
-- ter acontecido e o numero nao pode ser reciclado sem consulta a SEFAZ.
-- ---------------------------------------------------------------------------
create or replace function public.guard_not_transmitted_without_signed_xml()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'not_transmitted'
     and (coalesce(old.xml_signed, new.xml_signed) is not null
       or coalesce(old.access_key, new.access_key) is not null) then
    raise exception
      'Documento com XML/chave vinculados nao pode virar not_transmitted; consulte a SEFAZ';
  end if;
  return new;
end;
$$;

revoke all on function public.guard_not_transmitted_without_signed_xml()
  from public, anon, authenticated, service_role;

drop trigger if exists fiscal_documents_not_transmitted_guard
  on public.fiscal_documents;

create trigger fiscal_documents_not_transmitted_guard
before update of status on public.fiscal_documents
for each row
execute function public.guard_not_transmitted_without_signed_xml();

-- ---------------------------------------------------------------------------
-- Teto de numeracao tambem como constraint (NOT VALID: vale para linhas
-- novas/atualizadas sem travar a migration por dado legado).
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'fiscal_configurations_nfce_numbering_ceiling'
  ) then
    alter table public.fiscal_configurations
      add constraint fiscal_configurations_nfce_numbering_ceiling
      check (
        nfce_series_homologacao between 1 and 999
        and nfce_series_producao between 1 and 999
        and nfce_next_number_homologacao between 1 and 999999999
        and nfce_next_number_producao between 1 and 999999999
      ) not valid;
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'fiscal_documents_numbering_ceiling'
  ) then
    alter table public.fiscal_documents
      add constraint fiscal_documents_numbering_ceiling
      check (series between 1 and 999 and number between 1 and 999999999)
      not valid;
  end if;
end;
$$;

notify pgrst, 'reload schema';
