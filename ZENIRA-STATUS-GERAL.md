# ZENIRA — Status Geral do Projeto

Data da auditoria: 21/12/2026

## Escopo e limites

Esta auditoria foi somente local e somente-leitura. Não aplicou migrations,
não alterou Supabase ou dados reais, não transmitiu NF-e e não gerou outro
instalador. Informações remotas que exigem sessão administrativa ou catálogo
autenticado permanecem **NÃO VERIFICADAS**.

## 1. Localização e estado Git

- Pasta principal: `/home/daniel-sousa/Documentos/empresas/sistema do supermercado e notinhas`
- Repositório remoto: `danielsousadev2009-coder/supermercado-sistema-`
- Branch atual: `main`
- Tracking: `origin/main`
- Último commit auditado: `9189172cb375584c61c85360d87956b215b65e8a`
- Descrição: `feat: prepare Zenira deployment diagnostics`
- Estado Git nesta auditoria: limpo; nenhum arquivo listado por `git status`.
- O diretório `supabase/.temp/` está ignorado e não faz parte do rastreamento.

## 2. Estrutura encontrada

- Frontend web: `apps/web/src`
- Electron: `apps/desktop/src`, entrada `apps/desktop/src/main.cjs`
- Local bridge opcional: `apps/local-bridge/src` *(removido na Fase 0, 25/12/2026 — o bridge é o embutido no desktop; ver README)*
- Pacotes locais: `packages/`
- Migrations: `supabase/migrations/`
- Verificadores SQL: `supabase/verification/`
- Edge Functions: `supabase/functions/nfe-authorized-result/`
- Testes: `apps/desktop/test`, `apps/web/test`, `packages/rimraf-compat/test`
- Documentação: `docs/`, `diagnostics/supabase-final/`
- Instaladores: `apps/desktop/dist/`
- Configuração pública de exemplo: `.env.example`, `apps/web/.env.example`
- Configuração local ignorada pelo Git: `apps/web/.env.local`

O arquivo `.env.local` existe localmente e não está rastreado. Nomes de
variáveis encontrados: `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY`. Valores
não foram registrados neste relatório.

## 3. Organização e arquitetura

Tecnologias implementadas localmente:

- React 19.3.1, TypeScript 7.0.2 e Vite 8.4.4 no frontend.
- Electron 42.11.16 e electron-builder 26.18.0 no desktop.
- Supabase JS 2.120.1.
- Supabase/PostgreSQL remoto (implementado como backend pelo projeto).
- Node.js/CommonJS no Electron.
- Local bridge Express 5 opcional.
- Bibliotecas fiscais: `@brasil-fiscal/nfe`, `@adatechnology/fiscal-provider`,
  `node-forge`, `xmllint-wasm`, `pdfkit`.
- Papaparse e bibliotecas XLSX para importação/exportação.
- Recharts para relatórios/gráficos.

Arquitetura efetivamente encontrada:

```text
Operador
  -> Electron (BrowserWindow)
       -> React/Vite
       -> IPC Electron
       -> main.cjs / módulos fiscais / safeStorage
       -> Local Bridge HTTP opcional (127.0.0.1)
       -> Supabase Auth / PostgREST / RPC

React
  -> Supabase JS -> Auth, tabelas, RPCs

Supabase
  -> PostgreSQL, RLS/policies, functions/triggers
  -> Edge Function nfe-authorized-result

Electron fiscal
  -> SEFAZ (status/SOAP e emissões no código)
  -> impressoras Windows
```

A arquitetura é um monorepo npm workspaces. Não há backend servidor próprio
para o domínio: a maior parte da persistência é feita pelo frontend diretamente
contra Supabase/Postgres com RPCs. O Local Bridge trata recursos locais como
certificado, impressão e hardware.

## 4. Inventário funcional baseado no código

Estados abaixo são separados em implementação estática, conexão, testes e
validação real.

