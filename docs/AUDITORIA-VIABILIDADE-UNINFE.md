# Auditoria de Viabilidade: UniNFe no Zenira

Data: 22/12/2026

Modo da auditoria: somente leitura e análise técnica. Nenhuma migration foi executada,
nenhuma emissão fiscal foi enviada, nenhum certificado foi alterado e nenhum arquivo
funcional foi modificado.

## 1. Resumo executivo

### Veredito obrigatório

**VEREDITO: VALE A PENA PARCIALMENTE**

O UniNFe pode ser útil ao Zenira como uma camada intermediária de comunicação,
recuperação e contingência, mas ainda não justifica substituir integralmente a
implementação fiscal própria. Os principais riscos de produção do projeto não são
causados pela ausência de um intermediário fiscal:

- credenciamento da empresa não confirmado;
- CSC de produção não confirmado;
- homologação real da SEFAZ-MA não realizada;
- RLS, grants, RPCs e migrations remotas não certificadas;
- emissão NFC-e 65 não liberada em produção;
- perfil tributário de todos os produtos não certificado;
- cancelamento, inutilização e contingência não validados ponta a ponta;
- instalador não testado em Windows real e sem assinatura Authenticode confirmada.

O UniNFe é comprovadamente um monitor open source por arquivos XML/TXT, com
documentação oficial para NF-e modelo 55, NFC-e modelo 65, assinatura, validação,
consulta de situação, cancelamento, inutilização, eventos e contingências. A
integração por arquivos é adequada tecnicamente ao Electron/Windows. Porém, o
modelo não elimina a necessidade de XML fiscal válido, tributação correta,
credenciamento, segurança local e controle de idempotência.

Recomendação:

1. não substituir a implementação atual nesta etapa;
2. não declarar UniNFe aprovado sem teste real;
3. montar uma prova isolada de comunicação em homologação;
4. testar primeiro NF-e 55 e somente depois NFC-e 65;
5. considerar o UniNFe como transportador híbrido apenas se a prova reduzir
   defeitos reais, melhorar recuperação ou simplificar manutenção sem criar
   dependências operacionais maiores que as vantagens.

## 2. Diagnóstico da arquitetura fiscal atual

### Arquitetura efetiva

```text
Operador
  -> React/Vite
  -> Supabase Auth/PostgREST/RPC
  -> Electron BrowserWindow
  -> IPC
  -> main.cjs / fiscal.cjs / nfce-emission.cjs
  -> certificado A1 PFX/P12 com safeStorage
  -> assinatura e validação XML
  -> NodeHttpSefazTransport / SOAP TLS
  -> SEFAZ-MA
  -> validação de protocolo/XML
  -> Supabase fiscal_documents
  -> PDF/DANFCE/DANFE local
```

O sistema usa:

- `@brasil-fiscal/nfe` 2.0.9;
- `@adatechnology/fiscal-provider` 0.11.0;
- `node-forge`;
- `xmllint-wasm`;
- `pdfkit`;
- Electron 42.11.16;
- Supabase/PostgreSQL.

O certificado A1 é protegido localmente por `safeStorage` no Electron. O PFX e a
senha não foram observados no fluxo web/Supabase atual. O CSC da NFC-e também é
armazenado localmente e criptografado.

### Implementado no repositório

- geração de XML NF-e 55;
- geração de XML NFC-e 65;
- assinatura digital local;
- validação XSD NF-e 4.00;
- validação do certificado A1;
- consulta de status;
- transmissão síncrona;
- consulta de situação;
- consulta de recibo;
- cancelamento NFC-e;
- reserva de numeração;
- bloqueio de retransmissão;
- prova de recuperação após timeout;
- armazenamento de XML autorizado e DANFCE;
- guards no banco de idempotência e protocolo;
- Edge Function `nfe-authorized-result`;
- estrutura de contingência, ainda não validada ponta a ponta.

### Estado real encontrado

As auditorias internas e os testes locais do repositório mostram que:

- a arquitetura fiscal tem cobertura estática e unitária relevante;
- 63 testes desktop passaram nesta auditoria;
- o sistema não deve ser declarado pronto para produção fiscal;
- NFC-e 65 possui implementação e testes unitários, mas produção está bloqueada;
- NF-e 55 possui fluxo extenso, porém não há autorização real comprovada;
- o estado remoto do Supabase não foi certificado;
- o RLS, os grants e o histórico real das migrations não foram confirmados;
- o certificado real da empresa não foi testado no Windows;
- o credenciamento na SEFAZ não foi confirmado;
- não houve impressão física validada;
- não houve autorização fiscal real.

