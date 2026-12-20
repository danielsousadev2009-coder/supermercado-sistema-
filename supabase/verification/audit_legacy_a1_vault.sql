-- Read-only aggregate audit. Never returns Vault values, names, or secret IDs.
do $$
declare
  v_config_references bigint;
  v_vault_secrets bigint;
  v_linked_secrets bigint;
begin
  begin
    select count(*)
    into v_config_references
    from public.fiscal_configurations
    where certificate_password_secret_id is not null;
  exception
    when insufficient_privilege then
      raise notice 'A1 audit: fiscal configuration reference count unavailable due to insufficient privileges.';
      return;
  end;

  if to_regclass('vault.secrets') is null then
    raise notice 'A1 audit: % fiscal configuration rows reference a password secret; Vault is unavailable for inspection.',
      v_config_references;
    return;
  end;

  begin
    execute 'select count(*) from vault.secrets where name like ''fiscal-%'''
    into v_vault_secrets;
    execute $query$
      select count(*)
      from public.fiscal_configurations f
      join vault.secrets s on s.id = f.certificate_password_secret_id
      where s.name like 'fiscal-%'
    $query$
    into v_linked_secrets;
  exception
    when insufficient_privilege then
      raise notice 'A1 audit: % configuration references; Vault count unavailable due to insufficient privileges. No secret values were read.',
        v_config_references;
      return;
  end;

  raise notice 'A1 audit: % configuration references, % matching Vault records, % linked records. No secret values were read.',
    v_config_references, v_vault_secrets, v_linked_secrets;
end;
$$;