| Área | Implementação encontrada | Banco | Testes locais | Validação real |
|---|---|---|---|---|
| Dashboard | Implementado no frontend | Consultas Supabase | Não há suite funcional específica | NÃO VERIFICADA |
| Produtos/cadastro/categorias/preço/estoque | Telas e operações no frontend | Supabase | Cobertura parcial indireta | NÃO VERIFICADA com dados reais |
| Código de barras | Leitura digitada/teclado e campo PDV | Produtos Supabase | Parcial/estático | Leitor físico NÃO VERIFICADO |
| Importação/exportação | CSV/XLSX implementados | Supabase | Cobertura limitada | NÃO VERIFICADA remotamente |
| PDV/carrinho/formas de pagamento/finalização | Implementado no frontend | Supabase/RPCs | Testes fiscais/estáticos e não E2E | Operação real NÃO VERIFICADA |
| Caixa aberto/fechado/sangria/suprimento | Telas e migrations/RPCs localmente preparados | Supabase; depende das migrations 002 | Smoke SQL existente, não executado nesta máquina | NÃO VERIFICADA |
| Idempotência de vendas | Migration/RPC implementadas | Supabase; depende da migration 003 | Smoke SQL existente | NÃO VERIFICADA |
| Cancelamento/troca/devolução | Parcial ou não confirmado no código; não há fluxo fiscal completo confirmado | NÃO VERIFICADA | Sem cobertura conclusiva | NÃO VERIFICADA |
| Estoque/movimentações | Telas e migrations/RPCs | Supabase | Cobertura limitada | NÃO VERIFICADA |
| Compras/contas a pagar | Implementado em migrations/telas anteriores | Supabase | Smoke SQL | Aplicação/remoto NÃO VERIFICADO |
| Fiado/contas a receber | Implementado em migrations/telas | Supabase | Smoke SQL | Aplicação/remoto NÃO VERIFICADO |
| Usuários/permissões | Autenticação e membership/RLS no projeto | Supabase | Sem E2E multi-loja autenticado | NÃO VERIFICADO |
| Relatórios/dashboard | Telas presentes | Consultas Supabase | Não há suíte específica | NÃO VERIFICADO |
| Certificado A1 | Importação, validação, `safeStorage` e assinatura local no Electron | Nenhum envio de PFX/senha ao fluxo atual observado | Testes Node estáticos/fiscais | A1 real/Windows NÃO VERIFICADO |
| Assinatura XML NF-e | Implementada em módulos locais | Local | Testes unitários locais | Certificado real NÃO VERIFICADO |
| SEFAZ status/SOAP/mTLS | Diagnósticos/código presentes | Local/Electron | Testes unitários de classificação | Rede/A1/SEFAZ real NÃO VERIFICADO |
| Homologação NF-e 55 | Fluxo extenso no frontend/Electron | Supabase/RPC/migrations | Testes locais | Autorização real NÃO VERIFICADA |
| Produção NF-e | Bloqueada no código/migrations auditados localmente | Independente | Testes locais | NÃO LIBERAR |
| Protocolo/XML/chave/autorizações | Validações locais e banco Edge | Supabase/Edge | Testes Node/fiscais | Homologação real NÃO VERIFICADA |
| DANFE | Geração/baixa presente no fluxo fiscal | Local/Supabase documentos | Testes indiretos | A partir de autorização real NÃO VERIFICADA |
| Cancelamento NF-e/inutilização | Não há fluxo completo comprovado nesta auditoria | NÃO VERIFICADO | Sem cobertura conclusiva | NÃO IMPLEMENTADO/VALIDADO |
| Impressora térmica/DANFE | Detecção/teste no Electron; recibo não fiscal presente | Local | Testes locais de formato | Equipamento Windows NÃO TESTADO |

Observação sobre a emissão fiscal: o código contém fluxos e mensagens de
autorização, mas isso não constitui autorização fiscal real. Não há evidência
nesta auditoria de credenciamento, homologação autorizada ou produção.

## 5. Supabase e banco local

Há 30 migrations locais. Relacionamento exato remoto não foi confirmado.

Lista:

