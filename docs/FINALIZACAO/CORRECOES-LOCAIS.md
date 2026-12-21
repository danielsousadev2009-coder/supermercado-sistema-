# Correções locais concluídas

## Migration 017

- O arquivo continha apenas `de`.
- Não foi encontrado conteúdo original em outro arquivo ou histórico Git.
- Substituído por comentário SQL válido/no-op.
- Nenhum catálogo foi inventado.
- Nenhuma tela usa esse catálogo; a menção encontrada é documental.

## Limites de desconto

- Migration 008 criada localmente.
- Operador: 0%.
- Gerente: 10%.
- Proprietário: 10%.
- Limites ficam em `public.store_discount_limits` e podem ser alterados.
- Trigger bloqueia desconto acima do limite na inserção/atualização de venda.
- Teste estático e smoke SQL preparados.
- Migration não aplicada remotamente.

## Cancelamento/devolução

- Apenas proposta criada.
- Não implementado, aguardando aprovação.

## Testes

- Testes locais: 62 aprovados, 0 falhas.
- Build web: aprovado.
- Build Electron/NSIS: aprovado nesta sessão Linux.
- `npm audit --omit=dev`: 0 vulnerabilidades.
- `git diff --check`: aprovado.

## Avisos não transformados em erros

- 10 avisos React `set-state-in-effect`.
- Bundle inicial acima de 500 kB.
- Não foram removidos artificialmente nem considerados falhas desta sessão.

## Não executado

- PostgreSQL/Supabase local/smoke SQL.
- Windows real.
- Instalação/DPAPI/A1/impressora.
- Banco remoto/migrations.
- Homologação/produção SEFAZ.

## Riscos

- Migration 008 precisa de execução em banco isolado antes de aplicação.
- Produção permanece bloqueada.
- Cancelamento/devolução não existe como fluxo completo.
