# Primeira NF-e 55 em homologação — roteiro seguro

Data: 21/12/2026

Este roteiro é limitado à homologação. Não libera produção.

## 1. Campos do perfil tributário de venda

O formulário real exige ou permite os seguintes campos.

| Campo | O que significa | De onde vem | Posso descobrir sozinho? |
|---|---|---|---|
| NCM | Classificação fiscal da mercadoria | Características do produto e tabela oficial | Só confirme a correspondência exata da embalagem/especificação; é prudente confirmar com contador |
| CFOP | Natureza da saída/entrada | Operação, origem/destino e destinatário | Pode selecionar candidato, mas confirmar operação/UF com contador |
| Aplicabilidade CEST | Se CEST se aplica ao produto | Legislação estadual/CEST aplicável | Confirmar com contador |
| CEST | Código quando aplicável | Consulta oficial/contador | Não inventar; confirmar com contador |
| Origem da mercadoria | Origem nacional/importada | Cadastro/nota de compra | Pode validar com documentos de compra; classificação final confirmar com contador |
| CSOSN | Tributação do ICMS no CRT 1/2 | Regime/definições de Simples Nacional | Não afirmar sozinho; confirmar com contador |
| Alíquota ICMS | Percentual quando exigido pelo CSOSN | Legislação/regras do estabelecimento | Confirmar com contador |
| Redução da base ICMS | Percentual permitido | Legislação/CSOSN | Confirmar com contador |
| CST PIS | Tributação PIS da operação | Regime e natureza da receita/produto | Confirmar com contador |
| Alíquota PIS | Percentual PIS | Regime/contador | Confirmar com contador |
| PIS por unidade | Valor PIS por unidade | CST específico/contador | Confirmar com contador |
| Redução PIS | Redução da base PIS | CST/legislação/contador | Confirmar com contador |
| CST COFINS | Tributação COFINS da operação | Regime e natureza da receita/produto | Confirmar com contador |
| Alíquota COFINS | Percentual COFINS | Regime/contador | Confirmar com contador |
| COFINS por unidade | Valor por unidade | CST específico/contador | Confirmar com contador |
| Redução COFINS | Redução da base COFINS | CST/legislação/contador | Confirmar com contador |
| PIS-ST/COFINS-ST | Campos de substituição tributária | Quando aplicável por produto/UF | Confirmar com contador |
| CST IPI e alíquota | Quando há IPI | Produto/legislação/contador | Confirmar com contador |
| II | Imposto de importação | Operação de importação/documentação | Não calcular sozinho; responsável fiscal |
| ICMS UF destino | Alíquotas interno/interestadual | Operação interestadual/legislação | Confirmar com contador |
| IBS/CBS | Campos da reforma tributária | Layout vigente/contador/legislação | Confirmar com contador; não preencher por suposição |
| Imposto Seletivo | Campos específicos | Produto/legislação | Confirmar com contador |
| Confirmação fiscal | Confirmação pelo responsável | Usuário contador/responsável | Deve ser marcado por pessoa autorizada |

Campos adicionais ficam opcionais no formulário até o contador confirmar aplicabilidade.

## 2. Produto seguro para teste

Sugestão: um único item de **mercearia seca, embalagem definida, fora de
substituição tributária e não sujeito a IPI**, escolhido pelo contador.

Exemplos devem ser definidos pela embalagem física. Não use o nome comercial
sozinho para escolher NCM.

### Candidatos a confirmar

| Campo | Candidato técnico apenas | Fonte | Decisão |
|---|---|---|---|
| NCM | Nenhum proposto nesta sessão | Tabela TIPI/Nomenclatura Comum do Mercosul oficial | Confirmar com contador |
| CFOP | `5102` é candidato para venda dentro do estado de mercadoria adquirida/recebida de terceiros | Ajustes SINIEF/CONFAZ e tabela CFOP oficial | Confirmar operação/UF com contador |
| CSOSN | `102` ou outra opção só após definir enquadramento do Simples | Tabela oficial de CSOSN/Convênio/legislação Simples Nacional | Confirmar com contador |
| PIS | Não há código/valor seguro proposto nesta sessão | Lei/tabela CST PIS oficial e orientação do contador | Confirmar com contador |
| COFINS | Não há código/valor seguro proposto nesta sessão | Lei/tabela CST COFINS oficial e orientação do contador | Confirmar com contador |

`5102` não deve ser usado até confirmar venda dentro de MA e natureza da
mercadoria/origem. `102` não deve ser usado até confirmar enquadramento de
CSOSN do estabelecimento/produto.

Não preencher PIS/COFINS com CST ou alíquota por suposição.

## Fontes oficiais

- SVRS Portal NF-e: documentos/esquemas/notas técnicas:
  https://dfe-portal.svrs.rs.gov.br/Nfe/Documentos
- SVRS Portal NF-e: serviços:
  https://dfe-portal.svrs.rs.gov.br/Nfe/Servicos
- Portal SEFAZ-MA:
  https://portal.sefaz.ma.gov.br/
- Portal Nacional da NF-e:
  https://www.nfe.fazenda.gov.br/
- Portal CONFAZ: tabelas CFOP/ICMS/SINIEF:
  https://www.confaz.fazenda.gov.br/
- Receita Federal: TIPI/NCM e legislação PIS/COFINS:
  https://www.gov.br/receitafederal/

