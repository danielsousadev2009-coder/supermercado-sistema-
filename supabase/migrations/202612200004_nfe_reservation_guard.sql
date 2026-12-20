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
    select 1 from public.fiscal_documents d
    where d.store_id = v_store_id
      and d.sale_id = p_sale_id
      and d.document_type = 'nfe'
      and d.environment = 'homologacao'
      and d.status = 'authorized'
  ) then
    raise exception 'Esta venda ja possui NF-e autorizada; consulte os documentos fiscais em vez de retransmitir';
  end if;
  if exists (
    select 1 from public.fiscal_documents d
    where d.store_id = v_store_id
      and d.sale_id = p_sale_id
      and d.document_type = 'nfe'
      and d.environment = 'homologacao'
      and d.status = 'transmitting'
  ) then
    raise exception 'Esta venda possui transmissao pendente; consulte a situacao da NF-e antes de tentar novamente';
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
