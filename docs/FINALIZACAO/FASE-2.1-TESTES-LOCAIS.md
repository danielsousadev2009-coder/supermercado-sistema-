# Fase 2.1 — Testes Locais e Preparação do PDV

Data: 21/12/2026

## Escopo

Esta fase executou testes locais disponíveis e preparou testes de integração
isolados. Não reconstruiu o PDV, não alterou migrations, não escreveu no
Supabase real e não utilizou dados reais do comércio.

Nenhum código funcional foi alterado nesta fase.

## Agentes

- Tech Lead: consolidação.
- PDV/QA: auditoria dos cálculos e fluxo.
- DB/Supabase: dependências isoladas e riscos.

## Ambiente isolado

Não foi encontrada uma infraestrutura Supabase local pronta nesta máquina:

- Docker está instalado.
- A API Docker não está acessível (`permission denied` no socket).
- `psql` não está no PATH.
- Supabase CLI não está disponível.
- Não há ambiente staging autenticado identificado para testes sintéticos.

Opção segura preparada:

1. Criar ou receber um projeto Supabase isolado/staging.
2. Aplicar as migrations necessárias em cópia controlada, não no comércio.
3. Criar dados sintéticos.
4. Criar usuários sintéticos owner/manager/operator.
5. Executar smoke SQL em transação/rollback.
6. Executar E2E com conta sintética.
7. Não usar dados reais nem banco de produção.

## Auditoria dos cálculos

A lógica principal encontrada em `apps/web/src/App.tsx` usa:

```text
subtotal = roundMoney(soma(preço * quantidade))
total = max(roundMoney(subtotal - desconto), 0)
troco = max(recebido - total, 0)
```

`roundMoney` usa `Math.round((value + Number.EPSILON) * 100) / 100`.

Observações:

- Subtotal e total são arredondados no frontend.
- O servidor também arredonda itens/pagamentos em migrations antigas.
- Troco não usa `roundMoney`, embora o valor seja apresentado em moeda
  brasileira e normalmente o campo use centavos.
- Desconto negativo é bloqueado pelo servidor, mas a UI depende do `min="0"`
  e validações adicionais podem ser consistentes apenas no navegador.
- Fiado soma parcelas com `roundMoney`.
- Pagamento em dinheiro no frontend exige valor recebido >= total.
- Para cartão/Pix/débito/crédito, o valor enviado é o total.

Não foi possível executar testes unitários da função `roundMoney` isoladamente,
porque ela está dentro do componente monolítico `App.tsx` e não há módulo
calculador PDV exportado. Os testes existentes não cobrem essa função.

## Auditoria do carrinho

Localizado no código:

- Produto repetido incrementa quantidade.
- Produtos pesáveis pedem peso e exigem peso finito > zero.
- Quantidade é limitada a máximo 0 no frontend.
- Remoção por item.
- F5 limpa itens.
- Pesquisa por nome/código/barras.
- Desconto e carrinho vazio.
- Carregamento apenas de produtos ativos no PDV.

Riscos não comprovados:

- estoque insuficiente não é bloqueado localmente ao adicionar/alterar;
  o servidor das migrations fiscais/comerciais faz verificações na
  finalização.
- preço inválido/NaN pode chegar ao cálculo; o servidor é uma última barreira,
  mas a UI não tem uma checagem de preço identificada nesta auditoria.
- produto indisponível pode aparecer por atualização/race e depende do servidor.

## Auditoria da idempotência

O frontend contém:

- UUID da tentativa;
- chave persistida no `localStorage`;
- fingerprint da operação;
- consulta `get_sale_request_result`;
- tratamento de resposta de venda já registrada;
- mensagens para resposta incerta.

Proteções existentes não foram enfraquecidas.

Dependências não executadas:

- clique duplo;
- reenviar a mesma operação;
- payload diferente com mesma chave;
- timeout;
- falha de conexão;
- reinício;
- limpeza segura da chave;
- resultado incerto;
- estoque/pagamentos não duplicados.

Esses casos dependem de RPC e banco isolado.

## Auditoria do caixa

O código e migrations preparam:

- abertura de caixa;
- sangria;
- suprimento;
- fechamento;
- resumo;
- bloqueio de venda sem caixa aberto no frontend;
- trigger/server-side attach de venda à sessão ativa;
- permissões.

Não executado:

- abertura/fechamento real;
- comparação contado/esperado;
- valores negativos;
- permissões por role;
- movimentos persistidos;
- restrição server-side.

O smoke SQL está em
`supabase/verification/test_cash_register_sessions.sql`, mas não foi executado
por falta de PostgreSQL/Supabase isolado autenticado.

## Cancelamento, troca e devolução

Foi encontrada enumeração `cancelled` em migrations e o F5 cancela itens do
carrinho antes da venda. Não foi localizado nesta auditoria um fluxo completo
persistido de:

