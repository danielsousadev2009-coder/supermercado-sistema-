# Relatorio de auditoria tecnica

## Atualizacao da execucao em 20/12/2026

Esta atualizacao prevalece sobre observacoes historicas contraditorias nas secoes
abaixo. Ela reflete apenas verificacoes locais desta execucao; nenhum banco
remoto, certificado da empresa ou computador Windows foi alterado. O Supabase
foi consultado somente com a chave publica e requisicoes GET de zero linhas.

| Area | Estado atual e evidencia |
| --- | --- |
| NF-e 55 | Preparada para testes locais, mas nao operacional em homologacao ou producao. Emissao de producao permanece bloqueada; nenhuma nota foi transmitida ou autorizada. |
| Endpoint MA | O provedor mapeia homologacao e producao de MA para SVAN. A lista oficial SVRS confirma os endpoints de status. `?wsdl` retornar HTTP 403 nao comprova falha do SOAP; POST SOAP com mTLS nao foi testado por falta do A1. |
| Schema XSD | O pacote npm `@brasil-fiscal/nfe` 2.0.9 fornece schemas PL_009 antigos. O aplicativo agora usa os cinco XSDs NF-e do pacote oficial PL_010i v1.02, publicado em 07/12/2026. O teste de `competApur` do grupo IBS/CBS passa contra esse schema. A NT 2025.002 v1.61 atualiza regras de validacao e nao e substituida pela validacao XSD. |
| Certificado A1 | O segredo e armazenado localmente com `safeStorage`; o codigo confere PFX/P12, senha, validade, ICP-Brasil, chave privada, assinatura, uso de TLS e CNPJ. O A1 da empresa nao foi carregado. Cadeia confiavel no Windows e handshake mTLS ainda dependem do teste na maquina da empresa. |
| RPCs fiscais legadas | O fluxo atual do Electron nao envia o PFX nem a senha A1. A migration local `202612200007_a1_local_only_rpc.sql` preserva as implementacoes antigas em schema privado sem acesso pelas roles da API e oferece RPCs compativeis sem parametro de senha; as configuracoes continuam owner-only e a emissao continua bloqueada. Ela nao foi executada em PostgreSQL nem aplicada remotamente. Os segredos antigos do Vault nao sao apagados; `supabase/verification/audit_legacy_a1_vault.sql` conta referencias/registros sem ler valores. |
| Credenciamento e produtos | Credenciamento NF-e 55 nao confirmado. A ultima consulta relatada encontrou 7 produtos ativos sem confirmacao fiscal completa (6 sem perfil e 1 incompleto); esse estado nao foi consultado novamente nesta execucao. |
| Historico fiscal | Adicionada a migration `202612200001_nfe_sales_profile_history.sql`, com snapshots append-only e leitura limitada a proprietarios/gerentes. Nao foi aplicada ao Supabase remoto; a interface indicara quando a migration estiver ausente. |
| Assistente e conexao | Implementados o guia de 12 etapas e a tela **Conexao e Banco de Dados**, ambos com testes somente leitura e estados baseados em evidencias. O guia salva sua etapa localmente; o teste de banco verifica tambem as tabelas operacionais de caixa e idempotencia. Nao lista um historico de migrations que o projeto remoto nao mantem. |
| Migration 006 | O arquivo local adiciona tres colunas, uma constraint de comprimento idempotente e duas RPCs owner-only. A natureza da operacao e auditada; mudanca nela bloqueia homologacao ate nova habilitacao. A RPC de ativacao valida somente homologacao, cadastro, numeracao e confirmacao dos perfis ativos; a interface acrescenta A1 local valido e consulta SEFAZ. Nenhuma tabela de negocio e reescrita na aplicacao da migration. Os tres campos novos foram aceitos pelo schema remoto em consulta GET sem linhas; as RPCs, grants e constraint nao puderam ser confirmados com a chave publica. Nao assumir que a migration inteira esteja aplicada. |
| Protecao de retransmissao NF-e | Durante a preparacao do push foi encontrado que o arquivo local `202612200004_nfe_reservation_guard.sql` continha por engano o conteudo da migration 003 de idempotencia. O arquivo 004 foi corrigido para substituir a RPC de reserva e bloquear vendas ja autorizadas ou com transmissao pendente, mantendo o bloqueio da configuracao fiscal. Como o usuario informou ter executado as migrations 001-007 antes desta correcao, a aplicacao remota do guard 004 precisa ser confirmada pela definicao da RPC; nao assumir que o nome 004 executado continha este guard. |
| Validacao do protocolo | A auditoria encontrou que o verificador Edge e a RPC SQL aceitavam protocolo numerico com qualquer comprimento, enquanto o Electron exige 15 digitos. A Edge Function agora exige exatamente 15; adicionada a migration local `202612200005_nfe_protocol_format_guard.sql` com constraint `NOT VALID` para impedir novas autorizacoes NF-e sem protocolo de 15 digitos. Ainda nao aplicada nem testada no Supabase remoto. |
| Supabase | A URL configurada aponta para o projeto `jqcbwpxcprkcgslsahrx`; Auth health respondeu HTTP 200. Consultas REST `GET ...?limit=0` aceitaram as colunas consultadas de lojas, membros, produtos, vendas, fiscal e perfis tributarios sem ler linhas. A API retornou `PGRST205` para `cash_register_sessions`, `cash_register_movements` e `sale_idempotency_requests`: nao aparecem no cache de schema REST; pode ser migration ausente ou cache desatualizado. Consultas anonimas de DFe retornaram 401 por permissao, o que nao prova ausencia. A tabela `supabase_migrations.schema_migrations` nao existe; migrations manuais podem nao ter registro. 004 foi reportada como aplicada pelo usuario; 005 nao verificada; 006 tem colunas presentes, mas funcoes/constraint nao verificadas. Nao houve sessao autenticada nem consulta a catalogo privilegiado. |
| Windows | `apps/desktop/scripts/validate-windows-install.ps1` prepara instalacao isolada, verifica o health bridge e coleta confirmacao manual de login/leitura do banco, PDV sem finalizar venda, persistencia de dados/A1 apos reinicio, status SEFAZ e impressora. O script e o instalador precisam ser executados no Windows real. |
| Dependencias | `npm audit` e `npm audit --omit=dev`: 0 vulnerabilidades. Atualizados `@electron/asar` 4.3.4, `@electron/universal` 3.0.6 e `minimatch` 11.0.18; o adaptador local `rimraf-compat` preserva callback, `sync` e `maxBusyTries` exigidos por `temp`, usando `rimraf` 6.1.5. `semver` permanece corrigido em 7.8.6. |
| Inventario e testes | Ha 30 arquivos SQL de migration no worktree local; isso nao equivale ao estado remoto. Testes Node, build web/TypeScript e Electron NSIS x64 passaram anteriormente; apos corrigir a migration 004, a suite deve ser repetida antes do commit. `npm audit`: zero vulnerabilidades. `psql`/Supabase CLI nao estao disponiveis e o socket Docker nega acesso; migrations e smoke SQL nao foram executados em PostgreSQL. |
| Diagnostico executavel | Criado `diagnostics/supabase-final/` com auditoria read-only do catalogo, RLS, policies, grants, triggers, indices, constraints, migrations fiscais, RPCs A1 e Vault, mais matriz das 30 migrations e modelo de relatório. O runner exige `psql` e `DATABASE_URL`; não aplica migrations. |
| Instalador final | `apps/desktop/dist/SuperMarket-1.0.4-Setup.exe`, NSIS x64, 121352590 bytes, SHA-256 `945f93eba7c3bc24a251f337f64596b59725f072be799588e79e1a4850d8dfd0`. Compilado no Linux; sem assinatura Authenticode e sem teste/instalacao em Windows. |

