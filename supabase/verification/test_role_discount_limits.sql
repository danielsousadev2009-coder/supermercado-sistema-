-- Run only in an isolated/non-production database.
-- Rolls back all test changes.
begin;

do $$
declare
  v_operator_id uuid;
  v_store_id uuid;
  v_denied boolean := false;
begin
  select m.user_id, m.store_id
  into v_operator_id, v_store_id
  from public.store_members m
  where m.role = 'operator'
  order by m.created_at
  limit 1;
  if v_operator_id is null then
    raise exception 'Test requires an existing operator';
  end if;

  perform set_config('request.jwt.claim.sub', v_operator_id::text, true);
  perform set_config(
    'request.jwt.claims',
    jsonb_build_object('sub', v_operator_id, 'role', 'authenticated')::text,
    true
  );

  begin
    insert into public.sales(store_id, user_id, number, subtotal, discount, total)
    values (v_store_id, v_operator_id, 'DISCOUNT-LIMIT-TEST', 100, 1, 99);
    raise exception 'Operator discount above the limit was unexpectedly accepted';
  exception
    when others then
      if position('desconto acima do limite' in lower(sqlerrm)) = 0 then
        raise;
      end if;
      v_denied := true;
  end;

  if not v_denied then
    raise exception 'Operator discount limit was not enforced';
  end if;

  insert into public.sales(store_id, user_id, number, subtotal, discount, total)
  values (v_store_id, v_operator_id, 'DISCOUNT-LIMIT-TEST', 100, 0, 100);

  raise notice 'Role discount limit smoke test passed.';
end;
$$;

rollback;
