-- Varredura 26/12/2026 (1.0.28), bugs 3 e 13.
--
-- Bug 3: compra manual (receive_purchase) e pagamentos
-- (pay_account_payable / pay_account_receivable) sem idempotencia:
-- clique duplo ou retry apos queda de rede duplicava estoque/pagamento.
-- Mesmo padrao da venda (202612200003): a funcao antiga vira *_core
-- (sem grant) e o wrapper exige p_idempotency_key; repetir a mesma
-- chave com os mesmos dados devolve o resultado ja gravado.
--
-- Bug 13: campo legado nfce_production_next_number (migration
-- 202612210001) ficou em 1 enquanto o contador real de producao
-- (nfce_next_number_producao) ja esta em 2 apos a primeira NFC-e real.
-- Sincroniza o legado A PARTIR do contador real, sem resetar nada:
-- producao continua proximo=2, homologacao proximo=14. O environment
-- geral (legado da NF-e 55, fora de uso) apontava homologacao enquanto
-- a NFC-e esta em producao; alinha com nfce_environment. Isso so
-- bloqueia as funcoes mortas de homologacao NF-e 55.

create table if not exists public.operation_idempotency_requests (
  store_id uuid not null references public.stores(id) on delete cascade,
  operation text not null check (operation in (
    'receive_purchase', 'pay_account_payable', 'pay_account_receivable'
  )),
  idempotency_key uuid not null,
  request_fingerprint text not null check (length(request_fingerprint) = 32),
  result_id uuid,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  primary key (store_id, operation, idempotency_key)
);

alter table public.operation_idempotency_requests enable row level security;
revoke all on public.operation_idempotency_requests from public;
revoke all on public.operation_idempotency_requests from authenticated;