### Pontos positivos da implementação atual

1. mantém certificado e CSC no computador emissor;
2. não envia PFX ou senha ao Supabase;
3. já reserva numeração no banco;
4. impede a maior parte das retransmissões simples;
5. valida assinatura, chave, ambiente, modelo e protocolo antes de persistir a
   autorização;
6. possui testes para timeout/incerteza de transmissão;
7. usa transporte com validação de TLS;
8. já possui bridge local HTTP na rede loopback;
9. não requer licença mensal fiscal para executar o código atual;
10. reduz o número de processos externos durante uma venda.

### Fragilidades da implementação atual

1. a comunicação SOAP/mTLS ainda não foi comprovada no Windows da empresa;
2. o tratamento de contingência não foi validado operacionalmente;
3. o fluxo NFC-e 65 não está liberado;
4. cancelamento de produção não está persistido completamente;
5. inutilização não está validada;
6. recuperação depende da aplicação e das RPCs locais continuarem consistentes;
7. o estado remoto das migrations pode divergir do repositório;
8. a equipe precisa acompanhar bibliotecas, schemas, notas técnicas e endpoints;
9. o fluxo de timeout deve confiar em consulta posterior à chave ou situação;
10. não há evidência de um E2E autenticado com Supabase, A1, SEFAZ e impressora.

## 3. Diagnóstico do UniNFe

### Como funciona

O UniNFe é um monitor fiscal que utiliza duas interfaces principais:

- **Monitor por arquivos**: o ERP grava XML/TXT em pastas monitoradas; o UniNFe
  valida, assina, transmite e grava XML/TXT/`.err` de retorno;
- **DLL/API**: a landing oficial menciona DLL e API REST, mas a documentação pública
  auditada com mais precisão confirma a integração por arquivos e o uso da
  biblioteca DFe como alternativa direta por código.

No modelo por arquivos, o ERP grava um XML como `<chave>-nfe.xml` e aguarda
arquivos de retorno. O UniNFe preserva documentos em processamento, organiza
autorizados, rejeitados e erros e permite consulta de situação.

### Recursos comprovados pela documentação oficial

**Comprovado:**

- monitor open source/licença MIT;
- instalação no Windows com .NET Framework 4.8.1;
- execução como serviço do Windows;
- acesso a A1 em arquivo ou certificado instalado no Windows;
- validação e assinatura XML;
- envio de NF-e modelo 55;
- envio de NFC-e modelo 65;
- XML direto ou TXT;
- lotes de NF-e;
- consulta de status de serviço;
- consulta de situação pela chave;
- consulta de recibo;
- cancelamento de NF-e/NFC-e por eventos;
- carta de correção e outros eventos;
- inutilização de numeração de modelos 55 e 65;
- recuperação de documento em processamento;
- contingência offline;
- contingência SVC;
- contingência EPEC;
- organização de XML autorizado processado;
- configuração automática por arquivos;
- distribuição DFe;
- impressão separada por UniDANFE/DANFE Mon.

**Documentado, ainda não testado neste projeto:**

- compatibilidade ponta a ponta com SEFAZ-MA;
- execução como serviço junto ao Electron;
- integração do retorno com os guards do Supabase;
- dependência entre a versão instalada e as NTs vigentes;
- recuperação quando há timeout/queda/fechamento;
- impressão automática junto à Epson TM-T20X;
- distribuição da versão no instalador do Zenira;
- atualização segura do componente;
- uso da API REST oficial.

**Não confirmado:**

- existência de um endpoint REST documentado publicamente em detalhe;
- suporte específico em MA além do suporte geral a NF-e/NFC-e;
- limites ou preço de qualquer API REST comercial;
- SLA de suporte;
- versão distribuível embutida em MSI/NSIS sem conflito;
- certificação pela Unimake de uma integração Electron específica.

### Licenciamento

O repositório oficial do UniNFe declara licença MIT e descreve o Monitor como
gratuito e open source. O Monitor por arquivos pode, portanto, ser utilizado
sem mensalidade do software segundo a licença publicada. Isso não garante
gratuidade operacional.

