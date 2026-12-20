create table if not exists public.cash_register_sessions (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  opened_by uuid not null references auth.users(id),
  opened_at timestamptz not null default now(),
  opening_cash numeric(12,2) not null check (opening_cash >= 0),
  closed_by uuid references auth.users(id),
  closed_at timestamptz,
  closing_cash numeric(12,2) check (closing_cash >= 0),
  expected_cash numeric(12,2) check (expected_cash >= 0),
  close_note text,
  unique (id, store_id),
  check (
    (closed_at is null and closed_by is null and closing_cash is null and expected_cash is null)
    or
    (closed_at is not null and closed_by is not null and closing_cash is not null and expected_cash is not null)
  ),
  check (close_note is null or length(close_note) <= 300)
);

create unique index if not exists cash_register_one_open_session_per_store
  on public.cash_register_sessions (store_id)
  where closed_at is null;
create index if not exists cash_register_sessions_store_opened_idx
  on public.cash_register_sessions (store_id, opened_at desc);

create table if not exists public.cash_register_movements (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null,
  session_id uuid not null,
  movement_type text not null check (movement_type in ('supply', 'withdrawal')),
  amount numeric(12,2) not null check (amount > 0),
  description text not null check (length(btrim(description)) between 1 and 200),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  foreign key (session_id, store_id)
    references public.cash_register_sessions (id, store_id)
    on delete restrict
);
create index if not exists cash_register_movements_session_created_idx
  on public.cash_register_movements (session_id, created_at);

alter table public.sales
  add column if not exists cash_register_session_id uuid;
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'sales_cash_register_session_fk'
      and conrelid = 'public.sales'::regclass
  ) then
    alter table public.sales
      add constraint sales_cash_register_session_fk
      foreign key (cash_register_session_id, store_id)
      references public.cash_register_sessions (id, store_id)
      on delete restrict;
  end if;
end;
$$;
create index if not exists sales_cash_register_session_idx
  on public.sales (cash_register_session_id, status);

alter table public.cash_register_sessions enable row level security;
alter table public.cash_register_movements enable row level security;

drop policy if exists "store members view cash register sessions" on public.cash_register_sessions;
create policy "store members view cash register sessions"
  on public.cash_register_sessions for select
  using (store_id = public.current_store_id());

drop policy if exists "store members view cash register movements" on public.cash_register_movements;
create policy "store members view cash register movements"
  on public.cash_register_movements for select
  using (store_id = public.current_store_id());

revoke insert, update, delete on public.cash_register_sessions from authenticated;
revoke insert, update, delete on public.cash_register_movements from authenticated;
grant select on public.cash_register_sessions, public.cash_register_movements to authenticated;

create or replace function public.attach_active_cash_register_session()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_current_store_id uuid;
  v_session_id uuid;
begin
  v_current_store_id := public.current_store_id();
  if v_current_store_id is null or new.store_id <> v_current_store_id then
    raise exception 'Venda fora da loja ativa';
  end if;

  select id into v_session_id
  from public.cash_register_sessions
  where store_id = v_current_store_id
    and closed_at is null
  for update;
  if not found then
    raise exception 'Abra o caixa antes de finalizar vendas';
  end if;

  new.cash_register_session_id := v_session_id;
  return new;
end;
$$;

drop trigger if exists sales_attach_cash_register_session on public.sales;
create trigger sales_attach_cash_register_session
  before insert on public.sales
  for each row execute function public.attach_active_cash_register_session();

create or replace function public.open_cash_register(p_opening_cash numeric)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store_id uuid;
  v_session_id uuid;
begin
  v_store_id := public.current_store_id();
  if v_store_id is null or not exists (
    select 1 from public.store_members m
    where m.store_id = v_store_id and m.user_id = auth.uid()
  ) then
    raise exception 'Usuário não pertence à loja atual';
  end if;
  if p_opening_cash is null or p_opening_cash < 0
     or p_opening_cash <> round(p_opening_cash, 2) then
    raise exception 'Informe um valor inicial válido';
  end if;

  begin
    insert into public.cash_register_sessions (store_id, opened_by, opening_cash)
    values (v_store_id, auth.uid(), p_opening_cash)
    returning id into v_session_id;
  exception when unique_violation then
    raise exception 'Já existe um caixa aberto para esta loja';
  end;
  return v_session_id;
