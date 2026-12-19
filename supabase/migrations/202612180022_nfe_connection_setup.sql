alter table public.fiscal_configurations
  add column if not exists nfe_crt text
    check (nfe_crt is null or nfe_crt in ('1', '2', '3'));

create or replace function public.save_nfe_connection_configuration(
  p_crt text,
  p_series integer,
  p_next_number integer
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
    raise exception 'Apenas o proprietario pode configurar a NF-e';
  end if;
  if p_crt is not null and p_crt not in ('1', '2', '3') then
    raise exception 'CRT NF-e invalido para o provedor atual';
  end if;
  if p_series is null or p_series < 1 or p_series > 999
     or p_next_number is null or p_next_number < 1 then
    raise exception 'Serie ou proximo numero NF-e invalido';
  end if;

  insert into public.fiscal_configurations(
    store_id, environment, nfe_enabled, nfe_authorization_mode,
    nfe_crt, nfe_series, nfe_next_number
  )
  values (
    v_store_id, 'homologacao', false, 'blocked',
    p_crt, p_series, p_next_number
  )
  on conflict (store_id) do update
  set environment = 'homologacao',
      nfe_enabled = false,
      nfe_authorization_mode = 'blocked',
      nfe_crt = excluded.nfe_crt,
      nfe_series = excluded.nfe_series,
      nfe_next_number = excluded.nfe_next_number,
      updated_at = now();
end;
$$;

revoke all on function public.save_nfe_connection_configuration(text, integer, integer) from public;
grant execute on function public.save_nfe_connection_configuration(text, integer, integer) to authenticated;
