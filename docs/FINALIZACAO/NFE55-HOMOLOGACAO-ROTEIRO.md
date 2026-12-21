# NF-e 55 — auditoria do fluxo e roteiro de homologação

Data: 21/12/2026

## Escopo

Auditoria somente leitura do fluxo local. Não transmitida NF-e, não usado
certificado real, não aplicado migration remota e produção não liberada.

O objetivo é preparar o primeiro teste em homologação sujeito à confirmação
do contador e da SEFAZ-MA.

## Fluxo localizado: venda no caixa até DANFE

O fluxo não é totalmente integrado em uma única tela:

1. PDV registra uma venda concluída e gera comprovante não fiscal.
2. A tela fiscal carrega até 20 vendas concluídas para teste.
3. O operador seleciona uma venda e informa destinatário/dados fiscais.
4. O app valida dados da empresa, CRT, perfil fiscal, total, pagamentos e
   destinatário.
5. Habilitação homologação exige proprietário e configuração remota.
6. Pré-flight local valida certificado, XML e comunicação.
7. O app reserva número por RPC.
8. O Electron/bridge assina e transmite a NF-e.
9. O retorno é validado localmente: chave, XML, protocolo, ambiente, cStat.
10. Os XML/PDF são enviados ao Storage e a atestação é validada pela Edge
    Function.
11. O app baixa/abre o DANFE; não envia o DANFE automaticamente à impressora
    térmica neste fluxo localizado.

## O que falta

### Técnicos/banco

- Confirmação remota das migrations/RPC/triggers/grants/RLS.
- Confirmação da reserva 004 e constraint 005 no projeto.
- Confirmação de storage `fiscal-documents`, políticas e upload.
- Confirmação da Edge Function `nfe-authorized-result` e secrets/versão.
- Teste ponta a ponta Supabase/bridge/Electron com dados sintéticos.
- Recuperação de upload remoto pendente e cópia local falha.
- Confirmação de persistência após reinício.

### Fiscal/homologação

- A1 real correspondente ao emitente.
- mTLS/SOAP real.
- Credenciamento específico NF-e 55 confirmado pela SEFAZ/contador.
- Dados reais do emitente/destinatário.
- Produtos/perfis fiscais confirmados pelo contador.
- Autorização efetiva em homologação.
- Evidência de ambiente/endpoint oficial vigente.
- DANFE efetivamente autorizado testado e impresso no equipamento.
- Cancelamento, devolução e contingência testados, se aplicáveis.

### Integração caixa→NF-e

- Não há emissão automática diretamente no fluxo de venda; o usuário volta à
  tela fiscal, seleciona uma venda concluída e transmite manualmente.
- O destinatário não é coletado pelo caixa; a tela fiscal exige dados separados.
- O fluxo atual não parece oferecer destinatário não identificado; o validador
  exige CPF/CNPJ.
- Não há impressão física automática do DANFE localizada.

## Dados do comprador/destinatário no código atual

O validador exige:

- CPF **ou** CNPJ válido;
- nome ou razão social;
- indicador de inscrição estadual: 1, 2 ou 9;
- logradouro;
- número;
- bairro;
- município;
- UF;
- código IBGE de 7 dígitos;
- CEP com 8 dígitos.

O fluxo também recebe:

- consumidor final: 0 ou 1;
- presença do comprador: 0, 1, 2, 3, 4, 5 ou 9.

Importante: isso é o que o código atual valida, não necessariamente a regra
legal mínima para toda operação. Pode ser mais restritivo que o modelo oficial
e bloqueia destinatário não identificado no fluxo localizado.

## Como coletar no caixa

Fluxo recomendado para primeiro homologação:

1. Na finalização da venda, pergunta opcional: “Identificar destinatário?”.
2. Se identificado, solicitar CPF/CNPJ e buscar cliente cadastrado.
3. Confirmar nome e endereço completo.
4. Confirmar indicador IE com orientação do sistema/contador.
5. Consumidor final e presença do comprador conforme operação.
6. Não preencher dados fiscais por suposição.
7. Antes de preparar NF-e, mostrar resumo e bloquear campos pendentes.

Para operação sem identificação, não ativar até o contador/SEFAZ confirmar se
a regra/layout aplicável permite e o sistema implementar o grupo obrigatório
correto. Atualmente o validador não aceita documento vazio.

## Fontes oficiais consultadas

- SVRS Portal NF-e — documentos:
  `https://dfe-portal.svrs.rs.gov.br/Nfe/Documentos`
- SVRS Portal NF-e — serviços:
  `https://dfe-portal.svrs.rs.gov.br/Nfe/Servicos`
- Portal SEFAZ-MA:
  `https://portal.sefaz.ma.gov.br/`
