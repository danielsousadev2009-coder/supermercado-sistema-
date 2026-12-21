# Piloto de Caixa e Conferência Técnica

Data: 21/12/2026

## Resultado solicitado

| Item | Status | Evidência | Próximo passo |
|---|---|---|---|
| Script SQL somente leitura | Comprovado localmente | `SUPABASE-SQL-EDITOR-READONLY.sql` contém apenas SELECT/consultas a catálogo; não contém INSERT/UPDATE/DELETE/DDL/COPY ou chamadas de secrets | Responsável executar no projeto oficial e enviar resultados agregados |
| Projeto oficial configurado no repositório | Comprovado localmente | `.env.local` aponta para `jqcbwpxcprkcgslsahrx.supabase.co`; metadata local usa o mesmo ref | Responsável confirmar no painel que é o projeto correto |
| Banco remoto/migrations | Não testado | Sem acesso catálogo/CLI autenticado nesta sessão | Executar script read-only e comparar com 30 migrations |
| PGRST205 caixa/idempotência | Não testado por catálogo | Public probes anteriores não foram conclusivos; script cobre relações e grants | Responsável comparar relação, schema, cache, grants e RLS |
| 56 testes locais | Comprovado | Execução local 56/56 | Manter regressão; E2E remoto ainda depende de staging |
| Build web | Comprovado | Build Vite/TS aprovado | Não validar Windows apenas por build Linux |
| npm audit produção | Comprovado | 0 vulnerabilidades na execução local | Reexecutar antes de release |
| Tabelas/RPC usadas pelo frontend | Parcialmente comparado | Todas as tabelas principais e RPC críticas têm criação/função em migrations locais, salvo usos de Storage e nomes especiais | Confirmar assinatura, grants e aplicação remota |
| Cancelamento de venda | Não testado / parcial | Status `cancelled` existe em schemas; não há fluxo completo comprovado de cancelamento com estorno/reposição/auditoria | Não usar em piloto até desenho aprovado |
| Reimpressão comprovante | Implementado no código / não testado em hardware | Comprovante não fiscal e botão de impressão existem; impressão real depende de Windows/bridge/impressora | Testar equipamento no Windows |
| Queda de internet PDV | Parcialmente implementado / não testado | Chave pendente e consulta de resultado existem; dependem de RPC remota | Testar em staging com resposta incerta |
| Permissões por perfil | Não testado remotamente | RLS/policies/RPC existem localmente | Testar owner/manager/operator sintéticos |
| NFC-e | Não testado/externo | Fluxo e migration existem; produção não liberada | Confirmar exigências fiscais e homologação |
| IBS/CBS NF-e | Implementado parcialmente no código | Schemas locais e JSON fiscal `ibs_cbs`; testado apenas competência offline | Contador confirmar campos/valores/validade aplicável |

## Script somente leitura

O script `SUPABASE-SQL-EDITOR-READONLY.sql`:

- usa SELECT e consultas a catálogo;
- não contém INSERT, UPDATE, DELETE, DDL, RPC de alteração ou Vault;
- pode consultar grants/privileges e secrets apenas agregados/nenhum valor;
- não deve ser usado para aplicar migrations.

Antes de usar no SQL Editor, revisar manualmente porque SQL Editor pode
disponibilizar funções administrativas além do script; não compartilhar
service_role, senha ou secrets.

## Comparação frontend x migrations locais

As tabelas principais usadas pelo frontend têm correspondência `create table`
local:

- `stores`, `store_members`, `products`, `brands`, `categories`;
- `sales`, `sale_items`, `sale_payments`;
- `cash_register_sessions`, `cash_register_movements`;
- `sale_idempotency_requests`;
- `fiscal_configurations`, `fiscal_documents`;
- `customers`, `suppliers`, `purchases`;
- `accounts_payable`, `accounts_receivable`.

Usos especiais:

- `fiscal-documents` é Storage, não tabela pública.
- `fiscal_dfe_sync_state` e `incoming_fiscal_documents` têm tabelas locais,
  mas sua aplicação remota não foi comprovada.
- `purchase_items` e `purchase_payments` precisam confirmação remota/local
  de nomes exatos e migrations.

RPCs usados pelo frontend com correspondência local:

