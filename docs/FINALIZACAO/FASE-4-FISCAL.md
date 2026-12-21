# Fase 4 — Módulo Fiscal NF-e 55

Data: 21/12/2026

## Escopo

Auditoria estática e local do módulo fiscal. Não foi transmitida NF-e, não foi
usado certificado real, não foi aplicado migration e não foi alterado ambiente.
Homologação real e produção continuam bloqueadas.

## Agentes

- Fiscal: fluxo localizado.
- Security Reviewer: fronteira A1/RPC/Vault.
- QA: testes unitários locais.
- Tech Lead: consolidação.

## Arquivos analisados

- `apps/desktop/src/main.cjs`
- `apps/desktop/src/fiscal.cjs`
- `apps/desktop/src/nfe-signature-diagnostic.cjs`
- `apps/web/src/App.tsx`
- `supabase/migrations/202612180007_nfce_homologation.sql`
- `supabase/migrations/202612190025_nfe_authorization_security.sql`
- `supabase/migrations/202612190026_nfe_homologation_emission_gate.sql`
- `supabase/migrations/202612200004_nfe_reservation_guard.sql`
- `supabase/migrations/202612200005_nfe_protocol_format_guard.sql`
- `supabase/migrations/202612200006_nfe_homologation_activation.sql`
- `supabase/migrations/202612200007_a1_local_only_rpc.sql`
- `supabase/functions/nfe-authorized-result/index.ts`

## Certificado A1

O Electron contém fluxo local para:

- selecionar PFX/P12;
- solicitar senha em janela nativa;
- validar PFX;
- verificar validade/dados;
- persistir material protegido com `safeStorage`;
- executar assinatura local;
- remover certificado local.

Estado local:

| Item | Estado |
|---|---|
| Importação | IMPLEMENTADO no código |
| Validade/dados | IMPLEMENTADO no código |
| `safeStorage` | IMPLEMENTADO no código |
| Persistência após reinício | Não testada no Windows |
| DPAPI real | Não testado |
| Senha incorreta | Coberta parcialmente por testes locais |
| PFX/senha não enviados ao Supabase pelo fluxo observado | Cobertura estática/testes; não é auditoria remota completa |
| A1 real | DEPENDÊNCIA EXTERNA |

Migrations históricas têm parâmetros de senha A1; migration 007 tenta mover
implementações antigas para schema privado e criar wrappers sem senha.
Aplicação remota, sobrecargas e Vault não foram comprovados.

## RPCs e segurança

Pontos auditados localmente:

- 007 cria `zenira_private` e revoga roles da API no schema/funções legadas.
- Wrappers públicos sem parâmetro de senha são preparados.
- Não há evidência desta auditoria de que 007 foi aplicada remotamente.
- Scripts/verificadores existem.
- Vault não foi auditado com acesso privilegiado.
- Nenhum valor de secret foi consultado ou registrado.

Estado:

- Migration 007: NÃO VERIFICADA remotamente.
- RPC antigas: NÃO VERIFICADA ausência definitiva.
- Vault: NÃO VERIFICADO.
- Fluxo atual: PFX/senha não observados no frontend/Supabase no fluxo atual,
  mas confirmação remota do banco permanece necessária.

## NF-e 55

O código contém preparação para:

- configuração fiscal;
- ambiente homologação;
- série/número;
- chave de acesso;
- XML;
- assinatura;
- status SOAP/mTLS;
- consulta situação;
- protocolo;
- XML protocolado;
- DANFE.

Proteções localmente encontradas:

- produção bloqueada no gate;
- homologação somente no código fiscal;
- protocolo esperado 15 dígitos;
- validação de chave/XML/protocolo;
- transmissão incerta exige consulta;
- guard de reserva 004;
- protocolo 005;
- ativação 006.

Estado remoto de todas essas proteções: NÃO VERIFICADO.

O estado de uma emissão não deve ser declarado autorizado por conexão,
HTTP 200, cStat 107 ou sucesso de assinatura local. Apenas validação real
com respostas consistentes e autorizadas pode confirmar autorização.

## Testes locais

Os testes fiscais Desktop existentes cobrem, entre outros:

- cStat 100/150;
- protocolo 15 dígitos;
- chave/XML/protocolo;
- transmissão incerta;
- assinatura local;
- XML alterado;
- produção bloqueada;
- secrets A1 locais;
- schemas locais.

Resultados anteriores desta auditoria: 50 testes Desktop e 2 Web aprovados
na sessão local. Esses testes não comprovam SEFAZ real.

## Cancelamento e inutilização

Não foi localizada nesta auditoria evidência completa e testada de:

- cancelamento NF-e;
- inutilização de numeração;
- fluxo end-to-end;
- autorização externa;
- DANFE pós-cancelamento.

Estado: **NÃO IMPLEMENTADO/VALIDADO nesta auditoria**.

## Pendências externas

- Credenciamento NF-e 55: empresa/SEFAZ/contador.
- CRT: contador.
- NCM/CFOP/CST/CSOSN/alíquotas: contador.
- CSC se efetivamente exigido pelo fluxo utilizado.
- A1 real: empresa.
- Ambiente mTLS/SEFAZ real.
- Autorização de homologação real.
- Produção: autorização expressa da empresa e requisitos externos.

Não foram inventados códigos fiscais ou credenciamento.

## Arquivos modificados

- Nenhum código/migration/Edge Function.
- Criado: `docs/FINALIZACAO/FASE-4-FISCAL.md`.

## Funcionalidades preservadas

Nenhuma foi alterada.

## Problemas encontrados

- Estado remoto das migrations 004–007 e 026 não comprovado.
- Vault/RPC antigas não auditadas com acesso privilegiado.
- Credenciamento real não confirmado.
- Cancelamento/inutilização não confirmado.
- Não há evidência de homologação autorizada real.

## Correções realizadas

Nenhuma nesta fase.

## Testes executados

- Testes fiscais/desktop localizados e executados em auditorias anteriores:
  50 Desktop + 2 Web aprovados nesta sessão.
- Nenhuma transmissão NF-e.
- Nenhum teste real SEFAZ/A1.

## Testes não executados

- Homologação real.
- mTLS real.
- Certificado real.
- Credenciamento.
- Autorização.
- Cancelamento/inutilização real.
- Produção.

## Dependências externas

- Empresa.
- Contador.
- SEFAZ-MA.
- A1 real.
- Projeto Supabase autorizado.

## Riscos restantes

- Declarar homologação como autorizada sem autorização SEFAZ.
- Confundir disponibilidade com credenciamento.
- RPC/Vault legado remoto.
- Transmissão incerta retransmitida sem consulta.
- Produção habilitada prematuramente.

## Status

**IMPLEMENTADO:** código local extenso de NF-e/A1/diagnósticos.

**PREPARADO:** testes locais e verificadores.

**DEPENDÊNCIA EXTERNA:** certificado, credenciamento, dados fiscais e SEFAZ.

**BLOQUEADO:** homologação real e produção.
