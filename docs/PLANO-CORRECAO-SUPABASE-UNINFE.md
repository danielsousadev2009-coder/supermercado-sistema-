# Plano controlado de correção — Supabase e UniNFe

## Status e limites

Este é um plano, não uma execução de correção. Nenhuma migration foi aplicada,
nenhuma Edge Function foi implantada, nenhum bucket foi criado e nenhum dado
de negócio foi alterado. A consulta de histórico pela CLI reportou
`Initialising login role...`; não foi possível confirmar se criou/renovou um
role temporário de conexão, então não afirmo que nenhuma mudança transitória
de autenticação ocorreu.

O comando global `supabase`, `psql`, `pg_dump` e `pg_restore` não estão
instalados. A CLI oficial 3.7.0, executada por `npx` com a senha PostgreSQL
carregada do `.env.local` (ignorado pelo Git), confirmou novamente as 32
migrations sem registro remoto. `supabase backups list` retornou lista vazia e
`pitr_enabled=false`; não há backup recuperável confirmado. O comando de dump
do catálogo falhou por falta de permissão no socket Docker, e nenhum dump foi
gerado. A inspeção remota de estatísticas confirmou tabelas operacionais e
dados de negócio sem ler linhas.

Nenhuma migration, RPC de escrita, Edge Function, bucket ou dado foi alterado.
Uma consulta CLI anterior incluiu `Initialising login role...`; não foi
possível confirmar se essa tentativa inicial criou/renovou role temporário.

## Veredito sobre as migrations faltantes

O repositório contém 32 migrations:

```text
202612170001_initial.sql
202612170002_auth_bootstrap.sql
202612170003_product_operations.sql
202612170004_sales.sql
202612180005_companies_fiscal.sql
202612180006_existing_company_completion.sql
202612180007_nfce_homologation.sql
202612180008_fiscal_provider_status.sql
202612180009_scope_products_to_current_store.sql
202612180010_update_fiscal_vault_secrets.sql
202612180011_fiscal_certificate_update_policy.sql
202612180016_incoming_nfe_distribution.sql
202612180017_default_product_catalog.sql
202612180018_security_hardening.sql
202612180019_import_history_hardening.sql
202612180020_purchases_and_payables.sql
202612180021_store_credit_receivables.sql
202612180022_nfe_connection_setup.sql
202612180023_nfe_connection_profile.sql
202612180024_nfe_sales_tax_and_documents.sql
202612190025_nfe_authorization_security.sql
202612190026_nfe_homologation_emission_gate.sql
202612190027_nfe_sales_profile_review.sql
202612200001_nfe_sales_profile_history.sql
202612200002_cash_register_sessions.sql
202612200003_sales_idempotency.sql
202612200004_nfe_reservation_guard.sql
202612200005_nfe_protocol_format_guard.sql
202612200006_nfe_homologation_activation.sql
202612200007_a1_local_only_rpc.sql
202612200008_role_discount_limits.sql
202612210001_nfce_production_readiness.sql
```

**Resultado preciso do histórico:** as 32 versões listadas acima aparecem sem
registro remoto. Para a CLI, todas estão pendentes. Isso não prova que todos os
objetos físicos estejam ausentes: o snapshot remoto contém tabelas/colunas
compatíveis com muitas delas, indicando schema criado manualmente, migrations
executadas sem histórico ou histórico remoto removido.

Evidência atual:

- A única versão com divergência forte de schema é
  `202612210001_nfce_production_readiness.sql`: seus campos NFC-e
  `nfce_environment`, `nfce_production_series`,
  `nfce_production_next_number`, `nfce_production_enabled_at`,
  `danfce_storage_path` e `danfce_sha256` não aparecem nas consultas/snapshot.
- A tabela `public.store_discount_limits` da migration
  `202612200008_role_discount_limits.sql` também não aparece no snapshot
  compartilhado; confirmar diretamente no catálogo.
- A CLI remota confirmou que não há backup físico listado e que PITR está
  desabilitado. Não aplicar mudanças de produção até obter e testar um backup
  restaurável.
- O dump do catálogo falhou por permissão negada no socket Docker. O diagnóstico
  local foi corrigido para identificar `product_nfe_sales_profile_revisions`,
  `store_discount_limits`, colunas fiscais, histórico e buckets; ainda precisa
  ser executado por uma conexão PostgreSQL autorizada.
- A existência remota dos buckets definidos em `202612180005` e `202612180024`
  não foi comprovada. A busca pública retornou “Bucket not found”, mas isso
  precisa ser conferido no catálogo `storage.buckets` com acesso autorizado.