end;
$$;

create or replace function public.record_cash_register_movement(
  p_movement_type text,
  p_amount numeric,
  p_description text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store_id uuid;
  v_session_id uuid;
  v_movement_id uuid;
  v_session public.cash_register_sessions%rowtype;
  v_cash_sales numeric(12,2);
  v_supplies numeric(12,2);
  v_withdrawals numeric(12,2);
begin
  v_store_id := public.current_store_id();
  if v_store_id is null or not exists (
    select 1 from public.store_members m
    where m.store_id = v_store_id and m.user_id = auth.uid()
  ) then
    raise exception 'Usuário não pertence à loja atual';
  end if;
  if p_movement_type is null or p_movement_type not in ('supply', 'withdrawal') then
    raise exception 'Tipo de movimentação inválido';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) then
    raise exception 'Informe um valor positivo com até duas casas decimais';
  end if;
  if p_description is null or length(btrim(p_description)) not between 1 and 200 then
    raise exception 'Informe uma descrição de até 200 caracteres';
  end if;

  select * into v_session
  from public.cash_register_sessions
  where store_id = v_store_id and closed_at is null
  for update;
  if not found then
    raise exception 'Não há caixa aberto para registrar movimentação';
  end if;
  v_session_id := v_session.id;

  if p_movement_type = 'withdrawal' then
    select coalesce(sum(p.amount), 0) into v_cash_sales
    from public.sales s
    join public.sale_payments p on p.sale_id = s.id
    where s.cash_register_session_id = v_session_id
      and s.status = 'completed'
      and p.method = 'cash';
    select
      coalesce(sum(m.amount) filter (where m.movement_type = 'supply'), 0),
      coalesce(sum(m.amount) filter (where m.movement_type = 'withdrawal'), 0)
    into v_supplies, v_withdrawals
    from public.cash_register_movements m
    where m.session_id = v_session_id;
    if p_amount > v_session.opening_cash + v_cash_sales + v_supplies - v_withdrawals then
      raise exception 'A sangria supera o dinheiro esperado no caixa';
    end if;
  end if;

  insert into public.cash_register_movements (
    store_id, session_id, movement_type, amount, description, created_by
  ) values (
    v_store_id, v_session_id, p_movement_type, p_amount, btrim(p_description), auth.uid()
  ) returning id into v_movement_id;
  return v_movement_id;
end;
$$;