- `adjust_product_stock`
- `close_cash_register`
- `current_store_id`
- `finalize_credit_sale`
- `finalize_sale`
- `get_cash_register_summary`
- `get_sale_request_result`
- `import_products`
- `open_cash_register`
- `pay_account_payable`
- `pay_account_receivable`
- `receive_purchase`
- `record_cash_register_movement`
- `record_nfe_homologation_result`
- `save_nfe_connection_profile`
- `save_nfe_nature_operation`
- `set_nfe_homologation_enabled`
- `store_incoming_nfe_distribution`
- `update_company`

Correspondência local não prova que a assinatura remota, grants ou migration
estão corretos. Possíveis divergências a confirmar pelo catálogo:

- 003/021/024/027 podem substituir ou ampliar funções já criadas;
- 003 substitui wrappers de venda e depende de `finalize_sale_core`;
- 002 revoga writes nas tabelas de caixa e concede acesso por RPC;
- 004 local é guard NF-e, não venda;
- 005 é `NOT VALID` e exige auditoria de registros antigos;
- 006 depende de 004/005/026 e perfis fiscais;
- 007 precisa preservar funções privadas e remover APIs antigas com senha;
- lacunas locais 012–015 devem ser confirmadas no histórico remoto.

## Roteiro caixa piloto

Antes do piloto: staging/dados sintéticos ou plano aprovado no projeto real.
Não usar dados reais para testes de integração.

### Venda normal

1. Login owner/manager/operator.
2. Abrir caixa com valor inicial.
3. Buscar por nome/código de barras.
4. Adicionar/remover produto e alterar quantidade.
5. Aplicar desconto válido.
6. Escolher dinheiro/Pix/débito/crédito/fiado.
7. Validar troco/parcelas.
8. Finalizar uma vez.
9. Confirmar venda, itens, pagamentos e estoque.
10. Imprimir comprovante não fiscal.

### Cancelamento

Não executar até haver fluxo completo aprovado no banco e UI. A enumeração
`cancelled` não é suficiente para comprovar cancelamento operacional.

### Queda de internet

1. Iniciar venda.
2. Interromper rede antes da resposta.
3. Confirmar chave pendente no app.
4. Restaurar rede.
5. Consultar resultado pendente.
6. Confirmar uma venda/estoque/pagamento.
7. Não repetir antes da consulta.

### Reimpressão

1. Confirmar última venda persistida.
2. Pressionar/reabrir comprovante.
3. Confirmar cabeçalho e `COMPROVANTE NÃO FISCAL`.
4. Testar fallback de impressão/print dialog.
5. Confirmar impressora selecionada no Windows real.

### Permissões

Testar sinteticamente:

- operator não abre/fecha caixa fora das regras definidas;
- manager/owner seguem políticas aprovadas;
- dados de outra loja são inacessíveis;
- writes financeiros dependem de RPC/policies.

## NFC-e e campos IBS/CBS

O código fiscal contém JSON `ibs_cbs` e o diagnóstico usa `competApur`;
os schemas locais têm grupos IBS/CBS. Isso não prova cálculo ou preenchimento
correto das regras vigentes.

Confirmar com contador/responsável fiscal:

- aplicabilidade de IBS/CBS para o regime/CRT da empresa;
- período de competência e `competApur`;
- grupos de produto/mercadoria aplicáveis;
- alíquotas, bases e percentuais;
- CST/cClassTrib/indicadores aplicáveis;
- valores a informar ou calcular;
- regras de município/UF;
- créditos, estornos e devoluções;
- exigência da versão/layout vigente;
- quando o campo pode permanecer vazio/omitido.

Não preencher por suposição.

## Cancelamento/ devolução

Proposta técnica antes de implementar:

- operação idempotente;
- motivo;
- usuário;
- venda/documento referenciado;
- estorno financeiro validado;
- reposição de estoque;
- auditoria;
- bloqueio duplicado;
- tratamento fiscal separado (cancelamento NF-e);
- não presumir estorno bancário.

## Próximo passo exigido de você

1. Executar o script read-only no projeto oficial autorizado.
2. Enviar somente resultados agregados/códigos de erro, removendo dados.
3. Informar se migrations serão aplicadas e conceder autorização separada após
   plano/backup.
4. Disponibilizar ambiente/staging e conta sintética ou pessoa responsável.
5. Agendar Windows real com A1, impressora e contador/SEFAZ.

Não envie service_role, senhas, PFX, tokens ou dados reais no chat.
