-- Fase 1 - integridade fiscal (auditoria 25/12/2026: C9, C10, C12, A14,
-- A15, A16, A18). Aplicar DEPOIS de 202612240009_nfce_emission.sql.
-- Nenhum segredo fiscal e guardado no Supabase: A1 e CSC vivem somente no
-- aplicativo desktop da loja.

-- ---------------------------------------------------------------------------
-- A15/A16/C9: snapshot da venda, estado de reconciliacao com a SEFAZ e
-- status 'denied' (denegacao nao e rejeicao: o numero nao pode ser reusado).
-- ---------------------------------------------------------------------------
alter table public.fiscal_documents
  add column if not exists sale_snapshot jsonb,
  add column if not exists reconciliation_status text not null default 'not_reconciled'
    check (reconciliation_status in ('not_reconciled', 'reconciled')),
  add column if not exists reconciled_at timestamptz,
  add column if not exists reconciliation_source text;

comment on column public.fiscal_documents.reconciliation_status is
  'Autorizado no banco nao e prova SEFAZ: so vira reconciled apos consulta '
  'direta a SEFAZ/DF-e confirmar a chave e o protocolo.';

alter table public.fiscal_documents
  drop constraint if exists fiscal_documents_status_check;
alter table public.fiscal_documents
  add constraint fiscal_documents_status_check
  check (status in (
    'pending', 'transmitting', 'authorized', 'rejected', 'denied',
    'cancelled', 'contingency', 'not_transmitted'
  ));

-- A16: uma venda, no maximo um documento fiscal ativo/autorizado, entre
-- modelos e ambientes. Rejeitado/nao transmitido/denegado nao bloqueia nova
-- tentativa (denegado bloqueia o numero, nao a venda).
do $$
declare
  v_duplicates integer;
begin
  select count(*) into v_duplicates
  from (
    select sale_id
    from public.fiscal_documents
    where sale_id is not null
      and status in ('pending', 'transmitting', 'authorized', 'contingency')
    group by sale_id
    having count(*) > 1
  ) duplicated;
  if v_duplicates > 0 then
    raise exception
      'Existem % venda(s) com mais de um documento fiscal ativo/autorizado; '
      'reconcilie manualmente antes de aplicar a Fase 1', v_duplicates;
  end if;
end;
$$;

create unique index if not exists fiscal_documents_one_active_per_sale
  on public.fiscal_documents(sale_id)
  where sale_id is not null
    and status in ('pending', 'transmitting', 'authorized', 'contingency');

-- ---------------------------------------------------------------------------
-- A14: contadores NFC-e separados por ambiente (serie e proximo numero).
-- O contador legado vira o do ambiente atualmente configurado; o outro
-- ambiente comeca na mesma serie, numero 1.
-- ---------------------------------------------------------------------------
alter table public.fiscal_configurations
  add column if not exists nfce_series_homologacao integer,
  add column if not exists nfce_next_number_homologacao integer,
  add column if not exists nfce_series_producao integer,
  add column if not exists nfce_next_number_producao integer;

update public.fiscal_configurations
set nfce_series_homologacao = coalesce(nfce_series_homologacao, nfce_series),
    nfce_next_number_homologacao = coalesce(
      nfce_next_number_homologacao,
      case when nfce_environment = 'homologacao' then nfce_next_number else 1 end
    ),
    nfce_series_producao = coalesce(nfce_series_producao, nfce_series),
    nfce_next_number_producao = coalesce(
      nfce_next_number_producao,
      case when nfce_environment = 'producao' then nfce_next_number else 1 end
    );

alter table public.fiscal_configurations
  alter column nfce_series_homologacao set not null,
  alter column nfce_series_homologacao set default 1,
  alter column nfce_next_number_homologacao set not null,
  alter column nfce_next_number_homologacao set default 1,
  alter column nfce_series_producao set not null,
  alter column nfce_series_producao set default 1,
  alter column nfce_next_number_producao set not null,
  alter column nfce_next_number_producao set default 1;

