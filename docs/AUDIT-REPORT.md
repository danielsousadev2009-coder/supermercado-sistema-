# Relatorio de auditoria tecnica

## Conclusao executiva

Esta auditoria encontrou falhas relevantes de isolamento entre lojas e permissoes de escrita no banco, alem de caminhos incompletos no PDV e na integracao NFC-e. O usuario informou ter aplicado as migrations 010 e 011 e executado o teste da importacao; os resultados nao foram inspecionados diretamente. A verificacao de isolamento RLS entre lojas continua pendente. Portanto, o sistema **nao esta certificado nem pronto para comercializacao ou emissao fiscal em producao**.

Esta revisao foi estatica e local. Nao foram usados dados reais de clientes, certificados ou credenciais, e nenhuma migration foi aplicada ao Supabase por esta sessao.

## Problemas encontrados e alteracoes

### Seguranca e banco de dados

- As politicas RLS originais de categorias, marcas e produtos tinham comparacoes de `store_id` sem qualificar corretamente a tabela externa, com risco de permitir acesso entre lojas. As politicas foram corrigidas na migration inicial e recriadas na migration de hardening.
- Adicionadas FKs compostas para impedir novas relacoes entre produtos, categorias e marcas de lojas diferentes. As constraints estao `NOT VALID` para nao bloquear a instalacao por historico existente; os dados antigos ainda precisam ser auditados.
- Escritas diretas em vendas, itens, pagamentos, movimentos de estoque e documentos fiscais foram revogadas na migration de hardening, direcionando operacoes para RPCs. Escrita de produto nao deve alterar estoque diretamente.
- Edicao de produtos, dados fiscais dos produtos e ajustes manuais de estoque ficam restritos a proprietarios/gerentes; operadores mantem leitura e finalizacao de vendas.
- A politica antiga de `product_imports` permitia escrita direta por membros da loja. A migration 011 restringe o historico a leitura, revoga escrita direta e fornece uma RPC de importacao com atomicidade por linha. O usuario informou ter aplicado a migration e executado o teste; resultados ainda nao foram revisados nesta sessao.
- O frontend de importacao agora chama essa RPC unica e valida o formato do resultado. Linhas validas, duplicadas e invalidas foram exercitadas em PostgreSQL isolado (PGlite), incluindo permissao de gerente/operador e rollback por linha; isso nao substitui teste no Supabase real.
- A RPC de finalizacao de venda foi ajustada para somar linhas repetidas do mesmo produto, bloquear produtos em ordem deterministica e rejeitar desconto acima do subtotal.
- O frontend agora mostra falhas de persistencia fiscal em vez de tratar a operacao como sucesso.
- O usuario informou ter aplicado `supabase/migrations/202612180010_security_hardening.sql` e `202612180011_import_history_hardening.sql` e executado o teste de importacao. A aplicacao e os resultados foram informados, mas nao verificados diretamente nesta sessao. Antes de considerar as protecoes validadas, teste o isolamento RLS com usuarios de lojas diferentes e audite referencias historicas entre lojas; as FKs foram criadas `NOT VALID`.

### PDV, estoque e interface

- O fluxo de leitura de codigo de barras adiciona o produto correspondente ao carrinho, e as miniaturas do catalogo foram mantidas.
- A insercao/importacao de produto nao envia mais `stock` diretamente; o estoque deve ser alterado pelo fluxo proprio de movimentacao.
- Foi adicionada a migration 012 com cadastro de fornecedores, recebimento integral de compras, custo medio ponderado, movimentacoes de entrada e contas a pagar. O recebimento e os pagamentos usam RPCs transacionais; a migration ainda precisa ser aplicada e testada no Supabase da loja.
- Foram adicionadas telas para fornecedores, compras e contas a pagar. Elas dependem da migration 012; o recebimento parcial de mercadorias continua desabilitado. Pagamentos de titulos aceitam liquidacao parcial, sempre registrando valor e forma.
- O PDV agora oferece fiado com parcelas; guarda apenas nome obrigatorio e telefone opcional, e somente quando uma venda fiado e feita. A migration 013 cria a venda, vincula o cliente e registra as parcelas de forma transacional. O recebimento de parcelas fica no Financeiro. Essa forma de pagamento nao e transmitida automaticamente como NFC-e; o aviso e exibido no PDV.
- Foram ajustados estilos do PDV para telas menores. Nao foi possivel validar visualmente em dispositivos reais.
- O fluxo de finalizar venda continua usando a RPC `finalize_sale`; impressao de comprovante permanece nao fiscal e requer teste com impressora fisica.
- A importacao de produtos e varias telas ainda precisam de testes de integracao e de tratamento consistente de falhas parciais. Nao foi validada uma importacao real em banco.

