# Auditoria — integração fiscal própria versus serviços externos

Data: 21/12/2026
Modo: somente leitura; nenhuma emissão, contratação, migration ou alteração fiscal.

## Resumo executivo

Para custo adicional em R$ 0,00, a melhor hipótese técnica é evoluir o módulo
próprio já existente, não substituir integralmente por uma API comercial.
Essa conclusão não significa que o próprio está pronto: NF-e 55 não foi
comprovada em homologação real nesta sessão e NFC-e 65 está desativada no
Electron.

Uma solução própria com bibliotecas abertas pode ter custo de software nulo,
mas não custo operacional nulo. Incluem servidor/manutenção, atualizações,
certificados, testes, conformidade, suporte e desenvolvimento.

## Diagnóstico da Zenira atual

### Implementado no código

- Electron/React/TypeScript/Supabase.
- Certificado A1 importado e protegido localmente com `safeStorage`.
- Assinatura XML local e diagnósticos.
- Status SOAP/mTLS e endpoints SEFAZ.
- NF-e 55: geração, assinatura, transmissão, consulta, protocolo, XML,
  armazenamento e download de DANFE no fluxo fiscal.
- Proteções de protocolo, duplicidade e homologação em migrations locais.
- Comprovante não fiscal do PDV.
- Impressora térmica de texto pelo bridge Windows.
- PDFKit/DANFE retornado pelo fiscal provider/bridge.
- Edge Function `nfe-authorized-result`.

### Comprovado nesta auditoria

- Compilações/testes locais existentes.
- Estruturas de código e arquivos.
- Limites/fluxos internos unitários.

### Não comprovado

- Migrations remotas.
- RLS/policies/grants reais.
- Credenciamento/homologação real.
- A1 real no Windows da empresa.
- mTLS/SEFAZ real.
- Autorização real.
- Impressão física de DANFE.
- Assinatura Authenticode.

### NFC-e 65

O repositório possui migrations/configuração de NFC-e, mas
`apps/desktop/src/main.cjs` responde que o aplicativo atende somente NF-e 55
e NFC-e 65 está desativada.

Estado: não utilizar como pronto.

### Contingência

Não há contingência própria validada ponta a ponta nesta auditoria. Existem
tratamentos de resposta incerta e consulta antes de retransmitir; offline não
foi comprovado.

## Arquitetura atual

```text
PDV React -> Supabase -> RPC/tabelas
           -> Local Bridge/Electron
                -> A1 safeStorage
                -> assinatura XML
                -> SEFAZ SOAP/mTLS
                -> XML/DANFE
                -> Storage/DB
                -> impressora térmica/comprovante
```

A maior parte da persistência comercial é Supabase. O fiscal 55 está no
Electron/bridge e usa bibliotecas npm, não um backend fiscal separado.

## Comparação pública de fornecedores

### PlugNotas

Evidência pública:

- API tem sandbox e endpoints de certificado, NFe, NFCe, XML/PDF e webhook.
- Cadastro de certificado aceita PFX/CER/P12/P7 por upload e senha.
- Publica NF-e/NFC-e e PDFs/XML.

Não confirmado publicamente nesta auditoria:

- plano gratuito e limites gratuitos;
- custo inicial/mensalidade por emissão;
- agente local de impressoras;
- impressão automática integrada;
- contingência offline;
- custos adicionais de assinatura/consulta.

Consultar fornecedor comercial.

### Focus NFe

Evidência pública:

- documentação NF-e 55 e NFC-e 65;
- emissão assíncrona/síncrona conforme configuração;
- XML/DANFE e webhooks;
- cadastro de emitente, upload A1 e senha no painel;
- credenciamento e contingência documentados.

Não confirmado:

- plano gratuito/limites;
- mensalidade/custo por emissão;
- impressão automática/agente local;
- custos adicionais.

Consultar tabela comercial, contrato e suporte.

### Brasil NFe

Evidência pública da página:

