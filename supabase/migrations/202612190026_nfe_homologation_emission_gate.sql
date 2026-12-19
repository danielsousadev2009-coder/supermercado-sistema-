create or replace function public.guard_nfe_homologation_emission()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.document_type = 'nfe' then
    if new.environment <> 'homologacao' then
      raise exception 'A emissao de NF-e em producao esta bloqueada';
    end if;

    if not exists (
      select 1
      from public.fiscal_configurations
      where store_id = new.store_id
        and environment = 'homologacao'
        and nfe_enabled = true
        and nfe_authorization_mode = 'homologacao'
    ) then
      raise exception 'Habilite explicitamente a emissao de NF-e em homologacao';
    end if;
  end if;

  return new;
end;
$$;

revoke all on function public.guard_nfe_homologation_emission() from public;

drop trigger if exists fiscal_documents_nfe_emission_gate
  on public.fiscal_documents;

create trigger fiscal_documents_nfe_emission_gate
before insert on public.fiscal_documents
for each row
execute function public.guard_nfe_homologation_emission();