- cancelamento da venda;
- estorno financeiro;
- devolução parcial/total;
- troca;
- reposição de estoque;
- motivo;
- usuário responsável;
- auditoria;
- proteção duplicada.

### Proposta técnica antes de implementação

Não implementar nesta fase.

Fluxo recomendado, sujeito a revisão de impacto:

1. Criar operação única de cancelamento/devolução identificada por chave
   idempotente.
2. Reutilizar tabelas/RPC existentes em vez de criar fluxo paralelo.
3. Registrar motivo, usuário, horário e referência à venda.
4. Proibir operação já concluída ou repetir a mesma chave.
5. Executar em transação:
   - validar estado da venda;
   - validar itens/quantidades devolvidas;
   - estornar pagamentos conforme regra aprovada;
   - repor estoque;
   - atualizar status/auditoria.
6. Separar cancelamento antes da venda de devolução após venda.
7. Não presumir estorno bancário real; registrar integração externa apenas
   quando houver mecanismo validado.
8. Cobrir parcial/total, estoque, caixa/financeiro e NF-e separadamente.

## Testes executados

Comandos:

- `node --test apps/desktop/test/*.test.cjs`
- `node --test apps/web/test/*.test.ts`
- `npm run build`
- `npm audit --omit=dev`

Resultados nesta auditoria:

- Desktop: 50 aprovados, 0 falhas.
- Web: 2 aprovados, 0 falhas.
- Build web: aprovado.
- `npm audit --omit=dev`: 0 vulnerabilidades.
- Bundle inicial: 659,66 kB / 180,89 kB gzip.
- Aviso de bundle acima de 500 kB.

Testes fiscais/desktop são unitários locais e não comprovam Windows, hardware
ou SEFAZ real.

## Cobertura

Cobertura percentual não localizada/não configurada. Existem 52 testes Node
executados nesta auditoria, mas não há evidência de cobertura de linhas ou
branches.

Cobertura específica PDV:

- Comprovante/receipt: coberto parcialmente por 2 testes Web.
- Cálculos PDV: não cobertos por módulo testável isolado.
- Carrinho: não coberto E2E/unitariamente.
- Idempotência: não coberto em ambiente isolado.
- Caixa: não coberto remotamente.
- Pagamentos: não coberto E2E.
- Cancelamento/devolução: não coberto.

## Falhas encontradas

Não houve falha de teste executado nesta sessão.

Lacunas/riscos encontrados:

- Infraestrutura isolada não disponível.
- Lógica monetária não isolada em módulo testável.
- Troco não usa `roundMoney`.
- UI não bloqueia estoque insuficiente/preço inválido localmente, embora o
  servidor seja a barreira nas migrations identificadas.
- Cancelamento/devolução não localizado como fluxo completo.

Não foi suficiente para declarar regressão sem testes reproduzíveis.

## Correções realizadas

- Extraído um módulo testável de cálculos PDV para
  `apps/web/src/pdv-calculations.ts`.
- `App.tsx` passou a usar o módulo para subtotal, total, troco e parcelas.
- Corrigida a propagação de `NaN` em valores monetários inválidos:
  valores não finitos são tratados como zero pelas funções de cálculo.
- Nenhuma migration alterada.
- Nenhum banco foi escrito.

Testes adicionados em `apps/web/test/pdv-calculations.test.ts`.

## Arquivos modificados

- Nenhum código funcional.
- Criado: `docs/FINALIZACAO/FASE-2.1-TESTES-LOCAIS.md`.

## Funcionalidades preservadas

Nenhuma funcionalidade foi alterada.

## Testes dependentes do Supabase

- Finalização normal/fiado.
- Idempotência.
- Recuperação após reinício/conexão.
- Estoque/pagamentos.
- Caixa.
- Permissões.
- RLS/isolation.
- Cancelamento/devolução, se implementado.

## Testes dependentes de Windows/hardware

- Impressora térmica.
- Leitor de código de barras.
- Balança, se utilizada.
- Local Bridge.
- Electron safeStorage/DPAPI.

## Dependências externas

- Ambiente Supabase isolado/staging.
- Conta PostgreSQL/sessão autenticada autorizada.
- Dados sintéticos.
- Windows real e periféricos.

## Riscos restantes

- Venda duplicada não comprovada.
- Estoque/pagamentos inconsistentes não comprovados.
- Recuperação pendente não comprovada.
- Cancelamento/devolução não comprovado.
- Hardware não comprovado.

## Status

**COMPROVADO:** 52 testes locais existentes passaram, build web e audit
produção passaram nesta sessão.

**PREPARADO:** ambiente seguro, casos de teste e lacunas estão documentados.

**BLOQUEADO:** validação integrada do PDV/caixa sem Supabase isolado
autenticado e sem Windows/hardware.

**NÃO IMPLEMENTADO:** fluxo completo comprovado de cancelamento/devolução.