- NF-e 55 e NFC-e 65 na mesma API/plano;
- página declara plano R$49,90/mês, emissão “ilimitada”, 1 CNPJ;
- XML Base64/PDF/QR Code;
- homologação gratuita para teste;
- Agente local NFC-e com contingência offline;
- Windows/Linux;
- cancelamento/inutilização/CCe/devolução/complementar conforme plano.

Limites:

- preço/mensalidade é afirmação pública do fornecedor, não contrato;
- confirmar impostos/taxas, fidelidade, limites reais, SLA, suporte;
- impressão automática deve ser confirmada tecnicamente no Agente/API;
- compatibilidade MA/credenciamento/contingência deve ser validada.

## Comparação

| Critério | PlugNotas | Focus NFe | Brasil NFe | Solução própria |
|---|---|---|---|---|
| Custo inicial | NÃO CONFIRMADO | NÃO CONFIRMADO | NÃO CONFIRMADO | Desenvolvimento/equipamento |
| Mensalidade | NÃO CONFIRMADO | NÃO CONFIRMADO | Página afirma R$49,90/mês | R$0 de licença fiscal esperada |
| Custo por emissão | NÃO CONFIRMADO | NÃO CONFIRMADO | Página afirma emissão ilimitada no plano | R$0 por emissão pelo código, infraestrutura à parte |
| Plano gratuito | NÃO CONFIRMADO | NÃO CONFIRMADO | Homologação gratuita afirmada pela página | Software/bibliotecas podem ser gratuitas |
| NF-e 55 | API pública indica suporte | Documentado | Afirmado pela página | Implementação 55 em desenvolvimento |
| NFC-e 65 | API pública indica suporte | Documentado | Afirmado pela página | Código/configuração parcialmente; bridge desativado |
| Certificado A1 | Upload de arquivo/senha na API pública | Upload no painel documentado | Página afirma A1/A3; detalhes não confirmados nesta auditoria | Local Electron/safeStorage |
| XML autorizado | Endpoints públicos indicam XML | Documentado | XML Base64 declarado | Implementado parcialmente |
| DANFE/PDF | Endpoint PDF público | Caminho DANFE documentado | PDF declarado | PDF retornado/baixado; impressão não validada |
| Impressão automática | NÃO CONFIRMADO | NÃO CONFIRMADO | Agente/NFC-e; impressão específica NÃO CONFIRMADA | Comprovante térmico implementado; DANFE não integrado |
| Webhooks | Documentado | Documentado | NÃO CONFIRMADO nesta auditoria | Supabase/Edge/consulta local |
| Contingência | NÃO CONFIRMADO | Documentado em guias | Página afirma contingência NFC-e/Agente | Não validada |
| Integração Zenira | Possível por API | Possível por API | Possível por API/Agente | Já integrada no monorepo |
| Dependência externa | Comercial | Comercial | Comercial | Infra/SEFAZ/bibliotecas |

## Código aberto/gratuito

### sped-nfe/NFePHP

- Código público e licença LGPL-3.0 encontrada no sped-nfe.
- Pode gerar/comunicar NF-e com SEFAZ.
- sped-da gera documentos auxiliares/DANFE.
- Não significa R$0 operacional.

Custos indiretos:

- servidor/manutenção;
- atualização de schemas/notas técnicas;
- suporte/homologação;
- segurança;
- infraestrutura de filas/backup;
- desenvolvimento PHP/integração Node/Electron;
- riscos legais e de conformidade.

### Bibliotecas próprias já usadas

- @brasil-fiscal/nfe;
- @adatechnology/fiscal-provider;
- node-forge;
- pdfkit;
- xmllint-wasm.

Licenças/contratos destes pacotes não foram auditados integralmente nesta
sessão. Não declarar código aberto ou gratuito sem revisão do pacote/licença.

## Segurança

Pontos positivos:

- A1 tratado no Electron;
- senhas/arquivo não observados no fluxo web/Supabase atual;
- safeStorage;
- produção bloqueada;
- guards de duplicidade/protocolo.

