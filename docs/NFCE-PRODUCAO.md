# NFC-e modelo 65 — conexão SEFAZ e emissão em produção

Este documento descreve o que foi implementado, como configurar e o que ainda
precisa ser validado com transmissão real. **Nenhuma transmissão real foi feita
durante o desenvolvimento.**

## O que funciona no código

- Builder NFC-e modelo 65 a partir da venda (`buildNfcePayload` em
  `apps/desktop/src/fiscal.cjs`): `tpImp=4`, `indPres=1`, `indFinal=1`,
  `idDest=1`, destinatário opcional (CPF/CNPJ sem endereço), pagamentos
  dinheiro/cartão/Pix/fiado (`05`, a prazo)/transferência/outros e troco.
  CFOP precisa ser interno (`5xxx`); ICMSUFDest não é enviado.
- Ambiente configurável: homologação (`tpAmb=2`) ou produção (`tpAmb=1`).
  UF configurável (padrão MA), com validação do código IBGE do município.
- Emissão síncrona via `@brasil-fiscal/nfe` (`NFeCore`, modelo 65) com QR Code
  v2 usando o CSC local. Antes de transmitir, o sistema consulta o status do
  serviço modelo 65; se a SEFAZ estiver indisponível, **não transmite e não
  consome numeração**.
- Validação do retorno: cStat 100/150, protocolo de 15 dígitos, chave modelo
  65 com dígito verificador, CNPJ, série/número, ambiente e XML assinado igual
  ao autorizado. DANFE NFC-e (cupom com QR Code) é gerado localmente.
- Consulta por chave de acesso para documentos pendentes.
- Endpoints do bridge desktop: `POST /fiscal/nfce/status`,
  `POST /fiscal/nfce/authorize`, `POST /fiscal/nfce/consult`, além dos de CSC
  já existentes. O bridge legado foi removido na Fase 0 e nunca teve emissão
  fiscal — NFC-e exige o SuperMarket Desktop.
- Tela fiscal web: ambiente, série/próximo número, natureza da operação,
  CPF/CNPJ opcional do consumidor, teste de conexão, habilitação/bloqueio,
  emissão da venda selecionada, resultado com protocolo/chave/QR Code,
  consulta de pendentes e download do DANFE.
- Migrations `202612240009_nfce_emission.sql` e
  `202612250010_fase1_integridade_fiscal.sql` (ainda **não aplicadas**,
  aplicar nessa ordem): ambiente NFC-e próprio, contadores de numeração por
  ambiente, unicidade fiscal por venda, snapshot da venda na reserva,
  reciclagem de número rejeitado/não transmitido (denegado nunca recicla),
  série travada após uso, trava de perfil tributário confirmado em produção
  e fim do legado Vault/bucket de certificado. Detalhes em `docs/FASE-1.md`.
- O bridge só emite para reserva validada no banco (venda, totais, série,
  número, ambiente, CNPJ, CRT e perfil conferem) e persiste chave/XML
  assinado/QR Code **antes** de transmitir; produção ainda exige confirmação
  em diálogo nativo do desktop.
- Edge function `nfe-authorized-result`: atestação v3 com cadeia ICP-Brasil
  validada até a AC Raiz Brasileira é obrigatória em produção (v1/v2 só em
  homologação). Documento autorizado nasce **não reconciliado** até consulta
  direta à SEFAZ/DF-e confirmar. Precisa ser **reimplantada**.

## Travas de produção (todas precisam passar)

1. Ambiente `producao` selecionado explicitamente (o padrão é homologação).
2. Checkbox de confirmação de produção marcado na tela + confirmações modais
   para habilitar e para emitir.
3. Habilitação registrada no banco pelo proprietário
   (`nfce_production_enabled_at/by`), via `set_nfce_emission_enabled` com
   `p_production_confirmed=true`.
4. Certificado A1 local válido, com autenticação TLS e CNPJ igual ao emitente.
5. CSC + identificador do CSC salvos localmente (criptografados pelo SO,
   nunca enviados ao Supabase nem registrados em log).
6. Numeração reservada atomicamente no Supabase antes da transmissão.
7. Perfil tributário de todos os itens confirmado (`tax_confirmed_by/at`) e
   CEST definido — exigido na tela, no bridge e no banco.
