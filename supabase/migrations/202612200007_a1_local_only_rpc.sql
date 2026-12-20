create schema if not exists zenira_private;
revoke all on schema zenira_private from public, anon, authenticated, service_role;

do $$
declare
  v_public_function regprocedure;
  v_private_function regprocedure;
begin
  v_public_function := to_regprocedure(
    'public.save_fiscal_configuration(text,boolean,boolean,integer,integer,integer,integer,text,text,text)'
  );
  v_private_function := to_regprocedure(
    'zenira_private.save_fiscal_configuration_vault_legacy(text,boolean,boolean,integer,integer,integer,integer,text,text,text)'
  );
  if v_public_function is null and v_private_function is null then
    raise exception 'Expected legacy save_fiscal_configuration function was not found';
  elsif v_public_function is not null and v_private_function is not null then
    execute 'revoke all on function public.save_fiscal_configuration(text,boolean,boolean,integer,integer,integer,integer,text,text,text) from public, anon, authenticated, service_role';
  elsif v_public_function is not null then
    execute 'alter function public.save_fiscal_configuration(text,boolean,boolean,integer,integer,integer,integer,text,text,text) set schema zenira_private';
    execute 'alter function zenira_private.save_fiscal_configuration(text,boolean,boolean,integer,integer,integer,integer,text,text,text) rename to save_fiscal_configuration_vault_legacy';
  end if;

  v_public_function := to_regprocedure(
    'public.save_nfce_configuration(text,boolean,text,text,text,integer,integer,text,text,text)'
  );
  v_private_function := to_regprocedure(
    'zenira_private.save_nfce_configuration_vault_legacy(text,boolean,text,text,text,integer,integer,text,text,text)'
  );
  if v_public_function is null and v_private_function is null then
    raise exception 'Expected legacy save_nfce_configuration function was not found';
  elsif v_public_function is not null and v_private_function is not null then
    execute 'revoke all on function public.save_nfce_configuration(text,boolean,text,text,text,integer,integer,text,text,text) from public, anon, authenticated, service_role';
  elsif v_public_function is not null then
    execute 'alter function public.save_nfce_configuration(text,boolean,text,text,text,integer,integer,text,text,text) set schema zenira_private';
    execute 'alter function zenira_private.save_nfce_configuration(text,boolean,text,text,text,integer,integer,text,text,text) rename to save_nfce_configuration_vault_legacy';
  end if;

  v_public_function := to_regprocedure(
    'public.save_nfe_connection_profile(text,integer,integer,text,text,text)'
  );
  v_private_function := to_regprocedure(
    'zenira_private.save_nfe_connection_profile_vault_legacy(text,integer,integer,text,text,text)'
  );
  if v_public_function is null and v_private_function is null then
    raise exception 'Expected legacy save_nfe_connection_profile function was not found';
  elsif v_public_function is not null and v_private_function is not null then
    execute 'revoke all on function public.save_nfe_connection_profile(text,integer,integer,text,text,text) from public, anon, authenticated, service_role';
  elsif v_public_function is not null then
    execute 'alter function public.save_nfe_connection_profile(text,integer,integer,text,text,text) set schema zenira_private';
    execute 'alter function zenira_private.save_nfe_connection_profile(text,integer,integer,text,text,text) rename to save_nfe_connection_profile_vault_legacy';
  end if;
end;
$$;

revoke all on function zenira_private.save_fiscal_configuration_vault_legacy(
  text, boolean, boolean, integer, integer, integer, integer, text, text, text
) from public, anon, authenticated, service_role;
revoke all on function zenira_private.save_nfce_configuration_vault_legacy(
  text, boolean, text, text, text, integer, integer, text, text, text
) from public, anon, authenticated, service_role;
revoke all on function zenira_private.save_nfe_connection_profile_vault_legacy(
  text, integer, integer, text, text, text
) from public, anon, authenticated, service_role;

create or replace function public.save_fiscal_configuration(
  p_environment text,
  p_nfe_enabled boolean,
  p_nfce_enabled boolean,
  p_nfe_series integer,
  p_nfe_next_number integer,
  p_nfce_series integer,
  p_nfce_next_number integer,
  p_csc text default null,
  p_csc_id text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform zenira_private.save_fiscal_configuration_vault_legacy(
    p_environment,
    p_nfe_enabled,
    p_nfce_enabled,
    p_nfe_series,
    p_nfe_next_number,
    p_nfce_series,
    p_nfce_next_number,
    p_csc,
    p_csc_id,
    null
  );
end;
$$;

create or replace function public.save_nfce_configuration(
  p_environment text,
  p_enabled boolean,
  p_uf text,
  p_ibge_municipality_code text,
  p_municipal_registration text,
  p_series integer,
  p_next_number integer,
  p_csc_id text,
  p_csc text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform zenira_private.save_nfce_configuration_vault_legacy(
    p_environment,
    p_enabled,
    p_uf,
    p_ibge_municipality_code,
    p_municipal_registration,
    p_series,
    p_next_number,
    p_csc_id,
    p_csc,
    null
  );
end;
$$;

create or replace function public.save_nfe_connection_profile(
  p_crt text,
  p_series integer,
  p_next_number integer,
  p_uf text,
  p_ibge_municipality_code text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform zenira_private.save_nfe_connection_profile_vault_legacy(
    p_crt,
    p_series,
    p_next_number,
    p_uf,
    p_ibge_municipality_code,
    null
  );
end;
$$;

revoke all on function public.save_fiscal_configuration(
  text, boolean, boolean, integer, integer, integer, integer, text, text
) from public, anon, service_role;
grant execute on function public.save_fiscal_configuration(
  text, boolean, boolean, integer, integer, integer, integer, text, text
) to authenticated;

revoke all on function public.save_nfce_configuration(
  text, boolean, text, text, text, integer, integer, text, text
) from public, anon, service_role;
grant execute on function public.save_nfce_configuration(
  text, boolean, text, text, text, integer, integer, text, text
) to authenticated;

revoke all on function public.save_nfe_connection_profile(
  text, integer, integer, text, text
) from public, anon, service_role;
grant execute on function public.save_nfe_connection_profile(
  text, integer, integer, text, text
) to authenticated;

notify pgrst, 'reload schema';