- O restante do snapshot contém estruturas de várias migrations anteriores,
  mas isso **não confirma** seus efeitos completos.

**Não executar `db push` agora.** Com o histórico remoto vazio para as 32
versões, um push normal tentaria executar a cadeia inteira contra objetos já
existentes. Migrations iniciais podem colidir com policies/tabelas, migrations
posteriores podem modificar bucket metadata e dados, e o CLI pode atualizar
secrets do Vault antes das migrations. Não usar `--include-all` nem
`migration repair` em lote.

### Consultar e reconciliar o histórico

O histórico já foi consultado uma vez. Para reproduzir, usando o `project ref`
confirmado no Dashboard:

```bash
supabase migration list --remote="$PROJECT_REF"
```

O resultado observado tinha as 32 versões locais e `remote` vazio em cada linha.
Isso significa “sem registro de aplicação”, não necessariamente “SQL ausente”.

**Não usar `supabase pull` para esta comparação:** versões atuais da CLI podem
alterar o histórico remoto ao puxar schema.

Somente depois de comparar o catálogo completo contra cada migration pode-se
marcar uma versão como aplicada sem executar seu SQL. Esse comando altera o
histórico remoto:

```bash
supabase migration repair --status applied 202612170001 --remote="$PROJECT_REF"
```

Repetir individualmente apenas para versões cujos efeitos completos (tabelas,
colunas, constraints, funções, grants, RLS, triggers, policies e alterações de
dados) estejam confirmados. Não reparar as 32 em lote. Se houver dúvida,
reconstruir o baseline primeiro em staging.

Depois de reconciliar apenas versões comprovadas, gerar novo dry-run. O push
final só deve ocorrer se ele listar exatamente o conjunto aprovado.

O `supabase/config.toml` local tem `project_id = "supermarket-local"`; não usar
esse identificador como prova do projeto remoto. O alvo deve ser explícito e
confirmado pelo `project ref` no Dashboard.

## Segurança de aplicação da migration NFC-e

`202612210001_nfce_production_readiness.sql` está sem registro remoto e suas
colunas NFC-e não aparecem no snapshot. Pode ser necessária, mas não está
autorizada para execução até a reconciliação do histórico. É aditiva em
colunas, mas não é isenta de risco:

- adiciona colunas com defaults, incluindo ambiente NFC-e homologação e série/
  numeração de produção inicializadas em `1`;
- remove e recria a constraint `nfce_authorization_mode_check`;
- cria índices únicos por chave e por venda ativa, que falham se já houver
  duplicidades e podem bloquear escrita durante a construção;
- remove `create_pending_nfce(uuid)`, que pode falhar se houver dependências e
  também encerra a compatibilidade com clientes antigos que chamem essa RPC;
- cria RPCs de reserva/transmissão/resultado e muda o fluxo fiscal esperado.

Antes de aprovar, executar consultas somente leitura para:

```sql
select version, name
from supabase_migrations.schema_migrations
order by version;

select nfce_authorization_mode, count(*)
from public.fiscal_configurations
group by nfce_authorization_mode;

select access_key, count(*)
from public.fiscal_documents
where document_type = 'nfce' and access_key is not null
group by access_key
having count(*) > 1;

select store_id, sale_id, environment, count(*)
from public.fiscal_documents
where document_type = 'nfce'
  and sale_id is not null
  and status in ('pending', 'transmitting', 'authorized', 'contingency')
group by store_id, sale_id, environment
having count(*) > 1;

select status, environment, count(*)
from public.fiscal_documents
where document_type = 'nfce'
group by status, environment;
```

Também verificar `pg_depend` para dependências de `create_pending_nfce(uuid)`,
documentos pendentes/transmitting/contingency e os contadores atuais. Resolver
qualquer duplicidade ou operação incerta antes de uma migration.

Risco de dados: a migration não contém `DELETE`, mas os índices podem falhar
por dados antigos; defaults de numeração não devem ser interpretados como
numeração autorizada para produção. Executar em janela de manutenção, sem
emissões em andamento. Fazer backup recuperável e testar restauração antes.

### Gate de produção

Não habilitar NFC-e de produção nesta correção. A migration atual termina
`set_nfce_production_enabled(...)` com uma exceção deliberada:

> Local Bridge ainda não valida diretamente a reserva fiscal no Supabase.

Isso é fail-closed. A migração de schema não libera produção; a prioridade é
homologação. Não contornar esse bloqueio com alteração manual de coluna/RPC.

## Edge Function `nfce-authorized-result`

### Compatibilidade local revisada