Custos indiretos continuam existindo:

- manutenção do processo/serviço Windows;
- atualização e homologação após NT;
- suporte técnico próprio;
- backups e recuperação das pastas;
- certificados e credenciamento fiscal;
- integração com o banco e o ERP;
- incidentes de arquivo/processamento;
- instalação em cada loja;
- impressão auxiliar caso não venha integrada.

Não foi encontrado na documentação pública auditada um preço de API REST ou plano
comercial obrigatório para o Monitor/DLL. O MIT não significa que outros produtos
comercializados pela Unimake tenham o mesmo licenciamento ou que a API REST seja
gratuita. Esses pontos exigiriam confirmação contratual.

## 4. Comparação das três arquiteturas

Escala: 0 = muito ruim; 10 = muito bom.

| Critério | A: próprio | B: substituição UniNFe | C: híbrido |
|---|---:|---:|---:|
| Complexidade inicial | 6 | 5 | 6 |
| Segurança e isolamento do A1 | 8 | 7 | 8 |
| Confiabilidade fiscal | 6 | 7* | 7* |
| Recuperação após timeout | 7 | 9* | 9* |
| Manutenção fiscal | 5 | 8* | 7* |
| Compatibilidade Electron | 9 | 7 | 8 |
| Instalação Windows | 9 | 6 | 6 |
| Dependências externas | 8 | 6 | 6 |
| Custo direto de software | 10 | 10 | 10 |
| Risco de migração | 10 | 4 | 6 |
| Depuração ponta a ponta | 8 | 6 | 6 |
| Escalabilidade para várias lojas | 6 | 8* | 8* |
| Contingência | 4 | 8* | 8* |
| Velocidade no PDV | 8 | 7* | 7* |
| Adequação ao estado atual | 7 | 4 | 6 |
| Nota geral ponderada | **7,4** | **6,8** | **7,3** |

Notas marcadas com `*` são potenciais documentados, não evidência validada no
Zenira.

### Justificativas

**A. Continuar próprio**

- já integrado ao monorepo e ao local bridge;
- menor dependência operacional;
- mantém controle direto de XML, timeout e retorno;
- não resolve sozinho os problemas que hoje bloqueiam produção.

**B. Substituir por UniNFe**

- pode centralizar validação, assinatura, transmissão e consulta;
- pode reduzir código específico da SEFAZ;
- exige outro processo, pasta, serviço e configuração por Windows;
- não garante CNPJ, tributação, CSC ou credenciamento corretos;
- cria necessidade de sincronizar estado entre pastas e Supabase;
- o modelo por arquivos é assíncrono e pode exigir controle adicional no ERP.

**C. Arquitetura híbrida**

- mantém geração fiscal e tributação no Zenira;
- delega assinatura/transmissão/consultas ao UniNFe;
- pode melhorar recuperação e contingência;
- elimina apenas parte do código fiscal;
- deve ser feita por módulo, não por substituição completa;
- é a alternativa mais gradual, mas ainda não a mais simples no estado atual.

## 5. Compatibilidade com os requisitos reais do Zenira

| Requisito | Compatibilidade potencial |
|---|---|
| Electron | Compatível por HTTP interno opcional ou pastas locais, mas não existe conexão REST comprovada no repositório público auditado. |
| Windows da loja | Compatível; o UniNFe pode executar como aplicativo ou serviço. Requer .NET Framework 4.8+, permissões e certificado acessível ao usuário do serviço. |
| Certificado A1 | Compatível; o UniNFe aceita PFX/A1 em arquivo ou certificado instalado, conforme documentação oficial. |
| SEFAZ-MA | Não há confirmação específica de MA; o monitor trata NF-e/NFC-e por UF e webservices. MA depende de teste real de endpoint, certificado e credenciamento. |
| NF-e 55 | Documentado, com autorização, lote, consulta, recibo, eventos e inutilização. Não testado neste projeto. |
| NFC-e 65 | Documentado, com XML direto, CSC/ID Token/QR Code, consulta de situação e eventos. Não testado neste projeto. |
| Vendas rápidas | Potencialmente compatível, desde que o ERP aguarde `.xml`/`.err` sem bloquear indevidamente o caixa e sem retransmitir. |
| Leitor de código de barras | Não relacionado ao UniNFe; não cria conflito direto. |
| Impressora térmica | O UniNFe não substitui o DANFE/DANFCE; o UniDANFE ou DANFE Mon seria ferramenta separada. Não há integração validada com Epson TM-T20X. |
| Estoque/Supabase | Nenhuma integração nativa comprovada. A ligação deve ser feita pelo Zenira com RPCs e pastas. |
| Local bridge | Pode ser reutilizado como wrapper de pastas, mas não há necessidade técnica; as duas arquiteturas poderiam duplicar transportes. |
| Internet instável | A recuperação documentada pode ajudar, mas o UniNFe não autoriza documentos enquanto offline. Contingência offline exige XML com `tpEmis=9` e transmissão posterior. |

