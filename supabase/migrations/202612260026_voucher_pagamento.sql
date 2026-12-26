begin;
alter table public.sale_payments drop constraint if exists sale_payments_method_check;
alter table public.sale_payments add constraint sale_payments_method_check
  check (method in ('cash','debit','credit','pix','store_credit','voucher_food','voucher_meal'));

CREATE OR REPLACE FUNCTION public.finalize_sale_core(p_items jsonb, p_payments jsonb, p_discount numeric DEFAULT 0)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_store_id uuid;
  v_sale_id uuid;
  v_item jsonb;
  v_payment jsonb;
  v_product record;
  v_subtotal numeric(12,2) := 0;
  v_total numeric(12,2);
  v_payment_total numeric(12,2) := 0;
  v_quantity numeric(12,3);
  v_payment_amount numeric(12,2);
  v_item_total numeric(12,2);
  v_product_id uuid;
begin
  v_store_id := public.current_store_id();
  if v_store_id is null then
    raise exception 'Estabelecimento não encontrado';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'Itens da venda inválidos';
  end if;
  if jsonb_array_length(p_items) = 0 then
    raise exception 'Carrinho vazio';
  end if;
  if jsonb_typeof(p_payments) is distinct from 'array' then
    raise exception 'Informe o pagamento';
  end if;
  if jsonb_array_length(p_payments) = 0 then
    raise exception 'Informe o pagamento';
  end if;
  if p_discount is null or p_discount < 0 then
    raise exception 'Desconto inválido';
  end if;

  for v_item in select value from jsonb_array_elements(p_items)
  loop
    if jsonb_typeof(v_item) is distinct from 'object'
       or nullif(v_item->>'product_id', '') is null
       or nullif(v_item->>'quantity', '') is null then
      raise exception 'Item da venda inválido';
    end if;
    v_product_id := (v_item->>'product_id')::uuid;
    v_quantity := (v_item->>'quantity')::numeric;
    if v_quantity <= 0 then
      raise exception 'Quantidade inválida';
    end if;
  end loop;

  for v_item in
    select jsonb_build_object(
      'product_id', items.product_id,
      'quantity', sum(items.quantity)
    )
    from (
      select
        (value->>'product_id')::uuid as product_id,
        (value->>'quantity')::numeric as quantity
      from jsonb_array_elements(p_items)
    ) items
    group by items.product_id
    order by items.product_id
  loop
    v_product_id := (v_item->>'product_id')::uuid;
    v_quantity := (v_item->>'quantity')::numeric;

    select id, name, sale_price, stock, status
    into v_product
    from public.products
    where id = v_product_id
      and store_id = v_store_id
    for update;
    if not found then
      raise exception 'Produto não encontrado';
    end if;
    if v_product.status <> 'active' then
      raise exception 'Produto inativo: %', v_product.name;
    end if;
    if v_product.stock < v_quantity then
      raise exception 'Estoque insuficiente: %', v_product.name;
    end if;

    v_item_total := round(v_product.sale_price * v_quantity, 2);
    v_subtotal := v_subtotal + v_item_total;
  end loop;

  if p_discount > v_subtotal then
    raise exception 'Desconto maior que o subtotal';
  end if;
  v_total := round(v_subtotal - p_discount, 2);

  for v_payment in select value from jsonb_array_elements(p_payments)
  loop
    if jsonb_typeof(v_payment) is distinct from 'object'
       or coalesce(v_payment->>'method', '') not in ('cash', 'debit', 'credit', 'pix', 'voucher_food', 'voucher_meal')
       or nullif(v_payment->>'amount', '') is null then
      raise exception 'Pagamento inválido';
    end if;
    v_payment_amount := (v_payment->>'amount')::numeric;
    if v_payment_amount < 0 then
      raise exception 'Pagamento inválido';
    end if;
    v_payment_total := v_payment_total + v_payment_amount;
  end loop;
  if round(v_payment_total, 2) <> v_total then
    raise exception 'Total recebido diferente do total da venda';
  end if;

  insert into public.sales(store_id, user_id, number, subtotal, discount, total)
  values (
    v_store_id,
    auth.uid(),
    to_char(now(), 'YYYYMMDD') || '-' || substr(gen_random_uuid()::text, 1, 8),
    v_subtotal,
    p_discount,
    v_total
  )
  returning id into v_sale_id;

  for v_item in
    select jsonb_build_object(
      'product_id', items.product_id,
      'quantity', sum(items.quantity)
    )
    from (
      select
        (value->>'product_id')::uuid as product_id,
        (value->>'quantity')::numeric as quantity
      from jsonb_array_elements(p_items)
    ) items
    group by items.product_id
    order by items.product_id
  loop
    v_product_id := (v_item->>'product_id')::uuid;
    v_quantity := (v_item->>'quantity')::numeric;

    select id, name, sale_price
    into v_product
    from public.products
    where id = v_product_id
      and store_id = v_store_id
    for update;
    v_item_total := round(v_product.sale_price * v_quantity, 2);
    insert into public.sale_items(sale_id, product_id, name, quantity, unit_price, total)
    values (v_sale_id, v_product.id, v_product.name, v_quantity, v_product.sale_price, v_item_total);
    update public.products
    set stock = stock - v_quantity, updated_at = now()
    where id = v_product.id;
    insert into public.stock_movements(product_id, type, quantity, reason, reference, user_id)
    values (v_product.id, 'exit', v_quantity, 'Venda', v_sale_id::text, auth.uid());
  end loop;

  for v_payment in select value from jsonb_array_elements(p_payments)
  loop
    insert into public.sale_payments(sale_id, method, amount)
    values (v_sale_id, v_payment->>'method', (v_payment->>'amount')::numeric);
  end loop;

  return v_sale_id;
end;
$function$
;
commit;
