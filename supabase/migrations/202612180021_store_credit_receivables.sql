create table if not exists public.customers (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  name text not null check (length(btrim(name)) > 0),
  phone text,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique (store_id, id)
);

create index if not exists customers_store_name_idx
  on public.customers (store_id, name);

create unique index if not exists sales_store_id_id_unique
  on public.sales (store_id, id);

alter table public.sales
  add column if not exists customer_id uuid;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'sales_customer_same_store_fk'
      and conrelid = 'public.sales'::regclass
  ) then
    alter table public.sales
      add constraint sales_customer_same_store_fk
      foreign key (store_id, customer_id)
      references public.customers (store_id, id);
  end if;
end;
$$;

alter table public.sale_payments
  drop constraint if exists sale_payments_method_check;
alter table public.sale_payments
  add constraint sale_payments_method_check
  check (method in ('cash', 'debit', 'credit', 'pix', 'store_credit'));

create table if not exists public.accounts_receivable (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null,
  sale_id uuid not null,
  customer_id uuid not null,
  installment_number integer not null check (installment_number > 0),
  due_date date not null,
  amount numeric(12,2) not null check (amount > 0),
  paid_amount numeric(12,2) not null default 0 check (paid_amount >= 0 and paid_amount <= amount),
  status text not null default 'pending' check (status in ('pending', 'paid')),
  created_at timestamptz not null default now(),
  unique (store_id, id),
  unique (store_id, sale_id, installment_number),
  foreign key (store_id, sale_id)
    references public.sales (store_id, id),
  foreign key (store_id, customer_id)
    references public.customers (store_id, id)
);

create index if not exists accounts_receivable_due_idx
  on public.accounts_receivable (store_id, status, due_date);
create index if not exists accounts_receivable_customer_idx
  on public.accounts_receivable (store_id, customer_id, due_date);

create table if not exists public.accounts_receivable_payments (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null,
  receivable_id uuid not null,
  amount numeric(12,2) not null check (amount > 0),
  method text not null check (method in ('cash', 'pix', 'debit', 'credit', 'transfer', 'other')),
  reference text,
  user_id uuid references auth.users(id),
  paid_at timestamptz not null default now(),
  foreign key (store_id, receivable_id)
    references public.accounts_receivable (store_id, id)
);

create index if not exists accounts_receivable_payments_title_idx
  on public.accounts_receivable_payments (store_id, receivable_id, paid_at desc);

alter table public.customers enable row level security;
alter table public.accounts_receivable enable row level security;
alter table public.accounts_receivable_payments enable row level security;

drop policy if exists "store members view customers" on public.customers;
create policy "store members view customers"
  on public.customers for select
  using (store_id = public.current_store_id());

drop policy if exists "store members view accounts receivable" on public.accounts_receivable;
create policy "store members view accounts receivable"
  on public.accounts_receivable for select
  using (store_id = public.current_store_id());

drop policy if exists "store members view accounts receivable payments" on public.accounts_receivable_payments;
create policy "store members view accounts receivable payments"
  on public.accounts_receivable_payments for select
  using (store_id = public.current_store_id());

revoke insert, update, delete on public.customers from authenticated;
revoke insert, update, delete on public.accounts_receivable from authenticated;
revoke insert, update, delete on public.accounts_receivable_payments from authenticated;
grant select on public.customers, public.accounts_receivable,
  public.accounts_receivable_payments to authenticated;

create or replace function public.finalize_credit_sale(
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
  v_installment jsonb;
  v_installment_number integer := 0;
  v_installments_total numeric(12,2) := 0;
  v_total numeric(12,2);
  v_due_date date;
  v_payment_count integer;
begin
  v_store_id := public.current_store_id();
  if v_store_id is null then
    raise exception 'Estabelecimento não encontrado';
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

  v_sale_id := public.finalize_sale(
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
  return v_sale_id;
end;
$$;

revoke all on function public.finalize_credit_sale(jsonb, numeric, numeric, uuid, text, text, jsonb) from public;
grant execute on function public.finalize_credit_sale(jsonb, numeric, numeric, uuid, text, text, jsonb) to authenticated;

create or replace function public.pay_account_receivable(
  p_receivable_id uuid,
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
  v_receivable public.accounts_receivable%rowtype;
begin
  v_store_id := public.current_store_id();
  if v_store_id is null or not exists (
    select 1 from public.store_members m
    where m.store_id = v_store_id
      and m.user_id = auth.uid()
  ) then
    raise exception 'Usuário não pertence a este estabelecimento';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) then
    raise exception 'Valor do recebimento inválido';
  end if;
  if p_method is null or p_method not in ('cash', 'pix', 'debit', 'credit', 'transfer', 'other') then
    raise exception 'Forma de recebimento inválida';
  end if;
  if p_reference is not null and length(p_reference) > 160 then
    raise exception 'Referência muito longa';
  end if;

  select * into v_receivable
  from public.accounts_receivable
  where id = p_receivable_id
    and store_id = v_store_id
  for update;
  if not found then
    raise exception 'Conta a receber não encontrada';
  end if;
  if p_amount > v_receivable.amount - v_receivable.paid_amount then
    raise exception 'O recebimento supera o saldo pendente';
  end if;

  update public.accounts_receivable
  set paid_amount = paid_amount + p_amount,
      status = case when paid_amount + p_amount = amount then 'paid' else 'pending' end
  where id = p_receivable_id
    and store_id = v_store_id;
  insert into public.accounts_receivable_payments (
    store_id, receivable_id, amount, method, reference, user_id
  ) values (
    v_store_id, p_receivable_id, p_amount, p_method,
    nullif(btrim(coalesce(p_reference, '')), ''), auth.uid()
  );
end;
$$;

revoke all on function public.pay_account_receivable(uuid, numeric, text, text) from public;
grant execute on function public.pay_account_receivable(uuid, numeric, text, text) to authenticated;