### NFC-e e NF-e

- Corrigidos os parametros da RPC de configuracao NFC-e (`p_series` e `p_next_number`).
- O endpoint local de cancelamento NFC-e estava aninhado na rota de emissao e inalcançavel; foi movido para uma rota acessivel.
- O frontend so tenta transmitir NFC-e se a chamada ao banco realmente criar um documento fiscal pendente.
- O cancelamento, transmissao, persistencia de protocolo e autorizacao nao foram testados em homologacao. A ausencia de permissao segura para o frontend gravar resultados continua exigindo uma arquitetura de backend confiavel; o cliente nao pode marcar uma nota como autorizada.
- **NF-e modelo 55 nao esta implementada operacionalmente.** A interface nao constitui uma integracao NF-e funcional.
- O pacote fiscal instalado (`@adatechnology/fiscal-provider` 0.11.0) declara suporte a NF-e, mas a implementacao inspecionada fixa CST 07 para PIS/COFINS, informa `vTotTrib` zero, e gera totais de ICMS/PIS/COFINS zerados. Nao e seguro usar esse builder para documentos fiscais reais sem corrigir e validar a geracao contra schemas e regras oficiais, com contador responsavel.
- As duas bridges anunciam `nfe: false` e `nfe_emission: false`. O Electron pode testar apenas o servico de status em homologacao; a bridge Node exige o aplicativo desktop para manipular o certificado. Ambas mantem a emissao bloqueada.
- A tela permite salvar CRT/serie/numero em homologacao e testar o servico de status da NF-e pelo provider no Electron, sem CSC e sem transmitir uma nota. O teste comprova somente resposta do servico de status; nao habilita emissao. O provider direciona MA ao SVRS por fallback, ainda sem verificacao em fonte oficial atualizada. A migration 014 precisa ser aplicada antes de salvar esse cadastro.
- Por decisao do usuario, a interface fiscal agora mostra somente NF-e 55 e nao solicita CSC. O PDV deixou de criar/transmitir NFC-e automaticamente e informa que nenhuma NF-e foi enviada; como a rota NF-e continua bloqueada, as vendas ainda nao recebem documento fiscal.
- A migration 015 adiciona a RPC owner-only `save_nfe_connection_profile`, que persiste CRT, serie, proximo numero, UF/IBGE e senha no Vault sem ativar autorizacao. Aplique 014 e 015 antes de salvar o perfil NF-e.
- Foi adicionado `supabase/verification/test_nfe_connection_setup.sql` para validar a RPC de configuracao com transacao e rollback; nao foi executado porque nao ha conexao com banco Supabase local/remoto nesta sessao.
- Foi adicionado `supabase/verification/test_nfe_connection_profile.sql` para testar persistencia, emissao bloqueada, preservacao NFC-e, rejeicao de CRT/UF e restricao a owner; ainda nao foi executado contra Supabase.
- O cadastro atual de clientes guarda somente nome e telefone. O formulario de produto agora agrupa NCM, CEST, CFOP, origem, CST/CSOSN e aliquota aproximada, valida os formatos dos codigos preenchidos e salva os dados no perfil do produto para reutilizacao no PDV. A aliquota e apenas informativa; o perfil ainda nao representa os grupos e regras completos necessarios para calcular os tributos de cada operacao.
- CSC e requisito associado a NFC-e, nao a NF-e. A NF-e ainda depende de certificado digital, cadastro correto do emitente, destinatario, tributacao e demais dados fiscais.
- Nao houve acesso confiavel a documentacao oficial atualizada durante esta sessao nem certificado/credenciais para homologacao da SEFAZ-MA. Nenhum endpoint, codigo fiscal ou autorizacao foi simulado.

