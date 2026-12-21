# Handoff — Supabase oficial autorizado

Data: 21/12/2026

## Objetivo

Entregar ao responsável do banco uma ação objetiva para confirmar que o projeto
oficial está estruturalmente pronto, sem exigir que service_role, senha,
tokens, PFX ou senha A1 sejam enviados pelo chat.

## Projeto indicado pelo repositório

- Ref: `jqcbwpxcprkcgslsahrx`
- Host configurado: `jqcbwpxcprkcgslsahrx.supabase.co`
- Metadata local: `zenira supermercado`

O usuário declarou o projeto atual autorizado/oficial. Antes de aplicar
migrations ou usar dados reais, o responsável deve confirmar o projeto no
painel seguro do Supabase.

## Ação do responsável

1. Abrir o SQL Editor no projeto confirmado.
2. Executar
   `docs/FINALIZACAO/SUPABASE-SQL-EDITOR-READONLY.sql`.
3. Exportar somente resultados agregados/catálogo necessários.
4. Não copiar no chat:
   - service_role;
   - anon/publishable keys desnecessárias;
   - senhas;
   - tokens;
   - valores de Vault;
   - dados pessoais de usuários/clientes.
5. Confirmar:
   - projeto/ref correto;
   - tabelas físicas;
   - schema exposto ao PostgREST;
   - RLS/policies;
   - grants;
   - functions/RPC;
   - constraints/triggers;
   - migrations aplicadas/divergentes;
   - PGRST205 das três tabelas de caixa/idempotência.

## Diagnóstico PGRST205

O resultado público atual não apareceu para PGRST205 nas três tabelas
prioritárias, mas isso não prova banco pronto. O responsável deve executar a
distinção:

- tabela existe em `public`?
- existe em outro schema?
- está no `schemas` exposto ao PostgREST?
- role tem grants?
- RLS/policy permite o usuário?
- cache REST precisa ser recarregado?

## Aplicação remota

Não aplicar migrations automaticamente por este ambiente.

Antes de qualquer aplicação:

1. Confirmar projeto oficial.
2. Fazer backup e testar restauração.
3. Comparar catálogo/histórico com 30 migrations locais.
4. Identificar pendentes/divergentes.
5. Executar em cópia/staging com dados sintéticos.
6. Obter autorização explícita para aplicação.
7. Aplicar somente lista pendente autorizada.
8. Executar verificadores e smoke tests.
9. Confirmar PostgREST apenas depois do catálogo.

## Evidências locais já concluídas

- 56 testes locais aprovados.
- Build web aprovado.
- `npm audit --omit=dev`: zero vulnerabilidades.
- `git diff --check`: aprovado.
- Instalador existente não validado no Windows.
- Produção fiscal permanece bloqueada.

## Evidências ainda faltantes

- Execução read-only no projeto autorizado.
- Histórico remoto de migrations.
- RLS/policies/grants remotas.
- RPC reais.
- PGRST205 confirmado por catálogo.
- Vault agregado autorizado.
- Ambiente isolado com PostgreSQL/Supabase.
- E2E sintético de PDV/caixa/financeiro.
- A1 real/Windows/DPAPI/SEFAZ/impressora.

## Próxima ação objetiva

O responsável deve executar o script read-only e enviar somente:

- projeto/ref confirmado;
- resultados agregados;
- erros PGRST/código;
- lista de migrations confirmadas/pendentes/divergentes;
- funções/RPC e grants relevantes;
- estado RLS/policies;
- PGRST205 explicado por catálogo.

Com isso, o projeto poderá avançar além do diagnóstico sem publicar dados
ou secrets no chat.
