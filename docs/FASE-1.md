# Fase 1 — Integridade fiscal (ZENIRA SUPERMERCADO)

Implementada localmente em 25/12/2026 na branch `fase-1-integridade-fiscal`,
a partir da Fase 0. **Nada foi aplicado no Supabase real, nenhuma transmissão
à SEFAZ foi feita e produção não foi habilitada.** Prioridade definida pelo
proprietário: integração SEFAZ/NFC-e e funcionamento real antes de funções
novas; abertura/fechamento de caixa ficou fora, como pedido.

## O que mudou, por achado da auditoria

- **C11 — interceptador de transporte.** Status e consulta usam o mesmo
  `transport.send` da autorização na biblioteca; o interceptador antigo
  exigia `<NFe>` em todo envelope e quebraria o status antes da primeira
  transmissão, queimando o número reservado. Agora só o envelope de
  autorização é interceptado (verificação do XML assinado + persistência
  prévia); status/consulta passam intactos. Falha pré-envio retorna
  `not_transmitted` sem consumir numeração; rejeição também não consome;
  incerteza pós-envio continua exigindo consulta, sem retransmissão.
- **C10 — perfil tributário confirmado.** NFC-e de produção exige, em
  profundidade (web antes de reservar, builder, bridge via reserva e banco
  na reserva), `tax_confirmed_by/at`, `cest_applicable` definido e CEST de 7
  dígitos quando aplicável, para todos os itens. Homologação continua
  permitida sem confirmação (decisão reversível).
- **C12 — `create_pending_nfce` removido.** A função legada que consumia
  numeração sem guardas foi retirada da migration `202612240009` (ainda não
  aplicada) e derrubada na `202612250010`. Numeração só via
  `reserve_nfce_document` / `reserve_nfe_homologation_document`, com guardas
  completas.
- **A16 — unicidade fiscal por venda.** Índice único parcial (um documento
  `pending/transmitting/authorized/contingency` por venda, qualquer modelo
  ou ambiente), guardas nas reservas e na web, e `sale_snapshot` (venda,
  itens, pagamentos e perfis) gravado na reserva. A migration aborta se já
  existirem duplicidades ativas, para resolução manual antes de aplicar.
- **A15 — persistência antes de transmitir.** O interceptador vincula
  chave/XML assinado/QR Code ao documento (`attach_fiscal_signed_xml`) antes
  do envio real; se persistir falhar, nada sai para a SEFAZ. Pendente com
  chave é consultável na tela (lista de 50, com chave/protocolo/motivo e
  botão atualizar); pendente sem chave mostra orientação de não retransmitir.
- **A14 — política de numeração.** Contadores NFC-e separados por ambiente
  (`nfce_*_homologacao` / `nfce_*_producao`); rejeitado/não transmitido é
  reciclado (menor número, preferindo a mesma venda, com auditoria
  `nfce_number_recycled`/`nfe_number_recycled`); denegado (110/301/302/303)
  nunca recicla e vira status próprio `denied`; série travada após uso e
  próximo número não retrocede sobre numeração consumida (NFC-e e NF-e).
- **A18 — fim do legado Vault/bucket.** Wrappers que aceitavam CSC/senha,
  funções privadas `*_vault_legacy`, segredos legados do Vault, policies e
  bucket `fiscal-certificates` (apagado só se vazio; senão aviso e privado) e
  colunas `csc`, `csc_id`, `csc_secret_id`, `certificate_*` removidos na
  migration. `save_nfe_connection_profile` virou implementação direta, sem
  Vault, com travas A14. **Se CSC ou senha já foram gravados pelo caminho
  legado, rotacionar o CSC na SEFAZ após aplicar.**
- **C9 — cadeia ICP-Brasil e reconciliação.** Atestação v3 carrega a cadeia
  do PFX; a edge function valida assinaturas, validade, CA dos emissores,
  key usage da folha e fingerprint SHA-256 da AC Raiz Brasileira (v10/v5,
  em `supabase/functions/nfe-authorized-result/chain.ts`). Produção exige v3;
  v1/v2 só em homologação. Documento autorizado nasce `not_reconciled`:
  atestação não é prova de autorização — só consulta direta à SEFAZ/DF-e
  reconcilia. Revogação (CRL/OCSP) ainda não é consultada.
- **Validação de reserva no bridge + confirmação nativa.** O bridge só emite
  para reserva validada no banco (`get_fiscal_reservation` com a sessão do
  proprietário): documento, venda, totais, itens, pagamentos, série/número,
  ambiente, CNPJ, CRT, habilitação de produção e perfil confirmado conferem
  antes de transmitir. Emissão NFC-e de produção ainda exige confirmação em
  diálogo nativo do desktop, fora da página.

## Decisões tomadas (reversíveis)

- Homologação sem perfil confirmado continua permitida; a trava C10 é de
  produção, como apontava a auditoria.
- Reciclagem reaproveita a linha do documento rejeitado/não transmitido
  (histórico do retorno anterior fica em `fiscal_audit_logs`).
- Contador legado vira o do ambiente configurado; o outro ambiente começa na
  mesma série, número 1 — conferir antes da primeira emissão de cada ambiente.
- Atestações antigas (v1/v2) continuam aceitas só em homologação.

## Limitações da validação

- SQL validado por parser (pglast) e testes estáticos; **não** executado
  contra banco. `supabase/verification/test_fase1_integridade_fiscal.sql`
  confere a estrutura após aplicar, em banco isolado/staging.
- Cadeia ICP-Brasil testada com certificados sintéticos; fingerprints da AC
  Raiz conferidos em listagens públicas em 25/12/2026 — reconfirmar no ITI
  antes da primeira emissão de produção.
- Windows real, hardware, Supabase real e SEFAZ real continuam sem teste.

## O que falta para a primeira emissão

1. Push/CI remoto (workflow ainda fora do GitHub) e validação em Windows
   real com o instalador novo, mantendo o anterior para rollback.
2. Backup e conferência prévia no Supabase (duplicidades ativas por venda,
   legado Vault/bucket), aplicar `202612240009` e depois `202612250010`,
   nessa ordem, e reimplantar a edge function `nfe-authorized-result`.
3. Atualizar o desktop da loja; conferir A1 + CSC locais, emitente, CRT,
   perfis tributários com o contador e série/próximo número por ambiente.
4. Testar conexão SEFAZ NFC-e; recomendação: uma emissão em homologação
   antes, mesmo com a preferência por produção direto.
5. Habilitar produção como proprietário e emitir venda real de baixo valor,
   conferindo protocolo, chave, QR Code no portal SEFAZ-MA, reconciliação e
   impressão térmica do DANFE. Confirmar com o proprietário imediatamente
   antes, pois consome numeração e tem valor fiscal real.