Fontes tecnicas oficiais: [servicos NF-e/SVRS](https://dfe-portal.svrs.rs.gov.br/Nfe/Servicos) e [documentos e schemas NF-e/SVRS](https://dfe-portal.svrs.rs.gov.br/Nfe/Documentos).

**Conclusao atual:** nao declarar o sistema pronto para emitir NF-e autorizada. Ainda dependem de acoes externas o teste no Windows, A1 real com mTLS, credenciamento, revisao tributaria dos produtos, aplicacao autorizada das migrations pendentes e uma autorizacao real de homologacao.

### Auditoria da migration 006 e verificacao remota

- A migration adiciona `nfe_nature_operation`, `nfe_homologation_enabled_at` e
  `nfe_homologation_enabled_by` em `fiscal_configurations`, mais uma constraint
  nomeada de tamanho da natureza da operacao. Nao cria tabela, trigger ou policy.
- Cria/substitui RPCs owner-only: salvar a natureza limpa a habilitacao anterior
  e grava auditoria; habilitar exige `environment = 'homologacao'` e valida
  dados fiscais, numeracao, natureza e existencia/confirmacao dos perfis dos
  produtos ativos. Desabilitar bloqueia a autorizacao. A RPC nao verifica A1,
  assinatura local, conectividade SEFAZ ou credenciamento: esses estados nao
  podem ser inferidos do banco.
- Depende de tabelas/campos de migrations anteriores: `stores`,
  `store_members`, `fiscal_configurations`, `fiscal_audit_logs`, `products`,
  `product_nfe_sales_profiles` e os campos de confirmacao fiscal adicionados
  pela migration 027. Executar somente em ordem apos validar essas dependencias.
- O DDL usa `IF NOT EXISTS`/`CREATE OR REPLACE` e a constraint e criada por nome,
  entao a aplicacao repetida nao deve duplicar o DDL. As RPCs so alteram dados
  quando chamadas; a migration em si nao reescreve registros de negocio. Ainda
  assim, nao executar sem comparar o estado remoto, backup e autorizacao.
- A migration 004 continua sendo a protecao de reserva contra duplicidade e
  transmissao incerta; 005 impede novos protocolos fora de 15 digitos; 026
  mantem a barreira server-side de producao. 005 e 006 nao substituem esses
  guardas. O verificador SQL atualizado e somente leitura e inspeciona 004, 005,
  006 e 026, mas nao foi executado porque nao ha conexao privilegiada/PostgreSQL.
- As consultas remotas sem linhas confirmam apenas disponibilidade de Auth,
  acesso ao projeto configurado e exposicao de algumas colunas/tabelas pela API.
  Nao confirmam migrations completas, politicas/RLS, funcoes, grants, triggers,
  constraints, dados dos sete produtos ou identidade do projeto esperada pela
  empresa. As tres tabelas PGRST205 devem ser verificadas com uma sessao
  autenticada/diagnostico do aplicativo; nao reaplicar migrations as cegas.

### Procedimento seguro para preparar o Supabase

1. Um responsavel confirma que o host `jqcbwpxcprkcgslsahrx.supabase.co` e o
   projeto esperado pela empresa. O ref coincide com o arquivo local de projeto,
   mas essa coincidencia nao confirma a identidade esperada pelo supermercado.
2. Fazer backup recuperavel do banco e testar a restauracao em ambiente isolado.
   Guardar dump/backup e credenciais fora do app e com acesso restrito.
3. Com acesso autenticado de leitura ao catalogo, comparar tabelas, colunas,
   constraints, triggers, funcoes, ACLs e policies com as 30 migrations locais.
   Nao usar a chave anon nem `PGRST205` como inventario completo.
4. As tabelas `cash_register_sessions`, `cash_register_movements` e
   `sale_idempotency_requests` nao foram encontradas no cache REST. Confirmar no
   catalogo se faltam as migrations 002/003 ou se basta atualizar o cache.
   conferir 004 (reportada pelo usuario), 005, 006 e 007 individualmente; colunas de
   006 estao visiveis, mas suas funcoes/grants/constraint nao foram verificadas.
5. Em uma copia restaurada, executar somente as migrations comprovadamente
   pendentes em ordem cronologica e os testes SQL correspondentes, conferindo o
   rollback dos smoke tests. Para 006, executar
   `supabase/verification/verify_nfe_homologation_activation.sql` depois dos
   guardas 004, 005 e 026.
   Antes de 007, conferir os tres RPCs legados e executar
   `supabase/verification/audit_legacy_a1_vault.sql` para obter somente contagens.
   Aplicar 007 apenas apos backup e em ambiente de teste; depois executar
   `verify_nfe_local_certificate_only.sql` e `test_nfe_connection_profile.sql`.
   A migration move as funcoes com senha para `zenira_private`, revoga acesso das
   roles da API e cria assinaturas sem senha; nao apaga Vault secrets existentes.
6. Somente com autorizacao expressa, aplicar no projeto confirmado a mesma lista
   pendente, uma vez, com backup valido. Fazer verificacao read-only e refresh do
   cache PostgREST apenas se o catalogo confirmar que as tabelas existem.
7. Entrar no Zenira com uma conta autorizada e testar a tela **Conexao e Banco
   de Dados**. Ela comprova somente os acessos que executa; nao enumera migrations
   nem substitui verificacao do catalogo.

## Complemento da auditoria da interface comercial

- As telas existentes de estoque, compras, fornecedores, financeiro, relatorios e equipamentos agora estao acessiveis pela navegacao autenticada; a configuracao de dados da empresa direciona para o cadastro fiscal ja persistido no Supabase.
- O Dashboard nao exibe mais "sistema operacional/Supabase conectado" como estado fixo. Falhas nas consultas aparecem como falha, e o status leva a Central de Validacao. O filtro de produtos agora filtra ativos, inativos e estoque baixo.
- O papel exibido no perfil vem da membership do usuario na loja atual; deixa de afirmar que todo usuario e administrador.
- Testes de impressora e Local Bridge executam verificacoes locais. O teste de leitor recebe entrada de teclado, mas nao prova que a origem e um leitor fisico; a balanca permanece verificacao manual porque exige protocolo/porta configurados.
- Implementada localmente a migration `202612200002_cash_register_sessions.sql`: abertura, sangria/suprimento, fechamento com diferenca, resumo server-side, auditoria do operador, anexacao transacional de vendas ao caixa e inclusao automatica de pagamentos/recebimentos financeiros em dinheiro. O PDV bloqueia a finalizacao se nao confirmar uma sessao ativa. A migration e o teste transacional ainda nao foram executados.
- Implementada localmente a migration `202612200003_sales_idempotency.sql`: chave idempotente obrigatoria para vendas comuns e fiado, bloqueio concorrente por chave, rejeicao de payload alterado e consulta de recuperacao que espera uma tentativa em andamento. O PDV guarda apenas a chave aleatoria localmente, reconsulta apos reiniciar e conserva o mesmo identificador em repeticoes da mesma operacao. Migration e smoke tests ainda nao executados; nao considerar validado ate aplicar em banco de teste e confirmar os resultados. Split de pagamentos e cancelamento/troca/devolucao nao estao implementados.
- A tela nao administra usuarios/papeis; o banco define owner/manager/operator e as escritas existentes usam RLS/RPCs. Foram corrigidas consultas de membership que escolhiam uma loja arbitraria para usar a loja retornada por `current_store_id()`.
- A revisao estatica local nao encontrou SQL dinamico (`EXECUTE`) nas migrations nem uso de `eval`/HTML injetado no renderer. Isso nao certifica o RLS: o estado remoto, o historico aplicado, o teste cruzado com usuarios reais, backup/restauracao e trilha de auditoria completa seguem pendentes.
- A suite existente e composta por testes Node/fiscais/diagnosticos; nao ha suite E2E autenticada contra Supabase nesta maquina. Nenhum fluxo que exige conta real, banco remoto, certificado, impressora ou SEFAZ foi simulado como validacao real.
- A tela fiscal mostra uma lista de prontidao para producao. Credenciamento e autorizacao expressa continuam pendentes por definicao; homologacao, perfis, conexao e documentos mostram apenas o que foi consultado, sem habilitar producao.
- Ainda nao ha integracao automatica PDV -> NF-e 55 em producao, nem fluxo implementado/validado para cancelamento ou inutilizacao de NF-e. As vendas comerciais continuam separadas da autorizacao fiscal. Nenhuma autorizacao, credenciamento, revisao tributaria ou validacao Windows foi presumida.

As secoes abaixo sao o relatorio historico da auditoria anterior; referencias a endpoints, schemas, certificados, contagens de audit e status de emissao podem estar desatualizadas e nao devem prevalecer sobre esta atualizacao.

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
