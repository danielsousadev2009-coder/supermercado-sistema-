# Auditoria remota do Supabase — Zenira

## Resumo executivo

Auditoria realizada sem aplicar migrations, executar RPCs de escrita, ler dados
de negócio ou alterar intencionalmente schema, funções, buckets ou configurações
fiscais remotas. A consulta posterior da CLI reportou `Initialising login
role...`; por isso não é possível garantir que nenhum role temporário de
conexão tenha sido criado/renovado.

O endpoint do projeto configurado no `.env.local` respondeu a consultas REST
com `limit=0`. Os resultados apontam que partes do schema fiscal, de caixa e
de idempotência estão disponíveis, mas não permitem afirmar que todas as
migrations estão aplicadas ou que RLS/grants estejam corretos.

Há dois bloqueios importantes observados:

1. As colunas NFC-e de produção adicionadas pela
   `202612210001_nfce_production_readiness.sql` não foram encontradas na API
   (`42703`), incluindo `nfce_environment` e
   `fiscal_documents.danfce_storage_path`.
2. O preflight `OPTIONS` para `nfce-authorized-result` retornou HTTP 404. O
   endpoint `nfe-authorized-result` respondeu HTTP 200 ao preflight.

Uma consulta posterior somente leitura à CLI oficial Supabase 3.7.0, vinculada
ao projeto de produção correto, mostrou **todas as 32 migrations locais sem
versão correspondente no histórico remoto**. Isso não prova que todo o SQL
esteja ausente: o snapshot remoto contém várias tabelas/colunas dessas
migrations. Prova que elas não estão registradas como aplicadas e que um `db
push` normal as trataria como pendentes.

Na verificação autenticada mais recente, `supabase backups list` retornou
`backups: []` e `pitr_enabled: false`: não há backup físico listado nem PITR
habilitado. O comando de dump do catálogo falhou antes de gerar arquivo porque
a CLI não pôde acessar o socket Docker. A inspeção remota de estatísticas
confirmou que há tabelas operacionais existentes e dados de negócio; não foram
lidas linhas de negócio.

Além disso, as consultas públicas de Storage retornaram “Bucket not found”
para `fiscal-documents` e `fiscal-certificates`. Como foram feitas com a chave
anon, isso é uma evidência de indisponibilidade para essa credencial, não uma
prova definitiva do catálogo de Storage.

**Conclusão:** o Supabase não pode ser considerado pronto para o fluxo NFC-e do
UniNFe. Não executar `db push`: ele tentaria aplicar as 32 versões e pode
colidir com objetos já existentes ou alterar dados/configuração. Não há backup
recuperável confirmado. Primeiro é necessário habilitar/confirmar backup,
reconciliar o histórico com o schema remoto real e testar a restauração.

## Escopo e método

- Fonte de conexão: URL e chave pública `anon` existentes em
  `apps/web/.env.local`. Seus valores não foram registrados neste relatório.
- Requisições de tabelas: somente `GET` com `limit=0`, sem retornar linhas de
  negócio.
- Edge Functions: somente requisições CORS `OPTIONS`, que não executam o fluxo
  POST da função.
- Storage: somente consultas de metadados de bucket.
- Na auditoria inicial não havia `psql`, CLI `supabase` global ou variável
  `DATABASE_URL` disponível.
- Na verificação seguinte, CLI oficial 3.7.0 via `npx` usou uma senha carregada
  de `.env.local` (ignorado pelo Git) para listar migrations; todas as 32
  continuam sem registro remoto. A senha não foi impressa nem registrada.
- `supabase backups list` foi somente leitura e retornou lista vazia e
  `pitr_enabled=false`.
- `supabase db dump --schema public,storage,supabase_migrations` falhou por
  permissão negada no socket Docker; nenhum dump foi criado.
- `supabase inspect db table-stats` confirmou a existência de tabelas
  operacionais e estatísticas de linhas, sem ler linhas de negócio.
