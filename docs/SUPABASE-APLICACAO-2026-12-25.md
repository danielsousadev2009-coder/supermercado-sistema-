# Aplicação no Supabase real — 25/12/2026

Projeto: **banco de dados zenira** (`uyribxquhjoaimkyqfqd`), ref conferido contra a URL configurada no sistema. Autorização de Daniel em 25/12/2026, token limitado ao projeto.

## Snapshot antes (somente metadados e contagens)

- Histórico: 32 migrations aplicadas, de `202612170001_initial` até `202612200008_role_discount_limits`, mais `202612210001_nfce_production_readiness` — esta última aplicada no banco em data anterior e **sem arquivo correspondente no repo**; as migrations pendentes usam `add column if not exists` nos pontos em comum, compatível.
- Contagens: stores 1, products 1, sales 2, sale_items 2, purchases 0, fiscal_documents 0, fiscal_configurations 1, customers 0, suppliers 0.
- Edge functions existentes: `nfce-authorized-result` (versão 1, verify_jwt ligado). Atenção: o sistema chama `nfe-authorized-result`; a função com nome `nfce-...` não é a que o código invoca.

## Aplicação

Migrations aplicadas na ordem, cada uma em transação própria com registro no histórico (`supabase_migrations.schema_migrations`):

<!-- resultados preenchidos após a aplicação -->
- `202612240009_nfce_emission`: **aplicada** (HTTP 201), registrada no histórico.
- `202612250010_fase1_integridade_fiscal`: **falhou e foi revertida por completo** (transação). Erro: `42501 Direct deletion from storage tables is not allowed` no `delete from storage.buckets where id = 'fiscal-certificates'` (limpeza do legado A18). O Supabase bloqueia apagar bucket por SQL direto; a correção é trocar o delete por apenas tornar o bucket privado (e apagar depois pela Storage API/painel) ou liberar com `set local storage.allow_delete_query`. Bucket existe e segue no banco; contagens inalteradas (products 1, sales 2, fiscal_documents 0).
- `202612260011`, `202612260012`, `202612260013`: **não aplicadas** (parada no primeiro erro, conforme procedimento).
- Edge function: **não reimplantada** nesta rodada, aguardando a correção da migration 202612250010. Observação: implantar como `nfe-authorized-result` (nome que o sistema chama), verify_jwt ligado; a existente `nfce-authorized-result` v1 permanece intocada.

## Continuação — correção autorizada por Daniel em 25/12/2026

- Correção no repo (commit `2cef531`): a migration `202612250010` não apaga mais o bucket legado por SQL; apenas o torna privado (`public = false`), com as policies de acesso removidas. A deleção final do bucket `fiscal-certificates` é manual, pelo painel ou Storage API. `npm test`: 172/172 passando.
- Migrations reaplicadas na ordem, cada uma em transação com registro no histórico, todas com HTTP 201:
  - `202612250010_fase1_integridade_fiscal`: **aplicada**.
  - `202612260011_fase2_entrada_dfe`: **aplicada**.
  - `202612260012_planilha_produtos_csv`: **aplicada**.
  - `202612260013_imagens_produtos`: **aplicada**.
- Edge function implantada como **`nfe-authorized-result`** (versão 1, ACTIVE, verify_jwt ligado), código atual de `supabase/functions/nfe-authorized-result`. A antiga `nfce-authorized-result` v1 permanece intocada.
- Verificação pós-aplicação (somente leitura):
  - Histórico: 37 migrations; as cinco novas (`202612240009` a `202612260013`) registradas.
  - Tabelas novas presentes: `incoming_nfe_notes`, `incoming_nfe_items`, `supplier_product_links`; funções de entrada/planilha/reserva presentes; `products.image_url` existe.
  - Bucket `product-images` criado (público, para o PDV); bucket legado `fiscal-certificates` privado.
  - Contagens inalteradas: stores 1, products 1, sales 2, fiscal_documents 0.
- Pendência manual: apagar o bucket legado `fiscal-certificates` (e eventuais objetos) pelo painel do Supabase ou Storage API. Nenhuma emissão fiscal foi feita.
