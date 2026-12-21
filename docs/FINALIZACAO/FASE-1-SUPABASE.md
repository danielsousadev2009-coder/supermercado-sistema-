# Fase 1 — Supabase e Banco de Dados

Data: 21/12/2026

## Status geral

**BLOQUEADO** para conclusão remota. Esta fase foi executada apenas em modo
somente leitura contra o projeto configurado no frontend e com credenciais
públicas disponíveis localmente. Nenhuma migration foi aplicada e nenhum dado
foi alterado.

Nenhum `service_role`, senha, secret ou certificado foi registrado neste
documento.

## 1. Identificação do projeto

- Host configurado: `jqcbwpxcprkcgslsahrx.supabase.co`
- Ref configurado no frontend: `jqcbwpxcprkcgslsahrx`
- Ref em `supabase/.temp/project-ref`: `jqcbwpxcprkcgslsahrx`
- Resultado: host, ref do frontend e metadata local coincidem.
- Isso identifica o projeto configurado, mas não comprova que é o projeto
  esperado pelo comércio sem confirmação empresarial.

Auth health com a chave pública configurada:

- HTTP 200.
- O health HTTP não prova login, RLS, grants ou operação de banco.

## 2. Probes REST públicos

As seguintes tabelas responderam HTTP 200 com `limit=0` neste probe:

- `stores`
- `store_members`
- `products`
- `sales`
- `fiscal_configurations`
- `fiscal_documents`
- `cash_register_sessions`
- `cash_register_movements`
- `sale_idempotency_requests`

As respostas foram arrays JSON. Isso indica que essas relações estavam visíveis
no cache/endpoint no momento do probe e não estavam retornando PGRST205. Não
prova:

- Existência física no PostgreSQL;
- Tabelas expostas no schema correto;
- RLS correto;
- Permissões adequadas para usuário autenticado;
- Integridade, constraints, triggers ou índices;
- Operação ponta a ponta.

Os três nomes associados anteriormente a PGRST205 não retornaram PGRST205
nesta execução:

- `cash_register_sessions`;
- `cash_register_movements`;
- `sale_idempotency_requests`.

Não foi possível determinar se uma configuração anterior mudou, se o cache
foi atualizado ou se este endpoint devolve uma resposta superficial por
permissão/RLS. Portanto, não declarar PGRST205 “resolvido” sem teste
autenticado e catálogo privilegiado.

## 3. RPCs públicas

Chamadas POST públicas de assinatura mínima retornaram PGRST202:

- `reserve_nfe_homologation_document`
- `set_nfe_homologation_enabled`
- `save_nfe_nature_operation`
- `save_nfe_connection_profile`

PGRST202 pode refletir RPC ausente, não encontrada pelo cache ou não
executável de modo anônimo visível. Os argumentos vazios usados no probe não
devem ser interpretados como execução válida das RPCs. Uma RPC encontrada mas
bloqueada/oculta para `anon` pode não ser distinguida por esta chamada pública.

Conclusão: as RPCs não foram validadas remotamente neste probe. É necessária
uma sessão autenticada de owner/usuário autorizado e/ou catálogo privilegiado.

## 4. Ferramentas disponíveis

- Docker encontrado.
- `psql` não encontrado.
- Supabase CLI não encontrado no PATH.
- Não foi possível executar `diagnostics/supabase-final/run-readonly.sh`.
- O pacote SQL existe localmente e é adequado para execução por um responsável
  com acesso autenticado ao PostgreSQL, mas não foi executado nesta sessão.
- Docker não foi usado contra produção e não se confirmou um ambiente isolado.

## 5. Histórico de migrations

Há 30 migrations locais. O estado remoto não pode ser convertido em matriz
confiável sem catálogo/histórico autenticado.

Estados desta fase:

| Migration/área | Estado remoto | Evidência | Ação necessária |
|---|---|---|---|
| 001–003 | Não verificável | Arquivos locais e probes públicos não-autenticados | Confirmar catálogo/histórico |
| 002–003 caixa/idempotência | Não verificável; relações REST 200 neste probe | Cache/REST não basta | Testar catálogo, grants, RLS e RPCs |
| 004 guard NF-e | Não verificável | Local corrigido; RPC pública PGRST202 | Confirmar função remota por catálogo/sessão |
| 005 protocolo | Não verificável | Arquivo local | Confirmar constraint remota |
| 006 homologação | Não verificável | RPC PGRST202 no probe público | Confirmar funções/grants/constraint |
| 007 A1 RPC | Não verificável | Arquivos/verificadores locais | Confirmar overcargas/grants/schema privado |
| 026 gate homologação | Não verificável | Arquivo local | Confirmar trigger/função |
| 027 perfis fiscais | Não verificável | Arquivo local | Confirmar colunas/RLS |
| 005–011, 016–027, 028–030 | Não verificável | Só existência local | Comparar catálogo/histórico |

Estados permitidos não usados indevidamente:

- Confirmada aplicada: NÃO utilizada.
- Confirmada pendente: NÃO utilizada sem catálogo.
- Divergente: NÃO utilizada sem comparação.
- Não verificável: usada.