### Bridge local e dados sensiveis

- O bridge Electron deixou de permitir CORS irrestrito e passou a exigir um token temporario nas chamadas do renderer empacotado.
- O preload expoe o token sem habilitar Node integration no renderer.
- Os arquivos temporarios de impressao sao removidos em `finally`.
- Essas alteracoes passaram por verificacao sintatica, mas nao por teste em Electron empacotado. O provider fiscal ainda mantem configuracao em memoria e nao tem persistencia segura apos reinicio.
- A configuracao de certificado ainda precisa de revisao arquitetural antes de uso comercial: certificado e senha nao devem ficar expostos a paginas web ou ser persistidos em texto aberto.

## Estado dos modulos

| Modulo | Situacao observada |
| --- | --- |
| PDV e vendas | Fluxo com pagamento normal e fiado via RPC, vencimentos e cliente minimo; fiado nao transmite NFC-e. Os testes SQL de fiado foram informados como aprovados pelo usuario; concorrencia, fluxo completo do PDV e impressao ainda precisam de testes reais. |
| Produtos e categorias | Migrations 010/011, teste da importacao e verificacao SQL de hardening informados como concluidos pelo usuario; o acesso cruzado com usuarios reais de lojas diferentes ainda precisa de teste. |
| Estoque | Movimentacoes existentes; recebimento integral de compras e custo medio ponderado implementados na migration 012. Usuario informou aplicacao e sucesso do teste SQL. |
| Clientes | Registro minimo criado somente em venda fiado (nome obrigatorio, telefone opcional); nao ha CRM nem coleta de CPF. Usuario informou aplicacao da migration 013 e sucesso do teste SQL. |
| Fornecedores | CRUD de fornecedores implementado com RLS por loja; usuario informou aplicacao da migration 012. |
| Compras e recebimento | Fluxo transacional de recebimento integral implementado; parcelas exigem vencimentos informados e recebimento parcial nao e suportado. Usuario informou que o teste SQL passou. |
| Financeiro, contas a pagar/receber | Contas a pagar, recebimento de parcelas fiado e pagamentos parciais implementados. Usuario informou aplicacao das migrations 012/013 e sucesso dos testes SQL. |
| Relatorios | Indicadores e relatorios existentes sao limitados; nao foi validada sua consistencia contra dados reais. |
| Usuarios e permissoes | Autenticacao e associacao por loja existem; gestao completa de usuarios e papeis pela interface nao foi identificada. |
| Historico de operacoes | Existem movimentos de estoque, mas nao um trilho completo e validado de auditoria de todas as operacoes criticas. |
| Configuracoes da empresa | Cadastro e configuracao fiscal parciais; nao validados com dados reais. |
| Backup e recuperacao | Nao foi identificado fluxo completo de backup/restauracao. |
| Equipamentos | Integracao local/impressao existe parcialmente; leitor, impressora e balanca exigem teste fisico. |

## Validacao executada