-- Snapshot fiscal da venda no momento da reserva (A16): itens, pagamentos,
-- totais e perfis tributarios como estavam; emissao sobre venda antiga nao
-- usa perfil alterado depois sem deixar rastro.
create or replace function public.fiscal_sale_snapshot(p_sale_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'sale', jsonb_build_object(
      'id', s.id,
      'number', s.number,
      'subtotal', s.subtotal,
      'discount', s.discount,
      'total', s.total,
      'status', s.status
    ),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'product_id', i.product_id,
        'name', i.name,
        'quantity', i.quantity,
        'unit_price', i.unit_price,
        'total', i.total,
        'tax_profile', case when p.product_id is null then null else jsonb_build_object(
          'ncm', p.ncm,
          'cest', p.cest,
          'cest_applicable', p.cest_applicable,
          'cfop', p.cfop,
          'origin', p.origin,
          'icms', p.icms,
          'pis', p.pis,
          'cofins', p.cofins,
          'tax_confirmed_by', p.tax_confirmed_by,
          'tax_confirmed_at', p.tax_confirmed_at
        ) end
      ) order by i.id)
      from public.sale_items i
      left join public.product_nfe_sales_profiles p on p.product_id = i.product_id
      where i.sale_id = s.id
    ), '[]'::jsonb),
    'payments', coalesce((
      select jsonb_agg(jsonb_build_object(
        'method', pay.method,
        'amount', pay.amount
      ) order by pay.id)
      from public.sale_payments pay
      where pay.sale_id = s.id
    ), '[]'::jsonb)
  )
  from public.sales s
  where s.id = p_sale_id;
$$;

