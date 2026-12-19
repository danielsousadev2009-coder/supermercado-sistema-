create table if not exists public.suppliers (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  name text not null check (length(btrim(name)) > 0),
  document text,
  email text,
  phone text,
  notes text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (store_id, id)
);

create unique index if not exists suppliers_store_document_unique
  on public.suppliers (store_id, document)
  where document is not null and document <> '';
create index if not exists suppliers_store_name_idx
  on public.suppliers (store_id, name);

create unique index if not exists products_store_id_id_unique
  on public.products (store_id, id);

create table if not exists public.purchases (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  supplier_id uuid not null,
  invoice_number text,
  total numeric(12,2) not null check (total >= 0),
  paid_amount numeric(12,2) not null default 0 check (paid_amount >= 0 and paid_amount <= total),
  notes text,
  user_id uuid references auth.users(id),
  received_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (store_id, id),
  foreign key (store_id, supplier_id)
    references public.suppliers (store_id, id)
);

create unique index if not exists purchases_supplier_invoice_unique
  on public.purchases (store_id, supplier_id, invoice_number)
  where invoice_number is not null and invoice_number <> '';
create index if not exists purchases_store_received_idx
  on public.purchases (store_id, received_at desc);

create table if not exists public.purchase_payments (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null,
  purchase_id uuid not null,
  amount numeric(12,2) not null check (amount > 0),
  method text not null check (method in ('cash', 'pix', 'debit', 'credit', 'transfer', 'other')),
  reference text,
  user_id uuid references auth.users(id),
  paid_at timestamptz not null default now(),
  foreign key (store_id, purchase_id)
    references public.purchases (store_id, id)
);

create index if not exists purchase_payments_purchase_idx
  on public.purchase_payments (store_id, purchase_id, paid_at desc);

create table if not exists public.purchase_items (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null,
  purchase_id uuid not null,
  product_id uuid not null,
  quantity numeric(12,3) not null check (quantity > 0),
  unit_cost numeric(12,2) not null check (unit_cost >= 0),
  line_total numeric(12,2) not null check (line_total >= 0),
  unique (purchase_id, product_id),
  foreign key (store_id, purchase_id)
    references public.purchases (store_id, id) on delete cascade,
  foreign key (store_id, product_id)
    references public.products (store_id, id)
);

create table if not exists public.accounts_payable (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null,
  purchase_id uuid not null,
  due_date date not null,
  amount numeric(12,2) not null check (amount > 0),
  paid_amount numeric(12,2) not null default 0 check (paid_amount >= 0 and paid_amount <= amount),
  status text not null default 'pending' check (status in ('pending', 'paid')),
  created_at timestamptz not null default now(),
  unique (store_id, id),
  foreign key (store_id, purchase_id)
    references public.purchases (store_id, id)
);

create index if not exists accounts_payable_due_idx
  on public.accounts_payable (store_id, status, due_date);

create table if not exists public.accounts_payable_payments (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null,
  payable_id uuid not null,
  amount numeric(12,2) not null check (amount > 0),
  method text not null check (method in ('cash', 'pix', 'debit', 'credit', 'transfer', 'other')),
  reference text,
  user_id uuid references auth.users(id),
  paid_at timestamptz not null default now(),
  foreign key (store_id, payable_id)
    references public.accounts_payable (store_id, id)
);

create index if not exists accounts_payable_payments_payable_idx
  on public.accounts_payable_payments (store_id, payable_id, paid_at desc);

alter table public.suppliers enable row level security;
alter table public.purchases enable row level security;
alter table public.purchase_payments enable row level security;
alter table public.purchase_items enable row level security;
alter table public.accounts_payable enable row level security;
alter table public.accounts_payable_payments enable row level security;

drop policy if exists "store members view suppliers" on public.suppliers;
create policy "store members view suppliers"
  on public.suppliers for select
  using (store_id = public.current_store_id());
drop policy if exists "store managers manage suppliers" on public.suppliers;
create policy "store managers manage suppliers"
  on public.suppliers for all
  using (exists (
    select 1 from public.store_members m
    where m.store_id = suppliers.store_id
      and m.user_id = auth.uid()
      and m.role in ('owner', 'manager')
      and suppliers.store_id = public.current_store_id()
  ))
  with check (exists (
    select 1 from public.store_members m
    where m.store_id = suppliers.store_id
      and m.user_id = auth.uid()
      and m.role in ('owner', 'manager')
      and m.store_id = public.current_store_id()
  ));

revoke insert, update, delete on public.suppliers from authenticated;
grant select on public.suppliers to authenticated;
grant insert (store_id, name, document, email, phone, notes, is_active)
  on public.suppliers to authenticated;
grant update (name, document, email, phone, notes, is_active)
  on public.suppliers to authenticated;
grant select on public.purchases, public.purchase_payments, public.purchase_items,
  public.accounts_payable, public.accounts_payable_payments to authenticated;

drop policy if exists "store members view purchases" on public.purchases;
create policy "store members view purchases"
  on public.purchases for select
  using (store_id = public.current_store_id());
