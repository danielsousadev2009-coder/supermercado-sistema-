# Fase 3 — Estoque, Compras e Financeiro

Data: 21/12/2026

## Escopo

Auditoria estática e preparação de validação dos módulos de estoque, compras,
contas a pagar/receber e relatórios. Não foram aplicadas migrations, não houve
escrita no Supabase real e não foram usados dados reais do comércio.

## Agentes

- Tech Lead: consolidação.
- PDV/Estoque: fluxo de tela e dependências.
- DB/Supabase: migrations, RPCs, RLS e integridade.
- QA: casos preparados e smoke scripts existentes.

## Arquivos analisados

- `apps/web/src/App.tsx`
- `supabase/migrations/202612170001_initial.sql`
- `supabase/migrations/202612170003_product_operations.sql`
- `supabase/migrations/202612180020_purchases_and_payables.sql`
- `supabase/migrations/202612180021_store_credit_receivables.sql`
- `supabase/migrations/202612200002_cash_register_sessions.sql`
- `supabase/verification/test_purchase_and_payables.sql`
- `supabase/verification/test_store_credit_receivables.sql`

## Estoque

O frontend contém telas para posição de estoque, estoque mínimo e ajuste.
As migrations locais preparam:

- tabela `stock_movements`;
- RPC de ajuste;
- entrada/saída;
- baixa por venda;
- políticas/RLS;
- compras atualizando estoque/custo.

Estado:

| Verificação | Estado |
|---|---|
| Tela de posição | IMPLEMENTADO, remoto NÃO VERIFICADO |
| Ajuste de estoque | IMPLEMENTADO no código, remoto NÃO VERIFICADO |
| Histórico | Estrutura localizada, remoto NÃO VERIFICADO |
| Baixa por venda | Migration/RPC localizada, remoto NÃO VERIFICADO |
| Entrada por compra | Migration/RPC localizada, remoto NÃO VERIFICADO |
| Consistência concorrente | Não verificada em PostgreSQL |
| Importação/exportação | Implementada parcialmente no frontend; integração NÃO VERIFICADA |

Riscos:

- a UI não mostrou nesta auditoria uma checagem robusta contra estoque
  insuficiente antes de toda operação;
- integridade depende de RPC/constraints/triggers remotos;
- ajustes, vendas e compras precisam de teste de saldo final;
- não há evidência de validação concorrente de estoque.

## Compras e fornecedores

As migrations 020 e telas do frontend preparam:

- fornecedores;
- compras;
- itens de compra;
- pagamentos;
- contas a pagar;
- atualização de estoque e custo médio ponderado;
- histórico.

Estado: **IMPLEMENTADO no código, NÃO VERIFICADO remotamente**.

Lacunas observadas:

- smoke script comenta migration `202612180012_purchases_and_payables.sql`,
  enquanto o arquivo local é `202612180020_purchases_and_payables.sql`;
  essa referência documental está desatualizada e não comprova aplicação.
- fornecedor/documento e unicidade precisam ser confirmados no catálogo real.
- custo médio, estoque recebido e parcelamento precisam de teste sintético.
- cancelamento/estorno de compra não foi confirmado nesta auditoria.

## Contas a receber e fiado

As migrations 021 e o frontend preparam:

- clientes;
- venda fiado;
- parcelas;
- contas a receber;
- pagamentos de parcelas;
- saldo pendente;
- triggers do caixa.

Estado: **IMPLEMENTADO no código, NÃO VERIFICADO remotamente**.

Riscos:

- soma de parcelas e total da venda depende de valores no frontend/banco;
- recebimento parcial precisa ser confirmado em ambiente isolado;
- status pendente/pago e saldo não foram comprovados remotamente;
- impacto em caixa não foi validado.

## Contas a pagar

A migration 020 e o frontend preparam títulos, pagamentos e caixa.
Estado: **IMPLEMENTADO no código, NÃO VERIFICADO remotamente**.

Casos a testar em ambiente isolado:

- pagamento integral;
- pagamento parcial;
- saldo e status;
- tentativa duplicada;
- reversão/cancelamento;
- trigger de caixa;
- permissões owner/manager/operator.