O portal MA específico não pôde ter seu conteúdo técnico extraído nesta
sessão. Credenciamento, endpoints estaduais específicos e regras MA não foram
presumidos.

## 3. Primeiro teste em homologação

### Antes da nota

1. Confirmar com o contador CRT 1, UF MA, enquadramento Simples, CFOP,
   NCM, CEST, CSOSN, PIS/COFINS e IBS/CBS aplicáveis.
2. Confirmar credenciamento específico NF-e 55 pela SEFAZ/contador.
3. Confirmar emitente: CNPJ, IE, razão social, endereço e município.
4. Confirmar A1 real no computador; não enviar senha/certificado pelo chat.
5. Confirmar série/número de homologação e ambiente.
6. Não liberar produção.

### Cadastrar produto

1. Criar um único produto ativo.
2. Conferir unidade, quantidade, preço e código de barras.
3. Abrir Perfil Tributário de Venda.
4. Preencher somente campos confirmados pelo contador.
5. Confirmar aplicabilidade CEST.
6. Confirmar CSOSN, PIS e COFINS.
7. Confirmar o perfil e registrar a pessoa responsável.
8. Bloquear emissão se o perfil estiver incompleto.

### Criar venda

1. Abrir caixa.
2. Adicionar somente o produto de teste.
3. Informar quantidade e valor.
4. Finalizar a venda sem dados reais ou com dados sintéticos autorizados.
5. Confirmar venda, itens, pagamento e baixa de estoque.
6. Não gerar nota automática sem destinatário válido.

### Dados do comprador

1. CPF/CNPJ válido.
2. Nome/razão social.
3. Indicador IE.
4. Endereço completo.
5. Município/UF/código IBGE/CEP.
6. Confirmar consumidor final e presença do comprador conforme operação.

O código atual exige esses dados e não deve ser relaxado sem fonte oficial ou
confirmação do contador.

### Preparar NF-e

1. Selecionar a venda concluída na tela fiscal.
2. Confirmar ambiente homologação.
3. Validar XML local e assinatura com A1.
4. Confirmar perfil fiscal do único produto.
5. Executar pré-check sem transmissão.
6. Reservar numeração somente no último passo.
7. Transmitir uma única vez.

### Interpretar retorno

- Serviço disponível não prova credenciamento.
- Assinatura local não prova autorização.
- cStat 100 ou 150 é candidato a autorizado, mas exige chave, XML, protocolo
  15 dígitos e consistência completos.
- Protocolo/nota divergente: não considerar autorizado.
- Timeout ou resposta incompleta: manter incerto; consultar antes de repetir.
- Rejeição: registrar cStat/motivo, corrigir causa identificada e nova tentativa
  somente conforme regra de número/documento.
- Rejeição por credenciamento: confirmar na SEFAZ/contador; não repetir
  alterando dados fiscais para contornar.

### DANFE

1. Só baixar/abrir DANFE após autorização efetiva da SEFAZ.
2. Conferir chave, emitente, destinatário, itens, protocolo e ambiente.
3. Confirmar se o layout/DANFE aplicável é o modelo esperado.
4. Testar impressão física somente com documento autorizado.
5. Não considerar um PDF gerado antes da autorização como DANFE autorizado.

## 4. Mensagem curta para o contador

> Preciso validar a primeira NF-e 55 em homologação para um único produto de
> mercearia seca sem substituição tributária. Para CRT 1 (Simples Nacional),
> confirme: CNPJ/IE/município e credenciamento NF-e 55; UF MA/CFOP da operação;
> NCM exato do produto e embalagem; aplicabilidade CEST; CSOSN; CST e alíquota
> PIS/COFINS; IBS/CBS aplicáveis; destinatário/consumidor final; presença do
> comprador; e modelo/layout/DANFE aplicável. Informe os códigos exatos e quando
> houver diferença por operação dentro do estado. Não preciso de senha nem
> certificado por mensagem.

## 5. O que não posso confirmar nesta sessão

- Credenciamento específico da empresa.
- Dados fiscais reais.
- Endpoint/norma estadual atual aplicada pelo MA.
- NCM exato do produto sem embalagem/especificação.
- CSOSN/PIS/COFINS exatos.
- Regras finais de IBS/CBS para o período e regime.
- Cancelamento/devolução/contingência específicos.
- Homologação real e autorização da SEFAZ.

## 6. Temas que precisam de confirmação específica

- **DANFE simplificado:** confirmar com contador/SEFAZ-MA o modelo/layout
  aplicável ao modelo 55 e ao período; não presumir que o DANFE simplificado
  substitui o DANFE obrigatório.
- **Cancelamento:** confirmar prazo, evento, motivo e situação da NF-e.
- **Devolução:** confirmar documento referenciado, evento e tratamento fiscal.
- **Contingência/queda de internet:** confirmar modalidade autorizada, prazo,
  impressão e posterior sincronização/transmissão.
- **Transmissão incerta:** consultar recibo/situação antes de nova tentativa.

O portal SVRS oficial lista NT 2026.002 RTC v1.11 sobre DANFE Simplificado
Tipo 2 e NT 2026.010 sobre leiaute de impressão/DANFE da reforma. A aplicação
ao estabelecimento e período ainda depende de confirmação oficial/contador.
