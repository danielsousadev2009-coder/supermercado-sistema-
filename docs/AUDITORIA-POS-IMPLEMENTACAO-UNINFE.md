# Auditoria Pós-Implementação — UniNFe no Zenira

Data: 22/12/2026

Escopo: auditoria técnica da migração já implementada. Não foram executadas
emissões fiscais reais, migrations remotas, alterações no Supabase, uso de
certificados reais ou credenciais reais.

## Resumo executivo

A integração UniNFe está presente no Electron e substitui as transmissões
NFC-e/NF-e dos endpoints ativos por uma fila baseada em arquivos. Foram corrigidos
nesta auditoria dois defeitos locais relevantes:

1. o PDV agora inicia a emissão NFC-e automaticamente após finalizar uma venda;
2. uma resposta de situação com cStat autorizado não é mais considerada autorização
   até existir XML `nfeProc/procNFe` correspondente.

O UniNFe ainda não está comprovado em homologação real. Os testes locais cobrem
pastas, XML, `.err`, reconciliação e bloqueios, mas não certificam SEFAZ-MA,
UniNFe instalado no Windows, A1 real, CSC real, serviço Windows ou impressão fiscal.

## 1. Integração do adaptador no Electron

Comprovado:

- `apps/desktop/src/uninfe-adapter.cjs` é carregado por `main.cjs`;
- o adaptador é criado com `app.getPath('userData')`;
- `main.cjs` fornece endpoints `/uninfe/*`;
- `main.cjs` prepara pastas, fila e configuração automática;
- o adaptador usa `@brasil-fiscal/nfe` somente para gerar o XML fiscal;
- não há transmissão direta de NFC-e/NF-e pelos novos endpoints ativos.

Pendências:

- o formato efetivo das pastas/retornos ainda precisa ser confirmado com o
  instalador real do UniNFe;
- o processo/serviço Windows não foi executado nesta auditoria;
- não foi comprovada a instalação como serviço em uma máquina limpa.

## 2. Encaminhamento NFC-e 65 e NF-e 55

### NFC-e 65

Comprovado no código:

- `/fiscal/nfce/emit` usa `buildUnsignedNfceXml`;
- o XML é submetido a `uninfeAdapter.submitXml` com modelo `65`;
- série, número, chave, ambiente e CNPJ são controlados;
- `/fiscal/nfce/reconcile` reconcilia o retorno;
- `/fiscal/nfce/test-connection` consulta o UniNFe;
- `/fiscal/nfce/cancel` gera evento de cancelamento;
- produção continua bloqueada por rota local.

### NF-e 55

Comprovado no código:

- `/fiscal/nfe/emit` existe e usa `buildUnsignedNfeXml`;
- o XML é submetido ao adaptador com modelo `55`;
- `/fiscal/nfe/reconcile` gera DANFE depois da reconciliação;
- `/fiscal/nfe/test-status` consulta status modelo 55.

Pendências:

- não foi encontrada uma interface completa de venda NF-e/destinatário no PDV;
- não foi implementado teste real de lote/recibo do UniNFe;
- cancelamento, inutilização e DANFE NF-e ainda não têm fluxo operacional completo
  no frontend.

## 3. Fluxo automático no PDV

Comprovado após correção:

- a finalização bem-sucedida possui `setLastSaleId(String(data))`;
- para pagamento diferente de fiado, a finalização chama
  `emitNfceForLastSale(String(data), tipoPagamento)`;
- a emissão recebe o ID real da venda em vez de depender apenas do estado React;
- a venda fiado continua excluída da NFC-e automática;
- o frontend continua bloqueando emissão NFC-e duplicada pela reserva Supabase.

Comportamento de timeout:

- o frontend aguarda reconciliações;
- em operação pendente, solicita `/uninfe/situation`;
- não confirma autorização com base somente em status de situação;
- não retransmite automaticamente a mesma operação.

## 4. Pastas, XML e `.err`

Comprovado:

- o adaptador cria `Geral`, `Envio`, `Retorno`, `Enviados`, `Erros`, `Backup`,
  `Validar`, `Validado` e fila por documento;
