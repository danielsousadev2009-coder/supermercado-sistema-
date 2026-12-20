do $$
declare
  v_activation_definition text;
  v_nature_definition text;
  v_reservation_definition text;
  v_emission_gate_definition text;
  v_invalid_authorizations bigint;
  v_activation_function regprocedure;
  v_nature_function regprocedure;
  v_reservation_function regprocedure;
  v_emission_gate_function regprocedure;
begin
  if not exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'fiscal_configurations'
      and column_name = 'nfe_homologation_enabled_by'
  ) or not exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'fiscal_configurations'
      and column_name = 'nfe_nature_operation'
  ) or not exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'fiscal_configurations'
      and column_name = 'nfe_homologation_enabled_at'
  ) then
    raise exception 'Missing NF-e homologation activation columns';
  end if;
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.fiscal_configurations'::regclass
      and conname = 'fiscal_configurations_nfe_nature_operation_length_check'
  ) then
    raise exception 'Missing NF-e nature operation length constraint';
  end if;

  v_activation_function := to_regprocedure('public.set_nfe_homologation_enabled(boolean)');
  v_nature_function := to_regprocedure('public.save_nfe_nature_operation(text)');
  if v_activation_function is null or v_nature_function is null then
    raise exception 'Missing NF-e homologation activation functions';
  end if;

  if not has_function_privilege('authenticated', v_activation_function, 'EXECUTE')
     or has_function_privilege('anon', v_activation_function, 'EXECUTE') then
    raise exception 'NF-e homologation activation must be authenticated-only';
  end if;
  if not has_function_privilege('authenticated', v_nature_function, 'EXECUTE')
     or has_function_privilege('anon', v_nature_function, 'EXECUTE') then
    raise exception 'NF-e nature operation update must be authenticated-only';
  end if;

  v_reservation_function := to_regprocedure('public.reserve_nfe_homologation_document(uuid)');
  v_emission_gate_function := to_regprocedure('public.guard_nfe_homologation_emission()');
  if v_reservation_function is null or v_emission_gate_function is null then
    raise exception 'Missing NF-e reservation or emission gate function';
  end if;
  if not has_function_privilege('authenticated', v_reservation_function, 'EXECUTE')
     or has_function_privilege('anon', v_reservation_function, 'EXECUTE') then
    raise exception 'NF-e reservation must be authenticated-only';
  end if;
  if has_table_privilege('anon', 'public.fiscal_documents', 'INSERT')
     or has_any_column_privilege('anon', 'public.fiscal_documents', 'INSERT')
     or has_table_privilege('authenticated', 'public.fiscal_documents', 'INSERT')
     or has_any_column_privilege('authenticated', 'public.fiscal_documents', 'INSERT')
     or has_table_privilege('anon', 'public.fiscal_documents', 'UPDATE')
     or has_any_column_privilege('anon', 'public.fiscal_documents', 'UPDATE')
     or has_table_privilege('authenticated', 'public.fiscal_documents', 'UPDATE')
     or has_any_column_privilege('authenticated', 'public.fiscal_documents', 'UPDATE')
     or has_table_privilege('anon', 'public.fiscal_documents', 'DELETE')
     or has_table_privilege('authenticated', 'public.fiscal_documents', 'DELETE') then
    raise exception 'Direct fiscal document writes must remain unavailable to anon/authenticated';
  end if;
  if has_table_privilege('anon', 'public.fiscal_configurations', 'INSERT')
     or has_any_column_privilege('anon', 'public.fiscal_configurations', 'INSERT')
     or has_table_privilege('authenticated', 'public.fiscal_configurations', 'INSERT')
     or has_any_column_privilege('authenticated', 'public.fiscal_configurations', 'INSERT')
     or has_table_privilege('anon', 'public.fiscal_configurations', 'UPDATE')
     or has_any_column_privilege('anon', 'public.fiscal_configurations', 'UPDATE')
     or has_table_privilege('authenticated', 'public.fiscal_configurations', 'UPDATE')
     or has_any_column_privilege('authenticated', 'public.fiscal_configurations', 'UPDATE')
     or has_table_privilege('anon', 'public.fiscal_configurations', 'DELETE')
     or has_table_privilege('authenticated', 'public.fiscal_configurations', 'DELETE') then
    raise exception 'Direct fiscal configuration writes must remain unavailable to anon/authenticated';
  end if;

  select pg_get_functiondef(v_activation_function) into v_activation_definition;
  if position('SECURITY DEFINER' in v_activation_definition) = 0
     or position('role = ''owner''' in v_activation_definition) = 0
     or position('environment <> ''homologacao''' in v_activation_definition) = 0
     or position('profile.tax_confirmed_by is null' in v_activation_definition) = 0
     or position('nfe_enabled = p_enabled' in v_activation_definition) = 0
     or position('nfe_authorization_mode = case when p_enabled then ''homologacao'' else ''blocked'' end' in v_activation_definition) = 0
     or position('fiscal_audit_logs' in v_activation_definition) = 0
     or position('environment = ''producao''' in v_activation_definition) > 0 then
    raise exception 'NF-e activation is missing owner, homologation, or tax-review guards';
  end if;

  select pg_get_functiondef(v_reservation_function) into v_reservation_definition;
  if position('d.status = ''authorized''' in v_reservation_definition) = 0
     or position('d.status = ''transmitting''' in v_reservation_definition) = 0
     or position('role = ''owner''' in v_reservation_definition) = 0
     or position('environment <> ''homologacao''' in v_reservation_definition) = 0
     or position('for update' in lower(v_reservation_definition)) = 0 then
    raise exception 'NF-e duplicate and uncertain-transmission reservation guards are missing';
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.fiscal_documents'::regclass
      and conname = 'fiscal_documents_nfe_authorized_protocol_format_check'
      and pg_get_constraintdef(oid) like '%protocol ~ ''^[0-9]{15}$''%'
  ) then
    raise exception 'Missing exact 15-digit NF-e authorization protocol constraint';
  end if;
  select count(*) into v_invalid_authorizations
  from public.fiscal_documents
  where document_type = 'nfe'
    and status = 'authorized'
    and (protocol is null or protocol !~ '^[0-9]{15}$');
  if v_invalid_authorizations > 0 then
    raise exception 'Found % legacy authorized NF-e documents without a 15-digit protocol', v_invalid_authorizations;
  end if;

  select pg_get_functiondef(v_emission_gate_function) into v_emission_gate_definition;
  if position('new.environment <> ''homologacao''' in v_emission_gate_definition) = 0
     or position('SECURITY DEFINER' in v_emission_gate_definition) = 0
     or position('nfe_enabled = true' in v_emission_gate_definition) = 0
     or position('nfe_authorization_mode = ''homologacao''' in v_emission_gate_definition) = 0
     or not exists (
       select 1
       from pg_trigger
       where tgname = 'fiscal_documents_nfe_emission_gate'
         and tgrelid = 'public.fiscal_documents'::regclass
         and not tgisinternal
         and tgenabled in ('O', 'A')
         and (tgtype & 1) = 1
         and (tgtype & 2) = 2
         and (tgtype & 4) = 4
     ) then
    raise exception 'NF-e homologation emission gate is missing or incomplete';
  end if;

  select pg_get_functiondef(v_nature_function) into v_nature_definition;
  if position('SECURITY DEFINER' in v_nature_definition) = 0
     or position('role = ''owner''' in v_nature_definition) = 0
     or position('char_length(btrim(p_nature_operation)) > 60' in v_nature_definition) = 0
     or position('nfe_authorization_mode = ''blocked''' in v_nature_definition) = 0
     or position('fiscal_audit_logs' in v_nature_definition) = 0 then
    raise exception 'NF-e nature operation update is missing its owner or input guards';
  end if;
end;
$$;

select 'NF-e activation, emission, duplication, and protocol guards are present' as result;