- `npm --prefix apps/web run build`: aprovado (TypeScript e build Vite).
- `npm run desktop:build`: aprovado; instalador NSIS Windows x64 gerado, sem assinatura digital configurada.
- `npm run lint --workspace=apps/web`: sem erros; permanecem sete avisos de hooks React (inclui um aviso de dependencias no PDV).
- `npm run build --workspace=apps/web`: aprovado apos as telas de fornecedores, compras, financeiro e fiado; permanece o aviso de bundle acima de 500 kB.
- Build web apos a separacao das abas fiscais: aprovado; permanece o aviso de bundle acima de 500 kB.
- Testes Node da validacao de configuracao NF-e: 4 passaram; `node --check` das bridges e `git diff --check` tambem passaram.
- `node --check` em `apps/desktop/src/main.cjs`, `apps/desktop/src/preload.cjs` e `apps/local-bridge/src/index.js`: aprovado.
- `git diff --check`: aprovado.
- A tela de login no preview de producao nao teve overflow horizontal em larguras de 320, 390, 768 e 1366 px. Telas autenticadas nao foram verificadas visualmente porque nao ha sessao Supabase de teste.
- Foi criado o script somente-leitura `supabase/verification/verify_security_hardening.sql` para conferir RLS, grants e referencias antigas; ainda nao foi executado no Supabase.
- O usuario informou que aplicou as migrations 012/013 e que `supabase/verification/test_purchase_and_payables.sql` e `supabase/verification/test_store_credit_receivables.sql` passaram. Os scripts executam em transacao e fazem rollback; o resultado nao foi inspecionado diretamente nesta sessao.
- O usuario informou que `supabase/verification/verify_security_hardening.sql` executou com sucesso. O resultado detalhado nao foi inspecionado nesta sessao; o script verifica configuracao/grants, nao substitui teste de acesso com usuarios reais de lojas distintas.
- Build web emite aviso de bundle JavaScript acima de 500 kB; recomenda-se code-splitting.
- Electron foi atualizado para `42.11.16`, corrigindo os avisos de alta severidade do runtime encontrados na auditoria anterior; build do instalador x64 passou com essa versao.
- Auditoria completa do npm ainda reporta 15 vulnerabilidades (1 baixa, 13 moderadas e 1 alta); a alta esta em `tar` na cadeia de build e as moderadas concentram-se no Electron Builder. A auditoria de producao reporta 2 (1 baixa e 1 moderada) em `fast-xml-parser`, transitiva do provider fiscal, sem correcao compativel disponivel.
- O smoke test da migration 011 e da RPC de importacao passou em PostgreSQL isolado (PGlite), incluindo permissao gerente/operador, duplicatas, erros por linha e rollback. Isso nao cobre RLS ou extensoes especificas do Supabase.
- Nao executados: testes automatizados de PDV, banco Supabase local/remoto, RLS com usuarios de lojas distintas, responsividade das telas autenticadas, Electron em execucao, impressora, homologacao SEFAZ ou fluxo fiscal real.

## Dependencias para liberar uso real

1. Usuario informou que executou `supabase/verification/verify_security_hardening.sql`; ainda testar RLS com usuarios reais de lojas diferentes e auditar referencias antigas entre lojas antes de validar as constraints.
2. O usuario informou ter aplicado a migration 011 e executado o teste de importacao; confirme os resultados no Supabase e execute a verificacao RLS com usuarios de lojas diferentes.
3. Executar testes automatizados de isolamento RLS, venda concorrente, pagamento, estoque e importacao.
4. Implementar backend fiscal confiavel para assinatura, transmissao, consulta, cancelamento/inutilizacao e armazenamento de XML/protocolo; somente resposta valida da SEFAZ pode representar autorizacao.
5. Para NF-e modelo 55: corrigir/substituir o builder fiscal, validar schemas oficiais e regras vigentes da SEFAZ-MA, e revisar tributacao com contador.
6. Obter do responsavel fiscal dados do emitente e tributacao; para homologacao, configurar certificado e credenciais fora do chat e fora do frontend. CSC so sera necessario se a empresa tambem for emitir NFC-e conforme aplicavel.
7. Usuario informou aplicacao das migrations 012/013 e sucesso dos dois testes SQL; confirmar esses resultados no Supabase e manter os scripts de teste para regressao.
8. Definir limites e papeis para autorizacao de vendas fiado, aviso/retencao dos dados pessoais, concluir backup/restauracao, auditoria operacional e gestao de papeis.
9. Testar instalacao, atualizacao, impressora, leitor, balanca e comportamento em computadores/tablets/celulares reais.

**Resultado:** foram corrigidos defeitos comprovaveis, o runtime Electron foi atualizado, e o usuario informou ter aplicado as migrations 010/011 e 012/013, executado os testes de importacao, compras e fiado com sucesso e concluido a verificacao SQL de hardening. O teste de isolamento RLS com usuarios reais de lojas diferentes, os demais achados de dependencias e a integracao fiscal real continuam pendentes. Nao anunciar autorizacao fiscal nem prontidao comercial ate concluir os itens acima.