- Endpoint resolvido pelo pacote fiscal atual para MA/homologação:
  `https://hom.sefazvirtual.fazenda.gov.br/...`

O portal SEFAZ-MA foi acessado como SPA e o conteúdo específico não pôde ser
extraído com o método disponível nesta sessão. Não confirmei credenciamento,
procedimentos estaduais ou regras específicas do Maranhão por essa fonte.

O portal SVRS oficial listava, em 21/12/2026:

- pacote de schemas 010i v1.02 — NT 2025.002 v1.60 e NT 2026.011 v1.00;
- pacote posterior NT 2025.002 v1.61 — ajustes em regras de validação;
- NT 2026.002 RTC v1.11 — DANFE Simplificado Tipo 2;
- NT 2026.010 — alterações no leiaute de impressão/DANFE da reforma;
- NT 2025.002/RTC e NT 2026.006/008 relacionadas à Reforma Tributária,
  vinculação de pagamento e valor líquido.

Isso confirma que regras vigentes precisam ser validadas por data de
implementação. Não afirma que todos são aplicáveis ao cenário/prazo do
supermercado.

## Regras que precisam de confirmação específica

Não declarar conclusão sem confirmação oficial/contador:

- consumidor final identificado/não identificado para NF-e 55;
- campos do destinatário exigidos pelo layout vigente;
- UF MA/SVAN/SVRS/SVAN e endpoint oficial vigente;
- credenciamento NF-e 55;
- DANFE modelo 55/DANFE simplificado aplicável;
- IBS/CBS: campos, CST/cClassTrib, bases, alíquotas, competência e regimes;
- dados de pagamento/split payment aplicáveis;
- cancelamento: prazo, evento, motivo e fluxo;
- devolução: evento/documento referenciado e tributação;
- contingência/offline: modalidade, prazo, EPEC/FS-da e impressão;
- queda de internet/transmissão incerta: consulta prévia obrigatória.

## IBS/CBS no código atual

- O perfil aceita JSON `ibs_cbs`.
- `fiscal.cjs` copia o perfil para o item e calcula `baseCalculo`;
- há teste local de `competApur`.
- Há schemas locais PL_010i v1.02.

Pendências:

- Não há validação contábil de alíquotas/bases/cClassTrib;
- não há confirmação de aplicabilidade;
- não é seguro preencher pelo contador automaticamente;
- o usuário não deve testar valores tributários inventados.

## Primeiro roteiro de homologação

### Pré-condições

- Projeto Supabase oficial confirmado.
- Backup/migrations remotas conferidas e autorizadas.
- Emitente cadastrado completo.
- CRT confirmado pelo contador.
- A1 válido correspondendo ao emitente.
- Certificado instalado/validado no Windows.
- Credenciamento NF-e 55 confirmado por canal externo.
- Produtos e tributação confirmados pelo contador.
- Série/número não conflitantes.
- Usuário proprietário.
- Ambiente exclusivamente homologação.
- Produção bloqueada.

### Passos

1. Abrir o app instalado no Windows.
2. Login owner.
3. Confirmar empresa/UF/município/IE/CNPJ/endereço.
4. Confirmar CRT, série e numeração.
5. Importar A1 local e validar senha/validade/titular.
6. Testar comunicação/status com homologação; registrar resposta.
7. Confirmar que serviço disponível não prova credenciamento.
8. Criar venda sintética concluída no ambiente controlado.
9. Selecionar venda na tela fiscal.
10. Informar destinatário identificado sintético válido conforme orientação
    do contador.
11. Preencher consumidor final/presença/IE/endereço.
12. Executar diagnóstico local de XML/assinatura.
13. Confirmar pendências de produto/perfil.
14. Reservar numeração somente no último passo.
15. Transmitir uma NF-e em homologação.
16. Consultar recibo/situação em caso de resposta incerta; não retransmitir.
17. Confirmar cStat 100/150, chave 44 dígitos, protocolo 15 dígitos, XML
    assinado/protocolado consistentes.
18. Confirmar autorização na SEFAZ.
19. Baixar/abrir DANFE autorizado.
20. Validar impressão física do DANFE no equipamento.
21. Registrar evidências sem certificado/senha/secret.

### Critérios de autorização local

Não chamar “autorizado” por:

- serviço online;
- HTTP 200;
- assinatura local;
- protocolo sozinho;
- DANFE gerado antes da confirmação.

Só considerar autorizado após cadeia consistente de autorização efetiva.

## Produção

Não desbloquear. Após homologação real e critérios externos aprovados, uma
operação separada deve exigir autorização expressa da empresa/contador e
critérios fiscais adicionais.
