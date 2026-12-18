alter table public.fiscal_configurations
  add column if not exists provider text not null default 'none'
    check (provider in ('none', 'open_source', 'provider')),
  add column if not exists provider_status text not null default 'blocked'
    check (provider_status in ('blocked', 'configured', 'homologation_ready', 'homologation_tested')),
  add column if not exists last_connection_test_at timestamptz,
  add column if not exists last_connection_test_status text,
  add column if not exists last_connection_test_message text;

create or replace function public.set_fiscal_provider_status(
  p_provider text,
  p_status text,
  p_status_message text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store_id uuid;
begin
  v_store_id := public.current_store_id();
  if v_store_id is null then
    raise exception 'Estabelecimento nao encontrado';
  end if;
  if not exists (
    select 1
    from public.store_members
    where store_id = v_store_id
      and user_id = auth.uid()
      and role = 'owner'
  ) then
    raise exception 'Apenas o proprietario pode configurar o provedor fiscal';
  end if;
  if p_provider not in ('none', 'open_source', 'provider') then
    raise exception 'Provedor fiscal invalido';
  end if;
  if p_status not in ('blocked', 'configured', 'homologation_ready', 'homologation_tested') then
    raise exception 'Status fiscal invalido';
  end if;
  if p_status = 'homologation_tested' then
    raise exception 'Homologacao testada nao pode ser definida pelo frontend';
  end if;

  update public.fiscal_configurations
  set provider = p_provider,
      provider_status = p_status,
      last_connection_test_at = now(),
      last_connection_test_status = p_status,
      last_connection_test_message = p_status_message,
      updated_at = now()
  where store_id = v_store_id;
end;
$$;

revoke all on function public.set_fiscal_provider_status(text,text,text) from public;
grant execute on function public.set_fiscal_provider_status(text,text,text) to authenticated;
