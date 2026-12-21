# Fase 1.1 — Diagnóstico de Acesso ao Supabase

Data: 21/12/2026

## Objetivo

Determinar quais informações e acessos administrativos mínimos são
necessários para comparar o projeto remoto com as migrations locais e
validar PGRST205, sem alterar dados ou estrutura.

Nenhum secret foi solicitado, registrado ou impresso.

## Relatórios lidos integralmente

- `docs/FINALIZACAO/FASE-0-AUDITORIA.md`
- `docs/FINALIZACAO/FASE-1-SUPABASE.md`
- `ZENIRA-STATUS-GERAL.md`

Os relatórios foram atualizados em momentos próximos, mas podem estar
desatualizados em relação ao estado remoto.

## O que foi possível verificar

### Identidade configurada

- Frontend: `jqcbwpxcprkcgslsahrx.supabase.co`
- Ref local: `jqcbwpxcprkcgslsahrx`
- Metadata de projeto local: nome `zenira supermercado`
- Ref da metadata: `jqcbwpxcprkcgslsahrx`
- Resultado: frontend e metadata local apontam para o mesmo ref.
- Limitação: não há confirmação empresarial independente de que este é o
  projeto contratado/correto.

### Estado público

- Auth health com chave pública: HTTP 200.
- REST público `limit=0` respondeu HTTP 200 para lojas, membros, produtos,
  vendas, fiscal e os três nomes associados anteriormente a PGRST205.
- Nenhum PGRST205 apareceu neste probe público atual para:
  - `cash_register_sessions`
  - `cash_register_movements`
  - `sale_idempotency_requests`
- RPC públicas mínimas relevantes responderam PGRST202 no probe público.

Esses resultados não comprovam banco pronto, tabela física ou RPC funcional.

### Acesso já autorizado/configurado no ambiente

Configurado localmente:

- Chave pública/anon do frontend em `.env.local`, usada apenas em probes.
- Metadata local de projeto/CLI em `supabase/.temp/`.
- Referência ao projeto no pooler, mas sem credencial utilizável registrada.

Não configurado ou não encontrado:

- Supabase CLI no `PATH`.
- Arquivo de access token do Supabase CLI.
- Variáveis de ambiente PostgreSQL/Supabase administrativas no shell.
- `psql`.
- Sessão autenticada de usuário da aplicação disponível para diagnóstico.
- Credencial PostgreSQL utilizável sem segredo.
- Evidência de login administrativo já autorizado.

O arquivo `supabase/.temp/cli-latest` não é o CLI executável, é metadata
texto. `supabase/.temp/linked-project.json` indica que o projeto já foi
vinculado em algum momento, mas não demonstra sessão atual ou permissões.

## Verificações que falharam ou não foram possíveis

| Verificação | Motivo | Acesso mínimo faltante |
|---|---|---|
| Histórico remoto de migrations | Sem catálogo/histórico autenticado e sem CLI ativo | Sessão administrativa ou SQL com leitura do histórico |
| Tabelas/colunas reais | REST não substitui pg_catalog | SQL read-only ao catálogo |
| Functions/RPCs | PGRST202 público é inconclusivo e não há sessão owner/authenticated | Sessão PostgreSQL ou usuário autenticado autorizado |
| Policies/RLS/grants | APIs públicas não revelam catálogo completo | SQL read-only a pg_policies e privilégios |
| Schemas/PostgREST | Não há acesso à configuração administrativa | SQL/read-only ou painel administrativo |
| Tabelas caixa/idempotência | REST 200 não distingue físico/exposição/cache/RLS | Catálogo + grants + PostgREST |
| Vault A1 agregado | Sem privilégio e scripts não executados | Conta responsável com acesso somente a metadados agregados |
| Migration 004 remoto | RPC pública PGRST202 não confirma nem refuta | Catálogo/definição da RPC |
| Migrations 005–007/026 | Sem catálogo/remoto | Catálogo/definição/constraints/triggers |

## Acesso mínimo necessário

Preferência: o responsável do projeto executa os scripts por uma sessão
Supabase SQL Editor/conta administrativa autorizada e entrega somente os
resultados agregados.