- o XML é escrito em `<chave>-nfe.xml` na pasta `Envio`;
- o estado local é escrito em `queue/<documentId>/operation.json`;
- são buscados retornos `-procNFe.xml`, `-sit.xml`, `-nfe.err`,
  `-rec.err`, `-pro-rec.err`, `-sit.err` e `-eve.err`;
- nomes são higienizados;
- arquivos retornados têm limite máximo de 5 MB;
- escritas usam arquivo temporário e renomeação/cópia com prevenção de sobrescrita.

Correção aplicada:

- situação com cStat 100/150 agora retorna `pending`;
- somente `nfeProc`/`procNFe` com protocolo, chave e dados da reserva pode
  concluir como autorizado;
- o retorno autorizado é comparado com modelo, série, número e CNPJ.

Pendências:

- os nomes reais de todos os retornos precisam ser validados contra o instalador
  instalado;
- não há teste real com o UniNFe gerando e movendo arquivos;
- não há polling persistente independente da janela do frontend;
- o adaptador reconcilia operações ao consultá-las; não existe serviço de fila
  externo contínuo.

## 5. Autorização, rejeição, timeout e pendências

Comprovado:

- status autorizadores 100/150 são reconhecidos;
- protocolo precisa conter 15 dígitos;
- chave precisa ter 44 dígitos, modelo correto e dígito verificador válido;
- XML sem `nfeProc` não é autorizado;
- `.err` gera estado `failed`;
- situação sem `nfeProc` gera estado `pending`;
- timeout de status gera estado `timeout`;
- cancelamento aguarda `-eve.xml`/`-eve.err`.

Correção aplicada:

- uma situação fiscal não é mais tratada como XML autorizado;
- o frontend iniciou solicitação de situação após timeout;
- o fluxo não retransmite enquanto não obtiver autorização ou rejeição conclusiva.

Risco restante:

- uma falha ao persistir autorização no Supabase pode deixar a operação pendente;
- o sistema depende da reconciliação Supabase/Electron após reinício;
- o estado externo da conta e as migrations remotas não foram validados.

## 6. Código antigo transmitindo diretamente

O projeto ainda contém código antigo em:

- `apps/desktop/src/nfce-emission.cjs`;
- funções diretas de emissão em `apps/desktop/src/fiscal.cjs`;
- `NFeCore.create` em funções legadas;
- `provider.transmitir` em módulos legados.

Comprovado nesta auditoria:

- `main.cjs` não chama `nfceEmission.emitNfce`;
- `main.cjs` não chama `nfceEmission.cancelNfce`;
- os endpoints ativos NFC-e/NF-e chamam `uninfeAdapter.submitXml`;
- o único `NFeCore.create` encontrado em `main.cjs` é usado para gerar DANFE após
  autorização reconciliada, não para transmitir.
- não existe chamada direta ativa em `/fiscal/nfce/emit`, `/fiscal/nfe/emit` ou
  nos endpoints `/uninfe/*`.

Status:

- o motor antigo não está ativo nos caminhos fiscais migrados;
- o código antigo não foi removido definitivamente para preservar rollback;
- a remoção definitiva deve ocorrer somente após homologação real e validação
  operacional.

## 7. Risco de emissão duplicada

Comprovado:

- reserva fiscal no Supabase por `document_id`;
- controle de estado `pending/transmitting/authorized/contingency`;
- unicidade por venda/ambiente;
- unicidade por chave de acesso;
- trava e incremento de numeração no banco;
- idempotência comercial existente;
- fila local por `documentId`;
- escrita de arquivo só após reserva válida;
- reconciliação não retransmite automaticamente.

Correções adicionais locais:

- o PDV não transmite a NFC-e manualmente e automaticamente ao mesmo tempo por
  estado duplicado; a primeira chamada passa o mesmo `documentId`;
- timeout permanece pendente e solicita situação.

Pendências críticas:

