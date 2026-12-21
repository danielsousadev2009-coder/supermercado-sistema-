# Fase 2 — PDV, Vendas e Caixa

Data: 21/12/2026

## Regra de início

Nesta fase não foi possível avançar para validação ponta a ponta contra o
Supabase remoto, porque a Fase 1.1 permanece BLOQUEADA: falta catálogo,
sessão autenticada/histórico remoto e evidência conclusiva das RPCs/tabelas.

Esta fase contém apenas auditoria estática, preparação de testes e identificação
de riscos. Nenhum código funcional, migration ou dado foi alterado.

## Agentes

- Tech Lead: consolidação.
- PDV: fluxo localizado no frontend.
- DB/Supabase: dependências de migrations/RPC identificadas.
- QA: casos preparados; execução remota não iniciada.

## Arquivos analisados

- `apps/web/src/App.tsx`
- `supabase/migrations/202612200002_cash_register_sessions.sql`
- `supabase/migrations/202612200003_sales_idempotency.sql`
- `supabase/migrations/202612200004_nfe_reservation_guard.sql`
- `supabase/verification/test_cash_register_sessions.sql`
- `supabase/verification/test_nfe_reservation_guard.sql`

## Fluxo localizado no código

O frontend contém:

- Busca por texto e código de barras.
- Seleção automática ao encontrar código igual.
- Carrinho, quantidade, desconto e remoção de itens.
- Pagamentos: dinheiro, débito, crédito, Pix e fiado.
- Finalização por RPC `finalize_sale` ou `finalize_credit_sale`.
- Consulta da operação pendente por `get_sale_request_result`.
- Chave idempotente guardada no `localStorage`.
- Comprovante identificado como `COMPROVANTE NÃO FISCAL`.
- Abertura da tela de controle de caixa e bloqueio da finalização sem caixa aberto.

O banco local preparado contém migrations/tarefas para:

- Sessões de caixa e movimentos.
- Vinculação da venda à sessão ativa.
- Resumo e fechamento server-side.
- Reservas de idempotência.
- RPC de recuperação.
- Finalização normal e fiado.

Nenhuma dessas dependências remotas foi comprovada nesta auditoria.

## Avaliação por item da missão

| Item | Estado |
|---|---|
| Abrir caixa | IMPLEMENTADO no código, remoto NÃO VERIFICADO |
| Fechar caixa | IMPLEMENTADO no código, remoto NÃO VERIFICADO |
| Sangria/suprimento | IMPLEMENTADO no código, remoto NÃO VERIFICADO |
| Busca/código de barras | IMPLEMENTADO no código, hardware NÃO VERIFICADO |
| Carrinho/quantidades/desconto | IMPLEMENTADO no código, E2E NÃO VERIFICADO |
| Dinheiro/Pix/cartão | Opções implementadas; cálculo e persistência NÃO VERIFICADOS |
| Pagamento combinado | Não confirmado nesta auditoria |
| Finalização venda | IMPLEMENTADO no código, remoto NÃO VERIFICADO |
| Atualização de estoque | RPC/fluxo local identificado, integridade NÃO VERIFICADA |
| Comprovante não fiscal | IMPLEMENTADO no código, impressão física NÃO VERIFICADA |
| Idempotência/recuperação | IMPLEMENTADO parcialmente no código/migration, remoto NÃO VERIFICADO |
| Cancelamento da venda | Não confirmado como operação persistida completa |
| Troca/devolução | Não encontrado fluxo completo confirmado |
| Estorno financeiro | Não confirmado como fluxo completo |
| Reposição de estoque por cancelamento/devolução | Não confirmado |
| Auditoria de cancelamento/devolução | Não confirmado |

## Funcionamento do idempotência observado

O frontend:

- gera UUID aleatório;
- persiste a chave no `localStorage`;
- impede envio com fingerprint diferente;
- consulta `get_sale_request_result`;
- mantém mensagem de resultado incerto;
- tenta não iniciar nova operação enquanto o resultado estiver pendente.

Riscos que precisam teste real em ambiente isolado:

1. recuperação correta após reinício;
2. limpeza da chave local sem perder venda confirmada;
3. conflito de fingerprint;
4. resposta incerta do servidor;
5. clique duplo;
6. venda e baixas não duplicadas;
7. desconexão durante RPC;
8. tentativa de repetir a mesma venda após timeout;
9. consistência entre sessão de caixa e venda;
10. permissões de owner/manager/operator.