### NFC-e 65

O UniNFe não elimina as dificuldades técnicas próprias da NFC-e:

- CSC/ID Token corretos;
- QR Code conforme leiaute;
- ambiente homologação/produção;
- credenciamento da loja;
- tributação correta;
- numeração sequencial;
- consulta da situação após timeout;
- reconciliação da venda com o documento.

Portanto, o UniNFe poderia facilitar a transportação e recuperação, mas não
aprovaria por si só a NFC-e 65 no Maranhão.

### NF-e 55

O UniNFe documenta funções relevantes a NF-e 55 e pode reduzir a implementação
direta de recepção de lote, consulta de recibo e eventos. Porém, o principal
bloqueio atual é externo e administrativo: credenciamento, certificado, tributos,
migrations e homologação real.

## 6. Análise de segurança

### Pontos positivos possíveis

- certificado pode permanecer no Windows;
- integração por arquivos reduz o acesso à rede pelo frontend;
- o UniNFe pode registrar arquivos assinados em pastas separadas;
- o serviço pode executar sem usuário logado;
- há configuração de senha da interface e proteção de PIN em certificado A3;
- o código-fonte é MIT.

### Riscos e controles necessários

1. **Certificado A1**
   - o PFX pode conter senha;
   - o arquivo e a senha devem ficar fora do frontend/Supabase;
   - a conta que executa o UniNFe deve ser restrita;
   - o arquivo não deve ficar em pasta compartilhada sem ACL.

2. **CSC**
   - CSC não deve ser colocado em arquivos legíveis ou logs;
   - o ERP deve separar homologação e produção;
   - o serviço e a interface não devem gravar o CSC no repositório.

3. **Acesso às pastas**
   - são necessárias ACL restritas à conta UniNFe e ao ERP;
   - pastas temporárias não podem ser graváveis por usuários comuns;
   - arquivos devem ser protegidos contra exclusão/substituição;
   - backup deve ser criptografado e com retenção fiscal.

4. **Idempotência**
   - o Zenira precisa manter chave única por venda/documento;
   - o mesmo arquivo não pode ser recriado com chave ou dados alterados;
   - timeout deve levar a consulta de situação, não retransmissão;
   - o banco deve continuar com reserva e bloqueio de duplicidade.

5. **Validação fiscal**
   - nunca considerar autorizado apenas por arquivo de comunicação;
   - exigir chave válida, protocolo válido, status autorizatório, XML processado,
     assinatura e correspondência dos dados;
   - o ERP deve validar o `procNFe.xml` antes de liberar resultado final.

6. **Recuperação**
   - o UniNFe preserva XML em processamento;
   - o ERP deve persistir o estado da operação no Supabase;
   - consultas por chave devem ser executadas após reinício;
   - reconciliação deve sobreviver a queda de serviço e rede.

7. **Instalação**
   - o instalador do Zenira deve verificar se o UniNFe está ativo;
   - a versão deve ser registrada e atualizada de modo controlado;
   - não executar interface e serviço simultaneamente;
   - registrar hashes e logs sem conteúdo sensível.

8. **Bridge local**
   - se o UniNFe for encapsulado pelo bridge, mantenha token e origens permitidas;
   - não exponha pastas ou comandos administrativos ao navegador;
   - se houver API REST externa, exige autenticação e TLS, mas isso não foi
     confirmado para uma distribuição oficial gratuita.

## 7. Análise financeira

### Custo de software

É possível manter o custo direto do software em R$ 0 para o Monitor UniNFe, pois:

- a página oficial declara Monitor gratuito e open source;
- o README oficial declara licença MIT;
- não há mensalidade listada na documentação pública do Monitor.

Isso não comprova R$ 0 para qualquer integração REST/API.