- o estado remoto das RPCs/migrations não foi certificado;
- reinício simultâneo de duas instâncias do Electron deve ser testado;
- dois terminais na mesma loja podem disputar a fila/numeração;
- o bridge deve continuar associado à reserva no Supabase.

## 8. Certificado A1 e CSC

Comprovado:

- o A1 continua criptografado com `safeStorage`;
- o arquivo/senha não são enviados ao Supabase;
- o CSC continua criptografado localmente;
- o XML de configuração automática possui certificado/csc apenas no arquivo
  local do Usuário;
- PFX temporário é removido;
- cópia persistida usa modo 0600 em plataformas compatíveis;
- o arquivo de operação local não contém senha ou CSC.

Riscos:

- o XML `uninfe-alt-con.xml` contém senha do A1 e CSC em texto para ser consumido
  pelo UniNFe;
- o modo 0600 não cria ACL adequada no Windows por si só;
- a pasta do usuário precisa de ACL restrita à conta da loja e ao UniNFe;
- o serviço deve executar com o mesmo usuário que tem acesso ao PFX/CSC;
- a configuração automática não deve ser exposta em logs.

Correção pendente válida fora desta auditoria:

- se o UniNFe aceitar certificado instalado no Windows, preferir o armazenamento
  no certificado do usuário em vez de copiar o PFX;
- definir ACL Windows para toda a raiz `fiscal/uninfe`;
- impedir leitura por usuários não administrativos.

## 9. Instalador `install-uninfe.ps1`

O script foi corrigido nesta auditoria para não assumir `/S` por padrão:

- verifica Windows;
- verifica `.NET Framework 4.8` ou superior;
- impede atualização com UniNFe em execução;
- exige e valida o instalador fornecido por argumento;
- exige assinatura Authenticode válida;
- permite modo silencioso somente com `-Silent`;
- procura o executável em `Program Files`;
- permite registrar `UniNFeServico` com `-InstallService`.

Limitações:

- não baixa o instalador oficial;
- não confirma que os argumentos oficiais suportem `/S`;
- não define usuário/senha da conta do serviço;
- não configura certificado ou CSC;
- não configura pastas automaticamente no aplicativo;
- não testa o serviço depois da instalação;
- não garante que o serviço e a interface não serão iniciados ao mesmo tempo;
- não pode configurar credenciais sem acesso autorizado do operador.

O adaptador prepara a configuração automática quando o Zenira recebe a
configuração fiscal pelo `/uninfe/prepare`. Essa preparação ocorre depois da
instalação, com CNPJ, CSC e A1 autorizados.

## 10. DANFCE e DANFE

### DANFCE

Comprovado:

- `/fiscal/nfce/reconcile` usa `GerarCupomUseCase`;
- gera PDF em base64;
- exige QR Code no XML autorizado;
- cria atestação local ligada à chave, protocolo e ambiente;
- envia a atestação/DANFCE à Edge Function;
- a Edge valida XML `nfeProc`, assinatura, QR, chave, ambiente, série e número;
- o frontend gera download PDF;
- o frontend envia PDF para `/printer/fiscal`.

Pendência:

- layout/DANFCE físico não foi testado na Epson TM-T20X;
- a impressão PDF pelo Windows não foi testada em Windows real;
- o Web não confirma a impressão pelo app quando o retorno não é HTTP confirmado;
  o fluxo agora lê o JSON e rejeita resultado `success:false`.

### DANFE

Comprovado:

- `/fiscal/nfe/reconcile` gera PDF via `NFeCore.danfe`;
- o PDF é devolvido em base64.

Pendência:

- não há fluxo frontend completo de emissão/reimpressão NF-e;
- impressão térmica do DANFE não substitui o documento auxiliar fiscal exigido;
- não houve teste no Windows.

## 11. Cobertura dos testes

Testes locais executados nesta auditoria:

- 67 testes desktop passaram;
- 20 testes web passaram;
- build web TypeScript/Vite passou;
- `node --check` passou nos módulos Electron alterados;
- `git diff --check` passou.

Cobertura real:

