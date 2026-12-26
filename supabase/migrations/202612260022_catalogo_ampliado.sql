-- Catalogo ampliado (25/12/2026): +34 produtos comuns de mercadinho.
-- EAN de fonte publica (Open Food Facts/varejo), digito verificador
-- conferido. Fiscal e SUGESTAO nao confirmada, sem preco: quem valida
-- e o contador na confirmacao do perfil.
insert into public.product_catalog
  (ean, name, brand, category, unit, ncm, cest, cest_applicable, cfop, origin, icms_code, pis_cst, cofins_cst, source)
values
  ('7894900530001', 'Água Mineral Crystal sem Gás 500ml', 'Crystal', 'Bebidas', 'UN', '22011000', null, null, '5102', '0', '102', '07', '07', 'openfoodfacts/varejo'),
  ('7894900611014', 'Suco de Uva Del Valle Caixa 1L', 'Del Valle', 'Bebidas', 'UN', '20096100', null, null, '5102', '0', '102', '07', '07', 'openfoodfacts/varejo'),
  ('7891149010509', 'Cerveja Brahma Chopp Lata 350ml', 'Brahma', 'Bebidas', 'UN', '22030000', '0300100', true, '5405', '0', '500', '04', '04', 'openfoodfacts/varejo'),
  ('7894321711263', 'Achocolatado em Pó Toddy Original 400g', 'Toddy', 'Mercearia', 'UN', '18069000', null, null, '5102', '0', '102', '07', '07', 'openfoodfacts/varejo'),
  ('7891000055922', 'Leite Condensado Integral Moça 395g', 'Moça', 'Laticínios', 'UN', '04029900', null, null, '5102', '0', '102', '07', '07', 'openfoodfacts/varejo'),
  ('7891000127407', 'Creme de Leite Nestlé 200g', 'Nestlé', 'Laticínios', 'UN', '04015029', null, null, '5102', '0', '102', '07', '07', 'openfoodfacts/varejo'),
  ('7891000393284', 'Leite em Pó Integral Instantâneo Ninho 380g', 'Ninho', 'Laticínios', 'UN', '04022110', null, null, '5102', '0', '102', '07', '07', 'openfoodfacts/varejo'),
  ('7894000050034', 'Maionese Hellmann''s 500g', 'Hellmann''s', 'Condimentos', 'UN', '21039011', null, null, '5102', '0', '102', '07', '07', 'openfoodfacts/varejo'),
  ('7896102503708', 'Ketchup Heinz 397g', 'Heinz', 'Condimentos', 'UN', '21032010', null, null, '5102', '0', '102', '07', '07', 'openfoodfacts/varejo'),
  ('7896102503715', 'Mostarda Heinz Tradicional 255g', 'Heinz', 'Condimentos', 'UN', '21033021', null, null, '5102', '0', '102', '07', '07', 'openfoodfacts/varejo'),
  ('7896048255013', 'Vinagre de Álcool Aromatizado Limão Castelo 750ml', 'Castelo', 'Condimentos', 'UN', '22090000', null, null, '5102', '0', '102', '07', '07', 'openfoodfacts/varejo'),
  ('5601252231164', 'Azeite de Oliva Extravirgem Clássico Gallo 500ml', 'Gallo', 'Mercearia', 'UN', '15092000', null, null, '5102', '1', '102', '07', '07', 'openfoodfacts/varejo'),
  ('7891167011748', 'Atum Ralado em Óleo Gomes da Costa 170g', 'Gomes da Costa', 'Enlatados', 'UN', '16041400', null, null, '5102', '0', '102', '07', '07', 'openfoodfacts/varejo'),
  ('7896102517125', 'Milho Verde em Conserva Quero 280g', 'Quero', 'Enlatados', 'UN', '20058000', null, null, '5102', '0', '102', '07', '07', 'openfoodfacts/varejo'),
  ('7896102500448', 'Ervilha e Milho Verde em Conserva Quero Lata 170g', 'Quero', 'Enlatados', 'UN', '20059900', null, null, '5102', '0', '102', '07', '07', 'openfoodfacts/varejo'),
  ('7891079000229', 'Macarrão Instantâneo Nissin Lámen Galinha Caipira 85g', 'Nissin', 'Mercearia', 'UN', '19023000', null, null, '5102', '0', '102', '07', '07', 'openfoodfacts/varejo'),
  ('7891095002672', 'Milho para Pipoca Yoki 500g', 'Yoki', 'Mercearia', 'UN', '10059010', null, null, '5102', '0', '102', '07', '07', 'openfoodfacts/varejo'),
  ('7896035990088', 'Massa para Tapioca Amafil 500g', 'Amafil', 'Mercearia', 'UN', '19030000', null, null, '5102', '0', '102', '07', '07', 'openfoodfacts/varejo'),
  ('7896481130137', 'Farinha de Milho Flocada Coringa 500g', 'Coringa', 'Mercearia', 'UN', '11042300', null, null, '5102', '0', '102', '07', '07', 'openfoodfacts/varejo'),
  ('7896894900273', 'Açúcar Cristal Premium Caravelas 1kg', 'Caravelas', 'Mercearia', 'UN', '17011400', null, null, '5102', '0', '102', '07', '07', 'openfoodfacts/varejo'),
  ('7891000029329', 'Café Solúvel Granulado Nescafé Tradição Forte 100g', 'Nescafé', 'Mercearia', 'UN', '21011110', null, null, '5102', '0', '102', '07', '07', 'openfoodfacts/varejo'),
  ('7891098000187', 'Chá de Boldo Leão Caixa 10g 10 Unidades', 'Leão', 'Mercearia', 'UN', '12119090', null, null, '5102', '0', '102', '07', '07', 'openfoodfacts/varejo'),
  ('7891150064317', 'Sabão em Pó Omo Lavagem Perfeita 800g', 'Omo', 'Limpeza', 'UN', '34025000', null, null, '5102', '0', '102', '07', '07', 'openfoodfacts/varejo'),
  ('7896098900208', 'Detergente Lava Louças Ypê Neutro 500ml', 'Ypê', 'Limpeza', 'UN', '34025000', null, null, '5102', '0', '102', '07', '07', 'openfoodfacts/varejo'),
  ('7896083800018', 'Água Sanitária Qboa 1L', 'Qboa', 'Limpeza', 'UN', '28289011', null, null, '5102', '0', '102', '07', '07', 'openfoodfacts/varejo'),
  ('7891024194102', 'Desinfetante Pinho Sol Original 500ml', 'Pinho Sol', 'Limpeza', 'UN', '38089419', null, null, '5102', '0', '102', '07', '07', 'openfoodfacts/varejo'),
  ('7891172421174', 'Papel Higiênico Neve Folha Dupla 30m 4 Rolos', 'Neve', 'Higiene', 'UN', '48181000', null, null, '5102', '0', '102', '07', '07', 'openfoodfacts/varejo'),
  ('7891150059887', 'Sabonete Lux Botanicals Lavanda 85g', 'Lux', 'Higiene', 'UN', '34011190', null, null, '5102', '0', '102', '07', '07', 'openfoodfacts/varejo'),
  ('7891150037519', 'Shampoo Seda Liso Perfeito 325ml', 'Seda', 'Higiene', 'UN', '33051000', null, null, '5102', '0', '102', '07', '07', 'openfoodfacts/varejo'),
  ('7891024134627', 'Creme Dental Colgate Máxima Proteção Anticáries 90g', 'Colgate', 'Higiene', 'UN', '33061000', null, null, '5102', '0', '102', '07', '07', 'openfoodfacts/varejo'),
  ('7500435106627', 'Fralda Pampers Confort Sec M 44 Unidades', 'Pampers', 'Infantil', 'UN', '96190000', null, null, '5102', '0', '102', '07', '07', 'openfoodfacts/varejo'),
  ('7500435126199', 'Absorvente Always Básico Suave com Abas 32 Unidades', 'Always', 'Higiene', 'UN', '96190000', null, null, '5102', '0', '102', '07', '07', 'openfoodfacts/varejo'),
  ('7896007912124', 'Fósforo Fiat Lux Pinheiro Maço 10 Caixas', 'Fiat Lux', 'Bazar', 'UN', '36050000', null, null, '5102', '0', '102', '07', '07', 'openfoodfacts/varejo'),
  ('041333001029', 'Pilha Alcalina Duracell AA 4 Unidades', 'Duracell', 'Bazar', 'UN', '85061010', null, null, '5102', '0', '102', '07', '07', 'openfoodfacts/varejo')
on conflict (ean) do update
set name = excluded.name, brand = excluded.brand, category = excluded.category,
    unit = excluded.unit, ncm = excluded.ncm, cest = excluded.cest,
    cest_applicable = excluded.cest_applicable, cfop = excluded.cfop,
    origin = excluded.origin, icms_code = excluded.icms_code,
    pis_cst = excluded.pis_cst, cofins_cst = excluded.cofins_cst,
    source = excluded.source, updated_at = now();
