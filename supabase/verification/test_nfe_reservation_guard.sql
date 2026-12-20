-- Transactional smoke test: a sale with an unresolved NFe reservation cannot
-- receive a second number or be submitted again. No SEFAZ request is made.
-- Requires an owner, an eligible completed sale, and homologation enabled.
begin;

do $$
declare
  v_owner_id uuid;
  v_store_id uuid;
  v_sale_id uuid;
  v_document_id uuid;
  v_number_before integer;
  v_number_after integer;
  v_denied boolean := false;
begin
  select m.user_id, m.store_id
  into v_owner_id, v_store_id
  from public.store_members m
  where m.role = 'owner'
    and m.store_id = (
      select current_membership.store_id
      from public.store_members current_membership
      where current_membership.user_id = m.user_id
      order by current_membership.created_at
      limit 1
    )
  order by m.created_at
  limit 1;
  if v_owner_id is null then
    raise exception 'Test requires an existing owner';
  end if;
  perform set_config('request.jwt.claim.sub', v_owner_id::text, true);
  perform set_config(
    'request.jwt.claims',
    jsonb_build_object('sub', v_owner_id, 'role', 'authenticated')::text,
    true
  );

  if not exists (
    select 1 from public.fiscal_configurations c
    where c.store_id = v_store_id
      and c.environment = 'homologacao'
      and c.nfe_enabled = true
      and c.nfe_authorization_mode = 'homologacao'
      and c.nfe_crt is not null
      and c.nfe_series > 0
      and c.nfe_next_number > 0
  ) then
    raise exception 'Test requires a configured homologation NFe issuer';
  end if;
  select c.nfe_next_number into v_number_before
  from public.fiscal_configurations c
  where c.store_id = v_store_id;

  select s.id into v_sale_id
  from public.sales s
  where s.store_id = v_store_id
    and s.status = 'completed'
    and not exists (
      select 1 from public.fiscal_documents d
      where d.store_id = v_store_id
        and d.sale_id = s.id
        and d.document_type = 'nfe'
        and d.environment = 'homologacao'
    )
  order by s.created_at desc
  limit 1;
  if v_sale_id is null then
    raise exception 'Test requires a completed sale without an existing homologation NFe';
  end if;

  select r.document_id into v_document_id
  from public.reserve_nfe_homologation_document(v_sale_id) r;
  if v_document_id is null then
    raise exception 'The initial homologation reservation did not return a document id';
  end if;

  begin
    perform public.reserve_nfe_homologation_document(v_sale_id);
    raise exception 'A second reservation for an unresolved sale was unexpectedly accepted';
  exception when others then
    if position('transmissao pendente' in lower(sqlerrm)) = 0 then raise; end if;
    v_denied := true;
  end;
  if not v_denied then
    raise exception 'The unresolved transmission was not blocked';
  end if;

  select c.nfe_next_number into v_number_after
  from public.fiscal_configurations c
  where c.store_id = v_store_id;
  if v_number_after <> v_number_before + 1 then
    raise exception 'A duplicate attempt consumed an additional NFe number';
  end if;

  raise notice 'NFe reservation guard passed: unresolved sale blocked without another number or SEFAZ transmission.';
end;
$$;

rollback;
