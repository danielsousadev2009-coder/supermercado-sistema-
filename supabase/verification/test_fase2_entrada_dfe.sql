-- Verificação pós-aplicação da Fase 2 (rodar em banco isolado/staging,
-- nunca direto em produção sem backup). Confere estrutura e idempotência
-- básica das RPCs de entrada DF-e.
do $$
begin
  if to_regclass('public.incoming_nfe_notes') is null then
    raise exception 'incoming_nfe_notes ausente';
  end if;
  if to_regclass('public.incoming_nfe_items') is null then
    raise exception 'incoming_nfe_items ausente';
  end if;
  if to_regclass('public.supplier_product_links') is null then
    raise exception 'supplier_product_links ausente';
  end if;
  if not exists (
    select 1 from pg_proc
    where proname = 'confirm_incoming_nfe_entry'
      and pronamespace = 'public'::regnamespace
  ) then
    raise exception 'confirm_incoming_nfe_entry ausente';
  end if;
  if exists (
    select 1
    from public.incoming_nfe_notes
    where status = 'entrada_feita' and purchase_id is null
  ) then
    raise exception 'nota com entrada feita sem compra vinculada';
  end if;
  if exists (
    select store_id, environment, access_key
    from public.incoming_nfe_notes
    group by store_id, environment, access_key
    having count(*) > 1
  ) then
    raise exception 'notas de entrada duplicadas por chave';
  end if;
  raise notice 'Fase 2 DF-e: estrutura ok';
end $$;