### Custo indireto

- tempo de engenharia;
- instalações e suporte por computador;
- atualização do .NET/UniNFe;
- .NET Framework;
- certificado A1;
- credenciamento da empresa;
- impostos/contador;
- contingência e homologação;
- logs, backup e recuperação;
- impressora/DANFE auxiliar;
- treinamento e suporte operacional.

### Comparação financeira

| Cenário | Licença fiscal | Infraestrutura | Manutenção |
|---|---:|---|---|
| Próprio | R$ 0 comprovável em código próprio/bibliotecas avaliadas | R$ 0/Rede/Windows/Supabase existentes | Alta média: regras, endpoints, NTs |
| UniNFe Monitor | R$ 0 pela MIT no software auditado | Windows/.NET/pastas/backup | Média: configuração e atualização UniNFe |
| UniNFe API comercial | Não confirmado | Não confirmado | Potencial API/SLA pago |
| API de terceiros | Variável | Cloud/por emissão | Depende do contrato |

## 8. Riscos técnicos

| Risco | Probabilidade | Impacto | Mitigação |
|---|---|---|---|
| XML fiscal inválido | Média | Alto | manter validação XSD e tributária no Zenira |
| MA não compatível operacionalmente | Média | Alto | homologação real no Windows |
| Duplicidade após timeout | Média | Crítico | reserva fiscal, consulta de situação, nenhuma retransmissão automática |
| CSC incorreto | Média | Alto | configurar por ambiente e validar na homologação |
| Certificado inacessível pelo serviço | Média | Alto | testar conta do serviço, ACL e PFX local |
| Arquivos presos em pastas | Média | Alto | watchdog, logs, estado no banco e teste de reinício |
| Serviço antigo após NT | Média | Alto | atualização controlada e ambiente de homologação |
| Interface e serviço processando juntos | Baixa/Média | Alto | impedir interface em instalação como serviço |
| Perda de arquivo autorizado | Média | Crítico | backup, inventário, hash, armazenamento Supabase |
| Impressão inadequada | Média | Médio | UniDANFE/teste Epson separado |
| Divergência banco/xUniNFe | Alta nesta transição | Alto | transação de estados e reconciliação |
| Migração excessiva sem benefício | Alta | Alto | não migrar; manter testes isolados antes |

## 9. Recursos reaproveitáveis

Devem permanecer no Zenira:

- cadastro da empresa;
- localização da loja;
- CRT e natureza da operação;
- perfil tributário dos produtos;
- reserva de numeração;
- idempotência comercial;
- regra de venda fiado;
- controle de caixa/estoque;
- caixa e venda no Supabase;
- confirmação fiscal por Edge Function;
- armazenamento do XML autorizado;
- registro do protocolo;
- hash dos documentos;
- interface de homologação/produção;
- política de bloqueio de produção;
- comprovante não fiscal;
- integração com impressora não fiscal.

### Recursos que poderiam ser adaptados

- bridge local pode criar wrapper para pastas do UniNFe;
- `nfe-emission.cjs` pode delegar XML já assinado ou preparado;
- testes de timeout podem testar novos retornos do UniNFe;
- UI pode continuar mostrando status do fiscal;
- migrations podem persistir o estado equivalente no Supabase;
- geração de XML pode ser mantida ou substituída gradualmente;
- XML autorizado pode continuar armazenado localmente e no Storage.

### Recursos que não devem ser alterados sem necessidade

- migração das migrations fiscais remotas;
- RLS/RPC de venda;
- controle de caixa;
- estoque;
- tributação;
- design do protocolo fiscal;
- Edge Function de autorização;
- UI do PDV.

### Recursos que seriam substituídos em uma migração integral

- `NodeHttpSefazTransport`;
- geração/transmissão direta em `nfce-emission.cjs`;
- parte de consulta/status;
- parte de consulta de recibo;
- parte de cancelamento;
- parte de assinaturas/validação conduzida pelo ERP;
- gerenciamento próprio de endpoints SOAP.

Essa substituição não removeria todo o código fiscal, pois tributação, XML,
idempotência, persistência, protocolo e autorização continuariam exigindo regras
no ERP.

## 10. Estimativa de esforço

