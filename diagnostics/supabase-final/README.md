# Diagnóstico final somente leitura do Supabase

Este pacote não modifica dados nem aplica migrations. Os scripts dependem de
uma conexão PostgreSQL autenticada. Não use `DATABASE_URL` nem chaves
administrativas no Electron ou no instalador.

## Pré-requisitos

- PostgreSQL `psql` ou ferramenta compatível.
- Uma sessão de banco autorizada; de preferência uma conta PostgreSQL que possa
  ler `pg_catalog`, `information_schema`, funções e políticas.
- A URL do projeto e credenciais fora do sistema.
- Backup recuperável antes de qualquer aplicação futura.

## Execução

```bash
export DATABASE_URL='postgresql://USUARIO:SENHA@HOST:5432/postgres'
cd /caminho/do/repositorio
diagnostics/supabase-final/run-readonly.sh
```

O segredo pode permanecer em variáveis de ambiente ou em `.pgpass`; não registre
a senha no terminal compartilhado, no chat, no log ou no relatório.

## O que distingue o resultado

- Tabela inexistente: nenhuma entrada em `pg_class` em `public`.
- Sem permissão: tabela existe, mas `anon`/`authenticated` não possuem os
  privilégios necessários.
- Schema não exposto: tabela existe em outro schema ou não está na configuração
  do PostgREST.
- Cache desatualizado: a tabela existe com privilégios, mas o endpoint REST
  continua PGRST205.
- Falha de autenticação: login inválido/expirado ou role incorreta.
- Falha de autorização: RLS/policy/grant impede a operação.

PGRST205 sozinho não prova ausência da tabela.

## Arquivos

- `audit_supabase.sql`: estrutura, RLS, policies, grants, índices e catálogo.
- `verify_migrations.sql`: evidências locais das proteções fiscais.
- `verify_a1_rpc.sql`: RPCs A1 e sobrecargas com senha.
- `audit_vault.sql`: contagens agregadas do Vault.
- `model-report.md`: modelo seguro de relatório.
- `migration-matrix.md`: matriz das 32 migrations locais e estado do histórico.

## Aplicação autorizada

Não execute migrations pelo diagnóstico. Primeiro faça backup e restauração em
ambiente isolado. Depois use a CLI ou `psql` com a migration específica, na
ordem cronológica:

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 \
  -f supabase/migrations/202612200007_a1_local_only_rpc.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 \
  -f supabase/verification/verify_nfe_local_certificate_only.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 \
  -f supabase/verification/audit_legacy_a1_vault.sql
```

Só execute migrations remotas após confirmar backup, projeto esperado e
autorização explícita.