8. Confirmação nativa no aplicativo desktop no momento da emissão.

## Pré-requisitos da loja (confirmados para a loja atual)

- Loja no Maranhão (MA), credenciada para NFC-e na SEFAZ-MA.
- Certificado A1 ICP-Brasil válido do CNPJ emitente.
- CSC e identificador do CSC emitidos pela SEFAZ.

Se algo mudar (nova loja/UF), o credenciamento NFC-e é feito no portal da
SEFAZ da UF; o CSC é gerado nesse credenciamento e deve ser tratado como
segredo.

## Passo a passo para a primeira emissão real

1. Com backup e conferência prévia de duplicidades/legado, aplicar as
   migrations `202612240009_nfce_emission.sql` e
   `202612250010_fase1_integridade_fiscal.sql`, nessa ordem, e reimplantar a
   edge function `nfe-authorized-result`.
2. Atualizar o SuperMarket Desktop na máquina da loja com este código.
3. Conferir dados do emitente (CNPJ, IE, endereço, UF MA, código IBGE do
   município), CRT e perfis tributários de venda de cada produto
   (NCM, CFOP 5xxx, origem, ICMS CST/CSOSN, PIS/COFINS, CEST quando aplicável)
   **validados com o contador**.
4. Definir série e próximo número da NFC-e **por ambiente** (homologação e
   produção têm contadores separados; série trava após o primeiro uso e o
   próximo número não retrocede sobre numeração consumida).
5. Salvar certificado A1 e CSC no desktop da loja.
6. Na tela fiscal, selecionar **produção**, marcar a confirmação e clicar em
   **Testar conexão SEFAZ NFC-e**. Isso chama o status do serviço modelo 65
   com o certificado local e diagnostica a conexão (certificado, TLS,
   endpoint do autorizador). Sucesso (cStat 107) não comprova credenciamento.
7. Habilitar a emissão em produção (somente proprietário).
8. Emitir uma venda real de baixo valor, conferir protocolo, chave, QR Code
   (consultar no portal da SEFAZ-MA) e impressão do DANFE NFC-e.
9. Guardar os XMLs (assinado/autorizado) — ficam no Storage do Supabase e em
   `fiscal-documents/nfce/<chave>/` no desktop.

Recomendação: mesmo com produção escolhida, vale emitir uma NFC-e em
homologação antes, para validar XML, QR Code e impressão sem valor fiscal.

## Erros e o que fazer

- **Rejeição (ex.: cStat 215, 539):** a nota não foi autorizada e a numeração
  não foi consumida; corrija a causa e emita novamente — o número rejeitado
  é reciclado automaticamente na próxima reserva da mesma série/ambiente.
- **Denegação (110, 301, 302, 303):** numeração consumida; não retransmita.
  Regularize a situação cadastral do emitente/destinatário.
- **cStat 150 (autorizada fora de prazo), timeout ou resposta incerta:** não
  retransmita. O documento fica `transmitting`; use **Consultar SEFAZ** na
  lista de documentos para confirmar pela chave.
- **SEFAZ indisponível no status:** nada é transmitido e nenhum número é
  reservado (o teste de status roda antes da reserva na tela e antes da
  transmissão no desktop).
- **Upload/registro falhou após autorização:** o documento permanece pendente
  com chave/XML/QR Code; consulte para concluir o registro, sem retransmitir.

## Limitações conhecidas

- Contingência offline (tpEmis 9) **não** implementada.
- Cancelamento de NFC-e **não** implementado nesta entrega.
- Inutilização de numeração não automatizada.
- QR Code exibido na tela como texto/link; a imagem vai no DANFE NFC-e em PDF.
- Tributação depende dos perfis cadastrados e validação do contador; o
  sistema não decide CST/CSOSN/alíquotas sozinho.

## O que ainda falta validar com transmissão real

- Endpoint/autorizador NFC-e da SEFAZ-MA em produção com o certificado real.
- Credenciamento e CSC reais (QR Code aceito na consulta pública).
- Retorno/protocolo de produção e DANFE na impressora térmica da loja.
- Comportamento em rejeição real e na consulta de pendência.
