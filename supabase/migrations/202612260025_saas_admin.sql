-- SaaS: painel do administrador da plataforma (Daniel) e mensalidade
-- por loja. Papel platform_admin e separado de owner/manager/operator:
-- nao e membro de loja nenhuma e nao enxerga dados operacionais, so a
-- assinatura (plano, valor, vencimento, status) de cada loja.
-- Bloquear nao apaga nada: trava venda nova (trigger em sales) e a tela
-- mostra o aviso; NFC-e ja autorizada continua valida, consultavel e
-- reimprimivel. Nenhuma conta e criada aqui: o administrador cadastra
-- a propria conta na tela de login e a promocao inicial e feita por SQL
-- de operador (ver docs/SAAS-ADMIN.md), nunca por senha no chat.

create table if not exists public.platform_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id)
);

create table if not exists public.store_subscriptions (
  store_id uuid primary key references public.stores(id) on delete cascade,
  plan_name text not null default 'Mensal',
  amount numeric(12,2) not null default 179.00 check (amount >= 0),
  due_date date not null default (current_date + 30),
  status text not null default 'active'
    check (status in ('active', 'blocked', 'cancelled')),
  last_paid_at timestamptz,
  notes text,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);

create table if not exists public.subscription_payments (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  amount numeric(12,2) not null check (amount >= 0),
  method text not null default 'Pix',
  paid_at timestamptz not null default now(),
  due_date_before date,
  due_date_after date not null,
  created_by uuid references auth.users(id)
);

create index if not exists subscription_payments_store_idx
  on public.subscription_payments(store_id, paid_at desc);

-- Sem policy direta: leitura/escrita so pelas RPCs security definer
-- abaixo, que conferem platform_admin. Loja nao le a propria assinatura
-- pela tabela; usa store_access_status().
alter table public.platform_admins enable row level security;
alter table public.store_subscriptions enable row level security;
alter table public.subscription_payments enable row level security;
revoke all on public.platform_admins from anon, authenticated;
revoke all on public.store_subscriptions from anon, authenticated;
revoke all on public.subscription_payments from anon, authenticated;

-- Lojas existentes (Zenira) entram ativas, vencimento em 30 dias.
insert into public.store_subscriptions (store_id)
select id from public.stores
on conflict (store_id) do nothing;

-- Loja nova nasce com assinatura ativa de 30 dias para o admin ajustar.
create or replace function public.create_store_subscription()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.store_subscriptions (store_id)
  values (new.id)
  on conflict (store_id) do nothing;
  return new;
end;
$$;

drop trigger if exists stores_create_subscription on public.stores;
create trigger stores_create_subscription
  after insert on public.stores
  for each row execute function public.create_store_subscription();

create or replace function public.is_platform_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.platform_admins where user_id = auth.uid()
  )
$$;

revoke all on function public.is_platform_admin() from public;
grant execute on function public.is_platform_admin() to authenticated;

create or replace function public.require_platform_admin()
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_platform_admin() then
    raise exception 'Apenas o administrador da plataforma pode fazer isso.';
  end if;
end;
$$;

revoke all on function public.require_platform_admin() from public, anon, authenticated;

-- Status da loja do usuario logado, para a tela mostrar o aviso de
-- bloqueio. Sem assinatura cadastrada = ativa (nunca trava por falta
-- de cadastro). Admin da plataforma nunca e bloqueado.
create or replace function public.store_access_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_store_id uuid;
  v_sub public.store_subscriptions%rowtype;
begin
  if public.is_platform_admin() then
    return jsonb_build_object('status', 'active', 'platform_admin', true);
  end if;
  v_store_id := public.current_store_id();
  if v_store_id is null then
    return jsonb_build_object('status', 'active', 'platform_admin', false);
  end if;
  select * into v_sub from public.store_subscriptions where store_id = v_store_id;
  if not found then
    return jsonb_build_object('status', 'active', 'platform_admin', false);
  end if;
  return jsonb_build_object(
    'status', case
      when v_sub.status = 'active' and v_sub.due_date < current_date then 'overdue'
      else v_sub.status end,
    'due_date', v_sub.due_date,
    'platform_admin', false
  );
end;
$$;

revoke all on function public.store_access_status() from public;
grant execute on function public.store_access_status() to authenticated;