O fluxo local é coerente no formato:

1. O PDV chama `reserve_nfce_document` e
   `begin_nfce_transmission`.
2. O Electron reconcilia o UniNFe, gera DANFCE e cria atestação assinada com a
   chave local do certificado.
3. O frontend invoca `nfce-authorized-result` com
   `authorizationAttestation` e `danfceBase64`.
4. A função valida usuário/membro, modelo 65, ambiente, chave, série, número,
   CNPJ, protocolo, `nfeProc`, QR Code, assinatura XML e hashes.
5. A função grava XML/DANFCE sem sobrescrever arquivos diferentes e chama
   `record_nfce_authorized_result` com `service_role`.
6. A RPC só deve concluir o registro autorizado após confirmar os arquivos e
   os dados fiscais.

`supabase/config.toml` define `verify_jwt = true` para essa função. Manter
verificação JWT habilitada; não usar `--no-verify-jwt`.

Pontos operacionais para o teste controlado:

- Upload em Storage e atualização no banco não são uma transação única. Se a
  RPC falhar depois dos uploads, podem ficar objetos órfãos; repetir com os
  mesmos bytes é idempotente, mas divergência no mesmo caminho deve falhar e
  ser reconciliada manualmente.
- O teste local validou 8 testes de readiness/adapter; não executou Deno,
  Supabase local, Edge Function implantada ou SEFAZ.
- Fazer primeiro um teste em ambiente de homologação isolado. O preflight
  `OPTIONS` apenas comprova a rota, não a execução, secrets, JWT, Storage ou RPC.
- Nenhuma chamada de teste deve usar produção ou certificado/CSC de produção.

### Secrets necessários

O código da função consulta `SUPABASE_URL`, `SUPABASE_ANON_KEY` e
`SUPABASE_SERVICE_ROLE_KEY`. São variáveis reservadas/fornecidas pelo runtime
Supabase; não são CSC/A1, não se deve tentar cadastrá-las como secrets
personalizados nem copiar `service_role` para o frontend/Electron.

Não há segredo externo adicional declarado pela implementação local. A1 e CSC
permanecem no fluxo local do UniNFe. Confirmar no Dashboard/runtime que as
variáveis de plataforma estão disponíveis; não imprimir valores.

Com acesso de CLI, a listagem de nomes (sem valores) pode ser conferida por:

```bash
supabase secrets list --remote="$PROJECT_REF"
```

Não usar `secrets set` nesta correção sem identificar um segredo realmente
customizado e obter aprovação.

### Deploy futuro — somente após aprovação

Confirmar a versão do arquivo e os secrets, então, na ordem abaixo:

```bash
supabase functions deploy nfce-authorized-result --remote="$PROJECT_REF"
```

O comando acima **implanta remotamente**. Não foi executado. Após deploy,
validar a disponibilidade da rota e, em seguida, um fluxo de homologação
controlado com JWT válido, reserva de teste, XML autorizado de homologação e
documentos sem dados reais. Manter o gate de produção.

## Buckets e policies

As migrations locais já definem:

- `fiscal-documents`: privado, limite 10 MiB, PDF/XML; criado em
  `202612180024_nfe_sales_tax_and_documents.sql`;
- `fiscal-certificates`: privado, limite 2 MiB, MIME de certificado; criado em
  `202612180005_companies_fiscal.sql`.

O fluxo atual NFC-e/NF-e usa `fiscal-documents`. Policies locais finais esperadas:

- leitura de documentos por membros da loja;
- inserção por owner/manager na pasta com `store_id`;
- policies de update/delete dos documentos foram removidas em
  `202612190025_nfe_authorization_security.sql`, favorecendo imutabilidade;
- a Edge Function usa `service_role` para upload e a RPC verifica a existência
  dos objetos.

O código ativo consultado não mostrou uso de `fiscal-certificates`; o A1 está
no fluxo local. Não recriar esse bucket apenas porque consta em migration
antiga. Confirmar no catálogo e no código de todas as versões implantadas antes
de decidir.

Se o histórico confirmar que `202612180005`/`202612180024` foram aplicadas e o
catálogo administrativo provar que um bucket necessário está ausente:

1. não editar migration antiga;
2. criar uma migration nova de reparo;
3. reaproveitar os valores `public=false`, limites e MIME já definidos;
4. recriar somente as policies confirmadas como ausentes, preservando a política
   final de imutabilidade de `fiscal-documents`;
5. revisar o diff em staging antes do push.

Não criar bucket pela API pública, não torná-lo público e não aplicar uma
recriação antes de verificar se há objetos e policies existentes.

