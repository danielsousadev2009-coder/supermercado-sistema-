alter table public.fiscal_configurations
  add column if not exists nfe_homologation_enabled_at timestamptz,
  add column if not exists nfe_homologation_enabled_by uuid references auth.users(id),
  add column if not exists nfe_nature_operation text;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.fiscal_configurations'::regclass
      and conname = 'fiscal_configurations_nfe_nature_operation_length_check'
  ) then
    alter table public.fiscal_configurations
      add constraint fiscal_configurations_nfe_nature_operation_length_check
      check (nfe_nature_operation is null or char_length(nfe_nature_operation) <= 60);
  end if;
end;
$$;

create or replace function public.save_nfe_nature_operation(p_nature_operation text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store_id uuid;
begin
  v_store_id := public.current_store_id();
  if v_store_id is null or auth.uid() is null then
    raise exception 'Sessao autenticada e estabelecimento sao obrigatorios';
  end if;
  if not exists (
    select 1
    from public.store_members
    where store_id = v_store_id
      and user_id = auth.uid()
      and role = 'owner'
  ) then
    raise exception 'Apenas o proprietario pode configurar a natureza da operacao';
  end if;
  if p_nature_operation is not null and char_length(btrim(p_nature_operation)) > 60 then
    raise exception 'A natureza da operacao deve ter no maximo 60 caracteres';
  end if;
  update public.fiscal_configurations
  set nfe_nature_operation = nullif(btrim(p_nature_operation), ''),
      nfe_enabled = false,
      nfe_authorization_mode = 'blocked',
      updated_at = now()
  where store_id = v_store_id
    and environment = 'homologacao';
  if not found then
    raise exception 'Configure a NF-e em homologacao antes de salvar a natureza da operacao';
  end if;

  insert into public.fiscal_audit_logs(
    store_id, user_id, action, document_type, status, details
  )
  values (
    v_store_id,
    auth.uid(),
    'nfe_nature_operation_updated',
    'nfe',
    'blocked',
    case
      when nullif(btrim(p_nature_operation), '') is null
        then 'Natureza da operacao removida; homologacao bloqueada.'
      else 'Natureza da operacao alterada; homologacao bloqueada ate nova confirmacao do proprietario.'
    end
  );
end;
$$;

revoke all on function public.save_nfe_nature_operation(text) from public;
grant execute on function public.save_nfe_nature_operation(text) to authenticated;

create or replace function public.set_nfe_homologation_enabled(p_enabled boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store_id uuid;
  v_config public.fiscal_configurations%rowtype;
  v_user_id uuid := auth.uid();
begin
  if p_enabled is null then
    raise exception 'Informe se a homologacao deve ser habilitada ou bloqueada';
  end if;
  v_store_id := public.current_store_id();
  if v_store_id is null or v_user_id is null then
    raise exception 'Sessao autenticada e estabelecimento sao obrigatorios';
  end if;
  if not exists (
    select 1
    from public.store_members
    where store_id = v_store_id
      and user_id = v_user_id
      and role = 'owner'
  ) then
    raise exception 'Apenas o proprietario pode habilitar homologacao NF-e';
  end if;

  select * into v_config
  from public.fiscal_configurations
  where store_id = v_store_id
  for update;
  if not found then
    raise exception 'Salve primeiro os dados fiscais da NF-e';
  end if;

  if p_enabled then
    if v_config.environment <> 'homologacao' then
      raise exception 'Esta funcao habilita somente homologacao; producao continua bloqueada';
    end if;
    if v_config.nfe_crt is null or v_config.nfe_crt not in ('1', '2', '3') or
       v_config.nfe_series < 1 or v_config.nfe_series > 999 or
       v_config.nfe_next_number < 1 or
       v_config.uf is distinct from 'MA' or
       v_config.ibge_municipality_code is null or
       v_config.ibge_municipality_code !~ '^[0-9]{7}$' or
       nullif(btrim(v_config.nfe_nature_operation), '') is null then
      raise exception 'Complete natureza da operacao, CRT, serie, numeracao, UF e codigo IBGE antes de habilitar homologacao';
    end if;
    if not exists (
      select 1
      from public.stores s
      where s.id = v_store_id
        and regexp_replace(coalesce(s.cnpj, ''), '[^0-9]', '', 'g') ~ '^[0-9]{14}$'
        and nullif(btrim(s.legal_name), '') is not null
        and nullif(btrim(s.state_registration), '') is not null
        and nullif(btrim(s.street), '') is not null
        and nullif(btrim(s.number), '') is not null
        and nullif(btrim(s.neighborhood), '') is not null
        and nullif(btrim(s.city), '') is not null
        and regexp_replace(coalesce(s.postal_code, ''), '[^0-9]', '', 'g') ~ '^[0-9]{8}$'
        and upper(coalesce(s.state_code, '')) = 'MA'
    ) then
      raise exception 'Complete os dados cadastrais e fiscais do emitente antes de habilitar homologacao';
    end if;
    if not exists (
      select 1
      from public.products p
      where p.store_id = v_store_id
        and p.status = 'active'
    ) then
      raise exception 'Cadastre e revise ao menos um produto ativo antes de habilitar homologacao';
    end if;
    if exists (
      select 1
      from public.products p
      left join public.product_nfe_sales_profiles profile on profile.product_id = p.id
      where p.store_id = v_store_id
        and p.status = 'active'
        and (
          profile.product_id is null
          or profile.tax_confirmed_by is null
          or profile.tax_confirmed_at is null
        )
    ) then
      raise exception 'Todos os produtos ativos precisam ter perfil fiscal revisado e confirmado';
    end if;
  end if;

  update public.fiscal_configurations
  set nfe_enabled = p_enabled,
      nfe_authorization_mode = case when p_enabled then 'homologacao' else 'blocked' end,
      nfe_homologation_enabled_at = case when p_enabled then now() else nfe_homologation_enabled_at end,
      nfe_homologation_enabled_by = case when p_enabled then v_user_id else nfe_homologation_enabled_by end,
      updated_at = now()
  where store_id = v_store_id;

  insert into public.fiscal_audit_logs(
    store_id, user_id, action, document_type, status, details
  )
  values (
    v_store_id,
    v_user_id,
    case when p_enabled then 'nfe_homologation_enabled' else 'nfe_homologation_blocked' end,
    'nfe',
    case when p_enabled then 'homologacao' else 'blocked' end,
    'Alteracao explicita pelo proprietario; producao nao habilitada.'
  );
end;
$$;

revoke all on function public.set_nfe_homologation_enabled(boolean) from public;
grant execute on function public.set_nfe_homologation_enabled(boolean) to authenticated;