create or replace function public.admin_list_stores()
returns table (
  store_id uuid,
  store_name text,
  trade_name text,
  cnpj text,
  email text,
  plan_name text,
  amount numeric,
  due_date date,
  status text,
  effective_status text,
  last_paid_at timestamptz,
  store_created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public.require_platform_admin();
  return query
  select
    s.id,
    s.name,
    s.trade_name,
    s.cnpj,
    s.email,
    coalesce(sub.plan_name, 'Mensal'),
    coalesce(sub.amount, 179.00),
    sub.due_date,
    coalesce(sub.status, 'active'),
    case
      when sub.status = 'active' and sub.due_date < current_date then 'overdue'
      else coalesce(sub.status, 'active') end,
    sub.last_paid_at,
    s.created_at
  from public.stores s
  left join public.store_subscriptions sub on sub.store_id = s.id
  order by s.created_at;
end;
$$;

revoke all on function public.admin_list_stores() from public;
grant execute on function public.admin_list_stores() to authenticated;

-- Marcar pago: registra o pagamento e renova um mes. Se ainda nao
-- venceu, soma do vencimento atual; se ja venceu, soma de hoje.
-- Reativa loja bloqueada/vencida.
create or replace function public.admin_mark_paid(
  p_store_id uuid,
  p_amount numeric default null,
  p_method text default 'Pix'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sub public.store_subscriptions%rowtype;
  v_amount numeric(12,2);
  v_new_due date;
begin
  perform public.require_platform_admin();
  insert into public.store_subscriptions (store_id)
  values (p_store_id)
  on conflict (store_id) do nothing;
  select * into v_sub from public.store_subscriptions
  where store_id = p_store_id for update;
  if not found then
    raise exception 'Loja nao encontrada.';
  end if;
  v_amount := coalesce(p_amount, v_sub.amount);
  if v_amount < 0 then
    raise exception 'Valor invalido.';
  end if;
  v_new_due := (greatest(v_sub.due_date, current_date) + interval '1 month')::date;
  insert into public.subscription_payments
    (store_id, amount, method, due_date_before, due_date_after, created_by)
  values
    (p_store_id, v_amount, coalesce(nullif(trim(p_method), ''), 'Pix'),
     v_sub.due_date, v_new_due, auth.uid());
  update public.store_subscriptions
  set due_date = v_new_due,
      status = 'active',
      last_paid_at = now(),
      updated_at = now(),
      updated_by = auth.uid()
  where store_id = p_store_id;
  return jsonb_build_object('due_date', v_new_due, 'amount', v_amount);
end;
$$;

revoke all on function public.admin_mark_paid(uuid, numeric, text) from public;
grant execute on function public.admin_mark_paid(uuid, numeric, text) to authenticated;

create or replace function public.admin_set_subscription(
  p_store_id uuid,
  p_plan_name text,
  p_amount numeric,
  p_due_date date
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.require_platform_admin();
  if p_amount is null or p_amount < 0 then
    raise exception 'Valor invalido.';
  end if;
  if p_due_date is null then
    raise exception 'Informe o vencimento.';
  end if;
  insert into public.store_subscriptions
    (store_id, plan_name, amount, due_date, updated_by)
  values
    (p_store_id, coalesce(nullif(trim(p_plan_name), ''), 'Mensal'),
     p_amount, p_due_date, auth.uid())
  on conflict (store_id) do update
  set plan_name = excluded.plan_name,
      amount = excluded.amount,
      due_date = excluded.due_date,
      updated_at = now(),
      updated_by = auth.uid();
end;
$$;

revoke all on function public.admin_set_subscription(uuid, text, numeric, date) from public;
grant execute on function public.admin_set_subscription(uuid, text, numeric, date) to authenticated;

-- Bloquear/ativar sem apagar nada. Ativar volta para active mantendo o
-- vencimento; se estiver vencida, marcar pago renova.
create or replace function public.admin_set_store_blocked(
  p_store_id uuid,
  p_blocked boolean
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.require_platform_admin();
  insert into public.store_subscriptions (store_id, status, updated_by)
  values (p_store_id, case when p_blocked then 'blocked' else 'active' end, auth.uid())
  on conflict (store_id) do update
  set status = case when p_blocked then 'blocked' else 'active' end,
      updated_at = now(),
      updated_by = auth.uid();
end;
$$;

revoke all on function public.admin_set_store_blocked(uuid, boolean) from public;
grant execute on function public.admin_set_store_blocked(uuid, boolean) to authenticated;

-- Admin existente pode promover outro e-mail ja cadastrado. A primeira
-- promocao e por SQL de operador (docs/SAAS-ADMIN.md).
create or replace function public.admin_grant_platform_admin(p_email text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid;
begin
  perform public.require_platform_admin();
  select id into v_user_id from auth.users
  where lower(email) = lower(trim(p_email));
  if v_user_id is null then
    raise exception 'Nenhuma conta cadastrada com esse e-mail. A pessoa precisa se cadastrar primeiro na tela de login.';
  end if;
  insert into public.platform_admins (user_id, created_by)
  values (v_user_id, auth.uid())
  on conflict (user_id) do nothing;
end;
$$;

revoke all on function public.admin_grant_platform_admin(text) from public;
grant execute on function public.admin_grant_platform_admin(text) to authenticated;

-- Loja bloqueada nao registra venda nova. Nao mexe em fiscal_documents:
-- nota ja autorizada segue valida, consultavel e reimprimivel, e a
-- numeracao fiscal nao e tocada.
create or replace function public.block_sale_when_subscription_blocked()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (
    select 1 from public.store_subscriptions
    where store_id = new.store_id and status = 'blocked'
  ) then
    raise exception 'Acesso suspenso por mensalidade. Fale com o suporte para regularizar.';
  end if;
  return new;
end;
$$;

drop trigger if exists sales_block_when_subscription_blocked on public.sales;
create trigger sales_block_when_subscription_blocked
  before insert on public.sales
  for each row execute function public.block_sale_when_subscription_blocked();
