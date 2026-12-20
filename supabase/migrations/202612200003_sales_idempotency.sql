drop function if exists public.finalize_credit_sale(
  jsonb, numeric, numeric, uuid, text, text, jsonb
);

do $$
begin
  if to_regprocedure('public.finalize_sale(jsonb,jsonb,numeric)') is not null
     and to_regprocedure('public.finalize_sale_core(jsonb,jsonb,numeric)') is null then
    execute 'alter function public.finalize_sale(jsonb,jsonb,numeric) rename to finalize_sale_core';
  end if;
end;
$$;
drop function if exists public.finalize_sale(jsonb, jsonb, numeric);

revoke all on function public.finalize_sale_core(jsonb, jsonb, numeric) from public;
revoke all on function public.finalize_sale_core(jsonb, jsonb, numeric) from authenticated;

create table if not exists public.sale_idempotency_requests (
  store_id uuid not null references public.stores(id) on delete cascade,
  idempotency_key uuid not null,
  request_fingerprint text not null check (length(request_fingerprint) = 32),
  sale_id uuid,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  primary key (store_id, idempotency_key),
  foreign key (store_id, sale_id)
    references public.sales (store_id, id)
    on delete restrict
);

alter table public.sale_idempotency_requests enable row level security;
revoke all on public.sale_idempotency_requests from public;
revoke all on public.sale_idempotency_requests from authenticated;