revoke all on function public.fiscal_sale_snapshot(uuid)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- A14: habilitar/bloquear NFC-e por ambiente, com serie travada apos uso e
-- proximo numero sem retrocesso sobre numeracao consumida.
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

  select * into v_config
  from public.fiscal_configurations
  where store_id = v_store_id
  for update;

  v_current_series := case when p_environment = 'producao'
    then v_config.nfce_series_producao else v_config.nfce_series_homologacao end;
  v_current_next := case when p_environment = 'producao'
    then v_config.nfce_next_number_producao else v_config.nfce_next_number_homologacao end;

  if p_series is not null and p_series <> v_current_series and exists (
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
  if p_next_number is not null
     and p_next_number <= coalesce(v_max_consumed, 0) then
    raise exception
      'O proximo numero NFC-e nao pode retroceder sobre numeracao ja consumida (%)',
      v_max_consumed;
  end if;
  if p_next_number is not null and p_next_number < v_current_next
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
      nfce_series = coalesce(p_series, v_current_series),
      nfce_next_number = coalesce(p_next_number, v_current_next),
      nfce_series_homologacao = case when p_environment = 'homologacao'
        then coalesce(p_series, nfce_series_homologacao) else nfce_series_homologacao end,
      nfce_next_number_homologacao = case when p_environment = 'homologacao'
        then coalesce(p_next_number, nfce_next_number_homologacao)
        else nfce_next_number_homologacao end,
      nfce_series_producao = case when p_environment = 'producao'
        then coalesce(p_series, nfce_series_producao) else nfce_series_producao end,
      nfce_next_number_producao = case when p_environment = 'producao'
        then coalesce(p_next_number, nfce_next_number_producao)
        else nfce_next_number_producao end,
      nfce_nature_operation = coalesce(
        nullif(btrim(coalesce(p_nature_operation, '')), ''),
        nfce_nature_operation
      ),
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
-- Reserva NFC-e: guardas completas (C10/C12), unicidade por venda entre
-- modelos/ambientes (A16), contador por ambiente e reciclagem de numero
-- rejeitado/nao transmitido (A14). Denegado nunca recicla.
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

  if v_config.nfe_crt is null or v_series < 1 or v_next_number < 1 then
    raise exception 'Configure CRT, serie e proxima numeracao da NFC-e';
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
-- A15: vincular chave/XML assinado/QR Code ao documento ANTES da transmissao.
-- O bridge chama esta RPC no interceptador de transporte; se falhar, nada e
-- enviado a SEFAZ e o numero nao e consumido.
-- ---------------------------------------------------------------------------
create or replace function public.attach_nfce_signed_xml(
  p_document_id uuid,
  p_access_key text,
  p_xml_signed text,
  p_qr_code text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store_id uuid;
  v_document public.fiscal_documents%rowtype;
  v_expected_tp_amb text;
begin
  v_store_id := public.current_store_id();
  if v_store_id is null then
    raise exception 'Estabelecimento nao encontrado';
  end if;
  if not exists (
    select 1 from public.store_members
    where store_id = v_store_id and user_id = auth.uid() and role = 'owner'
  ) then
    raise exception 'Apenas o proprietario pode vincular o XML assinado da NFC-e';
  end if;
  if p_access_key is null or p_access_key !~ '^[0-9]{44}$'
     or substring(p_access_key from 21 for 2) <> '65'
     or p_xml_signed is null or btrim(p_xml_signed) = ''
     or position('Id="NFe' || p_access_key || '"' in p_xml_signed) = 0
     or position('<infNFeSupl>' in p_xml_signed) = 0 then
    raise exception 'Chave ou XML assinado NFC-e invalido';
  end if;

  select * into v_document
  from public.fiscal_documents
  where id = p_document_id
    and store_id = v_store_id
    and document_type = 'nfce'
  for update;

  if not found or v_document.status <> 'transmitting' then
    raise exception 'Documento NFC-e inexistente ou fora do estado de transmissao';
  end if;
  v_expected_tp_amb := case when v_document.environment = 'producao' then '1' else '2' end;
  if substring(p_access_key from 23 for 3)::integer <> v_document.series
     or substring(p_access_key from 26 for 9)::integer <> v_document.number
     or substring(p_xml_signed from '<tpAmb>([^<]+)</tpAmb>') <> v_expected_tp_amb
     or substring(p_xml_signed from '<mod>([^<]+)</mod>') <> '65' then
    raise exception 'XML assinado diverge da reserva (serie, numero, modelo ou ambiente)';
  end if;
  if (v_document.access_key is not null and v_document.access_key <> p_access_key)
     or (v_document.xml_signed is not null and v_document.xml_signed <> p_xml_signed) then
    raise exception 'Documento ja vinculado a outra chave ou XML assinado';
  end if;

  update public.fiscal_documents
  set access_key = p_access_key,
      xml_signed = p_xml_signed,
      qr_code = coalesce(p_qr_code, qr_code),
      xml_signature_status = 'signed'
  where id = p_document_id;
end;
$$;

revoke all on function public.attach_nfce_signed_xml(uuid, text, text, text)
  from public, anon, service_role;
grant execute on function public.attach_nfce_signed_xml(uuid, text, text, text)
  to authenticated;

-- ---------------------------------------------------------------------------
-- Validacao de reserva para o bridge: devolve somente o necessario para o
-- desktop conferir que a emissao corresponde a uma reserva real do banco
-- (venda, totais, itens, serie/numero, ambiente, CRT, perfil confirmado).
-- ---------------------------------------------------------------------------
create or replace function public.get_fiscal_reservation(p_document_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_store_id uuid;
  v_result jsonb;
begin
  v_store_id := public.current_store_id();
  if v_store_id is null then
    raise exception 'Estabelecimento nao encontrado';
  end if;
  if not exists (
    select 1 from public.store_members
    where store_id = v_store_id and user_id = auth.uid() and role = 'owner'
  ) then
    raise exception 'Apenas o proprietario pode validar a reserva fiscal';
  end if;

  select jsonb_build_object(
    'document_id', d.id,
    'store_id', d.store_id,
    'sale_id', d.sale_id,
    'document_type', d.document_type,
    'environment', d.environment,
    'status', d.status,
    'series', d.series,
    'number', d.number,
    'access_key', d.access_key,
    'xml_signed_present', d.xml_signed is not null,
    'store_cnpj', regexp_replace(coalesce(s.cnpj, ''), '[^0-9]', '', 'g'),
    'crt', c.nfe_crt,
    'nfce_enabled', c.nfce_enabled,
    'nfce_environment', c.nfce_environment,
    'nfce_authorization_mode', c.nfce_authorization_mode,
    'nfce_production_enabled', c.nfce_production_enabled_at is not null,
    'sale_snapshot', coalesce(d.sale_snapshot, public.fiscal_sale_snapshot(d.sale_id)),
    'tax_confirmed', not exists (
      select 1
      from public.sale_items i
      left join public.product_nfe_sales_profiles p on p.product_id = i.product_id
      where i.sale_id = d.sale_id
        and (
          p.product_id is null
          or p.tax_confirmed_by is null
          or p.tax_confirmed_at is null
          or p.cest_applicable is null
          or (p.cest_applicable and coalesce(p.cest, '') !~ '^[0-9]{7}$')
        )
    )
  )
  into v_result
  from public.fiscal_documents d
  join public.stores s on s.id = d.store_id
  left join public.fiscal_configurations c on c.store_id = d.store_id
  where d.id = p_document_id
    and d.store_id = v_store_id;

  if v_result is null then
    raise exception 'Documento fiscal reservado nao encontrado';
  end if;
  return v_result;
end;
$$;

revoke all on function public.get_fiscal_reservation(uuid)
  from public, anon, service_role;
grant execute on function public.get_fiscal_reservation(uuid)
  to authenticated;

-- C12: a funcao legada que consumia numeracao sem guardas deixa de existir.
drop function if exists public.create_pending_nfce(uuid);

-- ---------------------------------------------------------------------------
-- NF-e 55 homologacao: mesma unicidade por venda (A16), reciclagem de
-- rejeitado/nao transmitido (A14) e snapshot (A16).
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- A18: fim do legado Vault/bucket. CSC e senha do A1 nunca mais entram no
-- Supabase; as funcoes que aceitavam segredo sao removidas, o perfil de
-- conexao NF-e vira implementacao direta (sem Vault) com travas A14, e as
-- colunas/bucket de certificado sao apagados.
-- ATENCAO operacional: se CSC ou senha ja foram gravados pelo caminho
-- legado, eles sao apagados aqui e devem ser rotacionados (novo CSC na
-- SEFAZ; senha do A1 nao e rotacionavel sem reemitir o certificado).
-- ---------------------------------------------------------------------------
create or replace function public.save_nfe_connection_profile(
  p_crt text,
  p_series integer,
  p_next_number integer,
  p_uf text,
  p_ibge_municipality_code text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store_id uuid;
  v_ibge_code text;
  v_config public.fiscal_configurations%rowtype;
  v_max_consumed integer;
begin
  v_store_id := public.current_store_id();
  if v_store_id is null then
    raise exception 'Estabelecimento nao encontrado';
  end if;
  if not exists (
    select 1 from public.store_members
    where store_id = v_store_id
      and user_id = auth.uid()
      and role = 'owner'
  ) then
    raise exception 'Apenas o proprietario pode configurar a NF-e';
  end if;
  if p_crt is null or p_crt not in ('1', '2', '3') then
    raise exception 'CRT NF-e invalido para o provedor atual';
  end if;
  if p_series is null or p_series < 1 or p_series > 999
     or p_next_number is null or p_next_number < 1 then
    raise exception 'Serie ou proximo numero NF-e invalido';
  end if;
  if upper(coalesce(p_uf, '')) <> 'MA' then
    raise exception 'A configuracao NF-e disponivel nesta versao atende somente o Maranhao (MA)';
  end if;
  v_ibge_code := public.only_digits(p_ibge_municipality_code);
  if v_ibge_code is null or v_ibge_code !~ '^[0-9]{7}$' then
    raise exception 'Codigo IBGE do municipio deve conter 7 digitos';
  end if;

  insert into public.fiscal_configurations(store_id)
  values (v_store_id)
  on conflict (store_id) do nothing;

  select * into v_config
  from public.fiscal_configurations
  where store_id = v_store_id
  for update;

  if p_series <> v_config.nfe_series and exists (
    select 1 from public.fiscal_documents
    where store_id = v_store_id and document_type = 'nfe'
  ) then
    raise exception 'A serie NF-e ja foi utilizada e nao pode ser alterada';
  end if;
  select max(number) into v_max_consumed
  from public.fiscal_documents
  where store_id = v_store_id
    and document_type = 'nfe'
    and series = p_series
    and status in ('transmitting', 'authorized', 'denied', 'contingency');
  if p_next_number <= coalesce(v_max_consumed, 0) then
    raise exception
      'O proximo numero NF-e nao pode retroceder sobre numeracao ja consumida (%)',
      v_max_consumed;
  end if;

  update public.fiscal_configurations
  set environment = 'homologacao',
      nfe_enabled = false,
      nfe_authorization_mode = 'blocked',
      nfe_crt = p_crt,
      nfe_series = p_series,
      nfe_next_number = p_next_number,
      uf = 'MA',
      ibge_municipality_code = v_ibge_code,
      updated_at = now()
  where store_id = v_store_id;
end;
$$;

revoke all on function public.save_nfe_connection_profile(text, integer, integer, text, text)
  from public, anon, service_role;
grant execute on function public.save_nfe_connection_profile(text, integer, integer, text, text)
  to authenticated;

drop function if exists public.save_fiscal_configuration(
  text, boolean, boolean, integer, integer, integer, integer, text, text
);
drop function if exists public.save_fiscal_configuration(
  text, boolean, boolean, integer, integer, integer, integer, text, text, text
);
drop function if exists public.save_nfce_configuration(
  text, boolean, text, text, text, integer, integer, text, text
);
drop function if exists public.save_nfce_configuration(
  text, boolean, text, text, text, integer, integer, text, text, text
);
drop function if exists public.save_fiscal_certificate_metadata(text, text, timestamptz);

do $$
begin
  if to_regnamespace('zenira_private') is not null then
    execute 'drop function if exists zenira_private.save_fiscal_configuration_vault_legacy'
      || '(text, boolean, boolean, integer, integer, integer, integer, text, text, text)';
    execute 'drop function if exists zenira_private.save_nfce_configuration_vault_legacy'
      || '(text, boolean, text, text, text, integer, integer, text, text, text)';
    execute 'drop function if exists zenira_private.save_nfe_connection_profile_vault_legacy'
      || '(text, integer, integer, text, text, text)';
  end if;
end;
$$;

-- Segredos legados no Vault (somente os nomes criados pelo caminho antigo).
do $$
begin
  if to_regnamespace('vault') is not null then
    begin
      delete from vault.secrets
      where name like 'fiscal-%' or name like 'csc-%';
    exception when others then
      raise notice 'Nao foi possivel apagar segredos legados do Vault: %', sqlerrm;
    end;
  end if;
end;
$$;

drop policy if exists "owners upload fiscal certificates" on storage.objects;
drop policy if exists "owners read fiscal certificates" on storage.objects;
drop policy if exists "owners delete fiscal certificates" on storage.objects;

-- O Supabase bloqueia delete direto em storage.buckets (erro 42501), entao a
-- migration apenas torna o bucket legado privado (as policies de acesso ja
-- foram removidas acima). A delecao final do bucket e dos objetos e manual,
-- pelo painel do Supabase ou pela Storage API.
do $$
begin
  if exists (select 1 from storage.buckets where id = 'fiscal-certificates') then
    update storage.buckets set public = false where id = 'fiscal-certificates';
    raise notice
      'Bucket fiscal-certificates tornado privado; '
      'remova os certificados e apague o bucket pelo painel ou Storage API';
  end if;
end;
$$;

alter table public.fiscal_configurations
  drop column if exists csc,
  drop column if exists csc_id,
  drop column if exists csc_secret_id,
  drop column if exists certificate_path,
  drop column if exists certificate_filename,
  drop column if exists certificate_expires_at,
  drop column if exists certificate_password_secret_id;

notify pgrst, 'reload schema';

-- A15 (generico): mesmo vinculo pre-transmissao para NF-e 55 e NFC-e 65.
create or replace function public.attach_fiscal_signed_xml(
  p_document_id uuid,
  p_access_key text,
  p_xml_signed text,
  p_qr_code text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store_id uuid;
  v_document public.fiscal_documents%rowtype;
  v_expected_model text;
  v_expected_tp_amb text;
begin
  v_store_id := public.current_store_id();
  if v_store_id is null then
    raise exception 'Estabelecimento nao encontrado';
  end if;
  if not exists (
    select 1 from public.store_members
    where store_id = v_store_id and user_id = auth.uid() and role = 'owner'
  ) then
    raise exception 'Apenas o proprietario pode vincular o XML assinado';
  end if;

  select * into v_document
  from public.fiscal_documents
  where id = p_document_id and store_id = v_store_id
  for update;
  if not found or v_document.status <> 'transmitting' then
    raise exception 'Documento fiscal inexistente ou fora do estado de transmissao';
  end if;

  v_expected_model := case when v_document.document_type = 'nfce' then '65' else '55' end;
  v_expected_tp_amb := case when v_document.environment = 'producao' then '1' else '2' end;
  if p_access_key is null or p_access_key !~ '^[0-9]{44}$'
     or substring(p_access_key from 21 for 2) <> v_expected_model
     or p_xml_signed is null or btrim(p_xml_signed) = ''
     or position('Id="NFe' || p_access_key || '"' in p_xml_signed) = 0
     or (v_document.document_type = 'nfce'
         and position('<infNFeSupl>' in p_xml_signed) = 0)
     or substring(p_access_key from 23 for 3)::integer <> v_document.series
     or substring(p_access_key from 26 for 9)::integer <> v_document.number
     or substring(p_xml_signed from '<tpAmb>([^<]+)</tpAmb>') <> v_expected_tp_amb
     or substring(p_xml_signed from '<mod>([^<]+)</mod>') <> v_expected_model then
    raise exception 'Chave ou XML assinado diverge da reserva (modelo, serie, numero ou ambiente)';
  end if;
  if (v_document.access_key is not null and v_document.access_key <> p_access_key)
     or (v_document.xml_signed is not null and v_document.xml_signed <> p_xml_signed) then
    raise exception 'Documento ja vinculado a outra chave ou XML assinado';
  end if;

  update public.fiscal_documents
  set access_key = p_access_key,
      xml_signed = p_xml_signed,
      qr_code = coalesce(p_qr_code, qr_code),
      xml_signature_status = 'signed'
  where id = p_document_id;
end;
$$;

revoke all on function public.attach_fiscal_signed_xml(uuid, text, text, text)
  from public, anon, service_role;
grant execute on function public.attach_fiscal_signed_xml(uuid, text, text, text)
  to authenticated;

notify pgrst, 'reload schema';

-- Denegacao e reconciliacao tambem na NF-e 55 de homologacao.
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
  if p_status is null or p_status not in ('authorized', 'rejected', 'denied', 'transmitting', 'not_transmitted') then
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
  elsif p_status = 'denied' then
    if p_sefaz_status is null or p_sefaz_status not in ('110', '301', '302', '303') or
       p_protocol is not null or p_xml_authorized is not null or
       p_danfe_storage_path is not null or
       p_authorization_attestation_hash is not null or p_danfe_sha256 is not null then
      raise exception 'Retorno denegado contem dados de autorizacao invalidos';
    end if;
  elsif p_status = 'rejected' then
    if p_sefaz_status is null or p_sefaz_status !~ '^[0-9]{3}$' or
       p_sefaz_status in ('100', '150', '110', '301', '302', '303') or p_protocol is not null or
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
      sefaz_error_code = case when p_status in ('rejected', 'denied') then p_sefaz_status else null end,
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
      end,
      reconciliation_status = 'not_reconciled',
      reconciled_at = null,
      reconciliation_source = null
  where id = p_document_id;
end;
$$;


revoke all on function public.record_nfe_homologation_result(
  uuid, text, text, text, text, text, text, text, text, timestamptz, text, text
) from public, anon;
grant execute on function public.record_nfe_homologation_result(
  uuid, text, text, text, text, text, text, text, text, timestamptz, text, text
) to authenticated, service_role;

notify pgrst, 'reload schema';
