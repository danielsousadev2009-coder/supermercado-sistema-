# Plano de Destravamento e Execução Técnica

Data: 21/12/2026

## Revisão dos relatórios

Existem os relatórios das fases 0, 1, 1.1, 2, 2.1, 3, 4, 5, 6 e 7. Esta
etapa consolidou o que pode avançar sem acesso externo e o que permanece
bloqueado.

## Frente A — Supabase

Preparado:

- Pacote `diagnostics/supabase-final/`.
- Auditoria de catálogo/tabelas/RLS/policies/grants/triggers/índices.
- Auditoria de migrations fiscais.
- Auditoria de RPC A1.
- Auditoria agregada do Vault.
- Matriz das 30 migrations locais.
- Modelo de relatório e runner read-only.

Não executado:

- Catálogo PostgreSQL remoto.
- Histórico remoto.
- SQL Editor com conta autorizada.
- Vault agregado remoto.
- Sessão autenticada owner/manager.

Nenhuma migration foi aplicada e nenhum dado foi escrito.

Próximo responsável externo: responsável pelo projeto Supabase/empresa,
executando scripts read-only ou fornecendo resultados autorizados. Não solicitar
service_role, senha ou tokens pelo chat.

## Frente B — Avanço técnico local

Alteração real realizada:

- Criado `apps/web/src/pdv-calculations.ts`.
- `apps/web/src/App.tsx` passou a usar funções testáveis para:
  - subtotal;
  - total;
  - troco;
  - parcelas.
- Removida a duplicação local de `roundMoney`.
- Corrigida propagação de `NaN` em valores monetários inválidos.
- Adicionado `apps/web/test/pdv-calculations.test.ts`.

Arquivos não alterados nesta etapa:

- migrations;
- Edge Functions;
- Electron;
- Supabase real.

## Testes executados

- Web: 6 testes aprovados, 0 falhas.
- Build web: aprovado.
- Desktop: 50 testes aprovados nesta etapa.
- `npm audit --omit=dev`: 0 vulnerabilidades em execução anterior desta etapa.
- Bundle: aviso acima de 500 kB permanece.

## Falhas corrigidas

- Valores inválidos em parcelas agora não propagam `NaN`.
- Valores não finitos em cálculos monetários são tratados como zero.
- Troco passou a usar arredondamento central.

Não foi alegada correção de carrinho, caixa ou idempotência sem teste remoto.

## Falhas pendentes

- Não há superfície isolada para E2E PDV/caixa.
- Docker instalado, mas socket negado.
- psql/Supabase CLI não disponíveis.
- Supabase remoto não autorizado para catálogo/sessão.
- Cancelamento/devolução não confirmado como fluxo completo.
- Estoque/financeiro não conciliados.
- Hardware Windows não testado.

## Banco isolado

Não disponível nesta sessão.

Opção segura preparada:

1. Projeto staging/cópia isolada.
2. Dados sintéticos.
3. Aplicação das migrations dependentes em cópia.
4. Smoke SQL em rollback.
5. E2E authenticated sintético.
6. Conciliação de estoque, caixa e financeiro.

Não usar o projeto real do comércio.

## Fiscal

- Código A1/fiscal localizado e testes unitários existentes.
- Homologação real não executada.
- Credenciamento não confirmado.
- 007/004/005/006/026 não confirmados remotamente.
- Produção permanece bloqueada.

## Windows

- Instalador 1.0.4 identificado.
- Compilação Linux/documentada.
- Não instalado/testado no Windows.
- Nenhuma assinatura Authenticode comprovada.
- Não gerado novo instalador nesta etapa.
- Script Windows tem hash default diferente do hash observado do arquivo
  localizado; deve ser confirmado antes do uso.

## Tarefas concluídas

- Consolidação dos relatórios existentes.
- Pacote read-only de Supabase preparado.
- Extração e teste dos cálculos monetários do PDV.
- Correção reproduzível de `NaN`.
- Build web revalidado.

## Tarefas parcialmente implementadas

- PDV/carrinho/pagamentos.
- Caixa.
- Idempotência.
- Estoque/financeiro.
- Fiscal.
- Windows/impressão.

## Pendências externas

- Responsável pelo Supabase: catálogo/histórico/RPC/RLS/grants/Vault.
- Empresa: projeto correto, conta, dados reais, A1, Windows, impressora.
- Contador: tributação/perfis/credenciamento orientação.
- SEFAZ-MA: credenciamento/disponibilidade/autorização.

## Bloqueadores

- Sem acesso remoto autenticado ao catálogo.
- Sem ambiente isolado operacional.
- Sem Windows/hardware.
- Sem credenciamento/SEFAZ real.
- Sem aprovação fiscal/empresarial.

## Próximas ações objetivas

1. Responsável executar o pacote read-only no projeto confirmado.
2. Criar staging com dados sintéticos.
3. Executar smoke SQL e E2E PDV/caixa/estoque/financeiro.
4. Confirmar migration 004/005/006/007/026.
5. Revalidar suite Desktop + Web após staging.
6. Validar A1/SEFAZ/impressora no Windows real.
7. Só então considerar build candidato e não antes.

## Arquivos reais alterados nesta etapa

- `apps/web/src/pdv-calculations.ts`
- `apps/web/src/App.tsx`
- `apps/web/test/pdv-calculations.test.ts`
- `docs/FINALIZACAO/FASE-2.1-TESTES-LOCAIS.md`
- `docs/FINALIZACAO/PLANO-DESTRAVAMENTO-EXECUCAO.md`

## Status

**COMPROVADO:** testes Web novos, build web e correção de valores inválidos
executados.

**BLOQUEADO:** banco remoto, ambiente isolado, Windows/hardware e fiscal real.