1. `202612170001_initial.sql`
2. `202612170002_auth_bootstrap.sql`
3. `202612170003_product_operations.sql`
4. `202612170004_sales.sql`
5. `202612180005_companies_fiscal.sql`
6. `202612180006_existing_company_completion.sql`
7. `202612180007_nfce_homologation.sql`
8. `202612180008_fiscal_provider_status.sql`
9. `202612180009_scope_products_to_current_store.sql`
10. `202612180010_update_fiscal_vault_secrets.sql`
11. `202612180011_fiscal_certificate_update_policy.sql`
12. `202612180016_incoming_nfe_distribution.sql`
13. `202612180017_default_product_catalog.sql`
14. `202612180018_security_hardening.sql`
15. `202612180019_import_history_hardening.sql`
16. `202612180020_purchases_and_payables.sql`
17. `202612180021_store_credit_receivables.sql`
18. `202612180022_nfe_connection_setup.sql`
19. `202612180023_nfe_connection_profile.sql`
20. `202612180024_nfe_sales_tax_and_documents.sql`
21. `202612190025_nfe_authorization_security.sql`
22. `202612190026_nfe_homologation_emission_gate.sql`
23. `202612190027_nfe_sales_profile_review.sql`
24. `202612200001_nfe_sales_profile_history.sql`
25. `202612200002_cash_register_sessions.sql`
26. `202612200003_sales_idempotency.sql`
27. `202612200004_nfe_reservation_guard.sql`
28. `202612200005_nfe_protocol_format_guard.sql`
29. `202612200006_nfe_homologation_activation.sql`
30. `202612200007_a1_local_only_rpc.sql`

Há lacunas numeradas no histórico (arquivos 012–015 ausentes); isso não prova
uma lacuna aplicada ou perdida, mas a ordem deve ser confirmada no histórico
remoto com acesso privilegiado.

Estruturas previstas localmente incluem lojas, membros, produtos, categorias,
estoque, vendas, itens, pagamentos, caixa, movimentações, idempotência,
documentos fiscais, configurações fiscais, perfis tributários e contas.
RLS, policies, triggers, funções e grants existem em migrations, mas não há
evidência desta auditoria de que correspondem ao banco remoto.

Edge Functions: apenas `nfe-authorized-result` encontrada na estrutura local.
O frontend e o Electron referenciam RPCs/tabelas; o estado remoto dos PGRST205
para caixa e idempotência continua **NÃO VERIFICADO**.

Migration 004 foi corrigida no último commit para o guard NF-e. Como a versão
remota executada anteriormente não foi certificada nesta auditoria, o guard
remoto não pode ser declarado aplicado.

## 6. Segurança

Pontos observados:

- A1/PFX é tratado no Electron e `safeStorage` é usado no código.
- O fluxo atual observado não envia PFX ou senha A1 ao fluxo web/Supabase.
- `apps/web/.env.local` está ignorado pelo Git.
- Nenhum `service_role` foi encontrado no frontend/distribuição esperado; a Edge
  Function referencia o secret administrativo do ambiente da função, que é
  configuração do Supabase e não deve ir ao frontend.
- RPCs fiscais antigas com parâmetros de senha existem em migrations históricas;
  migration 007 tenta preservar implementações em schema privado e criar wrappers
  sem senha. Aplicação remota e ausência de sobrecargas não foram verificadas.
- Vault e segredos históricos não foram auditados com acesso autenticado.
- Migration 007 não deve ser considerada aplicada remotamente por existir localmente.
- RLS/policies precisam de teste autenticado cruzado entre lojas.
- Electron usa IPC e um bridge local; segurança depende da configuração do bridge
  e do conteúdo do build.
- Logs não foram auditados integralmente; não se declara ausência de vazamento.
- Produção fiscal permanece bloqueada no código auditado localmente.

## 7. Qualidade e testes

Resultados desta auditoria:

- Desktop: 50 testes aprovados, 0 falhas.
- Web: 2 testes aprovados, 0 falhas.
- Build web TypeScript/Vite: aprovado.
- `npm audit --omit=dev`: 0 vulnerabilidades.
- `git diff --check`: aprovado.
- Lint web: 9 avisos `react(set-state-in-effect)`.
- Bundle inicial: 659,66 kB / 180,89 kB gzip; acima do aviso de 500 kB.
- Cobertura (`coverage`) não localizada; sem porcentagem comprovada.
- Testes SQL não foram executados nesta auditoria em PostgreSQL.
- Não há suíte E2E autenticada localmente contra Supabase.
- Sem certificado real, Windows real, SEFAZ real ou impressora física,
  os testes correspondentes continuam NÃO VERIFICADOS.
- Dependências com atualização disponível: Electron 45.8.2, pdfkit 0.21.0,
  write-excel-file 4.1.21, TypeScript 7.1.2, tar 8.1.12 e outras menores.
  Não significa vulnerabilidade nem necessidade imediata de upgrade.

