# Fase 5 — Electron, Windows e Impressão

Data: 21/12/2026

## Escopo

Auditoria local do Electron, instalador e script Windows. Não gerado outro
instalador, não instalado no Windows e não testado hardware.

## Build e pacote

- Manifest Desktop: versão 1.0.4.
- Electron 42.11.16.
- electron-builder 26.18.0.
- Instalador presente:
  `apps/desktop/dist/SuperMarket-1.0.4-Setup.exe`
- Tipo identificado: PE32 MS Windows, Nullsoft Installer.
- Tamanho: 121.352.590 bytes.
- SHA-256: `945f93eba7c3bc24a251f337f64596b59725f072be799588e79e1a4850d8dfd0`.

## Plataforma de compilação

O repositório/documentação indica compilação em Linux. Não há evidência desta
auditoria de compilação/teste em Windows real.

## Assinatura

- Nenhum `signtool`, `osslsigncode` ou `powershell.exe` executável disponível
  nesta sessão Linux.
- Nenhuma evidência de Authenticode encontrada.
- Não declarar assinatura digital.

## Script Windows

`apps/desktop/scripts/validate-windows-install.ps1` existe e se recusa a executar
fora do Windows.

O hash esperado por default no script é:

- `BC99EB7987D56F46C83F01EF098C099A98264FBC5B3E6D2000F4B2B08D8702A`

O hash observado do instalador 1.0.4 nesta auditoria é:

- `945f93eba7c3bc24a251f337f64596b59725f072be799588e79e1a4850d8dfd0`

Portanto, o script default não corresponde ao hash atual do arquivo localizado.
Isso pode indicar instalador antigo/diferente ou script desatualizado. Deve ser
confirmado antes de executar.

## Recursos locais

Não testados:

- instalação limpa;
- inicialização/encerramento/reinicialização;
- login navegacional;
- persistência Supabase;
- safeStorage/DPAPI;
- A1 real;
- mTLS/SEFAZ real;
- impressora térmica;
- leitor de código de barras;
- balança;
- Local Bridge;
- desinstalação;
- atualização, se houver.

O script PowerShell está preparado para executar um roteiro Windows, mas não
foi executado neste ambiente.

## Impressão

O código contém teste/impressão térmica e o comprovante PDV usa
`COMPROVANTE NÃO FISCAL`. O hardware não foi testado.

O DANFE deve ser permitido somente para documento autorizado efetivamente;
não há evidência desta auditoria de autorização real.

## Dependências

O instalador deve incluir runtime e recursos previstos pelo electron-builder.
Não foi possível verificar a integridade final do conteúdo em Windows.

Variáveis públicas esperadas no build: `VITE_SUPABASE_URL` e
`VITE_SUPABASE_ANON_KEY`. Não registrar valores.

## Status

**PREPARADO:** instalador/script existentes e identificados.

**BLOQUEADO:** validação Windows/hardware.

**NÃO COMPROVADO:** instalação, execução, DPAPI, persistência, impressão,
scanner e assinatura Authenticode.