- teste de geração XML modelo 65;
- teste de fila local;
- teste de pasta;
- teste de `.err`;
- teste de situação autorizada permanecendo pendente;
- testes estáticos do `main.cjs`;
- testes de cálculo PDV;
- testes de idempotência comercial;
- validação local de assinatura/protocolo.

Não coberto:

- execução do UniNFe;
- comunicação real com MA;
- autorização real;
- impressão Epson;
- Windows limpo;
- instalador do UniNFe;
- serviço Windows;
- migrations remotas;
- RLS remoto;
- dois PDVs simultâneos;
- queda de energia.

Não considerar esses testes como prova fiscal.

## 12. Supabase e migrations

Migrations relevantes confirmadas localmente:

- `202612180024_nfe_sales_tax_and_documents.sql`;
- `202612190025_nfe_authorization_security.sql`;
- `202612190026_nfe_homologation_emission_gate.sql`;
- `202612200004_nfe_reservation_guard.sql`;
- `202612200005_nfe_protocol_format_guard.sql`;
- `202612210001_nfce_production_readiness.sql`.

Edge Functions relevantes:

- `nfce-authorized-result`;
- `nfe-authorized-result`.

Comprovado:

- o fluxo NFC-e reserva documento antes da transmissão;
- a chave/protocolo/XML são exigidos pela Edge NFC-e;
- a Edge exige `nfeProc`, assinatura, QR, modelo, ambiente e reserva.

Não comprovado nesta máquina:

- aplicação remota das migrations;
- grants reais;
- RLS real;
- existência real das RPCs;
- cache PostgREST atualizado;
- política de Storage;
- secrets remotos da Edge Function.

Nenhuma migration ou alteração remota foi feita nesta auditoria.

## 13. Instalação em Windows limpo

Resultado: **não comprovada**.

A página oficial pode precisar dos seguintes elementos:

- UniNFe instalado em modo Monitor;
- `.NET Framework 4.8+`;
- A1 acessível ao usuário do serviço;
- pastas com ACL;
- UniNFe configurado para MA/homologação;
- CSC/ID Token configurados;
- processo ou serviço iniciado;
- Electron instalado;
- impressora instalada;
- firewall permitindo o bridge loopback.

O script prepara parte da instalação, mas não configura todos esses elementos.
Uma instalação limpa exige instalação manual ou uma etapa de configuração guiada
comprovada no Windows real.

## Arquivos modificados nesta auditoria

### Corrigidos

- `apps/web/src/App.tsx`
  - emissão NFC-e automática após venda concluída;
  - reconciliação após fila;
  - consulta de situação após timeout;
  - impressão fiscal valida resposta HTTP/JSON.

- `apps/desktop/src/uninfe-adapter.cjs`
  - situação com status autorizado não conclui como autorizada;
  - autorização exige `nfeProc/procNFe`;
  - XML processado validado contra chave, modelo, série, número e CNPJ.

- `apps/desktop/scripts/install-uninfe.ps1`
  - remove `/S` como argumento obrigatório;
  - adiciona `-Silent`;
  - adiciona `-InstallService`;
  - exige assinatura Authenticode.

- `apps/web/test/nfe-pdv-integration.test.ts`
- `apps/desktop/test/uninfe-adapter.test.cjs`

### Também presentes na implementação

- `apps/desktop/src/main.cjs`
- `docs/IMPLEMENTACAO-UNINFE-ZENIRA.md`
- `docs/AUDITORIA-VIABILIDADE-UNINFE.md`

## Testes executados

Comandos executados:

```bash
node --check apps/desktop/src/main.cjs
node --check apps/desktop/src/uninfe-adapter.cjs
node --test apps/desktop/test/*.test.cjs
node --test apps/web/test/*.test.ts
npm run build --workspace=apps/web
git diff --check
```

Resultados:

- 67 desktop aprovados;
- 20 web aprovados;
- build aprovado;
- 0 falhas locais.

## Comandos para instalar e testar no Windows

### Instalar o UniNFe em modo guiado

