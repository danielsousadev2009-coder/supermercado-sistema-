# Fluxo proposto — Cancelamento e devolução

Status: **PROPOSTA; aguardando aprovação antes de implementação.**

## Princípios

- Não criar fluxo paralelo se houver tabelas/RPC comerciais aproveitáveis.
- Operação financeira e fiscal devem ser separadas, mas vinculadas por
  identificadores/auditoria.
- A operação deve ser idempotente e autorizada.
- Produção NF-e permanece bloqueada até requisitos externos.

## Quem autoriza

Sugestão técnica a confirmar:

- Operador: solicita cancelamento/devolução, não autoriza.
- Gerente: autoriza devolução dentro de limite/caixa definido.
- Proprietário: autoriza cancelamento de venda, exceções e desvios.
- Usuário responsável: registrado em auditoria.
- Contador/fiscal: aprova o tratamento da NF-e separadamente.

Não implementar a regra final sem a confirmação do usuário.

## Venda cancelada

1. Verificar venda pertencente à loja e estado.
2. Bloquear venda já cancelada ou com devolução.
3. Exigir motivo e autorização.
4. Em transação:
   - registrar operação/cancelamento;
   - devolver itens ao estoque;
   - registrar movimentos de estoque;
   - estornar pagamentos conforme método;
   - ajustar caixa/financeiro;
   - manter auditoria.
5. Separar cancelamento comercial de cancelamento fiscal.
6. Não cancelar automaticamente nota fiscal: verificar evento legal específico.

## Devolução parcial

1. Selecionar venda/documento original.
2. Selecionar itens e quantidade devolvida.
3. Impedir quantidade acima do vendido/saldado.
4. Exigir motivo e autorização.
5. Repor estoque pela política aprovada.
6. Calcular estorno financeiro proporcional.
7. Registrar auditoria e chave idempotente.

## Devolução total

Mesma base do cancelamento, mas manter vínculo ao documento original e
processar itens/pagamentos/fiado separadamente.

## Dinheiro no caixa

- Registrar sangria/entrada de estorno conforme política.
- Não deduzir ou adicionar dinheiro sem movimento auditável.
- Fechamento de caixa deve incluir operação.
- Caixa fechado pode exigir autorização/fluxo administrativo.

## Pix/cartão

Não presumir estorno automático:

- Pix/cartão exigem integração/processo externo validado;
- registrar solicitação/resultado/identificador externo;
- não afirmar estorno concluído sem confirmação.

## Fiado

- cancelar parcelas pendentes conforme política aprovada;
- registrar parcelas pagas como recebimento/estorno;
- saldo do cliente deve ser recalculado;
- não excluir histórico.

## Nota fiscal

- Venda comercial sem NF-e: cancelamento comercial pode ocorrer pelo fluxo.
- NF-e autorizada: não usar cancelamento comercial como cancelamento fiscal.
- Aplicar evento de cancelamento/devolução conforme modelo, prazo, motivo,
  regra fiscal e autorização da SEFAZ.
- Só alterar documento fiscal por fluxo homologado/aprovado.
- DANFE não deve ser emitido como autorizado sem autorização efetiva.

## Proteções

- chave idempotente;
- advisory/row lock;
- bloqueio de operação repetida;
- transação do banco;
- permissões por perfil;
- RLS;
- auditoria append-only;
- recuperação de resultado incerto;
- separação caixa/financeiro/fiscal.

## Impacts que precisam aprovação

- limite de desconto por perfil;
- quem autoriza devolução/cancelamento;
- reposição automática;
- política de caixa;
- estorno bancário;
- prazo/limite por valor;
- tratamento fiscal;
- cancelamento parcial/total.

**Não implementar até aprovação expressa desta proposta.**