## 6. Lacunas e dependências

- Lacunas de numeração 012–015 permanecem no diretório local.
- Não há confirmação de histórico remoto.
- Não há credencial de usuário autenticado fornecida para esta auditoria.
- Não há acesso ao catálogo PostgreSQL.
- Não há backup testado nesta fase.
- Não há ambiente isolado confirmado.

## 7. Vault e RPCs A1

- Os scripts locais de auditoria agregada existem em
  `supabase/verification/audit_legacy_a1_vault.sql` e
  `verify_nfe_local_certificate_only.sql`.
- Não foram executados contra PostgreSQL nesta máquina.
- Nenhum valor de Vault foi consultado ou registrado.
- Migration 007 existe localmente, mas não se afirma aplicada ou efetiva.
- O PGRST202 das RPC públicas não prova ausência definitiva das funções antigas.

## 8. Segurança e integridade

Não verificadas nesta fase:

- RLS em tabelas relevantes.
- Policies por role e isolamento de lojas.
- Grants de tabelas/RPC.
- Integridade referencial.
- Índices e constraints reais.
- Triggers reais.
- Permissões de `authenticated`, `anon` e `service_role`.
- Existência de sobrecargas antigas A1.
- Funções capazes de aceitar/armazenar senhas.
- Vault e segredos históricos.

Não há evidência segura para declarar o banco aprovado.

## 9. Plano seguro de aplicação — não executado

1. Responsável confirma que o ref `jqcbwpxcprkcgslsahrx` é o projeto correto.
2. Responsável cria backup recuperável e testa restauração.
3. Em ambiente autenticado, executa catálogo somente leitura e compara com as
   30 migrations locais.
4. Confirma PGRST205 diretamente no PostgreSQL/PostgREST.
5. Identifica exatamente migrations pendentes/divergentes.
6. Em cópia isolada, aplica somente a lista pendente autorizada e executa
   smoke/verificadores.
7. Após aprovação, responsável autorizado aplica no projeto correto,
   uma vez, com backup e plano de rollback.
8. Refrescar/recarregar cache só se o catálogo confirmar relações/tabelas e
   a configuração exigida.

Comandos preparados, mas não executados:

```bash
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 \
  -f diagnostics/supabase-final/audit_supabase.sql
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 \
  -f diagnostics/supabase-final/verify_migrations.sql
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 \
  -f diagnostics/supabase-final/verify_a1_rpc.sql
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 \
  -f diagnostics/supabase-final/audit_vault.sql
```

Não executar migrations pelo pacote somente leitura.

## Agentes

- DB/Supabase: probes REST e auditoria preparada.
- Security Reviewer: não foi possível concluir revisão remota sem catálogo.
- Tech Lead: consolidação desta fase.

## Arquivos analisados

- `apps/web/.env.local` apenas para identificar URL/ref e preparar probes;
  valores não registrados.
- `supabase/.temp/project-ref`.
- `diagnostics/supabase-final/*`.
- `supabase/migrations/*.sql`.
- `supabase/verification/*`.

## Arquivos modificados

- Nenhum código ou migration.
- Criado: `docs/FINALIZACAO/FASE-1-SUPABASE.md`.

## Funcionalidades preservadas

Nenhuma funcionalidade foi alterada.

## Problemas encontrados

- Nenhum PGRST205 para três tabelas nesta execução pública atual, mas o estado
  não está comprovado.
- RPC públicas relevantes retornaram PGRST202 no probe público.
- Falta catálogo PostgreSQL/autenticação suficiente.
- Não há psql/Supabase CLI no ambiente atual.

## Correções realizadas

Nenhuma. Não existe autorização ou evidência para aplicar migrations.

## Testes executados

- Auth health público com chave pública: HTTP 200.
- REST `limit=0` para tabelas operacionais/fiscais: HTTP 200.
- PGRST205 probes das três tabelas: sem PGRST205 nesta execução.
- RPC POST público mínimo: PGRST202.
- Comparação do host/ref frontend com metadata local.

## Testes não executados

- Catálogo PostgreSQL.
- Sessão autenticada de usuário autorizado.
- RLS/policies/grants/triggers/constraints.
- Smoke SQL.
- Vault agregado.
- Execução de migrations.

## Dependências externas

- Responsável pelo projeto Supabase.
- Confirmação de projeto correto.
- Sessão PostgreSQL ou acesso seguro de diagnóstico.
- Backup e autorização para qualquer alteração.

## Riscos restantes

- Confundir REST 200 com banco operacional.
- Confundir PGRST202 público com RPC ausente definitiva.
- Aplicar migrations às cegas.
- Executar 004 corrigido antes de confirmar a versão remota.
- Exposição ou uso indevido de credenciais administrativas.

## Status

**BLOQUEADO:** o projeto está identificado localmente e probes públicos
passaram parcialmente, mas não há evidência autenticada suficiente para
aprovar migrations, RPCs, RLS, grants, Vault ou PGRST205.
