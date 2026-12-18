create or replace function public.update_company(
  p_legal_name text,
  p_trade_name text,
  p_cnpj text,
  p_responsible_name text,
  p_responsible_cpf text,
  p_state_registration text,
  p_tax_regime text,
  p_email text default null,
  p_phone text default null,
  p_postal_code text default null,
  p_street text default null,
  p_number text default null,
  p_complement text default null,
  p_neighborhood text default null,
  p_city text default null,
  p_state_code text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store_id uuid;
  v_cnpj text;
  v_cpf text;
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
    raise exception 'Apenas o proprietario pode atualizar os dados da empresa';
  end if;

  v_cnpj := public.only_digits(p_cnpj);
  v_cpf := public.only_digits(p_responsible_cpf);
  if not public.validate_cnpj(v_cnpj) then
    raise exception 'CNPJ invalido';
  end if;
  if v_cpf <> '' and not public.validate_cpf(v_cpf) then
    raise exception 'CPF invalido';
  end if;
  if p_legal_name is null or btrim(p_legal_name) = '' then
    raise exception 'Razao social obrigatoria';
  end if;
  if p_trade_name is null or btrim(p_trade_name) = '' then
    raise exception 'Nome fantasia obrigatorio';
  end if;
  if p_tax_regime not in ('mei','simples','presumido','real') then
    raise exception 'Regime tributario invalido';
  end if;
  if exists (
    select 1
    from public.stores
    where cnpj = v_cnpj
      and id <> v_store_id
  ) then
    raise exception 'CNPJ ja cadastrado';
  end if;

  update public.stores
  set name = btrim(p_trade_name),
      legal_name = btrim(p_legal_name),
      trade_name = btrim(p_trade_name),
      cnpj = v_cnpj,
      responsible_name = nullif(btrim(coalesce(p_responsible_name, '')), ''),
      responsible_cpf = nullif(v_cpf, ''),
      state_registration = nullif(btrim(coalesce(p_state_registration, '')), ''),
      tax_regime = p_tax_regime,
      email = nullif(btrim(coalesce(p_email, '')), ''),
      phone = nullif(btrim(coalesce(p_phone, '')), ''),
      postal_code = nullif(public.only_digits(p_postal_code), ''),
      street = nullif(btrim(coalesce(p_street, '')), ''),
      number = nullif(btrim(coalesce(p_number, '')), ''),
      complement = nullif(btrim(coalesce(p_complement, '')), ''),
      neighborhood = nullif(btrim(coalesce(p_neighborhood, '')), ''),
      city = nullif(btrim(coalesce(p_city, '')), ''),
      state_code = nullif(upper(btrim(coalesce(p_state_code, ''))), ''),
      updated_at = now()
  where id = v_store_id;

  insert into public.fiscal_configurations(store_id)
  values (v_store_id)
  on conflict (store_id) do nothing;

  return v_store_id;
end;
$$;

revoke all on function public.update_company(text,text,text,text,text,text,text,text,text,text,text,text,text,text,text,text) from public;
grant execute on function public.update_company(text,text,text,text,text,text,text,text,text,text,text,text,text,text,text,text) to authenticated;
