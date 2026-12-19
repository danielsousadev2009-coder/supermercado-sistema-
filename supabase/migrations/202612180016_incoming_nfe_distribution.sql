create table if not exists public.fiscal_dfe_sync_state (
  store_id uuid not null references public.stores(id) on delete cascade,
  environment text not null check (environment in ('homologacao', 'producao')),
  last_nsu text not null default '000000000000000'
    check (last_nsu ~ '^[0-9]{15}$'),
  max_nsu text not null default '000000000000000'
    check (max_nsu ~ '^[0-9]{15}$'),
  has_more boolean not null default false,
  last_synced_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (store_id, environment)
);

create table if not exists public.incoming_fiscal_documents (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  environment text not null check (environment in ('homologacao', 'producao')),
  nsu text not null check (nsu ~ '^[0-9]{15}$'),
  document_schema text not null check (document_schema in ('resNFe', 'procNFe', 'resEvento', 'procEventoNFe')),
  access_key text,
  model text,
  issuer_cnpj text,
  issuer_name text,
  total numeric(14,2),
  issued_at text,
  situation text,
  event_type text,
  event_description text,
  event_at text,
  compressed_xml text not null,
  created_at timestamptz not null default now(),
  unique (store_id, environment, nsu)
);

create index if not exists incoming_fiscal_documents_store_created_idx
  on public.incoming_fiscal_documents(store_id, created_at desc);
create index if not exists incoming_fiscal_documents_store_access_key_idx
  on public.incoming_fiscal_documents(store_id, access_key);

alter table public.fiscal_dfe_sync_state enable row level security;
alter table public.incoming_fiscal_documents enable row level security;

drop policy if exists "store members view dfe sync state" on public.fiscal_dfe_sync_state;
create policy "store members view dfe sync state"
  on public.fiscal_dfe_sync_state for select
  using (store_id = public.current_store_id());

drop policy if exists "store members view incoming fiscal documents" on public.incoming_fiscal_documents;
create policy "store members view incoming fiscal documents"
  on public.incoming_fiscal_documents for select
  using (store_id = public.current_store_id());

revoke all on public.fiscal_dfe_sync_state, public.incoming_fiscal_documents from anon, authenticated;
grant select on public.fiscal_dfe_sync_state, public.incoming_fiscal_documents to authenticated;

create or replace function public.store_incoming_nfe_distribution(
  p_environment text,
  p_ult_nsu text,
  p_max_nsu text,
  p_tem_mais boolean,
  p_items jsonb
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store_id uuid;
  v_inserted integer := 0;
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
    raise exception 'Apenas o proprietario pode sincronizar documentos fiscais';
  end if;
  if p_environment is distinct from 'homologacao' then
    raise exception 'A sincronizacao DF-e esta restrita a homologacao nesta versao';
  end if;
  if p_ult_nsu is null or p_ult_nsu !~ '^[0-9]{15}$'
     or p_max_nsu is null or p_max_nsu !~ '^[0-9]{15}$' then
    raise exception 'NSU retornado pela SEFAZ invalido';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'Pagina DF-e invalida; e necessario informar uma lista de documentos';
  end if;
  if jsonb_array_length(p_items) > 50 then
    raise exception 'Pagina DF-e invalida; sao aceitos no maximo 50 documentos';
  end if;
  if p_tem_mais is null then
    raise exception 'Indicador de continuidade DF-e invalido';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(p_items) as entries(item)
    where coalesce(item->>'nsu', '') !~ '^[0-9]{1,15}$'
       or coalesce(item->>'schema', '') not in ('resNFe', 'procNFe', 'resEvento', 'procEventoNFe')
       or coalesce(item->>'xmlComprimido', '') !~ '^[A-Za-z0-9+/]+={0,2}$'
       or coalesce(item->>'model', '55') not in ('55', '65')
  ) then
    raise exception 'A pagina contem documento DF-e invalido';
  end if;

  insert into public.incoming_fiscal_documents (
    store_id, environment, nsu, document_schema, access_key, model,
    issuer_cnpj, issuer_name, total, issued_at, situation,
    event_type, event_description, event_at, compressed_xml
  )
  select
    v_store_id,
    p_environment,
    lpad(item->>'nsu', 15, '0'),
    item->>'schema',
    nullif(item->>'chaveNfe', ''),
    nullif(item->>'mod', ''),
    nullif(item->>'emitenteCnpj', ''),
    nullif(item->>'emitenteNome', ''),
    case
      when coalesce(item->>'valorTotal', '') ~ '^[0-9]+([.][0-9]+)?$'
        then (item->>'valorTotal')::numeric(14,2)
      else null
    end,
    nullif(item->>'dataEmissao', ''),
    nullif(item->>'situacao', ''),
    nullif(item->>'tipoEvento', ''),
    nullif(item->>'descricaoEvento', ''),
    nullif(item->>'dataEvento', ''),
    item->>'xmlComprimido'
  from jsonb_array_elements(p_items) as entries(item)
  on conflict (store_id, environment, nsu) do nothing;
  get diagnostics v_inserted = row_count;

  insert into public.fiscal_dfe_sync_state (
    store_id, environment, last_nsu, max_nsu, has_more, last_synced_at
  )
  values (v_store_id, p_environment, p_ult_nsu, p_max_nsu, p_tem_mais, now())
  on conflict (store_id, environment) do update
  set last_nsu = greatest(fiscal_dfe_sync_state.last_nsu, excluded.last_nsu),
      max_nsu = greatest(fiscal_dfe_sync_state.max_nsu, excluded.max_nsu),
      has_more = excluded.has_more,
      last_synced_at = now(),
      updated_at = now();

  return v_inserted;
end;
$$;

revoke all on function public.store_incoming_nfe_distribution(text, text, text, boolean, jsonb) from public;
grant execute on function public.store_incoming_nfe_distribution(text, text, text, boolean, jsonb) to authenticated;