## RPCs, grants e RLS esperados no código local

Matriz fiscal relevante para confronto com `pg_proc`, `pg_policies` e grants
remotos:

| RPC | Role prevista | Controle principal |
|---|---|---|
| `reserve_nfce_document(uuid)` | `authenticated` | membro da loja, venda concluída, lock de configuração/numeração e reserva ativa única |
| `begin_nfce_transmission(uuid)` | `authenticated` | membro da loja, reserva `pending`, ambiente e habilitação compatíveis |
| `record_nfce_non_authorized_result(...)` | `authenticated` | membro da loja; não aceita cStat de autorização como rejeição |
| `record_nfce_authorized_result(...)` | `service_role` somente | chave/protocolo/XML/modelo/ambiente/hash/arquivos e reserva são conferidos |
| `set_nfce_homologation_enabled(boolean)` | `authenticated` | owner; cadastro e perfis fiscais revisados |
| `set_nfce_production_enabled(...)` | `authenticated` | owner, mas termina deliberadamente bloqueando produção |
| `reserve_nfe_homologation_document(uuid)` | `authenticated` | owner e homologação |
| `record_nfe_homologation_result(...)` | usuário autenticado e `service_role` conforme status | apenas service role pode confirmar autorização |
| `finalize_sale(...)`, `finalize_credit_sale(...)`, `get_sale_request_result(uuid)` | `authenticated` | wrappers idempotentes; `finalize_sale_core` e a reserva interna não devem ser diretamente executáveis |
| `save_fiscal_configuration`, `save_nfce_configuration`, `save_nfe_connection_profile` | `authenticated` | wrappers sem parâmetro de senha A1; funções Vault antigas em `zenira_private` revogadas |

Conferir também as demais RPCs comerciais/caixa/estoque/compras das 32 migrations,
incluindo `current_store_id`, `adjust_product_stock`, `open_cash_register`,
`close_cash_register`, `receive_purchase` e funções de recebimento/pagamento.
Executar somente a leitura do catálogo; não chamar RPCs mutáveis em produção.

Expectativas de RLS/grants:

- `fiscal_configurations`: leitura limitada ao proprietário e gravação através
  de RPCs controladas;
- `fiscal_documents`: leitura limitada a membros da loja; mutações diretas
  negadas a `authenticated`, com gravação fiscal por RPC;
- `sale_idempotency_requests`: RLS habilitada e acesso direto revogado; wrappers
  de venda usam funções `SECURITY DEFINER` com `search_path` fixo;
- `incoming_fiscal_documents` e estado DFe: leitura autenticada por loja, sem
  acesso anon;
- `product_nfe_sales_profiles` e revisões: isolamento por loja e gestão
  limitada a owner/manager;
- funções de autorização fiscal: `service_role` apenas onde indicado; nunca
  conceder `record_nfce_authorized_result` ao cliente autenticado.

O snapshot de tabelas não prova nenhuma dessas policies ou grants. Comparar a
definição remota completa com cada migration, verificando sobrecargas antigas,
owner das funções, `SECURITY DEFINER`, `search_path`, RLS habilitada e policies
duplicadas/permissivas.

O script local [audit_supabase.sql](../diagnostics/supabase-final/audit_supabase.sql)
serve de base para leitura de catálogo, mas contém o nome incorreto
`nfe_sales_profile_history`; a migration real cria
`product_nfe_sales_profile_revisions`. Não interpretar esse falso negativo como
ausência remota.

## Backup, restauração e rollback

Antes de qualquer alteração aprovada:

1. Confirmar backup recente em Dashboard → Database → Backups e, se possível,
   PITR.
2. Fazer backup lógico separado e validar que pode ser lido:

   ```bash
   pg_dump --format=custom --no-owner --no-acl \
     --file="$BACKUP_FILE" "$DATABASE_URL"
   pg_restore --list "$BACKUP_FILE" > "$BACKUP_LIST"
   ```

   Disponibilizar `DATABASE_URL` e `.pgpass` de forma segura, sem passar senha
   em texto no histórico do shell. Restaurar/testar somente em projeto
   descartável/isolado antes de confiar no backup.
3. Exportar separadamente os objetos fiscais do Storage necessários. Backup de
   banco não contém os bytes de arquivos do Storage.
4. Guardar o commit/hash dos arquivos de Edge Function e a lista de nomes dos
   secrets; nunca exportar valores para o relatório.
5. Durante uma janela de manutenção, impedir novas tentativas fiscais e
   confirmar zero documentos `pending`, `transmitting` ou `contingency`.