| Cenário | Estimativa aproximada | Resultado esperado |
|---|---|---|
| Prova isolada de instalação/status NF-e | 1–3 dias | confirmar Windows, .NET, A1, pastas e serviço |
| Prova NF-e 55 em homologação | 3–7 dias | confirmar lote, recibo, situação, protocolo e XML |
| Prova NFC-e 65 em homologação | 3–7 dias | confirmar CSC, QR Code, status, autorização e DANFCE |
| Adaptador híbrido mínimo | 5–12 dias | delegar comunicação sem substituir tributação |
| Reconciliação completa e filas | 10–20 dias | recuperar timeout, reinício e estados divergentes |
| Substituição integral | 20–40 dias | adaptação ampla de NF-e/NFC-e/eventos/contingência |

Estimativas não incluem credenciamento da empresa, contador, homologação externa,
revisão fiscal, testes de impressão ou correções de migrations remotas.

## 11. Plano de testes recomendado

### Fase 0 - bloqueios anteriores

1. confirmar projeto Supabase correto;
2. conferir catálogo e migrations remotas;
3. executar smoke de RLS/caixa/idempotência;
4. validar estoque e perfis tributários;
5. confirmar credenciamento fiscal;
6. não liberar produção.

### Fase 1 - prova isolada

1. instalar versão estável em máquina Windows isolada;
2. instalar .NET Framework necessário;
3. usar certificado sintético/empresa autorizado para homologação;
4. configurar pastas e consulta status;
5. testar aplicação e serviço separadamente;
6. registrar versão, hash e logs.

### Fase 2 - NF-e 55

1. gerar XML sintético conhecido;
2. enviar por pasta;
3. validar retorno normal, `.err` e recibo;
4. testar consulta de situação;
5. recuperar XML em processamento após reinício;
6. testar cancelamento em homologação;
7. testar inutilização em série homogênea;
8. validar chave, protocolo e XML processado.

### Fase 3 - NFC-e 65

1. configurar ambiente homologação;
2. configurar CSC/ID Token;
3. gerar XML modelo 65;
4. verificar QR Code;
5. testar autorização síncrona;
6. validar XML processado;
7. testar timeout e consulta posterior;
8. testar cancelamento;
9. testar contingência offline;
10. comparar DANFCE com o escopo fiscal da SEFAZ.

### Fase 4 - integração híbrida

1. manter numeração e idempotência no Supabase;
2. usar uma fila local bem definida;
3. gravar pedido e status do retorno;
4. tornar o bridge uma API local restrita;
5. impedir emissão concorrente;
6. reconectar ao reiniciar;
7. testar queda de internet;
8. testar queda de processo;
9. testar substituição de arquivo e de XML.

### Fase 5 - apenas depois

1. liberar homologação apenas com evidências;
2. liberar produção por proprietário;
3. testar impressão física;
4. fazer piloto com volume controlado;
5. manter plano de rollback;
6. não presumir sucesso com base apenas em testes unitários.

## 12. Fontes oficiais consultadas

### UniNFe