## Relatórios

Dashboard e telas financeiras apresentam totais consultados no Supabase.
Não há evidência nesta auditoria de conciliação dos números contra dados
sintéticos persistidos.

Estado: **IMPLEMENTADO no código, NÃO VERIFICADO**.

## Testes locais existentes

Arquivos encontrados:

- `supabase/verification/test_purchase_and_payables.sql`
- `supabase/verification/test_store_credit_receivables.sql`
- `supabase/verification/test_cash_register_sessions.sql`

Os scripts são transacionais e indicam rollback, mas não foram executados nesta
máquina por falta de PostgreSQL/Supabase isolado autenticado.

A referência de migration no cabeçalho de compras está desatualizada:

- Cabeçalho: 012.
- Arquivo local: 020.

Não executar ou aplicar migrations com base nesse comentário.

## Ambiente isolado

Não encontrado/operacional nesta auditoria:

- Docker instalado, mas socket negado.
- psql não disponível no PATH.
- Supabase CLI não disponível.
- Projeto staging autenticado não identificado.

Opção segura:

1. Projeto/cópia isolada confirmada.
2. Migrations dependentes aplicadas em cópia controlada.
3. Dados sintéticos.
4. Smoke tests em transação/rollback.
5. Conciliação de estoque, compras e financeiro.
6. Nenhuma escrita no projeto real.

## Casos preparados

Estoque:

1. Entrada por compra.
2. Saída por venda.
3. Ajuste positivo/negativo válido.
4. Ajuste negativo inválido.
5. Estoque insuficiente.
6. Concorrência de vendas/compras.
7. Histórico com referência.

Compras:

1. Compra integral recebida.
2. Parcialmente paga.
3. Parcelas a pagar.
4. Custo médio ponderado.
5. Fornecedor duplicado.
6. Nota/fatura única.
7. Cancelamento/estorno apenas se houver fluxo efetivo.

Fiado/recebíveis:

1. Venda fiado com parcelas.
2. Soma das parcelas igual ao total.
3. Recebimento integral.
4. Recebimento parcial.
5. Saldo/status.
6. Duplicação de recebimento.
7. Impacto em caixa.

Relatórios:

1. Totais comparados ao banco sintético.
2. Contas vencidas.
3. Saldo pendente.
4. Fluxo de caixa.

## Arquivos modificados

- Nenhum código/migration/dado.
- Criado: `docs/FINALIZACAO/FASE-3-ESTOQUE-FINANCEIRO.md`.

## Funcionalidades preservadas

Nenhuma foi alterada.

## Problemas encontrados

- Ambiente remoto/isolaado não disponível.
- Estado remoto das migrations não comprovado.
- Cabeçalho de smoke de compras desatualizado.
- Cancelamento/estorno de compra não confirmado.
- Concorrência de estoque não testada.
- Relatórios não conciliados.

## Correções realizadas

Nenhuma nesta fase.

## Testes executados

- Auditoria estática dos arquivos.
- Auditoria dos smoke scripts existentes.
- Nenhum teste SQL foi executado.

## Testes não executados

- Aplicação/rollback em PostgreSQL isolado.
- Compras/estoque sintéticos.
- Contas a pagar/receber sintéticas.
- Conciliação de relatórios.
- Permissões/RLS.

## Dependências externas

- Projeto/ambiente isolado autorizado.
- PostgreSQL/Supabase CLI ou acesso SQL.
- Dados sintéticos.
- Responsável pelo banco.

## Riscos restantes

- Estoque divergente.
- Compras ou pagamentos duplicados.
- Saldos/parcelas incorretos.
- Relatórios não correspondem ao banco.
- Cancelamento/estorno sem fluxo comprovado.

## Status

**PREPARADO:** arquitetura, arquivos, testes e casos foram identificados.

**BLOQUEADO:** validação integrada de estoque, compras e financeiro sem banco
isolado autenticado.

**NÃO IMPLEMENTADO:** cancelamento/estorno comprovado de compras e conciliação
remota dos relatórios.
