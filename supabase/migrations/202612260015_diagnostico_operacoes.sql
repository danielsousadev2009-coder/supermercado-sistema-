-- Diagnostico de caixa/idempotencia sem abrir a tabela protegida.
--
-- sale_idempotency_requests nao tem grant para authenticated de proposito:
-- quem le/escreve nela e a RPC security definer da venda (finalize_sale).
-- O diagnostico consultava a tabela direto e mostrava REPROVADO
-- (42501 permission denied) mesmo com a venda funcionando. Esta RPC devolve
-- so booleanos de estrutura, sem nenhum dado, para a tela refletir a
-- realidade sem afrouxar a protecao.

create or replace function public.diagnostic_operations_schema()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store_id uuid;
begin
  v_store_id := public.current_store_id();
  if v_store_id is null or not exists (
    select 1
    from public.store_members m
    where m.store_id = v_store_id
      and m.user_id = auth.uid()
  ) then
    raise exception 'Usuario nao pertence a loja atual';
  end if;

  return jsonb_build_object(
    'cash_register_sessions',
      to_regclass('public.cash_register_sessions') is not null,
    'cash_register_movements',
      to_regclass('public.cash_register_movements') is not null,
    'sale_idempotency_protected',
      to_regclass('public.sale_idempotency_requests') is not null
      and exists (
        select 1 from pg_class c
        where c.oid = 'public.sale_idempotency_requests'::regclass
          and c.relrowsecurity
      )
      and not has_table_privilege(
        'authenticated', 'public.sale_idempotency_requests', 'select'
      ),
    'finalize_sale_available',
      to_regprocedure('public.finalize_sale(uuid,jsonb,jsonb,numeric)') is not null
  );
end;
$$;

revoke all on function public.diagnostic_operations_schema() from public;
grant execute on function public.diagnostic_operations_schema() to authenticated;

comment on function public.diagnostic_operations_schema() is
  'Booleanos de estrutura de caixa/idempotencia para o diagnostico; nao expoe dados nem abre sale_idempotency_requests.';