create or replace function public.get_cash_register_summary()
returns table (
  session_id uuid,
  opened_at timestamptz,
  opened_by uuid,
  opening_cash numeric,
  cash_sales numeric,
  cash_supplies numeric,
  cash_withdrawals numeric,
  expected_cash numeric
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session public.cash_register_sessions%rowtype;
  v_cash_sales numeric(12,2);
  v_supplies numeric(12,2);
  v_withdrawals numeric(12,2);
begin
  select * into v_session
  from public.cash_register_sessions s
  where s.store_id = public.current_store_id()
    and s.closed_at is null;
  if not found then return; end if;

  select coalesce(sum(p.amount), 0) into v_cash_sales
  from public.sales s
  join public.sale_payments p on p.sale_id = s.id
  where s.cash_register_session_id = v_session.id
    and s.status = 'completed'
    and p.method = 'cash';

  select
    coalesce(sum(m.amount) filter (where m.movement_type = 'supply'), 0),
    coalesce(sum(m.amount) filter (where m.movement_type = 'withdrawal'), 0)
  into v_supplies, v_withdrawals
  from public.cash_register_movements m
  where m.session_id = v_session.id;

  return query select
    v_session.id,
    v_session.opened_at,
    v_session.opened_by,
    v_session.opening_cash,
    v_cash_sales,
    v_supplies,
    v_withdrawals,
    v_session.opening_cash + v_cash_sales + v_supplies - v_withdrawals;
end;
$$;

create or replace function public.close_cash_register(
  p_counted_cash numeric,
  p_close_note text default null
)
returns table (expected_cash numeric, difference numeric)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store_id uuid;
  v_session public.cash_register_sessions%rowtype;
  v_cash_sales numeric(12,2);
  v_supplies numeric(12,2);
  v_withdrawals numeric(12,2);
  v_expected_cash numeric(12,2);
begin
  v_store_id := public.current_store_id();
  if v_store_id is null or not exists (
    select 1 from public.store_members m
    where m.store_id = v_store_id and m.user_id = auth.uid()
  ) then
    raise exception 'Usuário não pertence à loja atual';
  end if;
  if p_counted_cash is null or p_counted_cash < 0
     or p_counted_cash <> round(p_counted_cash, 2) then
    raise exception 'Informe o valor contado válido';
  end if;
  if p_close_note is not null and length(p_close_note) > 300 then
    raise exception 'Observação muito longa';
  end if;

  select * into v_session
  from public.cash_register_sessions s
  where s.store_id = v_store_id and s.closed_at is null
  for update;
  if not found then raise exception 'Não há caixa aberto para fechar'; end if;

  select coalesce(sum(p.amount), 0) into v_cash_sales
  from public.sales s
  join public.sale_payments p on p.sale_id = s.id
  where s.cash_register_session_id = v_session.id
    and s.status = 'completed'
    and p.method = 'cash';
  select
    coalesce(sum(m.amount) filter (where m.movement_type = 'supply'), 0),
    coalesce(sum(m.amount) filter (where m.movement_type = 'withdrawal'), 0)
  into v_supplies, v_withdrawals
  from public.cash_register_movements m
  where m.session_id = v_session.id;
  v_expected_cash := v_session.opening_cash + v_cash_sales + v_supplies - v_withdrawals;
  if v_expected_cash < 0 then
    raise exception 'O caixa esperado ficou negativo; revise as retiradas e suprimentos';
  end if;

  update public.cash_register_sessions
  set closed_by = auth.uid(),
      closed_at = now(),
      closing_cash = p_counted_cash,
      expected_cash = v_expected_cash,
      close_note = nullif(btrim(coalesce(p_close_note, '')), '')
  where id = v_session.id;

  return query select v_expected_cash, p_counted_cash - v_expected_cash;
end;
$$;

create or replace function public.track_cash_financial_payment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_movement_type text;
  v_label text;
begin
  if new.method <> 'cash' then return new; end if;
  if new.store_id <> public.current_store_id() then
    raise exception 'Pagamento em dinheiro fora da loja ativa';
  end if;

  v_movement_type := case when tg_argv[0] = 'in' then 'supply' else 'withdrawal' end;
  v_label := case tg_table_name
    when 'accounts_receivable_payments' then 'Recebimento de conta'
    when 'accounts_payable_payments' then 'Pagamento de conta'
    else 'Pagamento de compra'
  end;
  perform public.record_cash_register_movement(
    v_movement_type,
    new.amount,
    v_label || ' #' || new.id::text
  );
  return new;
end;
$$;

drop trigger if exists cash_register_track_purchase_payment on public.purchase_payments;
create trigger cash_register_track_purchase_payment
  after insert on public.purchase_payments
  for each row execute function public.track_cash_financial_payment('out');

drop trigger if exists cash_register_track_payable_payment on public.accounts_payable_payments;
create trigger cash_register_track_payable_payment
  after insert on public.accounts_payable_payments
  for each row execute function public.track_cash_financial_payment('out');

drop trigger if exists cash_register_track_receivable_payment on public.accounts_receivable_payments;
create trigger cash_register_track_receivable_payment
  after insert on public.accounts_receivable_payments
  for each row execute function public.track_cash_financial_payment('in');

revoke all on function public.attach_active_cash_register_session() from public;
revoke all on function public.open_cash_register(numeric) from public;
revoke all on function public.record_cash_register_movement(text, numeric, text) from public;
revoke all on function public.get_cash_register_summary() from public;
revoke all on function public.close_cash_register(numeric, text) from public;
revoke all on function public.track_cash_financial_payment() from public;
grant execute on function public.open_cash_register(numeric) to authenticated;
grant execute on function public.record_cash_register_movement(text, numeric, text) to authenticated;
grant execute on function public.get_cash_register_summary() to authenticated;
grant execute on function public.close_cash_register(numeric, text) to authenticated;
