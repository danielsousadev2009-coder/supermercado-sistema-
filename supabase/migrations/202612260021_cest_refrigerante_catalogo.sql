-- CEST do refrigerante no catalogo (25/12/2026).
--
-- O seed da 202612260018 marcou refrigerante (NCM 22021000) com
-- cest_applicable = true mas sem o codigo, e a tela de cadastro cobrava
-- o CEST de quem bipava Coca-Cola/Guaraná Jesus pela lupinha.
-- CEST 0302100 e o de refrigerantes (segmento 03, bebidas). Continua
-- sendo sugestao do catalogo: o perfil entra nao confirmado e quem
-- valida e o contador.

update public.product_catalog
set cest = '0302100',
    cest_applicable = true,
    updated_at = now()
where ncm = '22021000'
  and coalesce(cest, '') !~ '^[0-9]{7}$';

update public.store_product_catalog
set cest = '0302100',
    cest_applicable = true,
    updated_at = now()
where ncm = '22021000'
  and coalesce(cest, '') !~ '^[0-9]{7}$';

-- Produto ja cadastrado pela lupinha, ainda sem confirmacao do contador,
-- ganha o mesmo CEST para a tela nao cobrar o que o catalogo devia trazer.
-- Perfil confirmado nao e tocado.
update public.product_nfe_sales_profiles
set cest = '0302100',
    cest_applicable = true,
    updated_at = now()
where ncm = '22021000'
  and cest_applicable is true
  and coalesce(cest, '') !~ '^[0-9]{7}$'
  and tax_confirmed_by is null;

update public.product_fiscal
set cest = '0302100',
    updated_at = now()
where ncm = '22021000'
  and coalesce(cest, '') !~ '^[0-9]{7}$';