- Nenhum `db push`, `migration repair`, deploy ou `pull` foi chamado nesta
  verificação.
- A saída da CLI incluiu `Initialising login role...`. Nenhuma migration ou
  alteração de dados foi executada; por cautela, não afirmo que a inicialização
  transitória de autenticação/conexão não tenha criado ou renovado um role
  temporário.
- O endpoint REST OpenAPI respondeu HTTP 401; logo não foi possível obter por
  essa rota a lista de funções publicada.

## Evidências observadas

| Item | Resultado observado | Interpretação segura |
|---|---|---|
| REST do projeto | Consultas `GET` de schema responderam | O endpoint configurado está alcançável; isso não comprova autenticidade de toda a configuração nem acesso administrativo |
| `fiscal_configurations` | Campos de NF-e de homologação e natureza da operação responderam; `nfce_environment`, `nfce_production_series`, `nfce_production_next_number` e `nfce_production_enabled_at` retornaram `42703` | Campos previstos pela migration mais recente não estão presentes na estrutura consultada |
| `fiscal_documents` | Campos NF-e `danfe_storage_path`, `danfe_sha256` e `authorization_attestation_hash` responderam; `danfce_storage_path` e `danfce_sha256` retornaram `42703` | A parte NFC-e do schema mais recente não está presente na estrutura consultada |
| `cash_register_sessions` e `cash_register_movements` | Colunas definidas em `202612200002_cash_register_sessions.sql` responderam | Evidência positiva de disponibilidade dessas estruturas; não prova histórico nem políticas |
| `sale_idempotency_requests` | Colunas definidas em `202612200003_sales_idempotency.sql` responderam | Evidência positiva de disponibilidade dessa tabela; RPCs e grants continuam sem verificação |
| `product_nfe_sales_profiles` | Colunas consultadas responderam | Evidência positiva de disponibilidade do perfil tributário NF-e |
| `product_nfe_sales_profile_revisions` | HTTP 401/`42501` com chave anon | Compatível com a revogação de acesso anon prevista na migration; não confirma a permissão de `authenticated` |
| `incoming_fiscal_documents` e `fiscal_dfe_sync_state` | HTTP 401/`42501` com chave anon | Compatível com acesso limitado a `authenticated`; estrutura e grants autenticados continuam sem verificação |
| `fiscal-documents` e `fiscal-certificates` | Consulta de bucket pela chave anon respondeu HTTP 400 “Bucket not found”; listagem anon não retornou buckets | Buckets não estão acessíveis por essa consulta. Confirmar no catálogo do Storage com acesso administrativo |
| `nfce-authorized-result` | `OPTIONS` HTTP 404 | Endpoint não disponível nesse projeto/rota durante a auditoria; provável ausência de deploy, a confirmar no Dashboard |
| `nfe-authorized-result` | `OPTIONS` HTTP 200, métodos `POST, OPTIONS` | Gateway/rota está disponível; não comprova execução bem-sucedida nem presença de secrets |
| Secrets | Não consultados; não há token administrativo disponível | Presença e valores permanecem não verificados. Nenhum segredo foi impresso |
| Histórico de migrations | CLI 3.7.0: todas as 32 versões locais têm campo `remote` vazio | Nenhuma versão local está registrada como aplicada; objetos de schema existentes indicam provável drift/manual SQL e impedem reaplicação cega |
| Histórico autenticado mais recente | `supabase migration list --remote`: 32 versões sem registro remoto | Confirma o estado do histórico; não prova ausência física do SQL |
| Backups/PITR | `supabase backups list`: `backups: []`, `pitr_enabled: false` | Nenhum backup físico listado; PITR desabilitado |
| Dump do catálogo | Falhou por permissão negada no socket Docker | O catálogo completo continua sem evidência; nenhum SQL remoto foi alterado |
| RPCs, RLS e grants | Não consultados em `pg_catalog` | Existência, definições e privilégios permanecem não verificados |

### Cuidados ao interpretar as respostas