Não é necessário compartilhar `service_role`, senhas, PFX ou tokens no chat.

O responsável precisa conseguir:

1. Confirmar o projeto correto.
2. Ler:
   - `pg_catalog` e `information_schema`;
   - histórico de migrations disponível no projeto;
   - funções/procedimentos e argumentos;
   - policies RLS;
   - grants/ACL;
   - constraints, triggers, índices e tabelas;
   - configuração de exposure ao PostgREST, se disponível;
   - metadados agregados do Vault, sem valores/secrets.
3. Executar somente SELECT/consultas e os scripts read-only deste repositório.
4. Não fornecer service_role ao frontend, Electron ou chat.

Alternativa técnica:

- Uma conta PostgreSQL somente leitura específica, com permissões mínimas ao
  catálogo e metadados necessários, em ambiente protegido.
- Evitar conceder `pg_read_all_data`, que dá acesso amplo aos dados reais.
- Se for necessário executar scripts como usuário, o responsável faz a
  execução e fornece o relatório; não é necessário enviar senha ao chat.

Para o histórico de migrations, o acesso mínimo pode ser o SQL Editor do
projeto ou CLI autenticado do responsável. Não presumir que tabelas como
`supabase_migrations.schema_migrations` existem; consultar os esquemas
disponíveis e documentar o nome real.

## Por que PGRST205 não está resolvido

Nesta execução, os três nomes não retornaram PGRST205 por REST público. Isso
não significa banco operacional por três motivos:

1. O probe não consulta o catálogo PostgreSQL.
2. HTTP 200 com `limit=0` não prova grants, RLS ou escrita.
3. Não há evidência de que o cache, schema exposto ou permissões foram
   alterados desde probes anteriores.

A investigação correta é:

1. Confirmar no catálogo se cada relação existe em `public` ou outro schema.
2. Confirmar RLS e grants para `anon`/`authenticated`.
3. Confirmar se a relação está no schema exposto ao PostgREST.
4. Comparar o resultado com o cache/endpoint.
5. Para PGRST205, distinguir no responsável:
   - relação ausente;
   - relação em schema não exposto;
   - ausência/permissão;
   - cache desatualizado;
   - falha de autenticação/autorização.

## Comparação local x remoto

Não foi possível produzir uma comparação confiável.

Evidência suficiente disponível:

- 30 arquivos locais.
- Ref frontend/metadata coincide.
- REST público mostrou visibilidade atual de algumas relações.
- RPC públicas retornaram PGRST202 sob probe público.

Evidência insuficiente:

- Histórico remoto.
- Catálogo PostgreSQL.
- Definições reais de RPC.
- Grants/RLS/policies.
- Constraints/triggers/índices.
- Aplicação das migrations 004–007 e 026.
- Vault agregado.

Portanto, a matriz continua sendo:

| Área | Estado |
|---|---|
| Local | 30 migrations encontradas |
| Remoto | Não verificável |
| PGRST205 atual | Não observado neste probe público, não comprovado |
| RPC fiscais | PGRST202 público, inconclusivo |
| 004 | Não verificável |
| 005–007/026 | Não verificável |

## Testes do PDV que podem ser preparados independentemente

Não iniciar Fase 2 como validação de banco real. Podem ser preparados:

- Revisão estática dos componentes/hook/RPC usados pelo PDV.
- Testes unitários de cálculo, carrinho e formatos de comprovante.
- Mapeamento de dependências e pré-condições.
- Scripts de dados sintéticos em banco isolado.
- Definição de casos de clique duplo, reinício e perda de conexão.

Podem ser executados de ponta a ponta com segurança apenas em ambiente
isolado/sandbox:

- Autenticação sintética.
- Abertura de caixa.
- Movimentação financeira sintética.
- Venda finalizada sintética.
- Idempotência/estoque.
- Recuperação após falha.

Não usar o banco real do comércio nem dados reais para escrita. Execução
ponta a ponta no projeto remoto exige conta autenticada autorizada e banco
isolado; não basta a chave pública.

