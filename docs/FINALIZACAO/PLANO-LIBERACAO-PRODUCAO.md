# Plano de liberação da produção NF-e

Status: **NÃO APROVADO; produção permanece bloqueada.**

Este plano não habilita produção e não deve ser executado até aprovação
expressa após NF-e autorizada em homologação.

## Requisitos antes da proposta

- NF-e autorizada efetivamente em homologação, não apenas status de serviço.
- Protocolo 15 dígitos, chave 44 dígitos e XML consistentes.
- Credenciamento específico NF-e 55 confirmado pela SEFAZ/contador.
- A1 real válido e correspondente ao emitente.
- Dados cadastrais/tributários confirmados pelo contador.
- Perfis fiscais confirmados.
- Banco remoto conferido, migrations 004–008/026 aplicadas e testadas.
- RLS/grants/RPC/storage/Edge Function validados.
- Backup restaurável testado.
- Testes de caixa, duplicidade, incerteza, queda de rede e DANFE concluídos.
- Impressora física validada.
- Checklist de rollback aprovado.
- Aprovação expressa da empresa/contador para produção.

## O que muda no código

Somente após aprovação separada:

1. Remover ou alterar feature flag/ambiente homologação para produção.
2. Trocar endpoints e ambientes de autorização/status explicitamente.
3. Atualizar configurações fiscais no banco e UI.
4. Separar séries/numeração de homologação e produção.
5. Exigir confirmação externa registrada antes da habilitação.
6. Revalidar migrations/RPC para produção; não enfraquecer gates.
7. Executar smoke test em produção sem emissão real? não; somente após
   autorização e com plano aprovado.
8. Monitorar autorizadas/rejeições/transmissões incertas.

Nenhum desbloqueio automático por build ou variável de ambiente.

## Como voltar atrás

- Desabilitar feature flag/gate de produção imediatamente.
- Voltar configuração para homologação/bloqueado.
- Congelar novas emissões e preservar reservas.
- Consultar documentos pendentes/incertos antes de retransmitir.
- Não apagar XML, protocolo, DANFE ou auditoria.
- Restaurar banco somente conforme plano aprovado e backup testado.
- Reverter código pelo commit/tag conhecido.
- Comunicar ao contador/SEFAZ antes de tentar novamente.

## Nota rejeitada

1. Manter documento/rejeição registrado.
2. Não retransmitir automaticamente.
3. Classificar motivo/cStat.
4. Corrigir somente causa fiscal/cadastro identificada.
5. Novo XML pode exigir nova reserva/número conforme regra.
6. Não reutilizar número sem confirmar inutilização/cancelamento/regras.
7. Registrar auditoria e usuário.

## Internet cair / transmissão incerta

1. Não considerar rejeitada ou autorizada sem resposta consistente.
2. Não retransmitir.
3. Consultar situação/recibo antes de nova tentativa.
4. Consultar chave/documento reservado.
5. Se resposta não confirmar, manter transmitindo/incerto.
6. Só seguir após resultado definitivo.
7. Preservar XML assinado e dados da tentativa.

## Riscos

- Emissão em ambiente errado.
- Série/número duplicados.
- Documento autorizado sem XML/protocolo consistentes.
- Produção habilitada antes de credenciamento.
- Retransmissão após timeout.
- DANFE impresso sem autorização.
- Dados tributários incorretos.

## Condição final

Produção só poderá ser proposta após:

1. aprovação desta etapa pelo usuário;
2. NF-e autorizada em homologação comprovada;
3. credenciamento/dados externos confirmados;
4. backup/testes aprovados;
5. autorização expressa da empresa/contador.