- `HTTP 200` com `limit=0` comprova somente que a consulta de schema foi aceita;
  não prova que há linhas, que a RLS está habilitada ou que usuários autenticados
  têm o acesso pretendido.
- `42501` com a chave anon não significa necessariamente falha: as migrations
  locais restringem tabelas fiscais e de auditoria a usuários autenticados.
- `PGRST205` na consulta experimental a `nfe_sales_profile_history` não deve ser
  tratado como tabela ausente. A migration cria
  `product_nfe_sales_profile_revisions`; o nome usado pela consulta
  `diagnostics/supabase-final/audit_supabase.sql` não corresponde ao nome real.
- Foram corrigidas durante a análise consultas de verificação que inicialmente
  usavam campos não definidos nas migrations, como `status` em
  `cash_register_sessions` e `document_type`/`xml_content` em
  `incoming_fiscal_documents`. Esses erros de consulta não são evidência de
  divergência remota.

### Snapshot de schema compartilhado

O snapshot SQL compartilhado depois da primeira versão deste relatório reforça
as evidências de schema:

- Mostra estruturas para caixa, idempotência, histórico de perfis NF-e,
  distribuição DFe, pagamentos/contas e os campos de autorização NF-e.
- Em `fiscal_configurations`, mostra `nfe_homologation_enabled_at`,
  `nfe_homologation_enabled_by` e `nfe_nature_operation`, mas não mostra os
  campos NFC-e de produção adicionados em `202612210001`.
- Em `fiscal_documents`, mostra `danfe_storage_path`, `danfe_sha256` e
  `authorization_attestation_hash`, mas não mostra `danfce_storage_path` nem
  `danfce_sha256`.
- Também não mostra `public.store_discount_limits`, criada pela
  `202612200008_role_discount_limits.sql`. A ausência no snapshot é uma lacuna
  adicional a confirmar no catálogo, não prova isolada de que a migration não
  foi executada.

Isso é compatível com a divergência observada nas consultas REST e torna a
ausência das colunas NFC-e no schema compartilhado uma evidência adicional.
Ainda assim, o snapshot não contém histórico de migrations, definições de RPC,
índices, triggers, policies ou grants; portanto, não resolve essas verificações.

O próprio snapshot declara ser apenas contexto e alerta que a ordem/validade das
constraints pode não ser preservada. Há constraints compostas representadas
como constraints separadas com nomes repetidos, por exemplo em `products` e
`sales`. **Não execute esse texto como SQL ou migration.** Para validar essas
relações, consulte a definição real no catálogo PostgreSQL.

## Comparação com migrations locais

O repositório contém 32 arquivos em `supabase/migrations/`. A CLI consultou o
projeto de produção e não encontrou registro remoto para nenhuma das 32
versões. Portanto, **para o histórico de migrations, todas as 32 estão sem
registro remoto**. A saída, sozinha, não distingue SQL nunca executado de SQL
executado manualmente ou de histórico apagado.

A API e o snapshot deram evidência positiva de partes associadas às migrations
de caixa, idempotência, perfis tributários e autorização NF-e. O snapshot não
mostra `store_discount_limits`; e as colunas NFC-e de
`202612210001_nfce_production_readiness.sql` também não foram encontradas.
Assim, não há base para inferir que todas as versões foram manualmente aplicadas.

### Divergência relevante observada

`202612210001_nfce_production_readiness.sql` define, entre outros elementos:

- `fiscal_configurations.nfce_environment`;
- `fiscal_configurations.nfce_production_series`;
- `fiscal_configurations.nfce_production_next_number`;
- `fiscal_configurations.nfce_production_enabled_at`;
- `fiscal_documents.danfce_storage_path`;
- `fiscal_documents.danfce_sha256`;
- RPCs de reserva, transmissão e registro NFC-e.

