do $$
declare
  v_function_definition text;
begin
  if not exists (
    select 1
    from pg_indexes
    where schemaname = 'public'
      and indexname = 'fiscal_documents_nfe_access_key_unique'
  ) then
    raise exception 'Missing unique NF-e access-key index';
  end if;

  if not exists (
    select 1
    from pg_indexes
    where schemaname = 'public'
      and indexname = 'fiscal_documents_nfe_authorized_sale_unique'
  ) then
    raise exception 'Missing unique authorized-sale index';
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

  select pg_get_functiondef(
    'public.record_nfe_homologation_result(uuid,text,text,text,text,text,text,text,text,timestamptz,text,text)'::regprocedure
  ) into v_function_definition;

  if position('service_role' in v_function_definition) = 0 or
     position('v_document.status <> ''transmitting''' in v_function_definition) = 0 then
    raise exception 'NF-e authorization RPC is missing role or state guards';
  end if;

  select pg_get_functiondef(
    'public.guard_nfe_homologation_emission()'::regprocedure
  ) into v_function_definition;

  if position('nfe_enabled = true' in v_function_definition) = 0 or
     position('nfe_authorization_mode = ''homologacao''' in v_function_definition) = 0 or
     position('new.environment <> ''homologacao''' in v_function_definition) = 0 then
    raise exception 'NF-e emission gate is missing environment or explicit-enable guards';
  end if;

  if not exists (
    select 1
    from pg_trigger
    where tgname = 'fiscal_documents_nfe_emission_gate'
      and not tgisinternal
  ) then
    raise exception 'Missing NF-e homologation emission gate trigger';
  end if;

  if exists (
    select 1
    from pg_policies
    where schemaname = 'storage'
      and tablename = 'objects'
      and policyname in (
        'store managers update fiscal documents',
        'store managers delete fiscal documents'
      )
  ) then
    raise exception 'Fiscal-document storage still has mutable manager policies';
  end if;

  perform set_config('request.jwt.claims', '{"role":"authenticated"}', true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  begin
    perform public.record_nfe_homologation_result(
      null,
      'authorized'
    );
    raise exception 'Authenticated RPC unexpectedly accepted an authorization';
  exception
    when others then
      if position('verificador servidor' in sqlerrm) = 0 and
         position('Apenas o proprietario' in sqlerrm) = 0 then
        raise;
      end if;
  end;
end;
$$;

select 'NF-e authorization security checks passed' as result;