```powershell
Set-ExecutionPolicy -Scope Process Bypass
powershell.exe -NoProfile -ExecutionPolicy Bypass `
  -File apps\desktop\scripts\install-uninfe.ps1 `
  -InstallerPath "C:\Downloads\UniNFe-Setup.exe"
```

### Instalar silenciosamente, se o instalador oficial confirmar suporte

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass `
  -File apps\desktop\scripts\install-uninfe.ps1 `
  -InstallerPath "C:\Downloads\UniNFe-Setup.exe" `
  -Silent
```

### Registrar o serviço

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass `
  -File apps\desktop\scripts\install-uninfe.ps1 `
  -SkipInstall `
  -InstallService
```

Após o registro, configure manualmente no gerenciador de serviços:

- `UniNFeServico` em conta dedicada;
- a conta deve ter acesso ao A1;
- a conta deve ter leitura/gravação nas pastas;
- não executar interface e serviço simultaneamente.

### Preparar pelo Zenira

Na tela fiscal do Electron:

1. configurar CNPJ da empresa;
2. selecionar homologação;
3. configurar o A1 por seleção nativa;
4. configurar CSC/ID Token;
5. executar `/uninfe/prepare`;
6. consultar status.

O script não substitui a configuração fiscal no UniNFe.

### Teste sem transmissão fiscal

```powershell
Invoke-RestMethod -Uri "http://127.0.0.1:8847/health" -Method Get
Invoke-RestMethod -Uri "http://127.0.0.1:8847/uninfe/status" -Method Get
Invoke-RestMethod -Uri "http://127.0.0.1:8847/fiscal/nfce/csc/status?environment=homologacao" -Method Get
Invoke-RestMethod -Uri "http://127.0.0.1:8847/fiscal/nfe/certificate/status" -Method Get
```

Não execute emissão até a conta estar credenciada.

## Próximo passo exato para homologar NFC-e 65 na SEFAZ-MA

1. Confirmar com o contador/SEFAZ-MA que o CNPJ está credenciado para NFC-e 65;
2. confirmar ambiente de homologação, CSC de homologação e ID Token;
3. confirmar UF MA, município IBGE e CRT;
4. revisar os produtos ativos e perfis fiscais;
5. aplicar e validar remotamente somente as migrations pendentes confirmadas;
6. instalar UniNFe no Windows da loja ou estação de homologação;
7. instalar `.NET Framework 4.8+`;
8. configurar o usuário do UniNFe com acesso ao A1;
9. definir pastas protegidas `Envio`, `Retorno`, `Enviados`, `Erros`, `Backup`;
10. instalar o A1 no computador homologador;
11. no Zenira, configurar o CNPJ, A1 e CSC de homologação;
12. habilitar NFC-e homologação;
13. executar o teste de status modelo 65;
14. criar uma venda sintética/teste no PDV;
15. confirmar que o XML chegou em `Envio/<chave>-nfe.xml`;
16. acompanhar o retorno do UniNFe;
17. exigir `nfeProc.xml`, chave 44 dígitos, protocolo 15 dígitos, cStat 100/150,
    QR Code e DANFCE;
18. registrar o XML autorizado no Supabase pela Edge Function;
19. testar reinicialização, timeout, `.err`, situação e cancelamento;
20. somente após evidências arquivadas solicitar habilitação de produção.

Nenhuma autorização real deve ser presumida até que os arquivos e o protocolo sejam
devolvidos pela SEFAZ-MA e validados pela Edge Function.

## Pendências finais

Bloqueadores externos:

- credenciamento NFC-e da empresa;
- A1 real no Windows;
- CSC/ID Token real;
- homologação SEFAZ-MA;
- tributação fiscal;
- instalação Windows real;
- impressora Epson real;
- catálogo remoto Supabase certificado.

Bloqueadores locais possíveis:

- validade dos nomes de arquivo da versão real do UniNFe;
- execução como serviço;
- tratamento contínuo de fila;
- interface completa NF-e;
- cancelamento/inutilização persistidos;
- instalação limpa sem ação manual.
