# Fase 0 — Segurança do caixa e rede de testes (concluída em 25/12/2026)

Branch: `fase-0-seguranca-bridge` (a partir do checkpoint da NFC-e na
`nfce-producao`). Sem push, sem migration aplicada, sem emissão fiscal.
Base: auditoria técnica de 25/12/2026, achados C1, C2, C7, C8 e M14.

## O que mudou

- **C1 — Autenticação do bridge:** token obrigatório em todas as rotas do
  bridge local (inclusive `/health`; só o preflight `OPTIONS` fica sem, por
  especificação), comparação em tempo constante (`timingSafeEqual`),
  validação de `Host` contra DNS rebinding e `Origin` tratada só como CORS.
  Sem token: `401` genérico, sem revelar a identidade do serviço e sem
  chamar nenhuma dependência fiscal/de impressão.
- **M14 — Token fora da página:** o preload não expõe mais o token ao
  JavaScript (`window.supermarketBridgeToken` e `additionalArguments`
  removidos). A página recebe só `window.supermarketBridge.fetch(path, init)`,
  restrito à allowlist de rotas usadas pela web (`bridge-routes.cjs`),
  caminho relativo e sem headers do chamador. O token vive na closure do
  preload, obtido por IPC (`bridge:get-session`) com validação do frame
  remetente e da origem. Janela principal com `sandbox: true` explícito,
  trava de navegação e `window.open` só para `https:`. CSP no `index.html`
  (relaxada só no dev server) e headers equivalentes na Vercel.
  Consequência assumida: **navegador puro perde o bridge** — impressão e
  fiscal funcionam na janela do aplicativo desktop. Em dev, use o Electron
  com `SUPERMARKET_URL=http://localhost:5173`.
- **C2 — Fim do legado:** `apps/local-bridge` e `Instalar-SuperMarket.cmd`
  removidos, scripts `bridge*` removidos, lockfile regenerado sem
  express/cors. Máquinas com o legado instalado: rodar
  `scripts/windows/remover-bridge-legado.ps1` (idempotente) e reiniciar o
  desktop. A web continua detectando e diagnosticando o legado por um ciclo.
- **C7 — Testes comportamentais:** handler do bridge extraído de `main.cjs`
  para `apps/desktop/src/bridge-server.cjs` com dependências injetadas;
  testes com HTTP real em porta efêmera e mocks
  (`bridge-server.test.cjs`, `bridge-auth.test.cjs`), incluindo o critério
  "sem token, fiscal mock com zero chamadas" e fallback de porta.
- **C8 — `npm test` + CI:** comando central na raiz (desktop + web +
  rimraf-compat), `.nvmrc` (Node 24) e `engines`, lockfile órfão de
  `apps/web` removido, testes web independentes do diretório de execução e
  `.github/workflows/ci.yml` (Ubuntu + Windows: testes, typecheck, oxlint
  sem bloquear warnings, build; job `package-windows` manual para o NSIS).
  O CI só roda depois do push da branch.

## O que continua bloqueando a primeira emissão fiscal

A Fase 0 **não libera** a primeira NFC-e/NF-e real. Continuam pendentes,
entre outros: validação da reserva fiscal no bridge (Fase 1), C11
(interceptador de transporte), C9 (atestação não é prova de autorização),
C10 (perfil tributário confirmado na NFC-e) e C12 (`create_pending_nfce`
na migration ainda não aplicada). Nada foi transmitido à SEFAZ e nenhuma
migration foi aplicada nesta fase.

## Validação pendente em Windows real

Instalador NSIS com o bridge novo, impressão, status fiscal, limpeza de
máquina com legado e reboot de prova. Manter o instalador anterior guardado
até essa validação: rollback de qualquer etapa é `git revert` do commit.