- [Página oficial UniNFe](https://www.unimake.com.br/uninfe/)
- [Documentação UniNFe](https://www.unimake.com.br/uninfe/docs/)
- [Repositório oficial UniNFe](https://github.com/Unimake/Uninfe)
- [Licença MIT oficial](https://raw.githubusercontent.com/Unimake/Uninfe/main/LICENSE)
- [README oficial do UniNFe](https://raw.githubusercontent.com/Unimake/Uninfe/main/README.md)
- [Instalação](https://raw.githubusercontent.com/Unimake/Uninfe/main/docs/instalacao/instalacao.md)
- [Execução como serviço no Windows](https://raw.githubusercontent.com/Unimake/Uninfe/main/docs/instalacao/executar-como-servico-windows.md)
- [Atualização](https://raw.githubusercontent.com/Unimake/Uninfe/main/docs/instalacao/atualizacao.md)
- [Autorização de NF-e/NFC-e](https://raw.githubusercontent.com/Unimake/Uninfe/main/docs/servicos/nfe/autorizacao.md)
- [Eventos](https://raw.githubusercontent.com/Unimake/Uninfe/main/docs/servicos/nfe/eventos.md)
- [Consulta de situação](https://raw.githubusercontent.com/Unimake/Uninfe/main/docs/servicos/nfe/consulta-situacao-arquivo.md)
- [Consulta de status](https://raw.githubusercontent.com/Unimake/Uninfe/main/docs/servicos/nfe/consulta-status-servico-arquivo.md)
- [Inutilização](https://raw.githubusercontent.com/Unimake/Uninfe/main/docs/servicos/nfe/inutilizacao-numeracao.md)
- [Contingência offline](https://raw.githubusercontent.com/Unimake/Uninfe/main/docs/contingencia/off-line.md)
- [Contingência SVC](https://raw.githubusercontent.com/Unimake/Uninfe/main/docs/contingencia/svc.md)
- [Contingência EPEC](https://raw.githubusercontent.com/Unimake/Uninfe/main/docs/contingencia/epec.md)
- [Configuração automática por arquivo](https://raw.githubusercontent.com/Unimake/Uninfe/main/docs/configuracao/configuracao-automatica-por-arquivo.md)
- [Perguntas frequentes](https://raw.githubusercontent.com/Unimake/Uninfe/main/docs/referencias/perguntas-frequentes.md)

### Documentação interna

- [AUDIT-REPORT.md](AUDIT-REPORT.md)
- [FISCAL-SOLUTION-AUDIT.md](FISCAL-SOLUTION-AUDIT.md)
- [FISCAL-AND-HARDWARE.md](FISCAL-AND-HARDWARE.md)
- [COMPANIES-FISCAL.md](COMPANIES-FISCAL.md)
- [ZENIRA-STATUS-GERAL.md](../ZENIRA-STATUS-GERAL.md)
- [PLANO-LIBERACAO-PRODUCAO.md](FINALIZACAO/PLANO-LIBERACAO-PRODUCAO.md)
- [RELATORIO-FINAL.md](FINALIZACAO/RELATORIO-FINAL.md)

## 13. Conclusão objetiva

### Respostas diretas

1. **O UniNFe resolveria os problemas atuais de comunicação com a SEFAZ?**
   - Poderia melhorar validação, transmissão, recuperação e processamento de
     retornos, mas não resolveria por si só MA, credenciamento, A1, CSC,
     tributação ou homologação real.

2. **Facilitaria a emissão de NFC-e 65?**
   - Potencialmente, especialmente assinatura, QR Code, consulta de situação,
     processamento e contingência. A documentação oficial comprova suporte ao
     modelo 65, mas não comprova o funcionamento real no Zenira nem na SEFAZ-MA.

3. **Facilitaria a emissão de NF-e 55?**
   - Potencialmente, especialmente lote, recibo, situação, eventos e
     inutilização. Não substitui a necessidade de homologação real e revisão
     tributária.

4. **Reduziria a quantidade de código fiscal que precisamos manter?**
   - Sim em uma substituição/híbrido, mas não integralmente. A geração fiscal,
     tributação, numeração, idempotência, persistência, autorização validada,
     contingência e reconciliação continuariam no projeto.

5. **Seria seguro para operar em supermercado real?**
   - O monitor pode ser seguro se instalado em Windows protegido, com ACL,
     certificado restrito, CSC protegido, idempotência, reconciliação e prova
     de homologação. Não está confirmado seguro ou aprovado neste projeto sem
     os testes reais exigidos.

6. **Seria possível manter o custo de utilização em R$ 0?**
   - O Monitor/DLL da documentação está declarado gratuito/open source sob MIT,
     mas API REST comercial, suporte pago, custos indiretos e manutenção não
     estão confirmados como R$ 0. A utilização pode ser financeira e
     operacionalmente livre de licença, sem custo total zero.

7. **Qual arquitetura recomenda para o Zenira?**
   - Manter a arquitetura própria inicialmente.
   - Executar uma prova isolada do UniNFe em homologação.
   - Considerar depois uma arquitetura híbrida somente em módulos onde a
     recuperação ou a manutenção comprovadamente melhorar.
   - Não substituir integralmente antes de homologação NF-e/NFC-e em Windows real,
     migrações remotas certificadas e validação de contingência.

### Conclusão final

O UniNFe é uma solução fiscal tecnicamente relevante e licenciada de forma
favorável para monitoramento por arquivos. No cenário atual do Zenira, porém,
substituir ou integrar a solução antes das homologações seria uma migração
precipitada: os bloqueios atuais são principalmente validação externa,
credenciamento, banco remoto, tributos, A1 real e operação de balcão.

Uma integração híbrida pequena e testada pode valer a pena no futuro. Uma
substituição integral não apresenta vantagem justificada ainda.
