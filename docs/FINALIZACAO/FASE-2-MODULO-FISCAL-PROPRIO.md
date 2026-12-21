# Fase 2 — Validação/evolução do módulo fiscal próprio

Data: 21/12/2026
Modo: local/somente leitura; nenhuma emissão real, migration remota ou
desbloqueio de produção.

## Escopo executado

Esta fase consolidou a implementação existente e identificou melhorias
independentes. Não substituiu bibliotecas ou serviços comerciais.

## O que já existe

- NF-e 55 no Electron/bridge:
  geração, assinatura local, transmissão, consulta, protocolos, XML, DANFE
  retornado pelo fiscal provider e armazenamento.
- A1 local com `safeStorage`.
- Diagnóstico de assinatura/XML.
- Status/mTLS no Electron.
- Proteções locais de duplicidade, protocolo e homologação.
- Comprovante não fiscal no PDV.
- Impressão térmica de texto pelo bridge Windows.
- Edge Function `nfe-authorized-result`.

## O que não está comprovado

- Homologação real.
- Credenciamento/CSC/tributação da empresa.
- Migrations/grants/RLS remotas.
- A1 real/Windows real.
- Impressão física de DANFE.
- Contingência offline ponta a ponta.
- Cancelamento e devolução completos.
- NFC-e 65 emitindo no bridge.

## NF-e 55

Estado: **implementado localmente, não comprovado em homologação real**.

Melhorias independentes identificadas:

- manter produção bloqueada;
- manter consulta antes de retransmitir;
- manter validação de chave/protocolo/XML;
- manter bloqueio de venda já preparada/pendente/autorizada;
- separar melhor status técnico, credenciamento e autorização;
- não considerar cStat 107 autorização.

## NFC-e 65

Estado: **não implementada/emissão desativada**.

O bridge responde 410 para `/fiscal/nfce/*`. Existem migrations/configuração
NFC-e e CSC, mas não há emissão validada. Não implementar emissão sem:

- CSC/credenciamento confirmado;
- dados tributários confirmados;
- geração/assinatura NFC-e específica;
- QR Code/layout vigentes;
- contingência offline aprovada.

## Cancelamento

Estado: **não implementado/validado como fluxo completo**.

Pendências:

- evento de cancelamento;
- prazo/regras;
- motivo;
- estoque/financeiro;
- autorização de usuário;
- operação idempotente;
- vínculo com NF-e autorizada.

## Contingência

Estado: **não validado ponta a ponta**.

O código trata respostas incertas e requer consulta antes de retransmitir,
mas contingência offline/FS-da/SVC aplicável depende de regras externas.

## Impressão

Estado:

- comprovante não fiscal térmico: implementado no bridge, não validado
  fisicamente nesta sessão;
- DANFE PDF: geração/baixamento no fluxo; impressão automática não integrada
  ao fluxo de autorização;
- impressora convencional: não validada.

Abordagem recomendada para fase futura:

1. Após autorização efetiva, obter PDF/DANFE autorizado.
2. Usar Electron/bridge local para spooler Windows.
3. Para térmica, suporte ESC/POS pode exigir rota específica além de PDF.
4. Confirmar modelo/driver/porta de cada equipamento.
5. Não imprimir DANFE antes de autorização comprovada.

## Melhorias locais concluídas nesta fase

- Auditoria da integração própria versus fornecedores.
- Fluxo PDV→tela fiscal com dados do comprador.
- Bloqueio UI de venda já vinculada a NF-e.
- Limites de desconto por perfil preparados localmente.
- Migration 017 no-op válida.

Não há evidência de aplicação remota dessas mudanças.

## Testes executados nesta fase

- Testes locais Desktop/Web: conforme última execução disponível no
  repositório, 62 aprovados anteriormente.
- Build web: aprovado.
- Build Electron/NSIS: aprovado em Linux nesta sessão anterior.
- npm audit: 0 vulnerabilidades em execução anterior.
- Smoke PostgreSQL: não executado.
- Homologação real: não executada.
- Windows/impressora: não executada.

## Falhas/bloqueadores

- Sem acesso PostgreSQL/Supabase autenticado nesta sessão.
- Sem A1 real/Windows real.
- Sem credenciamento/CSC/tributação externa confirmada.
- Sem homologação real.
- Sem impressão física.
- NFC-e desativada.
- Cancelamento/contingência não completos.

## Próxima execução independente segura

1. Fechar testes unitários locais do fluxo fiscal.
2. Melhorar separação de estados técnico/credenciamento/autorização.
3. Preparar smoke tests em banco isolado.
4. Preparar checklist de homologação.
5. Não ativar NFC-e ou produção sem dados externos.

## Status

**Implementado localmente:** parte da NF-e 55, A1, assinatura, DANFE, impressão
do comprovante e proteções.

**Bloqueado:** homologação real, produção, NFC-e, contingência, cancelamento
e hardware.

**Não implementado:** emissão validada de NFC-e 65 e impressão automática
DANFE comprovada.