## 8. Instalador e implantação

- Versão desktop no manifesto: `1.0.4`.
- Instaladores presentes: `SuperMarket-1.0.0-Setup.exe` e
  `SuperMarket-1.0.4-Setup.exe`.
- Instalação atual registrada no repositório:
  `apps/desktop/dist/SuperMarket-1.0.4-Setup.exe`
- Tamanho: 121.352.590 bytes.
- SHA-256:
  `945f93eba7c3bc24a251f337f64596b59725f072be799588e79e1a4850d8dfd0`
- Compilado em Linux segundo documentação histórica; NÃO é instalador validado
  no Windows da empresa.
- Não houve instalação/teste real neste ambiente.
- Não há evidência de assinatura Authenticode.
- A implantação em um Windows pode exigir instalação do programa, conta
  Supabase autorizada, internet, migrations remotas preparadas, A1 real,
  impressora e credenciamento externo. Não é seguro afirmar operação sem
  terminal ou painel externo até o responsável confirmar os requisitos.

## 9. Pendências externas

Responsável externo, por categoria:

- Desenvolvedor:
  - confirmar projeto Supabase remoto e migrations;
  - executar diagnósticos SQL em ambiente autorizado;
  - corrigir/validar PGRST205;
  - gerar instalador atualizado e testar no Windows;
  - concluir testes E2E e correções técnicas.
- Empresa:
  - confirmar projeto Supabase correto;
  - fornecer CNPJ/dados reais;
  - credenciais de acesso autorizadas;
  - certificado A1;
  - impressora e computador Windows.
- Contador:
  - CRT/tributação/NCM/CFOP/CST/CSOSN e alíquotas;
  - confirmação dos perfis fiscais;
  - orientação sobre credenciamento.
- SEFAZ-MA:
  - credenciamento NF-e 55;
  - disponibilidade/integração;
  - autorização efetiva em homologação.
- Banco/Supabase:
  - backup, catálogo remoto, histórico de migrations e aplicação autorizada.

## 10. Matriz de prontidão

| Área | Estado atual | Falta | Responsável | Bloqueia implantação? |
|---|---|---|---|---|
| Código web desktop compilado | Concluído e comprovado localmente | Validação funcional real | Desenvolvimento | Parcial |
| Repositório Git | Concluído e comprovado | — | Desenvolvimento | Não |
| Testes locais Node | Concluído e comprovado | E2E/Supabase | Desenvolvimento | Não isoladamente |
| PDV/carrinho/finalização | Implementado, mas não testado | E2E, persistência real, recuperação | Desenvolvimento/empresa | Sim para operação comercial |
| Caixa/operações | Parcialmente implementado | Migrations remotas e smoke/autenticação | Banco/desenvolvimento | Sim |
| Idempotência | Parcialmente implementado | Aplicação/remoto/E2E | Banco/desenvolvimento | Sim para vendas robustas |
| Estoque/produtos | Implementado, mas não testado | Validação remota/equipamentos | Desenvolvimento/empresa | Sim |
| Financeiro | Parcialmente implementado | Validação remota/E2E | Banco/desenvolvimento | Depende do processo |
| Administração/RLS | Parcialmente implementado | Teste multi-loja autorizado | Banco/desenvolvimento | Sim |
| Supabase remoto | Bloqueado | Catálogo, autenticação privilegiada e migrations | Responsável banco | Sim |
| Migration 004 | Bloqueado | Confirmar guard remoto; aplicar/corrigir autorizadamente | Banco | Sim fiscal |
| Migrations 005–007 | Não verificável | Aplicação e verificadores | Banco | Sim fiscal |
| Certificado A1 | Implementado, mas não testado | A1 real Windows | Empresa | Sim para NF-e |
| Assinatura XML | Implementado, mas não testado | Certificado real/mTLS | Empresa/desenvolvimento | Sim fiscal |
| SEFAZ | Dependente de validação externa | Credenciamento/homologação real | Contador/SEFAZ | Sim |
| Produtos tributários | Parcialmente implementado | Dados confirmados pelo contador | Contador/empresa | Sim |
| Impressora | Implementado, mas não testado | Hardware Windows | Empresa | Sim apenas para impressão |
| Instalador Windows | Parcialmente implementado | Atualização/teste/assinatura se aplicável | Desenvolvimento | Sim para instalação validada |
| Produção | Bloqueado | Evidências e autorização expressa | Empresa/SEFAZ/desenvolvimento | Permanente até liberar |

