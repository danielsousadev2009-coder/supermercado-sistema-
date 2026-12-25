-- Fase 1 (C9/C10/C12/A14/A15/A16/A18): verificacao estrutural das migrations
-- 202612240009 + 202612250010. Somente leitura de catalogo; nao transmite,
-- nao reserva numeracao e nao altera dados. Rodar em banco isolado/staging
-- apos aplicar as migrations, nunca como substituto de teste transacional.
do $$
declare
  v_missing text[] := '{}';
begin
  if to_regprocedure('public.create_pending_nfce(uuid)') is not null then
    v_missing := array_append(v_missing, 'create_pending_nfce ainda existe (C12)');
  end if;
  if to_regprocedure('public.reserve_nfce_document(uuid,text,boolean)') is null then
    v_missing := array_append(v_missing, 'reserve_nfce_document ausente');
  end if;
  if to_regprocedure('public.attach_nfce_signed_xml(uuid,text,text,text)') is null then
    v_missing := array_append(v_missing, 'attach_nfce_signed_xml ausente (A15)');
  end if;
  if to_regprocedure('public.get_fiscal_reservation(uuid)') is null then
    v_missing := array_append(v_missing, 'get_fiscal_reservation ausente');
  end if;
  if to_regprocedure(
    'public.save_fiscal_configuration(text,boolean,boolean,integer,integer,integer,integer,text,text)'
  ) is not null then
    v_missing := array_append(v_missing, 'save_fiscal_configuration legada ainda existe (A18)');
  end if;
  if to_regprocedure(
    'public.save_nfce_configuration(text,boolean,text,text,text,integer,integer,text,text)'
  ) is not null then
    v_missing := array_append(v_missing, 'save_nfce_configuration legada ainda existe (A18)');
  end if;
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'fiscal_configurations'
      and column_name in (
        'csc', 'csc_id', 'csc_secret_id', 'certificate_path',
        'certificate_password_secret_id'
      )
  ) then
    v_missing := array_append(v_missing, 'colunas legadas de segredo ainda existem (A18)');
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'fiscal_configurations'
      and column_name = 'nfce_next_number_producao'
  ) then
    v_missing := array_append(v_missing, 'contador NFC-e por ambiente ausente (A14)');
  end if;
  if not exists (
    select 1 from pg_indexes
    where schemaname = 'public'
      and indexname = 'fiscal_documents_one_active_per_sale'
  ) then
    v_missing := array_append(v_missing, 'unicidade fiscal por venda ausente (A16)');
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'fiscal_documents'
      and column_name = 'reconciliation_status'
  ) then
    v_missing := array_append(v_missing, 'reconciliation_status ausente (C9)');
  end if;
  if position(
    'tax_confirmed_by is null'
    in pg_get_functiondef('public.reserve_nfce_document(uuid,text,boolean)'::regprocedure)
  ) = 0 then
    v_missing := array_append(v_missing, 'reserva NFC-e sem trava C10');
  end if;

  if array_length(v_missing, 1) > 0 then
    raise exception 'Fase 1 incompleta: %', array_to_string(v_missing, '; ');
  end if;
  raise notice 'Fase 1: estrutura fiscal integra (C9/C10/C12/A14/A15/A16/A18)';
end;
$$;
