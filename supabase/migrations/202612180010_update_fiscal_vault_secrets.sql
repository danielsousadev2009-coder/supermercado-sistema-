create or replace function public.save_fiscal_configuration(
  p_environment text,
  p_nfe_enabled boolean,
  p_nfce_enabled boolean,
  p_nfe_series integer,
  p_nfe_next_number integer,
  p_nfce_series integer,
  p_nfce_next_number integer,
  p_csc text default null,
  p_csc_id text default null,
  p_certificate_password text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store_id uuid;
  v_secret_id uuid;
  v_csc_secret_id uuid;
  v_existing_secret_id uuid;
  v_existing_csc_secret_id uuid;
begin
  v_store_id := public.current_store_id();
  if v_store_id is null then
    raise exception 'Estabelecimento nao encontrado';
  end if;
  if not exists (
    select 1 from public.store_members
    where store_id = v_store_id and user_id = auth.uid() and role = 'owner'
  ) then
    raise exception 'Apenas o proprietario pode configurar dados fiscais';
  end if;
  if p_environment not in ('homologacao', 'producao') then
    raise exception 'Ambiente fiscal invalido';
  end if;
  if p_environment = 'producao' then
    raise exception 'Ativacao em producao bloqueada ate homologacao fiscal';
  end if;
  if p_nfe_series < 1 or p_nfce_series < 1
     or p_nfe_next_number < 1 or p_nfce_next_number < 1 then
    raise exception 'Serie e numeracao invalidas';
  end if;

  insert into public.fiscal_configurations(store_id)
  values (v_store_id)
  on conflict (store_id) do nothing;

  select certificate_password_secret_id, csc_secret_id
  into v_existing_secret_id, v_existing_csc_secret_id
  from public.fiscal_configurations
  where store_id = v_store_id
  for update;

  if p_certificate_password is not null and btrim(p_certificate_password) <> '' then
    if to_regnamespace('vault') is null then
      raise exception 'Vault nao disponivel para guardar a senha do certificado';
    end if;
    if v_existing_secret_id is null then
      select id into v_existing_secret_id
      from vault.secrets
      where name = 'fiscal-' || v_store_id::text
      limit 1;
    end if;
    if v_existing_secret_id is null then
      select vault.create_secret(
        p_certificate_password,
        'fiscal-' || v_store_id::text,
        'Senha do certificado A1'
      ) into v_secret_id;
    else
      perform vault.update_secret(
        v_existing_secret_id,
        p_certificate_password,
        'fiscal-' || v_store_id::text,
        'Senha do certificado A1'
      );
      v_secret_id := v_existing_secret_id;
    end if;
  end if;

  if p_csc is not null and btrim(p_csc) <> '' then
    if to_regnamespace('vault') is null then
      raise exception 'Vault nao disponivel para guardar o CSC';
    end if;
    if v_existing_csc_secret_id is null then
      select id into v_existing_csc_secret_id
      from vault.secrets
      where name = 'csc-' || v_store_id::text
      limit 1;
    end if;
    if v_existing_csc_secret_id is null then
      select vault.create_secret(
        p_csc,
        'csc-' || v_store_id::text,
        'CSC NFC-e'
      ) into v_csc_secret_id;
    else
      perform vault.update_secret(
        v_existing_csc_secret_id,
        p_csc,
        'csc-' || v_store_id::text,
        'CSC NFC-e'
      );
      v_csc_secret_id := v_existing_csc_secret_id;
    end if;
  end if;

  update public.fiscal_configurations
  set environment = p_environment,
      nfe_enabled = p_nfe_enabled,
      nfce_enabled = p_nfce_enabled,
      nfe_series = p_nfe_series,
      nfe_next_number = p_nfe_next_number,
      nfce_series = p_nfce_series,
      nfce_next_number = p_nfce_next_number,
      csc_id = nullif(btrim(coalesce(p_csc_id, '')), ''),
      csc_secret_id = coalesce(v_csc_secret_id, csc_secret_id),
      certificate_password_secret_id = coalesce(v_secret_id, certificate_password_secret_id),
      updated_at = now()
  where store_id = v_store_id;
end;
$$;

revoke all on function public.save_fiscal_configuration(text,boolean,boolean,integer,integer,integer,integer,text,text,text) from public;
grant execute on function public.save_fiscal_configuration(text,boolean,boolean,integer,integer,integer,integer,text,text,text) to authenticated;

create or replace function public.save_nfce_configuration(
  p_environment text,
  p_enabled boolean,
  p_uf text,
  p_ibge_municipality_code text,
  p_municipal_registration text,
  p_series integer,
  p_next_number integer,
  p_csc_id text,
  p_csc text,
  p_certificate_password text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store_id uuid;
  v_csc_secret_id uuid;
  v_certificate_secret_id uuid;
  v_existing_csc_secret_id uuid;
  v_existing_certificate_secret_id uuid;
  v_existing_certificate_path text;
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
    raise exception 'Apenas o proprietario pode configurar o NFC-e';
  end if;
  if p_environment <> 'homologacao' then
    raise exception 'Emissao em producao bloqueada ate homologacao fiscal';
  end if;
  if upper(coalesce(p_uf, '')) not in (
    'AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS',
    'MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC',
    'SP','SE','TO'
  ) then
    raise exception 'UF invalida';
  end if;

  insert into public.fiscal_configurations(store_id)
  values (v_store_id)
  on conflict (store_id) do nothing;

  select csc_secret_id, certificate_password_secret_id, certificate_path
  into v_existing_csc_secret_id, v_existing_certificate_secret_id, v_existing_certificate_path
  from public.fiscal_configurations
  where store_id = v_store_id
  for update;

  if to_regnamespace('vault') is not null then
    if v_existing_csc_secret_id is null then
      select id into v_existing_csc_secret_id
      from vault.secrets
      where name = 'csc-' || v_store_id::text
      limit 1;
    end if;
    if v_existing_certificate_secret_id is null then
      select id into v_existing_certificate_secret_id
      from vault.secrets
      where name = 'fiscal-' || v_store_id::text
      limit 1;
    end if;
  end if;

  if p_enabled and (
    not (public.only_digits(p_ibge_municipality_code) ~ '^[0-9]{7}$')
    or p_csc_id is null
    or btrim(p_csc_id) = ''
    or (
      (p_csc is null or btrim(p_csc) = '')
      and v_existing_csc_secret_id is null
    )
    or (
      v_existing_certificate_path is null
      and p_certificate_password is null
    )
  ) then
    raise exception 'NFC-e exige UF, codigo IBGE de 7 digitos, CSC e identificador CSC';
  end if;
  if p_series < 1 or p_next_number < 1 then
    raise exception 'Serie e numeracao invalidas';
  end if;

  if p_csc is not null and btrim(p_csc) <> '' then
    if to_regnamespace('vault') is null then
      raise exception 'Vault nao disponivel';
    end if;
    if v_existing_csc_secret_id is null then
      select vault.create_secret(
        p_csc,
        'csc-' || v_store_id::text,
        'CSC NFC-e'
      ) into v_csc_secret_id;
    else
      perform vault.update_secret(
        v_existing_csc_secret_id,
        p_csc,
        'csc-' || v_store_id::text,
        'CSC NFC-e'
      );
      v_csc_secret_id := v_existing_csc_secret_id;
    end if;
  else
    v_csc_secret_id := v_existing_csc_secret_id;
  end if;

  if p_certificate_password is not null and btrim(p_certificate_password) <> '' then
    if to_regnamespace('vault') is null then
      raise exception 'Vault nao disponivel';
    end if;
    if v_existing_certificate_secret_id is null then
      select vault.create_secret(
        p_certificate_password,
        'fiscal-' || v_store_id::text,
        'Senha do certificado A1'
      ) into v_certificate_secret_id;
    else
      perform vault.update_secret(
        v_existing_certificate_secret_id,
        p_certificate_password,
        'fiscal-' || v_store_id::text,
        'Senha do certificado A1'
      );
      v_certificate_secret_id := v_existing_certificate_secret_id;
    end if;
  else
    v_certificate_secret_id := v_existing_certificate_secret_id;
  end if;

  update public.fiscal_configurations
  set environment = 'homologacao',
      nfce_enabled = p_enabled,
      nfce_series = p_series,
      nfce_next_number = p_next_number,
      uf = upper(p_uf),
      ibge_municipality_code = public.only_digits(p_ibge_municipality_code),
      municipal_registration = nullif(btrim(coalesce(p_municipal_registration, '')), ''),
      nfce_authorization_mode = case when p_enabled then 'homologacao' else 'blocked' end,
      csc_id = nullif(btrim(coalesce(p_csc_id, '')), ''),
      csc_secret_id = coalesce(v_csc_secret_id, csc_secret_id),
      certificate_password_secret_id = coalesce(v_certificate_secret_id, certificate_password_secret_id),
      updated_at = now()
  where store_id = v_store_id;
end;
$$;

revoke all on function public.save_nfce_configuration(text,boolean,text,text,text,integer,integer,text,text,text) from public;
grant execute on function public.save_nfce_configuration(text,boolean,text,text,text,integer,integer,text,text,text) to authenticated;