## Quem fornece ou autoriza

- Projeto correto e acesso administrativo: responsável pelo Supabase/empresa.
- Execução/read-only: responsável pelo banco ou usuário administrativo
  autorizado.
- Validação fiscal/banco: responsável técnico + contador/empresa.
- Aplicação futura de migrations: responsável autorizado, após backup/plano.
- Dados de teste sintéticos: desenvolvimento, em ambiente isolado.

## Instruções para o responsável

1. Confirme por canal seguro que `jqcbwpxcprkcgslsahrx` é o projeto correto.
2. Não envie `service_role`, senhas, access tokens, PFX ou valores de Vault.
3. Execute no projeto apenas scripts read-only/SELECT preparados no repositório
   ou equivalente aprovado.
4. Entregue os resultados agregados e mensagens de erro, removendo dados reais.
5. Para histórico de migrations, informe qual tabela/vista é usada pelo projeto
   ou exporte um relatório administrado pelo responsável.
6. Para PGRST205, confirme relação/catálogo/schema exposto/grants/RLS/cache.
7. Para Vault, forneça somente contagens/metadados agregados necessários;
   não valores de secrets.

## Próxima ação objetiva

Obter do responsável uma evidência read-only executada por ele ou uma sessão
autorizada mínima: catálogo, histórico disponível, RPC/ACL e PGRST205.
Não solicitar service_role ou senha.

Até essa evidência, não iniciar Fase 2 contra o banco remoto. Testes locais
unitários e preparação de cenários isolados podem continuar com segurança.

## Agentes

- Tech Lead: consolidação.
- DB/Supabase: requisitos de acesso e scripts.
- Security Reviewer: princípio de menor privilégio e ausência de secrets.
- QA/PDV: testes locais e cenários isolados preparados, não remotos.

## Arquivos analisados

- `docs/FINALIZACAO/FASE-0-AUDITORIA.md`
- `docs/FINALIZACAO/FASE-1-SUPABASE.md`
- `ZENIRA-STATUS-GERAL.md`
- `apps/web/.env.local` nomes/configuração pública; valores não registrados.
- `supabase/.temp/linked-project.json`
- `supabase/.temp/project-ref`
- `supabase/.temp/pooler-url`
- `diagnostics/supabase-final/*`
- `supabase/config.toml`

## Arquivos modificados

- Nenhum código, migration ou configuração.
- Criado: `docs/FINALIZACAO/FASE-1.1-DIAGNOSTICO-ACESSO.md`.

## Funcionalidades preservadas

Nenhuma foi alterada.

## Problemas encontrados

- Não há credencial administrativa ou SQL executável configurada.
- Não há CLI executável no PATH.
- PGRST202 público não é evidência conclusiva.
- PGRST205 atual não aparece no probe, mas não está resolvido/remoto
  comprovadamente.

## Correções realizadas

Nenhuma. Não há autorização ou acesso seguro suficiente.

## Testes executados

- Inventário de arquivos `.env*` e nomes de variáveis.
- Inventário de ferramentas (`psql`, Supabase CLI, Docker).
- Verificação de metadata local de projeto.
- Verificação de token Supabase CLI em locais comuns, sem leitura/impressão.
- Relatórios das fases anteriores.

## Testes não executados

- SQL read-only remoto.
- Histórico administrativo de migrations.
- Catálogo privilegiado.
- Sessão autenticada da aplicação.
- Vault.

## Dependências externas

- Responsável pelo projeto Supabase.
- Confirmação segura do projeto correto.
- Conta ou SQL read-only autorizado.
- Ambiente isolado para testes PDV remotos.

## Riscos restantes

- Compartilhar credencial ampla ou service_role.
- Usar REST público como evidência de banco pronto.
- Aplicar migrations sem catálogo/backup.
- Executar escrita no projeto real.

## Status da fase

**BLOQUEADO:** faltam catálogo, sessão autenticada e histórico remoto.
**PREPARADO:** os scripts, a lista de acesso mínimo e a ação objetiva estão
documentados. Não foi iniciado o banco real da Fase 2.
