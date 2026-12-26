-- Transactional smoke test for migration 202612180012_purchases_and_payables.
-- Run only after applying the migration. All test rows are rolled back.
begin;

do $$
declare
  v_manager_id uuid;
  v_store_id uuid;
  v_operator_id uuid;
  v_supplier_id uuid;
  v_product_id uuid;
  v_purchase_id uuid;
  v_payable_id uuid;
  v_stock numeric;
  v_cost numeric;
  v_paid numeric;
  v_status text;
  v_denied boolean := false;
begin
  select m.user_id, m.store_id
  into v_manager_id, v_store_id
  from public.store_members m
  where m.role in ('owner', 'manager')
  order by m.created_at
  limit 1;
  if v_manager_id is null then
    raise exception 'Test requires an existing owner or manager';
  end if;
  perform set_config('request.jwt.claim.sub', v_manager_id::text, true);

  insert into public.suppliers (store_id, name)
  values (v_store_id, 'Teste compra ' || gen_random_uuid()::text)
  returning id into v_supplier_id;

  insert into public.products (
    store_id, name, unit, cost_price, sale_price, minimum_stock, status
  ) values (
    v_store_id, 'Teste compra ' || gen_random_uuid()::text,
    'UN', 10, 15, 0, 'active'
  )
  returning id into v_product_id;
  perform public.adjust_product_stock(v_product_id, 10, 'Estoque inicial do teste');

  v_purchase_id := public.receive_purchase(gen_random_uuid(),
    v_supplier_id,
    jsonb_build_array(jsonb_build_object(
      'product_id', v_product_id,
      'quantity', 2,
      'unit_cost', 20
    )),
    jsonb_build_array(jsonb_build_object(
      'due_date', (current_date + 30)::text,
      'amount', 30
    )),
    10,
    'pix',
    'TEST-' || gen_random_uuid()::text,
    'Teste transacional'
  );

  select stock, cost_price into v_stock, v_cost
  from public.products where id = v_product_id;
  if v_stock <> 12 or v_cost <> 11.67 then
    raise exception 'Incorrect weighted-average inventory result: stock %, cost %', v_stock, v_cost;
  end if;

  select id into v_payable_id
  from public.accounts_payable
  where purchase_id = v_purchase_id;
  if v_payable_id is null then
    raise exception 'Expected one payable title';
  end if;
  if (select count(*) from public.purchase_payments where purchase_id = v_purchase_id) <> 1 then
    raise exception 'Initial purchase payment was not recorded';
  end if;

  perform public.pay_account_payable(gen_random_uuid(), v_payable_id, 10, 'cash', 'Partial payment test');
  perform public.pay_account_payable(gen_random_uuid(), v_payable_id, 20, 'pix', 'Final payment test');
  select paid_amount, status into v_paid, v_status
  from public.accounts_payable where id = v_payable_id;
  if v_paid <> 30 or v_status <> 'paid' then
    raise exception 'Payable was not settled correctly: paid %, status %', v_paid, v_status;
  end if;
  if (select paid_amount from public.purchases where id = v_purchase_id) <> 40 then
    raise exception 'Purchase paid balance did not include all payments';
  end if;

  begin
    perform public.receive_purchase(gen_random_uuid(),
      v_supplier_id,
      jsonb_build_array(jsonb_build_object(
        'product_id', v_product_id,
        'quantity', 1,
        'unit_cost', 20
      )),
      '[]'::jsonb,
      0,
      null,
      null,
      null
    );
    raise exception 'Mismatched balance was unexpectedly accepted';
  exception when others then
    if position('soma das parcelas' in sqlerrm) = 0 then
      raise;
    end if;
  end;
  if (select stock from public.products where id = v_product_id) <> 12 then
    raise exception 'Failed purchase partially changed inventory';
  end if;

  select m.user_id into v_operator_id
  from public.store_members m
  where m.store_id = v_store_id and m.role = 'operator'
  order by m.created_at
  limit 1;
  if v_operator_id is not null then
    perform set_config('request.jwt.claim.sub', v_operator_id::text, true);
    begin
      perform public.pay_account_payable(gen_random_uuid(), v_payable_id, 1, 'cash', null);
    exception when others then
      if position('Somente proprietários e gerentes' in sqlerrm) = 0 then
        raise;
      end if;
      v_denied := true;
    end;
    if not v_denied then
      raise exception 'Operator unexpectedly paid a supplier account';
    end if;
  end if;

  raise notice 'Purchase/payables smoke test passed; operator permission check: %',
    case when v_operator_id is null then 'skipped (no operator account)' else 'passed' end;
end;
$$;

rollback;