Rollback:

- Se falhar antes do commit da migration, interromper e guardar o erro; não
  marcar a versão como aplicada.
- Se a migration tiver sido aplicada e houver defeito, **não executar o arquivo
  antigo ao contrário nem apagar tabelas/colunas fiscais**. Preferir uma nova
  migration corretiva e testar em staging.
- Restaurar o banco inteiro somente como último recurso, com aprovação explícita,
  plano de downtime e consciência de que restauração pode perder vendas/
  documentos posteriores ao ponto de backup.
- Edge Function: redeploy da versão anterior arquivada do código, mantendo
  JWT ativo. Não apagar função nem secrets como rollback.
- Storage: não apagar buckets/objetos em rollback; ajustar metadata/policies por
  migration corretiva e manter cópia dos objetos.

## Sequência proposta após aprovação explícita

1. Instalar/validar Supabase CLI e PostgreSQL client no ambiente de execução.
2. Confirmar o projeto e `PROJECT_REF` no Dashboard.
3. Rodar `supabase migration list --remote="$PROJECT_REF"` e o dump read-only
   de catálogo; reconciliar as 32 versões vazias com os efeitos reais de cada
   migration. Não usar `supabase pull`.
4. Rodar preflight de duplicidades, pendências fiscais e dependências da RPC
   antiga.
5. Confirmar backup e restauração isolada; parar o fluxo fiscal durante a janela.
6. Resolver o baseline em staging primeiro. Em produção, executar
   `supabase migration repair` apenas para versões comprovadamente aplicadas;
   depois, `db push` **somente se** o dry-run listar exatamente o conjunto
   aprovado e nenhuma versão inesperada.
7. Conferir novamente colunas, constraints, RPCs e grants.
8. Reconciliar `fiscal-documents` somente se `storage.buckets` provar ausência e
   o histórico confirmar que as migrations que deveriam criá-lo já foram
   aplicadas. Não criar `fiscal-certificates` sem comprovar uso atual.
9. Conferir variáveis de runtime e implantar somente
   `nfce-authorized-result`; manter `verify_jwt=true`.
10. Rodar smoke test autenticado em homologação e verificar reserva,
    transmissão UniNFe, reconciliação, XML assinado/protocolado, QR Code,
    upload imutável, RPC e DANFCE.
11. Confirmar que produção segue bloqueada. Só retomar homologação depois de
    reconciliação e backup dos resultados.

## Comandos da etapa de aplicação futura

Estes comandos não foram executados. No estado atual, **não executar o push**.
O CLI 3.7.0 informa que `db push` pode atualizar secrets do Vault antes das
migrations; `--skip-vault` deve ser usado para impedir essa alteração. O push
altera o banco e requer aprovação explícita e revisão do dry-run:

```bash
supabase migration list --remote="$PROJECT_REF"
supabase db push --remote="$PROJECT_REF" --dry-run --skip-vault

# Apenas após baseline reconciliado e aprovação do conjunto exato:
supabase db push --remote="$PROJECT_REF" --skip-vault

# Apenas após schema/bucket/secrets estarem verificados e aprovados:
supabase functions deploy nfce-authorized-result --remote="$PROJECT_REF"
```

Não executar `db push` enquanto as 32 versões estiverem sem registro; ele não
escolhe uma migration individual e tentaria a cadeia inteira. Nunca acrescentar
`--yes` para contornar o prompt. `--skip-vault` evita atualizações do Vault a
partir da configuração local, mas não substitui backup nem aprovação do schema.

## Validação local executada

Comando:

```bash
node --test apps/desktop/test/nfce-production-readiness.test.cjs \
  apps/desktop/test/uninfe-adapter.test.cjs
```

Resultado: 8 testes passaram. Eles cobrem regras estáticas do fluxo NFC-e e
comportamento local do adaptador; não comprovam deploy, RPC remoto, Storage,
credenciais, SEFAZ ou autorização fiscal real.

Fontes oficiais para os comandos e limites:

- [Supabase CLI — migration list](https://supabase.com/docs/reference/cli/supabase-migration-list)
- [Supabase CLI — db push](https://supabase.com/docs/reference/cli/supabase-db-push)
- [Supabase CLI — functions deploy](https://supabase.com/docs/reference/cli/supabase-functions-deploy)
- [Supabase CLI — secrets list](https://supabase.com/docs/reference/cli/supabase-secrets-list)
- [Supabase — database backups](https://supabase.com/docs/guides/platform/backups)
- [Supabase — Edge Functions limits](https://supabase.com/docs/guides/functions/limits)