drop policy if exists "store members view purchase payments" on public.purchase_payments;
create policy "store members view purchase payments"
  on public.purchase_payments for select
  using (store_id = public.current_store_id());
drop policy if exists "store members view purchase items" on public.purchase_items;
create policy "store members view purchase items"
  on public.purchase_items for select
  using (store_id = public.current_store_id());
drop policy if exists "store members view accounts payable" on public.accounts_payable;
create policy "store members view accounts payable"
  on public.accounts_payable for select
  using (store_id = public.current_store_id());
drop policy if exists "store members view accounts payable payments" on public.accounts_payable_payments;
create policy "store members view accounts payable payments"
  on public.accounts_payable_payments for select
  using (store_id = public.current_store_id());

revoke insert, update, delete on public.purchases from authenticated;
revoke insert, update, delete on public.purchase_payments from authenticated;
revoke insert, update, delete on public.purchase_items from authenticated;
revoke insert, update, delete on public.accounts_payable from authenticated;
revoke insert, update, delete on public.accounts_payable_payments from authenticated;

create or replace function public.receive_purchase(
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
  v_purchase_id uuid;
  v_item jsonb;
  v_installment jsonb;
  v_product record;
  v_quantity numeric(12,3);
  v_unit_cost numeric(12,2);
  v_line_total numeric(12,2);
  v_total numeric(12,2) := 0;
  v_installments_total numeric(12,2) := 0;
  v_remaining numeric(12,2);
  v_due_date date;
begin
  v_store_id := public.current_store_id();
  if v_store_id is null or not exists (
    select 1 from public.store_members m
    where m.store_id = v_store_id
      and m.user_id = auth.uid()
      and m.role in ('owner', 'manager')
  ) then
    raise exception 'Somente proprietários e gerentes podem receber compras';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'Itens da compra inválidos';
  end if;
  if jsonb_array_length(p_items) = 0 then
    raise exception 'A compra precisa ter pelo menos um produto';
  end if;
  if jsonb_typeof(coalesce(p_installments, '[]'::jsonb)) <> 'array' then
    raise exception 'Parcelas inválidas';
  end if;
  if p_paid_amount is null or p_paid_amount < 0 or p_paid_amount <> round(p_paid_amount, 2) then
    raise exception 'Valor pago inválido';
  end if;
  if p_notes is not null and length(p_notes) > 1000 then
    raise exception 'Observação muito longa';
  end if;
  if p_invoice_number is not null and length(btrim(p_invoice_number)) > 80 then
    raise exception 'Número da nota do fornecedor muito longo';
  end if;

  if (
    select count(*) <> count(distinct value->>'product_id')
    from jsonb_array_elements(p_items)
  ) then
    raise exception 'Remova produtos repetidos da compra';
  end if;

  for v_item in select value from jsonb_array_elements(p_items)
  loop
    if coalesce(v_item->>'product_id', '') = ''
       or coalesce(v_item->>'quantity', '') = ''
       or coalesce(v_item->>'unit_cost', '') = '' then
      raise exception 'Item da compra incompleto';
    end if;
    v_quantity := (v_item->>'quantity')::numeric;
    v_unit_cost := (v_item->>'unit_cost')::numeric;
    if v_quantity <= 0
       or (v_item->>'quantity')::numeric <> round((v_item->>'quantity')::numeric, 3)
       or v_unit_cost < 0
       or (v_item->>'unit_cost')::numeric <> round((v_item->>'unit_cost')::numeric, 2) then
      raise exception 'Quantidade ou custo inválido';
    end if;
    select id, stock, cost_price, status
    into v_product
    from public.products
    where id = (v_item->>'product_id')::uuid
      and store_id = v_store_id
    for update;
    if not found then
      raise exception 'Produto não encontrado nesta loja';
    end if;
    if v_product.status <> 'active' then
      raise exception 'Não é possível receber produto inativo';
    end if;
    if v_product.stock < 0 then
      raise exception 'Corrija o estoque negativo do produto antes de receber a compra';
    end if;
    v_line_total := round(v_quantity * v_unit_cost, 2);
    v_total := v_total + v_line_total;
  end loop;

  v_total := round(v_total, 2);
  if p_paid_amount > v_total then
    raise exception 'O valor pago não pode superar o total da compra';
  end if;
  if p_paid_amount > 0 and (
    p_paid_method is null
    or p_paid_method not in ('cash', 'pix', 'debit', 'credit', 'transfer', 'other')
  ) then
    raise exception 'Informe uma forma de pagamento válida para o valor pago';
  end if;
  v_remaining := v_total - p_paid_amount;

  for v_installment in select value from jsonb_array_elements(coalesce(p_installments, '[]'::jsonb))
  loop
    if coalesce(v_installment->>'amount', '') = ''
       or coalesce(v_installment->>'due_date', '') = '' then
      raise exception 'Cada parcela precisa de valor e vencimento';
    end if;
    if (v_installment->>'amount')::numeric <= 0 then
      raise exception 'O valor da parcela deve ser maior que zero';
    end if;
    if (v_installment->>'amount')::numeric <> round((v_installment->>'amount')::numeric, 2) then
      raise exception 'O valor da parcela deve ter no máximo duas casas decimais';
    end if;
    v_installments_total := v_installments_total + (v_installment->>'amount')::numeric;
  end loop;
  if round(v_installments_total, 2) <> v_remaining then
    raise exception 'A soma das parcelas deve ser igual ao saldo da compra';
  end if;
  if v_total = 0 and (p_paid_amount <> 0 or jsonb_array_length(coalesce(p_installments, '[]'::jsonb)) > 0) then
    raise exception 'Uma compra sem valor não pode ter pagamentos ou parcelas';
  end if;

  insert into public.purchases (
    store_id, supplier_id, invoice_number, total, paid_amount, notes, user_id
  ) values (
    v_store_id, p_supplier_id, nullif(btrim(coalesce(p_invoice_number, '')), ''),
    v_total, p_paid_amount, nullif(btrim(coalesce(p_notes, '')), ''), auth.uid()
  )
  returning id into v_purchase_id;

  for v_item in select value from jsonb_array_elements(p_items)
  loop
    v_quantity := (v_item->>'quantity')::numeric;
    v_unit_cost := (v_item->>'unit_cost')::numeric;
    v_line_total := round(v_quantity * v_unit_cost, 2);
    insert into public.purchase_items (
      store_id, purchase_id, product_id, quantity, unit_cost, line_total
    ) values (
      v_store_id, v_purchase_id, (v_item->>'product_id')::uuid,
      v_quantity, v_unit_cost, v_line_total
    );
    update public.products
    set stock = stock + v_quantity,
        cost_price = case
          when stock = 0 then v_unit_cost
          else round(((stock * cost_price) + (v_quantity * v_unit_cost)) / (stock + v_quantity), 2)
        end,
        updated_at = now()
    where id = (v_item->>'product_id')::uuid
      and store_id = v_store_id;
    insert into public.stock_movements (
      product_id, type, quantity, unit_cost, reason, reference, user_id
    ) values (
      (v_item->>'product_id')::uuid, 'entry', v_quantity, v_unit_cost,
      'Recebimento de compra', v_purchase_id::text, auth.uid()
    );
  end loop;

  if p_paid_amount > 0 then
    insert into public.purchase_payments (
      store_id, purchase_id, amount, method, reference, user_id
    ) values (
      v_store_id, v_purchase_id, p_paid_amount, p_paid_method,
      'Pagamento informado no recebimento', auth.uid()
    );
  end if;

  for v_installment in select value from jsonb_array_elements(coalesce(p_installments, '[]'::jsonb))
  loop
    v_due_date := (v_installment->>'due_date')::date;
    insert into public.accounts_payable (
      store_id, purchase_id, due_date, amount
    ) values (
      v_store_id, v_purchase_id, v_due_date, (v_installment->>'amount')::numeric
    );
  end loop;

  return v_purchase_id;
end;
$$;

revoke all on function public.receive_purchase(uuid, jsonb, jsonb, numeric, text, text, text) from public;
grant execute on function public.receive_purchase(uuid, jsonb, jsonb, numeric, text, text, text) to authenticated;

create or replace function public.pay_account_payable(
  p_payable_id uuid,
  p_amount numeric,
  p_method text,
  p_reference text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store_id uuid;
  v_payable public.accounts_payable%rowtype;
begin
  v_store_id := public.current_store_id();
  if v_store_id is null or not exists (
    select 1 from public.store_members m
    where m.store_id = v_store_id
      and m.user_id = auth.uid()
      and m.role in ('owner', 'manager')
  ) then
    raise exception 'Somente proprietários e gerentes podem pagar contas';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) then
    raise exception 'Valor do pagamento inválido';
  end if;
  if p_method is null or p_method not in ('cash', 'pix', 'debit', 'credit', 'transfer', 'other') then
    raise exception 'Forma de pagamento inválida';
  end if;
  if p_reference is not null and length(p_reference) > 160 then
    raise exception 'Referência muito longa';
  end if;

  select * into v_payable
  from public.accounts_payable
  where id = p_payable_id and store_id = v_store_id
  for update;
  if not found then
    raise exception 'Conta a pagar não encontrada';
  end if;
  if p_amount > v_payable.amount - v_payable.paid_amount then
    raise exception 'O pagamento supera o saldo pendente';
  end if;

  update public.accounts_payable
  set paid_amount = paid_amount + p_amount,
      status = case when paid_amount + p_amount = amount then 'paid' else 'pending' end
  where id = p_payable_id
    and store_id = v_store_id;
  update public.purchases
  set paid_amount = paid_amount + p_amount
  where id = v_payable.purchase_id
    and store_id = v_store_id;
  insert into public.accounts_payable_payments (
    store_id, payable_id, amount, method, reference, user_id
  ) values (
    v_store_id, p_payable_id, p_amount, p_method,
    nullif(btrim(coalesce(p_reference, '')), ''), auth.uid()
  );
end;
$$;

revoke all on function public.pay_account_payable(uuid, numeric, text, text) from public;
grant execute on function public.pay_account_payable(uuid, numeric, text, text) to authenticated;