## 11. Avaliação objetiva

1. **Estágio:** protótipo avançado/preparação técnica, não implantação comprovada.
2. **Realmente pronto localmente:** frontend compilável, Electron/testes locais,
   documentação e scripts diagnósticos; não operação remota real.
3. **Precisa ser programado:** partes que precisam E2E/remoto e possíveis lacunas
   fiscais/PDV de cancelamento; não é possível fechar essa lista sem a revisão
   integrada autenticada.
4. **Pronto no código, não validado:** Supabase, migrations, caixa,
   idempotência, A1, SEFAZ, impressão e emissão/homologação.
5. **Depende da empresa:** dados reais, conta, A1, Windows, impressora, projeto
   confirmado e processo.
6. **Maior bloqueador atual:** falta de acesso remoto autenticado/catálogo e
   validação PostgreSQL/Supabase; sem isso não se pode fechar migrations nem
   declarar banco operacional.
7. **Pode instalar hoje:** um instalador pode ser executado em Windows, mas não
   há validação desta versão naquele ambiente.
8. **Pode operar PDV hoje:** não com prontidão comprovada; o remoto, migrations,
   caixa e idempotência não foram validados.
9. **Pode emitir NF-e hoje:** não é possível declarar emissão real/homologação
   autorizada; credenciamento e ambiente não foram comprovados.
10. **Para começar operação comercial:** projeto e banco validados, backup,
    migrations aplicadas/autorizadas, RLS testado, PDV real e caixa validados,
    impressora testada, dados fiscais confirmados e plano operacional.

Estimas técnicas de conclusão (não objetivas):

- Infraestrutura/código desktop/web: 70%
- PDV comercial: 55%
- Caixa/estoque: 50%
- Financeiro/admin: 55%
- Supabase/migrations validados: 25%
- Segurança A1/RPC/Vault: 45%
- Fiscal NF-e 55 homologação: 35%
- Impressão: 30%
- Implantação Windows: 25%
- Prontidão comercial integrada: 30%

## 12. Plano por prioridade

### P0

1. Confirmar projeto Supabase correto e obter acesso autorizado de leitura ao
   catálogo. Motivo: o estado remoto é o maior bloqueador.
   Dependências: responsável da empresa/banco. Conclusão: projeto identificado,
   catálogo exportado sem segredos e matriz comparada.
2. Backup e validação das migrations em ambiente isolado. Dependências:
   PostgreSQL/Supabase CLI autorizado. Conclusão: migrations pendentes
   identificadas e smoke tests aprovados em cópia.
3. Confirmar 004–007 e 026 remotamente. Conclusão: RPCs/grants/triggers/
   constraints evidenciados.
4. Não liberar produção ou emissão real. Conclusão: permanece bloqueada até
   evidências externas.

### P1

1. Validar RLS/policies com usuários reais de lojas diferentes.
2. Executar E2E PDV/caixa/idempotência/persistência sem dados reais.
3. Confirmar dados da empresa e perfis tributários com contador.
4. Obter A1 real e validar Windows/safeStorage/DPAPI/mTLS.
5. Confirmar credenciamento NF-e 55 com SEFAZ/contador.
6. Instalar/testar instalador atualizado em Windows real.
7. Testar impressora física e recorrência de falhas.

### P2

1. Revisar 9 avisos `set-state-in-effect` por problemas reais.
2. Reduzir bundle acima de 500 kB.
3. Ampliar cobertura E2E e SQL em banco isolado.
4. Melhorar observabilidade segura e retenção de logs.
5. Revisar cancelamento/troca/devolução e cancelamento NF-e.

### P3

1. Atualizar dependências quando compatibilidade tiver sido validada.
2. Assinatura Authenticode, se requerida.
3. Melhorias de UX e relatórios.

## 13. Próxima tarefa recomendada

Obter, com autorização, o acesso mínimo necessário para ler o catálogo do
projeto confirmado e executar os scripts de diagnóstico; não é recomendável
aplicar migrations ou usar o ambiente real como banco de testes.