As seis colunas consultadas acima não foram encontradas. A migration está sem
registro no histórico e é candidata a conter alterações necessárias. Contudo,
não a aplique isoladamente nem faça `db push`: o histórico vazio torna todas as
32 versões pendentes para a CLI e há objetos preexistentes.

`202612200008_role_discount_limits.sql` também está sem registro e sua tabela
`store_discount_limits` não aparece no snapshot. Confirme se a tabela existe no
catálogo PostgreSQL antes de decidir se essa migration deve ser aplicada ou se
seu baseline precisa ser reconciliado.

As migrations `202612180005_companies_fiscal.sql` e
`202612180024_nfe_sales_tax_and_documents.sql` definem, respectivamente, os
buckets privados `fiscal-certificates` e `fiscal-documents`. As consultas
disponíveis não localizaram esses buckets pela API anon. Verificar no Dashboard
se foram removidos, se a consulta está sendo restringida ou se a configuração
de Storage diverge.

O histórico remoto foi consultado; a conclusão exata é que todas as 32 versões
estão sem registro. Quais migrations têm efeitos de schema efetivamente
ausentes ainda depende da comparação de catálogo completa. Não trate os 32
registros ausentes como autorização para executar as 32 migrations.

## RPCs e integridade fiscal

Nenhum RPC foi executado. RPCs de reserva, numeração, transmissão e registro
podem alterar dados e não devem ser testados na base real sem uma sessão de teste
e um plano aprovado.

Permanecem sem verificação no catálogo remoto:

- NFC-e: `reserve_nfce_document`, `begin_nfce_transmission`,
  `record_nfce_non_authorized_result`, `record_nfce_authorized_result`,
  `set_nfce_homologation_enabled` e `set_nfce_production_enabled`;
- NF-e: `reserve_nfe_homologation_document` e
  `record_nfe_homologation_result`;
- idempotência comercial: `reserve_sale_idempotency_request`,
  `finalize_sale`, `finalize_credit_sale` e `get_sale_request_result`;
- assinatura e segurança das funções (`SECURITY DEFINER`, `search_path`),
  sobrecargas antigas que aceitem senha A1 e grants por role.

As Edge Functions locais validam XML, chave, ambiente, protocolo, certificado e
atestação antes da persistência. Essa leitura de código local não comprova que
as mesmas versões estejam implantadas nem que as RPCs e o bucket requeridos
existam remotamente.

## RLS, grants e Storage

Não foi possível consultar `pg_class`, `pg_policies`, `pg_proc`,
`information_schema` ou `storage.objects` diretamente. Portanto:

- não há confirmação de RLS habilitada/forçada para cada tabela;
- não há confirmação das expressões `USING`/`WITH CHECK`;
- não há confirmação dos grants de `anon`, `authenticated` e `service_role`;
- não há confirmação das policies de leitura, inserção ou remoção no Storage;
- não há confirmação de que o bucket seja privado nem de limite/tipos de
  conteúdo.

Não abra buckets como públicos para contornar os resultados. Os XMLs e DANFEs
devem continuar protegidos por políticas de associação à loja e por paths
isolados por `store_id`.

## Edge Functions e secrets

O preflight confirma a disponibilidade da rota NF-e no gateway, mas não executa
validações, autenticação JWT, gravação em Storage ou persistência via RPC. A rota
NFC-e precisa ser confirmada no painel de Functions; a resposta 404 é bloqueio
para o caminho testado.

O código local das funções espera, no mínimo, `SUPABASE_URL`,
`SUPABASE_ANON_KEY` e `SUPABASE_SERVICE_ROLE_KEY`. A auditoria não inspecionou
nem expôs os valores. No Dashboard, confirme apenas a presença, sem copiar
valores para logs ou relatórios. A chave `service_role` não pode ser colocada no
frontend, no Electron ou no instalador.

## O que está correto / o que falta

### Evidência positiva

- Estruturas de caixa, idempotência e perfil tributário responderam com as
  colunas esperadas nas consultas feitas.
