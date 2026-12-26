-- Exclusao de produto (1.0.16): produto com historico (compra, venda,
-- estoque, nota de entrada) e inativado, nunca apagado, para o historico
-- continuar integro. Sem nenhum vinculo, exclui de verdade. A decisao e
-- atomica no banco; a tela nunca recebe erro cru de FK.

create or replace function public.remove_product(p_product_id uuid)
returns table (action text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store_id uuid;
  v_status text;
  v_has_history boolean;
begin
  v_store_id := public.current_store_id();
  if v_store_id is null or not exists (
    select 1 from public.store_members m
    where m.store_id = v_store_id
      and m.user_id = auth.uid()
      and m.role in ('owner', 'manager')
  ) then
    raise exception 'Apenas proprietarios e gerentes podem excluir ou inativar produtos';
  end if;

  select p.status into v_status
  from public.products p
  where p.id = p_product_id and p.store_id = v_store_id
  for update;
  if not found then
    raise exception 'Produto nao encontrado';
  end if;

  v_has_history :=
    exists (select 1 from public.sale_items where product_id = p_product_id)
    or exists (select 1 from public.purchase_items where product_id = p_product_id)
    or exists (select 1 from public.stock_movements where product_id = p_product_id)
    or exists (select 1 from public.incoming_nfe_items where product_id = p_product_id);

  if not v_has_history then
    -- Perfil fiscal e vinculo com fornecedor sao cadastro, nao historico:
    -- caem junto pelo cascade das FKs.
    delete from public.products
    where id = p_product_id and store_id = v_store_id;
    return query select 'deleted'::text;
    return;
  end if;

  if v_status = 'inactive' then
    return query select 'already_inactive'::text;
    return;
  end if;

  update public.products
  set status = 'inactive', updated_at = now()
  where id = p_product_id and store_id = v_store_id;
  return query select 'inactivated'::text;
end;
$$;

revoke all on function public.remove_product(uuid) from public, anon;
grant execute on function public.remove_product(uuid) to authenticated;
