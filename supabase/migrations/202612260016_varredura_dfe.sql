-- Varredura 1.0.14: travas de entrada DF-e e cursor NSU.
-- 1) Entrada so de nota de producao, autorizada (situacao '1' confirmada)
--    e destinada ao CNPJ da loja; total da compra = vNF da nota e as
--    parcelas da cobranca viram contas a pagar mesmo com frete/desconto.
-- 2) Download por chave (ciencia) nao sobrescreve cursor NSU/cooldown.

drop function if exists public.store_incoming_nfe_distribution(text, text, text, boolean, jsonb);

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
       or coalesce(v_parsed->>'accessKey', '') !~ '^[0-9]{44}$'
       or coalesce(v_item->>'schema', '') not in ('resNFe', 'procNFe') then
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
      nullif(v_parsed->>'situation', ''),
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
          when excluded.document_schema = 'procNFe' then 'procNFe'
          else incoming_nfe_notes.document_schema end,
        situation = coalesce(excluded.situation, incoming_nfe_notes.situation),
        issuer_cnpj = coalesce(excluded.issuer_cnpj, incoming_nfe_notes.issuer_cnpj),
        issuer_name = coalesce(excluded.issuer_name, incoming_nfe_notes.issuer_name),
        recipient_cnpj = coalesce(excluded.recipient_cnpj, incoming_nfe_notes.recipient_cnpj),
        number = coalesce(excluded.number, incoming_nfe_notes.number),
        series = coalesce(excluded.series, incoming_nfe_notes.series),
        issued_at = coalesce(excluded.issued_at, incoming_nfe_notes.issued_at),
        total = coalesce(excluded.total, incoming_nfe_notes.total),
        products_total = coalesce(excluded.products_total, incoming_nfe_notes.products_total),
        freight = excluded.freight,
        discount = excluded.discount,
        installments = case when jsonb_array_length(excluded.installments) > 0
          then excluded.installments else incoming_nfe_notes.installments end,
        summary_xml_compressed = coalesce(
          excluded.summary_xml_compressed, incoming_nfe_notes.summary_xml_compressed),
        full_xml_compressed = coalesce(
          excluded.full_xml_compressed, incoming_nfe_notes.full_xml_compressed),
        updated_at = now()
    returning id into v_note_id;

    if v_item->>'schema' = 'procNFe'
       and jsonb_typeof(v_parsed->'items') = 'array' then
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
      has_more = excluded.has_more,
      last_synced_at = now(),
      last_cstat = excluded.last_cstat,
      last_error = null,
      next_allowed_at = excluded.next_allowed_at,
      updated_at = now();
  end if;

  return v_inserted;
end;
$$;

revoke all on function public.store_incoming_nfe_distribution(text, text, text, boolean, jsonb, boolean) from public;
grant execute on function public.store_incoming_nfe_distribution(text, text, text, boolean, jsonb, boolean) to authenticated;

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

  -- Parcelas da nota viram contas a pagar, se somarem o total da entrada.
  select coalesce(sum((value->>'amount')::numeric), 0)
  into v_installments_total
  from jsonb_array_elements(v_note.installments);
  if v_installments_total > 0 then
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

revoke all on function public.confirm_incoming_nfe_entry(uuid, jsonb) from public;
grant execute on function public.confirm_incoming_nfe_entry(uuid, jsonb) to authenticated;

-- Daniel nao quer abertura/fechamento de caixa: venda nao exige sessao.
-- O trigger continua vinculando a sessao quando houver uma aberta.
create or replace function public.attach_active_cash_register_session()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_current_store_id uuid;
  v_session_id uuid;
begin
  v_current_store_id := public.current_store_id();
  if v_current_store_id is null or new.store_id <> v_current_store_id then
    raise exception 'Venda fora da loja ativa';
  end if;
  select id into v_session_id
  from public.cash_register_sessions
  where store_id = v_current_store_id
    and closed_at is null
  for update;
  new.cash_register_session_id := v_session_id;
  return new;
end;
$$;

-- Homologacao autorizada nao bloqueia a emissao real da mesma venda:
-- unicidade de documento ativo por venda vale por ambiente.
drop index if exists public.fiscal_documents_one_active_per_sale;
create unique index fiscal_documents_one_active_per_sale
  on public.fiscal_documents(sale_id, environment)
  where sale_id is not null
    and status in ('pending', 'transmitting', 'authorized', 'contingency');
