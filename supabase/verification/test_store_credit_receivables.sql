-- Transactional smoke test for store credit and sale idempotency.
-- Run only after applying all prerequisite migrations. All test rows are rolled back.
begin;

do $$
declare
  v_manager_id uuid;
  v_store_id uuid;
  v_product_id uuid;
  v_sale_id uuid;
  v_idempotency_key uuid := gen_random_uuid();
  v_customer_name text;
  v_customer_id uuid;
  v_receivable_id uuid;
  v_receivable_count integer;
  v_credit_method text;
  v_paid numeric;
  v_status text;
  v_denied boolean := false;
begin
  select m.user_id, m.store_id
  into v_manager_id, v_store_id
  from public.store_members m
  where m.role in ('owner', 'manager')
    and m.store_id = (
      select current_membership.store_id
      from public.store_members current_membership
      where current_membership.user_id = m.user_id
      order by current_membership.created_at
      limit 1
    )
  order by m.created_at
  limit 1;
  if v_manager_id is null then
    raise exception 'Test requires an existing owner or manager';
  end if;
  perform set_config('request.jwt.claim.sub', v_manager_id::text, true);
  perform set_config(
    'request.jwt.claims',
    jsonb_build_object('sub', v_manager_id, 'role', 'authenticated')::text,
    true
  );
  perform public.open_cash_register(10);

  insert into public.products (
    store_id, name, unit, cost_price, sale_price, minimum_stock, status
  ) values (
    v_store_id, 'Teste fiado ' || gen_random_uuid()::text,
    'UN', 5, 15, 0, 'active'
  )
  returning id into v_product_id;
  v_customer_name := 'Cliente de teste fiado ' || v_product_id::text;
  perform public.adjust_product_stock(v_product_id, 5, 'Estoque inicial do teste fiado');

  v_sale_id := public.finalize_credit_sale(
    v_idempotency_key,
    jsonb_build_array(jsonb_build_object(
      'product_id', v_product_id,
      'quantity', 2
    )),
    0,
    30,
    null,
    v_customer_name,
    '9999999999',
    jsonb_build_array(
      jsonb_build_object('due_date', (current_date + 15)::text, 'amount', 10),
      jsonb_build_object('due_date', (current_date + 30)::text, 'amount', 20)
    )
  );
  if public.finalize_credit_sale(
    v_idempotency_key,
    jsonb_build_array(jsonb_build_object(
      'product_id', v_product_id,
      'quantity', 2
    )),
    0,
    30,
    null,
    v_customer_name,
    '9999999999',
    jsonb_build_array(
      jsonb_build_object('due_date', (current_date + 15)::text, 'amount', 10),
      jsonb_build_object('due_date', (current_date + 30)::text, 'amount', 20)
    )
  ) <> v_sale_id then
    raise exception 'Retrying the same credit request returned a different sale id';
  end if;
  if (select count(*) from public.customers where store_id = v_store_id and name = v_customer_name) <> 1 then
    raise exception 'Retrying the same credit request created a duplicate customer';
  end if;

  select customer_id into v_customer_id
  from public.sales where id = v_sale_id and store_id = v_store_id;
  if v_customer_id is null
     or (select name from public.customers where id = v_customer_id) <> v_customer_name
     or (select phone from public.customers where id = v_customer_id) <> '9999999999' then
    raise exception 'Minimal customer record was not linked to the credit sale';
  end if;

  select method into v_credit_method
  from public.sale_payments
  where sale_id = v_sale_id;
  if v_credit_method <> 'store_credit' then
    raise exception 'Credit sale was not recorded as store credit';
  end if;
  select count(*) into v_receivable_count
  from public.accounts_receivable
  where sale_id = v_sale_id and store_id = v_store_id;
  if v_receivable_count <> 2 then
    raise exception 'Expected two receivable installments, found %', v_receivable_count;
  end if;

  select id into v_receivable_id
  from public.accounts_receivable
  where sale_id = v_sale_id and installment_number = 1;
  perform public.pay_account_receivable(gen_random_uuid(), v_receivable_id, 4, 'cash', 'Partial receipt test');
  perform public.pay_account_receivable(gen_random_uuid(), v_receivable_id, 6, 'pix', 'Settle first installment');
  select paid_amount, status into v_paid, v_status
  from public.accounts_receivable where id = v_receivable_id;
  if v_paid <> 10 or v_status <> 'paid' then
    raise exception 'Receivable installment was not settled correctly: paid %, status %', v_paid, v_status;
  end if;

  begin
    perform public.finalize_sale(
      gen_random_uuid(),
      jsonb_build_array(jsonb_build_object('product_id', v_product_id, 'quantity', 1)),
      jsonb_build_array(jsonb_build_object('method', 'store_credit', 'amount', 15)),
      0
    );
    raise exception 'Direct finalize_sale unexpectedly accepted store credit';
  exception when others then
    if position('Pagamento inválido' in sqlerrm) = 0 then
      raise;
    end if;
    v_denied := true;
  end;
  if not v_denied then
    raise exception 'Store credit was not restricted to the receivables workflow';
  end if;
  if (select stock from public.products where id = v_product_id) <> 3 then
    raise exception 'Rejected direct store-credit sale changed inventory';
  end if;

  raise notice 'Store-credit smoke test passed: minimal customer, installments, partial payments, and protected sale workflow.';
end;
$$;

rollback;