create or replace function public.reserve_sale_idempotency_request(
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
  v_existing_sale_id uuid;
begin
  v_store_id := public.current_store_id();
  if v_store_id is null or not exists (
    select 1 from public.store_members m
    where m.store_id = v_store_id and m.user_id = auth.uid()
  ) then
    raise exception 'Usuário não pertence à loja atual';
  end if;
  if p_idempotency_key is null or p_request_payload is null then
    raise exception 'Identificador da tentativa de venda inválido';
  end if;

  v_fingerprint := md5(p_request_payload::text);
  perform pg_advisory_xact_lock(
    hashtextextended(v_store_id::text || ':' || p_idempotency_key::text, 0)
  );

  select request_fingerprint, sale_id
  into v_existing_fingerprint, v_existing_sale_id
  from public.sale_idempotency_requests
  where store_id = v_store_id
    and idempotency_key = p_idempotency_key;
  if found then
    if v_existing_fingerprint <> v_fingerprint then
      raise exception 'A chave já foi usada com dados diferentes; consulte o resultado antes de tentar outra venda';
    end if;
    if v_existing_sale_id is null then
      raise exception 'A tentativa anterior ainda não tem resultado confirmado; consulte novamente';
    end if;
    return v_existing_sale_id;
  end if;

  insert into public.sale_idempotency_requests (
    store_id, idempotency_key, request_fingerprint, created_by
  ) values (
    v_store_id, p_idempotency_key, v_fingerprint, auth.uid()
  );
  return null;
end;
$$;

create or replace function public.finalize_sale(
  p_idempotency_key uuid,
  p_items jsonb,
  p_payments jsonb,
  p_discount numeric default 0
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_existing_sale_id uuid;
  v_sale_id uuid;
  v_store_id uuid;
begin
  v_store_id := public.current_store_id();
  v_existing_sale_id := public.reserve_sale_idempotency_request(
    p_idempotency_key,
    jsonb_build_object(
      'items', p_items,
      'payments', p_payments,
      'discount', p_discount
    )
  );
  if v_existing_sale_id is not null then
    return v_existing_sale_id;
  end if;

  v_sale_id := public.finalize_sale_core(p_items, p_payments, p_discount);
  update public.sale_idempotency_requests
  set sale_id = v_sale_id
  where store_id = v_store_id
    and idempotency_key = p_idempotency_key;
  return v_sale_id;
end;
$$;

create or replace function public.finalize_credit_sale(
  p_idempotency_key uuid,
  p_items jsonb,
  p_discount numeric,
  p_expected_total numeric,
  p_customer_id uuid default null,
  p_customer_name text default null,
  p_customer_phone text default null,
  p_installments jsonb default '[]'::jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store_id uuid;
  v_customer_id uuid;
  v_sale_id uuid;
  v_existing_sale_id uuid;
  v_installment jsonb;
  v_installment_number integer := 0;
  v_installments_total numeric(12,2) := 0;
  v_total numeric(12,2);
  v_due_date date;
  v_payment_count integer;
begin
  v_store_id := public.current_store_id();
  v_existing_sale_id := public.reserve_sale_idempotency_request(
    p_idempotency_key,
    jsonb_build_object(
      'items', p_items,
      'discount', p_discount,
      'expected_total', p_expected_total,
      'customer_id', p_customer_id,
      'customer_name', nullif(btrim(coalesce(p_customer_name, '')), ''),
      'customer_phone', nullif(btrim(coalesce(p_customer_phone, '')), ''),
      'installments', p_installments
    )
  );
  if v_existing_sale_id is not null then
    return v_existing_sale_id;
  end if;

  if jsonb_typeof(p_installments) is distinct from 'array'
     or jsonb_array_length(p_installments) = 0 then
    raise exception 'Informe ao menos um vencimento para a venda fiado';
  end if;
  if p_expected_total is null or p_expected_total <= 0
     or p_expected_total <> round(p_expected_total, 2) then
    raise exception 'Total da venda fiado inválido';
  end if;
  if p_customer_id is null then
    if p_customer_name is null or length(btrim(p_customer_name)) = 0
       or length(btrim(p_customer_name)) > 160 then
      raise exception 'Informe o nome do cliente para registrar a venda fiado';
    end if;
    if p_customer_phone is not null and length(btrim(p_customer_phone)) > 40 then
      raise exception 'Telefone do cliente muito longo';
    end if;
    insert into public.customers (store_id, name, phone, created_by)
    values (
      v_store_id,
      btrim(p_customer_name),
      nullif(btrim(coalesce(p_customer_phone, '')), ''),
      auth.uid()
    )
    returning id into v_customer_id;
  else
    select id into v_customer_id
    from public.customers
    where id = p_customer_id
      and store_id = v_store_id;
    if not found then
      raise exception 'Cliente não encontrado nesta loja';
    end if;
  end if;

  for v_installment in select value from jsonb_array_elements(p_installments)
  loop
    if coalesce(v_installment->>'amount', '') = ''
       or coalesce(v_installment->>'due_date', '') = '' then
      raise exception 'Cada vencimento precisa de valor e data';
    end if;
    if (v_installment->>'amount')::numeric <= 0
       or (v_installment->>'amount')::numeric <> round((v_installment->>'amount')::numeric, 2) then
      raise exception 'O valor do vencimento deve ser positivo e ter no máximo duas casas decimais';
    end if;
    v_installments_total := v_installments_total + (v_installment->>'amount')::numeric;
  end loop;
  if round(v_installments_total, 2) <> p_expected_total then
    raise exception 'A soma dos vencimentos deve ser igual ao total da venda';
  end if;

  v_sale_id := public.finalize_sale_core(
    p_items,
    jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', p_expected_total)),
    p_discount
  );

  select total into v_total
  from public.sales
  where id = v_sale_id
    and store_id = v_store_id;
  if v_total is null or v_total <> p_expected_total then
    raise exception 'Total da venda mudou; revise o carrinho antes de confirmar o fiado';
  end if;

  update public.sales
  set customer_id = v_customer_id
  where id = v_sale_id
    and store_id = v_store_id;
  update public.sale_payments
  set method = 'store_credit'
  where sale_id = v_sale_id
    and method = 'cash';
  get diagnostics v_payment_count = row_count;
  if v_payment_count <> 1 then
    raise exception 'Não foi possível vincular o pagamento fiado à venda';
  end if;

  for v_installment in select value from jsonb_array_elements(p_installments)
  loop
    v_installment_number := v_installment_number + 1;
    v_due_date := (v_installment->>'due_date')::date;
    insert into public.accounts_receivable (
      store_id, sale_id, customer_id, installment_number, due_date, amount
    ) values (
      v_store_id, v_sale_id, v_customer_id, v_installment_number,
      v_due_date, (v_installment->>'amount')::numeric
    );
  end loop;

  update public.sale_idempotency_requests
  set sale_id = v_sale_id
  where store_id = v_store_id
    and idempotency_key = p_idempotency_key;
  return v_sale_id;
end;
$$;

create or replace function public.get_sale_request_result(p_idempotency_key uuid)
returns table (sale_id uuid)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store_id uuid;
  v_sale_id uuid;
begin
  v_store_id := public.current_store_id();
  if v_store_id is null or not exists (
    select 1 from public.store_members m
    where m.store_id = v_store_id and m.user_id = auth.uid()
  ) then
    raise exception 'Usuário não pertence à loja atual';
  end if;
  if p_idempotency_key is null then
    raise exception 'Identificador da tentativa de venda inválido';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended(v_store_id::text || ':' || p_idempotency_key::text, 0)
  );
  select r.sale_id into v_sale_id
  from public.sale_idempotency_requests r
  where r.store_id = v_store_id
    and r.idempotency_key = p_idempotency_key;
  if found and v_sale_id is not null then
    return query select v_sale_id;
  end if;
end;
$$;

revoke all on function public.reserve_sale_idempotency_request(uuid, jsonb) from public;
revoke all on function public.reserve_sale_idempotency_request(uuid, jsonb) from authenticated;
revoke all on function public.finalize_sale(uuid, jsonb, jsonb, numeric) from public;
revoke all on function public.finalize_credit_sale(uuid, jsonb, numeric, numeric, uuid, text, text, jsonb) from public;
revoke all on function public.get_sale_request_result(uuid) from public;
grant execute on function public.finalize_sale(uuid, jsonb, jsonb, numeric) to authenticated;
grant execute on function public.finalize_credit_sale(uuid, jsonb, numeric, numeric, uuid, text, text, jsonb) to authenticated;
grant execute on function public.get_sale_request_result(uuid) to authenticated;
