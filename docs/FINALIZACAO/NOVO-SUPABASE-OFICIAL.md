# Novo Supabase Oficial — Estado e Plano

Data: 21/12/2026

## Estado atual

**Projeto atual autorizado pelo usuário:** `jqcbwpxcprkcgslsahrx`
foi declarado autorizado/oficial nesta sessão. Isto não é evidência de que o
banco foi validado nem autoriza aplicação de migrations. Nenhuma credencial nova
foi fornecida/inventada e nenhuma configuração foi alterada.

Não solicitar service_role, senha de banco, tokens administrativos,
certificado A1 ou senha do certificado pelo chat.

## Projeto atual localmente configurado

- Ref encontrado: `jqcbwpxcprkcgslsahrx`
- Projeto local metadata: `zenira supermercado`
- Configuração atual: `apps/web/.env.local`
- Cliente: `apps/web/src/lib/supabase.ts`

Este projeto é tratado como o projeto oficial autorizado pelo usuário. Não
há evidência local de um segundo projeto novo configurado. Os valores públicos
não são registrados neste documento.

## Configuração necessária para prosseguir

O projeto já está identificado localmente, mas o ambiente de desenvolvimento
não possui CLI autenticado nem SQL PostgreSQL executável. Para diagnóstico:

1. Responsável autorizado executa os scripts read-only pelo SQL Editor.
2. Define a forma futura de aplicar migrations:
   - SQL Editor pelo responsável;
   - ou CLI autenticado pelo responsável.

Não solicitar service_role, senha de banco ou tokens administrativos pelo chat.

Não há credencial administrativa configurada para executar o novo projeto
nesta sessão.

## Arquivos candidatos a alteração futura

- `apps/web/.env.local` (não rastreado) para desenvolvimento.
- `apps/web/.env.example`
- `.env.example`
- `apps/web/src/lib/supabase.ts`
- Configuração Electron/build, se houver cópia preparada do frontend.
- `supabase/.temp/` local não deve ser commitado nem reapontado às cegas.

Nenhum arquivo de configuração foi alterado nesta etapa.

## Diferença obrigatória

O ref antigo não deve aparecer como destino do novo projeto. A configuração
deve ser trocada somente depois de receber e validar a URL/ref/chave pública
do projeto novo.

## Auditoria local das migrations

Há 30 arquivos em `supabase/migrations/`. A sequência começa em
202612170001 e termina em 202612200007.

Arquivos 012–015 não existem no diretório local; isso é uma lacuna de
numeração, não prova de migrations aplicadas/perdidas.

Não considerar os arquivos locais como histórico remoto aplicado.

Dependências esperadas:

- Auth/bootstrap antes de operações multi-loja.
- Initial antes dos módulos posteriores.
- Fiscal 005/007/024 antes dos módulos fiscais posteriores.
- 004 depende da reserva e estrutura fiscal existentes.
- 005 depende de `fiscal_documents`.
- 006 depende de 004/005/026 e perfis fiscais.
- 007 depende das RPCs fiscais legadas e Vault.
- 002/003 dependem de schema de vendas/loja.
- 026 deve preservar o bloqueio de produção.

## Plano de implantação

Não aplicar ao novo projeto até ter credenciais/acesso e confirmar vazio ou
estado inicial.

1. Responsável confirma URL/ref/nome do projeto novo.
2. Responsável confirma se o projeto está vazio ou já contém estruturas.
3. Responsável cria backup/exportação quando aplicável.
4. Executar migrations em cópia isolada ou projeto vazio autorizado.
5. Aplicar por ordem cronológica e por dependência, não por 30 comandos cegos.
6. Executar verificador/rollback após cada conjunto crítico.
7. Registrar migrations efetivamente aplicadas pelo responsável.
8. Confirmar estruturas, RPC, RLS, grants, triggers e constraints no banco.
9. Atualizar configuração da aplicação somente depois da validação básica.
10. Executar testes sintéticos.

Nenhuma migration antiga deve ser silenciada ou reescrita sem análise.

## Atenção às migrations críticas

- `202612200002_cash_register_sessions.sql`
- `202612200003_sales_idempotency.sql`
- `202612200004_nfe_reservation_guard.sql`
- `202612200005_nfe_protocol_format_guard.sql`
- `202612190026_nfe_homologation_emission_gate.sql`
- `202612200006_nfe_homologation_activation.sql`
- `202612200007_a1_local_only_rpc.sql`

Observações:

- 004 local foi corrigido após uma versão anterior incorreta; confirmar
  aplicação/definição no novo projeto por catálogo.
- 005 é protocolo NOT VALID em parte das regras locais; histórico antigo deve
  ser auditado antes de validação.
- 007 muda RPC legadas de senha e não deve receber PFX/senha pelo fluxo atual.
- 026 não deve ser removido nem enfraquecido.

## Estrutura esperada

Deve ser conferida contra migrations locais, não criada por inventário:

- lojas/empresas/membros;
- autenticação/permissões;
- produtos/categorias;
- estoque/movimentos;
- fornecedores/compras;
- clientes/vendas/pagamentos;
- caixa/movimentos;
- contas a pagar/receber;
- fiscal/configuração/documentos/perfis;
- idempotência/reserva;
- histórico/auditoria.

## Segurança

- RLS habilitado nas tabelas necessárias.
- Policies por loja/role.
- Grants mínimos.
- RPC protegidas.
- Sem service_role no frontend/Electron/instalador.
- Sem senha de banco no código.
- Sem A1/PFX/senha no Supabase pelo fluxo atual.
- Logs sem secrets.

## Testes preparados

Somente após conectar ao novo projeto:

- autenticação;
- criação/consulta de produtos sintéticos;
- categorias/estoque;
- abertura de caixa;
- venda sintética;
- itens/pagamentos;
- atualização de estoque;
- idempotência;
- recuperação;
- RLS/permissões;
- relatórios sintéticos.

Não usar dados reais do comércio.

## Migrations aplicadas

Nenhuma nesta etapa.

## Estruturas/RPC/RLS verificadas

Nenhuma no novo projeto, pois não há URL/ref/chave/acesso.

## Testes executados

- Inspeção local da configuração atual.
- Identificação do projeto antigo/local.
- Auditoria dos nomes/quantidade de migrations.
- Nenhuma chamada ao novo projeto.
- Nenhuma migration aplicada.

## Falhas/pendências

- URL do novo projeto não fornecida.
- Publishable/anon key nova não fornecida.
- Project ref/ID não confirmado pelo usuário.
- Método de aplicação/migration não disponível.
- Não há projeto novo identificado por evidência.

## Próxima ação objetiva

Fornecer somente:

1. URL do novo projeto.
2. Publishable/anon key pública.
3. Project ref/ID.
4. Confirmação de acesso e método:
   SQL Editor ou CLI autenticado pelo responsável.

Não fornecer service_role, senha do banco ou tokens administrativos pelo chat.

## Situação da conexão

O Zenira continua apontando/configurado para o projeto antigo encontrado
localmente. Nenhuma configuração foi alterada para o novo projeto.

## Status

**BLOQUEADO:** credenciais públicas e identificação do novo projeto não
foram fornecidas; não há evidência de conexão ou aplicação remota.
