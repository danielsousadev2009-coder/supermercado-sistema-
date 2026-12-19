create extension if not exists "pgcrypto";

create table if not exists public.stores (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.store_members (
  store_id uuid not null references public.stores(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'operator' check (role in ('owner', 'manager', 'operator')),
  created_at timestamptz not null default now(),
  primary key (store_id, user_id)
);

create table if not exists public.categories (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  name text not null,
  description text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (store_id, name)
);

create table if not exists public.brands (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (store_id, name)
);

create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  name text not null,
  description text,
  barcode text,
  brand_id uuid references public.brands(id),
  category_id uuid references public.categories(id),
  unit text not null default 'UN',
  cost_price numeric(12,2) not null default 0 check (cost_price >= 0),
  sale_price numeric(12,2) not null default 0 check (sale_price >= 0),
  minimum_stock numeric(12,3) not null default 0 check (minimum_stock >= 0),
  stock numeric(12,3) not null default 0,
  is_weighed boolean not null default false,
  status text not null default 'active' check (status in ('active', 'inactive')),
  image_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists products_store_barcode_unique
  on public.products(store_id, barcode) where barcode is not null;
create index if not exists products_store_name_idx on public.products(store_id, name);
create index if not exists products_store_status_idx on public.products(store_id, status);

create table if not exists public.product_fiscal (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null unique references public.products(id) on delete cascade,
  ncm text,
  cest text,
  cfop text,
  origin text,
  tax_status text,
  tax_rate numeric(5,2),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.stock_movements (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  type text not null check (type in ('entry', 'exit', 'adjustment')),
  quantity numeric(12,3) not null,
  unit_cost numeric(12,2),
  reason text,
  reference text,
  user_id uuid references auth.users(id),
  created_at timestamptz not null default now()
);

create table if not exists public.product_imports (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  filename text not null,
  status text not null default 'pending',
  total_rows integer not null default 0,
  imported_rows integer not null default 0,
  updated_rows integer not null default 0,
  skipped_rows integer not null default 0,
  error_rows integer not null default 0,
  user_id uuid references auth.users(id),
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

alter table public.stores enable row level security;
alter table public.store_members enable row level security;
alter table public.categories enable row level security;
alter table public.brands enable row level security;
alter table public.products enable row level security;
alter table public.product_fiscal enable row level security;
alter table public.stock_movements enable row level security;
alter table public.product_imports enable row level security;

create policy "store members view stores" on public.stores for select
  using (exists (select 1 from public.store_members m where m.store_id = id and m.user_id = auth.uid()));

create policy "store members view categories" on public.categories for select
  using (exists (select 1 from public.store_members m where m.store_id = categories.store_id and m.user_id = auth.uid()));
create policy "store managers manage categories" on public.categories for all
  using (exists (select 1 from public.store_members m where m.store_id = categories.store_id and m.user_id = auth.uid() and m.role in ('owner','manager')))
  with check (exists (select 1 from public.store_members m where m.store_id = categories.store_id and m.user_id = auth.uid() and m.role in ('owner','manager')));

create policy "store members view brands" on public.brands for select
  using (exists (select 1 from public.store_members m where m.store_id = brands.store_id and m.user_id = auth.uid()));
create policy "store managers manage brands" on public.brands for all
  using (exists (select 1 from public.store_members m where m.store_id = brands.store_id and m.user_id = auth.uid() and m.role in ('owner','manager')))
  with check (exists (select 1 from public.store_members m where m.store_id = brands.store_id and m.user_id = auth.uid() and m.role in ('owner','manager')));

create policy "store members view products" on public.products for select
  using (exists (select 1 from public.store_members m where m.store_id = products.store_id and m.user_id = auth.uid()));
create policy "store members manage products" on public.products for all
  using (exists (select 1 from public.store_members m where m.store_id = products.store_id and m.user_id = auth.uid() and m.role in ('owner','manager')))
  with check (exists (select 1 from public.store_members m where m.store_id = products.store_id and m.user_id = auth.uid() and m.role in ('owner','manager')));

create policy "store members view fiscal" on public.product_fiscal for select
  using (exists (select 1 from public.products p join public.store_members m on m.store_id = p.store_id where p.id = product_id and m.user_id = auth.uid()));
