create or replace function public.save_nfe_connection_profile(
  p_crt text,
  p_series integer,
  p_next_number integer,
  p_uf text,
  p_ibge_municipality_code text,
  p_certificate_password text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store_id uuid;
  v_password_secret_id uuid;
  v_ibge_code text;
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
  if p_crt is null or p_crt not in ('1', '2', '3') then
    raise exception 'CRT NF-e invalido para o provedor atual';
  end if;
  if p_series is null or p_series < 1 or p_series > 999
     or p_next_number is null or p_next_number < 1 then
    raise exception 'Serie ou proximo numero NF-e invalido';
  end if;
  if upper(coalesce(p_uf, '')) <> 'MA' then
    raise exception 'A configuracao NF-e disponivel nesta versao atende somente o Maranhao (MA)';
  end if;
  v_ibge_code := public.only_digits(p_ibge_municipality_code);
  if v_ibge_code is null or v_ibge_code !~ '^[0-9]{7}$' then
    raise exception 'Codigo IBGE do municipio deve conter 7 digitos';
  end if;

  if p_certificate_password is not null and btrim(p_certificate_password) <> '' then
    if to_regnamespace('vault') is null then
      raise exception 'Vault nao disponivel para guardar a senha do certificado';
    end if;
    select vault.create_secret(
      p_certificate_password,
      'fiscal-' || v_store_id::text,
      'Senha do certificado A1'
    ) into v_password_secret_id;
  end if;

  insert into public.fiscal_configurations as fiscal_config(
    store_id, environment, nfe_enabled, nfe_authorization_mode,
    nfe_crt, nfe_series, nfe_next_number, uf,
    ibge_municipality_code, certificate_password_secret_id
  )
  values (
    v_store_id, 'homologacao', false, 'blocked',
    p_crt, p_series, p_next_number, 'MA',
    v_ibge_code, v_password_secret_id
  )
  on conflict (store_id) do update
  set environment = 'homologacao',
      nfe_enabled = false,
      nfe_authorization_mode = 'blocked',
      nfe_crt = excluded.nfe_crt,
      nfe_series = excluded.nfe_series,
      nfe_next_number = excluded.nfe_next_number,
      uf = excluded.uf,
      ibge_municipality_code = excluded.ibge_municipality_code,
      certificate_password_secret_id = coalesce(
        v_password_secret_id,
        fiscal_config.certificate_password_secret_id
      ),
      updated_at = now();
end;
$$;

revoke all on function public.save_nfe_connection_profile(text, integer, integer, text, text, text) from public;
grant execute on function public.save_nfe_connection_profile(text, integer, integer, text, text, text) to authenticated;