create or replace function public.reserve_operation_idempotency_request(
  p_operation text,
  p_idempotency_key uuid,
  p_request_payload jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store_id uuid;
  v_fingerprint text;
  v_existing_fingerprint text;
  v_existing_result_id uuid;
  v_found boolean;
begin
  v_store_id := public.current_store_id();
  if v_store_id is null or not exists (
    select 1 from public.store_members m
    where m.store_id = v_store_id and m.user_id = auth.uid()
  ) then
    raise exception 'Usuário não pertence à loja atual';
  end if;
  if p_idempotency_key is null or p_request_payload is null then
    raise exception 'Identificador da tentativa inválido';
  end if;

  v_fingerprint := md5(p_request_payload::text);
  perform pg_advisory_xact_lock(
    hashtextextended(
      v_store_id::text || ':' || p_operation || ':' || p_idempotency_key::text, 0)
  );

  select request_fingerprint, result_id, true
  into v_existing_fingerprint, v_existing_result_id, v_found
  from public.operation_idempotency_requests
  where store_id = v_store_id
    and operation = p_operation
    and idempotency_key = p_idempotency_key;
  if coalesce(v_found, false) then
    if v_existing_fingerprint <> v_fingerprint then
      raise exception 'A chave já foi usada com dados diferentes; confira o resultado antes de tentar outra operação';
    end if;
    if v_existing_result_id is null then
      raise exception 'A tentativa anterior ainda não tem resultado confirmado; consulte novamente';
    end if;
    return v_existing_result_id;
  end if;

  insert into public.operation_idempotency_requests (
    store_id, operation, idempotency_key, request_fingerprint, created_by
  ) values (
    v_store_id, p_operation, p_idempotency_key, v_fingerprint, auth.uid()
  );
  return null;
end;
$$;

revoke all on function public.reserve_operation_idempotency_request(text, uuid, jsonb) from public;
revoke all on function public.reserve_operation_idempotency_request(text, uuid, jsonb) from authenticated;

-- Renomeia as implementacoes atuais para *_core (padrao da venda).
do $$
begin
  if to_regprocedure('public.receive_purchase(uuid,jsonb,jsonb,numeric,text,text,text)') is not null
     and to_regprocedure('public.receive_purchase_core(uuid,jsonb,jsonb,numeric,text,text,text)') is null then
    execute 'alter function public.receive_purchase(uuid, jsonb, jsonb, numeric, text, text, text) rename to receive_purchase_core';
  end if;
  if to_regprocedure('public.pay_account_payable(uuid,numeric,text,text)') is not null
     and to_regprocedure('public.pay_account_payable_core(uuid,numeric,text,text)') is null then
    execute 'alter function public.pay_account_payable(uuid, numeric, text, text) rename to pay_account_payable_core';
  end if;
  if to_regprocedure('public.pay_account_receivable(uuid,numeric,text,text)') is not null
     and to_regprocedure('public.pay_account_receivable_core(uuid,numeric,text,text)') is null then
    execute 'alter function public.pay_account_receivable(uuid, numeric, text, text) rename to pay_account_receivable_core';
  end if;
end;
$$;

revoke all on function public.receive_purchase_core(uuid, jsonb, jsonb, numeric, text, text, text) from public;
revoke all on function public.receive_purchase_core(uuid, jsonb, jsonb, numeric, text, text, text) from authenticated;
revoke all on function public.pay_account_payable_core(uuid, numeric, text, text) from public;
revoke all on function public.pay_account_payable_core(uuid, numeric, text, text) from authenticated;
revoke all on function public.pay_account_receivable_core(uuid, numeric, text, text) from public;
revoke all on function public.pay_account_receivable_core(uuid, numeric, text, text) from authenticated;

create or replace function public.receive_purchase(
  p_idempotency_key uuid,
  p_supplier_id uuid,
  p_items jsonb,
  p_installments jsonb default '[]'::jsonb,
  p_paid_amount numeric default 0,
  p_paid_method text default null,
  p_invoice_number text default null,
  p_notes text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store_id uuid;
  v_existing_id uuid;
  v_purchase_id uuid;
begin
  v_store_id := public.current_store_id();
  v_existing_id := public.reserve_operation_idempotency_request(
    'receive_purchase',
    p_idempotency_key,
    jsonb_build_object(
      'supplier_id', p_supplier_id,
      'items', p_items,
      'installments', p_installments,
      'paid_amount', p_paid_amount,
      'paid_method', p_paid_method,
      'invoice_number', p_invoice_number,
      'notes', p_notes
    )
  );
  if v_existing_id is not null then
    return v_existing_id;
  end if;
  v_purchase_id := public.receive_purchase_core(
    p_supplier_id, p_items, p_installments, p_paid_amount,
    p_paid_method, p_invoice_number, p_notes
  );
  update public.operation_idempotency_requests
  set result_id = v_purchase_id
  where store_id = v_store_id
    and operation = 'receive_purchase'
    and idempotency_key = p_idempotency_key;
  return v_purchase_id;
end;
$$;

revoke all on function public.receive_purchase(uuid, uuid, jsonb, jsonb, numeric, text, text, text) from public;
grant execute on function public.receive_purchase(uuid, uuid, jsonb, jsonb, numeric, text, text, text) to authenticated;

create or replace function public.pay_account_payable(
  p_idempotency_key uuid,
  p_payable_id uuid,
  p_amount numeric,
  p_method text,
  p_reference text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store_id uuid;
  v_existing_id uuid;
begin
  v_store_id := public.current_store_id();
  v_existing_id := public.reserve_operation_idempotency_request(
    'pay_account_payable',
    p_idempotency_key,
    jsonb_build_object(
      'payable_id', p_payable_id,
      'amount', p_amount,
      'method', p_method,
      'reference', p_reference
    )
  );
  if v_existing_id is not null then
    return v_existing_id;
  end if;
  perform public.pay_account_payable_core(
    p_payable_id, p_amount, p_method, p_reference
  );
  update public.operation_idempotency_requests
  set result_id = p_payable_id
  where store_id = v_store_id
    and operation = 'pay_account_payable'
    and idempotency_key = p_idempotency_key;
  return p_payable_id;
end;
$$;

revoke all on function public.pay_account_payable(uuid, uuid, numeric, text, text) from public;
grant execute on function public.pay_account_payable(uuid, uuid, numeric, text, text) to authenticated;

create or replace function public.pay_account_receivable(
  p_idempotency_key uuid,
  p_receivable_id uuid,
  p_amount numeric,
  p_method text,
  p_reference text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store_id uuid;
  v_existing_id uuid;
begin
  v_store_id := public.current_store_id();
  v_existing_id := public.reserve_operation_idempotency_request(
    'pay_account_receivable',
    p_idempotency_key,
    jsonb_build_object(
      'receivable_id', p_receivable_id,
      'amount', p_amount,
      'method', p_method,
      'reference', p_reference
    )
  );
  if v_existing_id is not null then
    return v_existing_id;
  end if;
  perform public.pay_account_receivable_core(
    p_receivable_id, p_amount, p_method, p_reference
  );
  update public.operation_idempotency_requests
  set result_id = p_receivable_id
  where store_id = v_store_id
    and operation = 'pay_account_receivable'
    and idempotency_key = p_idempotency_key;
  return p_receivable_id;
end;
$$;

revoke all on function public.pay_account_receivable(uuid, uuid, numeric, text, text) from public;
grant execute on function public.pay_account_receivable(uuid, uuid, numeric, text, text) to authenticated;

comment on table public.operation_idempotency_requests is
  'Idempotencia de compra manual e pagamentos (padrao da venda); sem leitura direta para authenticated.';

-- Bug 13: sincroniza legado a partir do contador real (nunca para tras,
-- nunca reseta) e alinha o environment geral com o da NFC-e.
update public.fiscal_configurations
set nfce_production_next_number = greatest(
      nfce_production_next_number, nfce_next_number_producao),
    nfce_production_series = nfce_series_producao,
    environment = nfce_environment,
    updated_at = now()
where nfce_production_next_number < nfce_next_number_producao
   or nfce_production_series is distinct from nfce_series_producao
   or environment is distinct from nfce_environment;

notify pgrst, 'reload schema';