## Pagamentos

O frontend aceita dinheiro, débito, crédito, Pix e fiado. Validação de troco,
arredondamento e persistência exige execução no banco isolado.

Não há evidência desta auditoria de integração bancária real para cartão/Pix.
Não declarar que integração bancária está ativa com base apenas em opções da UI.

## Caixa

A migration 002 cria sessões únicas abertas por loja e movimentos de sangria/
suprimento. O frontend consulta tabelas diretamente e chama RPCs. A RLS,
grants e aplicação remota não foram comprovadas.

Testes SQL preparados no repositório:

- `supabase/verification/test_cash_register_sessions.sql`
- Testes de caixa/idempotência combinados no mesmo arquivo.

Esses scripts precisam de ambiente não produtivo e privilégios PostgreSQL
autorizados; não foram executados nesta máquina.

## Cancelamentos e devoluções

Foi localizada apenas a enumeração de status `cancelled` em schema fiscal/
de vendas em alguns migrations. Não foi localizada nesta auditoria uma operação
completa comprovada de cancelamento de venda com:

- estorno financeiro;
- reposição de estoque;
- auditoria;
- troca/devolução;
- prevenção de dupla execução.

Estado: **PARCIALMENTE IMPLEMENTADO / NÃO COMPROVADO**, não pronto.

## Casos preparados para ambiente isolado

Executar apenas em cópia/staging com dados sintéticos:

1. Login owner/manager/operator.
2. Abrir caixa com valor inicial.
3. Bloquear venda sem caixa aberto.
4. Sangria e suprimento.
5. Buscar por nome, código e código de barras.
6. Alterar quantidade.
7. Aplicar desconto.
8. Finalizar dinheiro com troco.
9. Finalizar Pix/débito/crédito sem integração bancária real.
10. Finalizar fiado com parcelas.
11. Clique duplo.
12. Timeout e resposta incerta.
13. Reinício com chave pendente.
14. Reconsultar resultado.
15. Tentar chave com payload alterado.
16. Confirmar estoque único após venda.
17. Confirmar pagamentos únicos.
18. Fechar caixa e conferir resumo/diferença.
19. Cancelamento/devolução apenas se houver implementação efetiva.

## Testes não executados

- Supabase autenticado real.
- Venda sintética remota.
- Clique duplo remota.
- Recuperação após reinício.
- Estoque/pagamentos persistidos.
- Caixa remoto.
- Impressora física.
- Leitor físico.
- Integração bancária.

Motivo: falta catálogo/sessão remota autorizada e banco isolado confirmado.

## Dependências externas

- Projeto Supabase confirmado.
- Sessão autenticada autorizada.
- Ambiente isolado com dados sintéticos.
- Postgres/CLI autorizado para smoke SQL.
- Responsável pelo banco.
- Equipamento Windows somente para hardware.

## Arquivos modificados

- Nenhum código, migration ou dado.
- Criado: `docs/FINALIZACAO/FASE-2-PDV-CAIXA.md`.

## Funcionalidades preservadas

Nenhuma foi alterada.

## Problemas encontrados

- Fluxo PDV depende de migrations/RPCs cujo estado remoto não foi comprovado.
- Tabelas caixa/idempotência podem não estar aplicadas ou expostas corretamente.
- Cancelamento/devolução não encontrado como fluxo completo nesta auditoria.
- Não há evidência E2E do PDV.

## Correções realizadas

Nenhuma nesta fase.

## Testes executados

- Auditoria estática do frontend.
- Auditoria estática das migrations 002/003.
- Auditoria do smoke SQL existente.
- Nenhum teste remoto foi executado.

## Riscos restantes

- Venda duplicada.
- Estoqueda inconsistente.
- Caixa sem sessão efetiva.
- Operações pendentes sem recuperação segura.
- Cancelamento sem estorno/reposição/auditoria.

## Status

**BLOQUEADO:** validação ponta a ponta PDV/caixa no banco remoto.

**PREPARADO:** arquivos, dependências, riscos e casos de teste isolados foram
identificados. Não iniciar escrita no projeto real.