- Parte das colunas de NF-e e mecanismos de atestação está disponível.
- A rota de gateway `nfe-authorized-result` está acessível ao preflight.
- Nenhuma alteração remota foi feita.

### Pendente ou divergente

- Confirmar e reconciliar a migration
  `202612210001_nfce_production_readiness.sql`; colunas essenciais não foram
  encontradas.
- Confirmar se `nfce-authorized-result` está implantada no projeto certo.
- Confirmar existência e configuração dos dois buckets privados esperados.
- Comparar as 32 migrations locais ao histórico remoto completo.
- Verificar tabelas/colunas, constraints, índices, triggers, RPCs, RLS e grants
  diretamente no catálogo.
- Verificar presença dos secrets no Dashboard sem revelar seus valores.
- Validar o fluxo de autorização somente em homologação, com fixture controlada;
  não houve envio de documento fiscal nesta auditoria.

## Plano seguro para concluir

1. No Dashboard, confirme o projeto correto e consulte Database → Migrations ou
   a tabela `supabase_migrations.schema_migrations`. Compare o histórico com os
   32 arquivos locais; não execute SQL nesta etapa.
2. Abra Database → Tables e confirme as colunas de
   `fiscal_configurations`, `fiscal_documents`, `product_nfe_sales_profiles`,
   `product_nfe_sales_profile_revisions`, `sale_idempotency_requests`,
   `cash_register_sessions`, `cash_register_movements`,
   `incoming_fiscal_documents` e `fiscal_dfe_sync_state`.
3. Inspecione Policies/RLS e grants para as roles anon, authenticated e
   service_role; verifique também os privilégios das RPCs antigas relacionadas
   a senhas A1.
4. Em Storage, confirme a existência dos buckets privados
   `fiscal-certificates` e `fiscal-documents`, limites e policies por loja.
5. Em Edge Functions, confirme versão/deploy e configuração JWT das funções
   `nfe-authorized-result` e `nfce-authorized-result`.
6. Em Edge Function Secrets, confirme a presença dos nomes requeridos pelo
   código; nunca copie nem compartilhe os valores.
7. Se preferir auditoria SQL, disponibilize uma conexão PostgreSQL de leitura
   restrita a catálogo. Execute `diagnostics/supabase-final/run-readonly.sh`;
   o script existente não consulta o histórico de migrations, então inclua uma
   leitura separada, por exemplo:

   ```sql
   select version, name
   from supabase_migrations.schema_migrations
   order by version;
   ```

   Não execute migrations nem funções de escrita. Não compartilhe URL de conexão,
   senha, service role, dados de clientes, conteúdo do Vault, certificados ou
   XML fiscal.
8. Após coletar essas evidências, apresente um plano de mudança separado,
   incluindo backup/restauração testada, migrations exatas, impacto e rollback.
   Nenhuma mudança remota deve ocorrer sem confirmação explícita.

## Risco de perda de dados

Não foi feita análise suficiente do histórico nem dos dados para estimar impacto
ou risco de perda. Nenhuma alteração ou exclusão foi executada. Antes de
qualquer migration, confirme backup recuperável e compare cada migration com o
schema remoto real; em particular, verifique constraints, dados antigos e
triggers fiscais.

## Testes executados

- Consultas REST `GET` com `limit=0` para tabelas e colunas, sem retorno de
  registros.
- `npx --yes supabase --version` e `npx --yes supabase migration list --linked`;
  CLI 3.7.0 retornou as 32 versões locais sem correspondência remota. A saída
  reportou inicialização de login role, ressalvada acima.
- Consulta de metadados dos buckets `fiscal-documents` e
  `fiscal-certificates`.
- Preflight `OPTIONS` das duas Edge Functions.
- Inspeção local das migrations, verificadores e código-fonte das Edge
  Functions.

Não foram executados: migrations, RPCs, chamadas POST às Edge Functions,
emissões fiscais, acesso ao Vault, consulta de secrets, leitura de linhas de
negócio ou operações de escrita.
