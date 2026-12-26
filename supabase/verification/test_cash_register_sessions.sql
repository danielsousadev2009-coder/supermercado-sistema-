-- Transactional smoke test for cash sessions and sale idempotency.
-- Run only in a non-production Supabase database after applying all prerequisites.
-- It uses an existing owner/manager and rolls all test data back.
begin;

do $$
declare
  v_user_id uuid;
  v_store_id uuid;
  v_product_id uuid;
  v_session_id uuid;
  v_sale_id uuid;
  v_found_sale_id uuid;
  v_sale_request_key uuid := gen_random_uuid();
  v_credit_sale_id uuid;
  v_credit_request_key uuid := gen_random_uuid();
  v_receivable_id uuid;
  v_summary record;
  v_close record;
  v_denied boolean := false;
begin
  select m.user_id, m.store_id
  into v_user_id, v_store_id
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
  if v_user_id is null then
    raise exception 'Test requires an existing owner or manager';
  end if;
  perform set_config('request.jwt.claim.sub', v_user_id::text, true);
  perform set_config(
    'request.jwt.claims',
    jsonb_build_object('sub', v_user_id, 'role', 'authenticated')::text,
    true
  );

  v_session_id := public.open_cash_register(10);
  if v_session_id is null then
    raise exception 'Opening the cash register did not return a session id';
  end if;

  begin
    perform public.open_cash_register(0);
    raise exception 'A second open session was unexpectedly accepted';
  exception when others then
    if position('Já existe um caixa aberto' in sqlerrm) = 0 then raise; end if;
  end;

  perform public.record_cash_register_movement('supply', 5, 'Smoke test supply');
  begin
    perform public.record_cash_register_movement('withdrawal', 31, 'Excessive smoke test withdrawal');
    raise exception 'A withdrawal above the expected balance was unexpectedly accepted';
  exception when others then
    if position('sangria supera' in lower(sqlerrm)) = 0 then raise; end if;
  end;

  insert into public.products (
    store_id, name, unit, cost_price, sale_price, minimum_stock, status
  ) values (
    v_store_id, 'Teste caixa ' || gen_random_uuid()::text,
    'UN', 5, 15, 0, 'active'
  )
  returning id into v_product_id;
  perform public.adjust_product_stock(v_product_id, 2, 'Estoque inicial do teste de caixa');

  v_sale_id := public.finalize_sale(
    v_sale_request_key,
    jsonb_build_array(jsonb_build_object('product_id', v_product_id, 'quantity', 1)),
    jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 15)),
    0
  );
  if public.finalize_sale(
    v_sale_request_key,
    jsonb_build_array(jsonb_build_object('product_id', v_product_id, 'quantity', 1)),
    jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 15)),
    0
  ) <> v_sale_id then
    raise exception 'Retrying the same sale request returned a different sale id';
  end if;
  select sale_id into v_found_sale_id
  from public.get_sale_request_result(v_sale_request_key);
  if v_found_sale_id <> v_sale_id then
    raise exception 'Sale request recovery did not return the committed sale';
  end if;
  begin
    perform public.finalize_sale(
      v_sale_request_key,
      jsonb_build_array(jsonb_build_object('product_id', v_product_id, 'quantity', 0.5)),
      jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 7.5)),
      0
    );
    raise exception 'Reusing a sale key with different data was unexpectedly accepted';
  exception when others then
    if position('chave já foi usada' in lower(sqlerrm)) = 0 then raise; end if;
  end;
  if (select stock from public.products where id = v_product_id) <> 1 then
    raise exception 'Retrying the same sale request decremented inventory twice';
  end if;
  if (select cash_register_session_id from public.sales where id = v_sale_id) <> v_session_id then
    raise exception 'The sale was not attached to the active cash session';
  end if;

  v_credit_sale_id := public.finalize_credit_sale(
    v_credit_request_key,
    jsonb_build_array(jsonb_build_object('product_id', v_product_id, 'quantity', 1)),
    0,
    15,
    null,
    'Cliente smoke test caixa',
    null,
    jsonb_build_array(jsonb_build_object('due_date', (current_date + 7)::text, 'amount', 15))
  );
  if public.finalize_credit_sale(
    v_credit_request_key,
    jsonb_build_array(jsonb_build_object('product_id', v_product_id, 'quantity', 1)),
    0,
    15,
    null,
    'Cliente smoke test caixa',
    null,
    jsonb_build_array(jsonb_build_object('due_date', (current_date + 7)::text, 'amount', 15))
  ) <> v_credit_sale_id then
    raise exception 'Retrying the same credit sale returned a different sale id';
  end if;
  select id into v_receivable_id
  from public.accounts_receivable
  where sale_id = v_credit_sale_id and installment_number = 1;
  perform public.pay_account_receivable(gen_random_uuid(), v_receivable_id, 5, 'cash', 'Cash-register smoke test');

  select * into v_summary from public.get_cash_register_summary();
  if v_summary.session_id <> v_session_id
     or v_summary.expected_cash <> 35
     or v_summary.cash_sales <> 15
     or v_summary.cash_supplies <> 10 then
    raise exception 'Unexpected cash summary: expected %, got %',
      35, v_summary.expected_cash;
  end if;

  select * into v_close from public.close_cash_register(34, 'Smoke test difference');
  if v_close.expected_cash <> 35 or v_close.difference <> -1 then
    raise exception 'Close result did not preserve the counted difference';
  end if;

  begin
    perform public.finalize_sale(
      gen_random_uuid(),
      jsonb_build_array(jsonb_build_object('product_id', v_product_id, 'quantity', 1)),
      jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 15)),
      0
    );
    raise exception 'A sale after close was unexpectedly accepted';
  exception when others then
    if position('Abra o caixa antes de finalizar vendas' in sqlerrm) = 0 then raise; end if;
    v_denied := true;
  end;
  if not v_denied then
    raise exception 'Sales were not blocked after closing the cash session';
  end if;
  if (select stock from public.products where id = v_product_id) <> 0 then
    raise exception 'A rejected post-close sale changed inventory';
  end if;

  raise notice 'Cash-register/idempotency smoke test passed: opening, duplicate-sale recovery, cash receivables, movements, close difference, and post-close block.';
end;
$$;

rollback;