Pendências:

- Vault/RPC legado remoto não confirmado;
- RLS/grants remoto não confirmado;
- certificado real/Windows não testado;
- Edge Function/Storage remotos não comprovados;
- logs/IPC precisam revisão;
- contingência não validada;
- assinatura do instalador não comprovada.

Não armazenar certificado/senha/CSC como segredo administrativo no frontend,
Electron distribuído ou instalador.

## Impressão automática

Abordagens:

1. Agente local de impressão integrado ao Electron.
2. Bridge HTTP local já existente.
3. PDF/DANFE aberto pelo navegador (atual), não automático.

Melhor caminho com arquitetura atual:

- manter Electron/bridge;
- após autorização comprovada, enviar DANFE/PDF ao bridge;
- usar spooler Windows/PDF e driver específico;
- para térmica, suporte ESC/POS pode ser necessário além do PDF;
- confirmar modelo/driver de cada impressora.

Não há evidência de impressão física automática DANFE nesta auditoria.

## Melhor alternativa para a Zenira

### Hipótese recomendada

Continuar com o módulo próprio como base, por:

- já existe integração Electron/fiscal;
- custo de API pode ser evitado;
- evita migração dupla de certificado/dados;
- permite controle local.

Condicionantes:

- validar NF-e 55 real;
- fechar banco/RLS/guards;
- manter bibliotecas atualizadas;
- assumir custos humanos/infraestrutura;
- não declarar pronto antes de homologação real.

### Quando API comercial pode valer

- equipe não quiser operar SEFAZ/atualizações/schemas;
- necessidade de suporte/SLA;
- volume e contingência justificarem mensalidade;
- impressão/Agente forem comprovados;
- custo total comercial for menor que manutenção própria.

## Custo recorrente estimado

Não existe cotação contratada nesta auditoria.

- Solução própria:
  software fiscal de bibliotecas pode ser R$0, mas há custo humano,
  hospedagem/backup, monitoramento, atualizações e suporte.
- Brasil NFe:
  página pública afirma R$49,90/mês no plano NF-e/NFC-e; confirmar contrato.
- PlugNotas/Focus:
  NÃO CONFIRMADO.

## Plano de implementação — somente após autorização

1. Confirmar banco e migrations remotas.
2. Validar NF-e 55 real em homologação.
3. Fechar XML/protocolo/duplicidade/incerto.
4. Validar DANFE e impressora.
5. Decidir manutenção própria vs. API por custo total.
6. Se API comercial: homologação em sandbox, contrato/planos, A1/storage,
   webhooks, XML/PDF, contingência, impressão e reversão.
7. Produção somente com autorização expressa.

## Respostas finais

- **Vale a pena PlugNotas?** NÃO CONFIRMADO pelo material público desta
  auditoria; API parece robusta, mas preços/limites/impressora/contingência
  precisam de consulta comercial/técnica.
- **Vale a pena Focus NFe?** NÃO CONFIRMADO; documentação suporta NF-e/NFC-e
  e webhooks/XML/DANFE, mas custo/agente/impressão precisam confirmação.
- **Vale a pena Brasil NFe?** Pode valer se a oferta pública R$49,90/mês,
  emissão ilimitada e agente forem contratualmente confirmados e adaptarem à
  operação; não comprovado nesta auditoria.
- **É melhor continuar próprio?** Hipótese preferencial para custo zero,
  condicionado à validação real e capacidade de manutenção.
- **Existe alternativa realmente gratuita?** Software aberto pode ser gratuito
  (sped-nfe; manutenção/licenças precisam revisão), mas operação fiscal não
  elimina custos indiretos e não há serviço público garantido sem custo.
- **Melhor solução custo zero e confiabilidade:** próprio evoluído e aberto,
  desde que haja equipe/infraestrutura e homologação real; caso contrário,
  API comercial pode ser mais confiável por suporte/SLA.
