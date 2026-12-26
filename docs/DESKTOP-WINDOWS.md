# Aplicativo Windows SuperMarket

## Arquivo de instalacao

O instalador de teste e:

`apps/desktop/dist/SuperMarket-1.0.4-Setup.exe`

SHA-256 do build atual:
`945f93eba7c3bc24a251f337f64596b59725f072be799588e79e1a4850d8dfd0`

Tamanho: 121352590 bytes. Compilado no Linux; nao testado nem assinado no
Windows.

O instalador:

- Instala o aplicativo SuperMarket no Windows.
- Cria atalho no Desktop e no Menu Iniciar.
- Abre o sistema como aplicativo.
- Inicia o Local Bridge integrado na porta 127.0.0.1:8847.
- Configura inicializacao com o Windows.
- Mantem o aplicativo na bandeja ao fechar a janela.
- Mantem o A1 criptografado localmente pelo armazenamento seguro do Windows.

## Pre-requisito do banco para o controle de caixa

Esta versao do instalador foi gerada em Linux e ainda nao foi executada no Windows.
Ela requer tambem as migrations locais `202612200002_cash_register_sessions.sql`
e `202612200003_sales_idempotency.sql`. A primeira habilita abertura/fechamento,
sangria/suprimento e vincula cada venda a uma sessao ativa; a segunda exige uma
chave idempotente nas RPCs de venda e recupera tentativas de resultado incerto.
Sem elas, o caixa bloqueia vendas e as novas RPCs de venda nao estao disponiveis.
Para a protecao de NF-e, o usuario informou que aplicou
`202612200004_nfe_reservation_guard.sql`: ela bloqueia nova reserva para venda
com documento autorizado ou transmissao pendente. Confirme a migration no
historico/schema remoto e valide em banco de teste com
`supabase/verification/test_nfe_reservation_guard.sql`; o teste nao transmite
documentos e termina com rollback.
Foi adicionada localmente `202612200005_nfe_protocol_format_guard.sql` para
exigir protocolo de autorizacao de 15 digitos. Aplique-a somente depois de
confirmar o estado remoto e valide com
`supabase/verification/test_nfe_authorization_security.sql`; o estado remoto
nao foi confirmado. A constraint e `NOT VALID`: bloqueia novas gravacoes
invalidas, mas registros antigos precisam ser conferidos separadamente.
Foi adicionada localmente `202612200006_nfe_homologation_activation.sql`. Ela
cria as RPCs owner-only para salvar a natureza da operacao e habilitar/bloquear
somente homologacao, com trilha de auditoria. Antes de habilitar, valida dados
do emitente, CRT, UF/municipio, serie/numero, natureza da operacao e confirmacao
dos perfis fiscais ativos. Aplique-a somente apos conferir o estado remoto,
backup e autorizacao do responsavel; esta sessao nao aplicou a migration.
Consultas anonimas sem linhas aceitaram os tres campos novos, mas nao confirmam
as RPCs, grants ou constraint. Depois da aplicacao, a verificacao somente-leitura e
`supabase/verification/verify_nfe_homologation_activation.sql`.
As consultas remotas somente-leitura desta execucao aceitaram as colunas da 006,
mas nao verificaram suas RPCs, grants ou constraint. Tambem retornaram `PGRST205`
para as tres tabelas de caixa/idempotencia; isso pode significar migration ausente
ou cache REST desatualizado. Nao reaplique migrations com base apenas nesse erro.
Foi preparada localmente a migration `202612200007_a1_local_only_rpc.sql`: ela
retira das roles da API os argumentos de senha das RPCs antigas 010/023, preserva
as funcoes em schema privado e oferece assinaturas sem senha para compatibilidade.
Nao apaga segredos antigos do Vault. A migration e seus verificadores ainda nao
foram executados em PostgreSQL nem aplicados remotamente.
Antes de levar o instalador, um responsavel deve conferir o projeto/schema,
fazer backup e aplicar, com autorizacao, apenas as migrations realmente pendentes.
O app tem a tela **Conexao e Banco de Dados** para diagnostico, mas nao executa SQL
nem aplica migrations. O script Windows tambem nao aplica migrations.
Depois de aplicar num ambiente de teste, execute
`supabase/verification/test_cash_register_sessions.sql` e
`supabase/verification/test_store_credit_receivables.sql`; os smoke tests usam
dados existentes de owner/manager e encerram com rollback.

O pacote somente-leitura `diagnostics/supabase-final/` separa auditoria de
catalogo, RLS, policies, grants, migrations, RPCs A1 e Vault. Execute
`diagnostics/supabase-final/run-readonly.sh` com `DATABASE_URL` de uma conta
autorizada. PGRST205 continua diferenciado da ausencia de tabela por consultas
ao catalogo. A tela Electron mostra o estado das RPCs A1 como nao verificavel
quando nao existe acesso autorizado ao catalogo; nao afirma aprovacao.

### Preparacao do banco antes da visita

1. Confirme com o responsavel da empresa que o projeto remoto e o correto. O host
   configurado no build coincide com o ref local, mas o cliente precisa confirmar
   que esse e o projeto contratado.
2. Gere um backup recuperavel e teste a restauracao em uma copia isolada.
3. Compare o catalogo PostgreSQL remoto com as 30 migrations locais; verifique
   funcoes, ACLs, RLS, constraints e triggers. O `PGRST205` das tabelas de caixa
   e idempotencia significa que nao estao visiveis no cache REST; sozinho nao
   distingue tabela ausente de cache desatualizado.
4. Verifique 004 (informada como aplicada), 005, 006 e 007 uma por uma. Para 007,
   execute primeiro `supabase/verification/audit_legacy_a1_vault.sql` (somente
   contagens, sem ler valores), aplique em ambiente de teste com backup e rode
   `verify_nfe_local_certificate_only.sql` e `test_nfe_connection_profile.sql`.
   Execute os smoke tests somente na copia restaurada, aplique apenas o que estiver
   ausente e autorizado, e entao execute os verificadores read-only.
5. Essa preparacao de schema deve ser concluida antes de ir a empresa. A operacao
   diaria e a configuracao da loja ficam no Zenira; a tela nao executa SQL nem
   substitui o responsavel de banco para atualizacoes de schema.

## Teste no Windows

O instalador compilado no Linux ainda não foi executado no Windows da empresa.
Para um teste limpo e isolado, abra PowerShell na raiz do projeto e execute:

```powershell
& ".\apps\desktop\scripts\validate-windows-install.ps1"
```

O roteiro calcula SHA-256 e verifica Authenticode do instalador, instala em
`SuperMarket-Validation`, inicia o app com diretórios de dados isolados e verifica
o Local Bridge nas portas 8847–8849. Para exigir correspondência com um hash
fornecido pelo responsável, use `-ExpectedInstallerSha256 '<SHA-256>'`.

O roteiro pede que o operador feche o app pelo menu da bandeja e aguarda o
encerramento normal. Depois reabre com os mesmos diretórios e consulta novamente
o estado do bridge e a configuração local do A1. Não encerra processos à força.
Para repetir a validação sem reinstalar, feche o app e rode:

```powershell
& ".\apps\desktop\scripts\validate-windows-install.ps1" -SkipInstall
```

O roteiro pergunta resultados que exigem conferência visual, executa o diagnóstico
local do Desktop e consulta impressoras sem registrar seus nomes. Salva um JSON
sanitizado em `%TEMP%\Zenira-Windows-Validation`. O arquivo inclui hash, versões,
estados de verificação, respostas do operador e indicadores de persistência; não
inclui login, certificado, senha, CNPJ, XML ou nomes de impressoras. As respostas
manuais são identificadas como auto-relatadas, não como teste automático.

### Assistente de implantação

No primeiro acesso autenticado, o Zenira abre o **Assistente de implantação**.
Ele orienta o operador pelas 12 etapas de computador, Supabase, empresa, dados
fiscais, certificado, assinatura, SEFAZ, numeração, produtos, impressora, testes
gerais e resumo. A etapa atual é salva neste computador. Avançar, abrir uma tela
ou fechar o guia não aprova uma verificação; somente evidências do diagnóstico
podem aparecer como aprovadas.

Para instalar na empresa:

1. Confirme o hash do instalador e instale o aplicativo no Windows.
2. Entre com a conta proprietária e complete o cadastro da empresa pela interface.
3. Confirme os dados fiscais com a contabilidade; não presuma NCM, CFOP, CST/CSOSN
   ou alíquotas.
4. Importe o A1 pelo seletor nativo e teste certificado e assinatura local.
5. Selecione a impressora e confirme visualmente a impressão de teste.
6. Execute as verificações do assistente. Solicite a confirmação de credenciamento
   NF-e 55 ao contador/SEFAZ.
7. Abra **Conexao e Banco de Dados** e execute o diagnóstico. O Auth respondeu
   HTTP 200 na verificação técnica, mas o estado das migrations, funções e políticas
   não foi confirmado; o app não aplica SQL. Antes da instalação na empresa, o
   responsável pelo Supabase deve conferir schema/backup e preparar somente as
   migrations pendentes com autorização. A integração usa URL/chave pública; nunca
   coloque `service_role` ou credencial administrativa no frontend/instalador.
8. Habilite homologação pela tela **Integração Fiscal** apenas depois de cumprir
   os requisitos. A ação exige a conta proprietária, não transmite uma nota e
   não libera produção.

Se a internet cair, vendas e diagnósticos devem informar o estado da conexão;
não há emissão fiscal online sem acesso ao serviço. O comprovante do PDV é não
fiscal e não substitui DANFE.

### Central de Validação

Depois de entrar no aplicativo, abra **Diagnóstico** no menu lateral e clique em
**Executar verificações**. O histórico é local ao perfil do aplicativo e mantém
até 20 relatórios sanitizados. A tela separa:

- **Testes técnicos:** Windows/Electron, dependências, armazenamento seguro,
  A1, validade, assinatura local, schemas, banco, produtos e detecção de impressora.
- **Homologação:** TLS público e, quando há A1 válido, mTLS e consulta SOAP de
  status do serviço. Um HTTP 403 ainda pode indicar TLS válido; não prova serviço
  disponível. A resposta SOAP de status não prova credenciamento nem autorização.
- **Credenciamento:** sempre pendente até confirmação externa pela SEFAZ-MA ou contador.
- **Revisão tributária:** usa a tela **Perfil Tributário** e sinaliza perfis sem
  dados completos ou confirmação do responsável. O sistema não sugere nem preenche
  classificação fiscal ou alíquota.
- **Produção:** permanece bloqueada. Diagnósticos não transmitem NF-e, não reservam
  numeração e não alteram dados fiscais.

O teste de assinatura usa um desafio fixo em memória e não salva a chave ou a
assinatura. A senha e o arquivo A1 são tratados pelo seletor nativo do aplicativo;
o A1 não é enviado ao Supabase. O botão de impressão envia uma linha de teste e
exige confirmação; confirme visualmente a saída no equipamento. A validação após
reiniciar é concluída pelo roteiro Windows e pela conferência do operador.

Para validar a instalação, abra o SuperMarket instalado e confira a interface.
O endpoint de health é `http://127.0.0.1:8847/health`; se a porta 8847 estiver
ocupada, o aplicativo também tenta 8848 e 8849. O roteiro não executa login por
automação nem finaliza vendas; esses itens são confirmados manualmente pelo operador.

## Roteiro seguro de diagnóstico NF-e 55 (homologação)

Este roteiro usa somente a configuração local do A1 e a consulta de status
`NFeStatusServico4` da SEFAZ virtual. **Não clique em “Preparar e transmitir
NF-e 55 em homologação”.** O diagnóstico não transmite NF-e, não reserva
numeração, não grava dados fiscais e não altera autorização.

| # | Verificação manual no Windows | Resultado esperado | Estado nesta execução |
|---|---|---|---|
| 1 | Com o Desktop aberto, em Integração Fiscal, clique em “Selecionar certificado A1”. | Abre o seletor nativo de PFX/P12; cancelar não salva certificado. | Pendente: requer Windows e bridge online. |
| 2 | Selecione um A1 de teste e digite a senha na janela nativa. Teste uma senha incorreta antes da correta. | Senha incorreta mostra erro local; PFX/P12 válido com senha correta é aceito. A senha não aparece no site nem no Supabase. | Pendente: requer A1 real e Windows. |
| 3 | Confira os metadados mostrados após validar. | Titular, CNPJ, validade e uso de autenticação TLS são exibidos; CNPJ deve corresponder ao emitente. Certificado expirado/incompatível é recusado. | Pendente: requer A1 real. |
| 4 | Com o certificado validado, feche e reabra o Desktop e consulte novamente o status. | A1 continua configurado localmente; o segredo fica protegido por `safeStorage`/DPAPI e não é retornado ao frontend. Senha incorreta não deve substituir uma configuração válida anterior. | Proteção implementada; persistência/DPAPI pendente de execução Windows. |
| 5 | Clique somente em “Testar comunicação com SEFAZ-MA (homologação; sem emissão)”. | Consulta HTTPS com certificado de cliente ao endpoint `https://hom.sefazvirtual.fazenda.gov.br/NFeStatusServico4/NFeStatusServico4.asmx`; não usa série ou número. | Endpoint verificado no código; teste real pendente de rede, A1 e Windows. |
| 6 | Leia o resultado do serviço. | `cStat 107` com `emOperacao=true` indica serviço disponível. Outros `cStat` são exibidos como indisponibilidade; não significam autorização de NF-e. | Interpretação coberta por teste unitário; resposta SEFAZ real pendente. |
| 7 | Compare certificado, conexão e credenciamento na tela. | São estados independentes. O app marca credenciamento como “não verificado”; confirme NF-e 55 junto à SEFAZ-MA/contador. | Separação implementada; credenciamento depende de confirmação externa. |
| 8 | Verifique mensagens com bridge fechado, falha de rede/DNS, erro TLS e certificado inválido. | Diagnóstico separa bridge, armazenamento/certificado, rede, TLS e resposta SEFAZ; não desative validação TLS para contornar erros. | Classificação coberta por testes; cenários reais pendentes no Windows. |

O certificado é validado localmente quanto à leitura do PFX/P12, senha, validade,
ICP-Brasil, chave privada, uso de assinatura, autenticação TLS e CNPJ do emitente.
A validação de cadeia contra a confiança do Windows não é feita isoladamente
nessa etapa; a chamada de status com mTLS é a verificação de integração real do
certificado com o endpoint SEFAZ, e ainda depende de execução com o A1 da empresa.

## Schema NF-e usado na validacao local

O validador local usa os schemas NF-e do pacote oficial PL_010i v1.02, publicado
no Portal da NF-e/SVRS em 07/12/2026, em vez dos arquivos antigos PL_009 incluidos
em `@brasil-fiscal/nfe` 2.0.9. O pacote oficial cobre NT 2025.002 v1.60 e NT
2026.011 v1.00. A NT 2025.002 v1.61, publicada em 09/12/2026, altera regras de
validacao; passar no XSD nao prova conformidade com todas essas regras nem
substitui a validacao oficial da SEFAZ.

Fonte oficial: [documentos e schemas NF-e da SVRS](https://dfe-portal.svrs.rs.gov.br/Nfe/Documentos).
SHA-256 do ZIP oficial PL_010i v1.02 baixado para esta verificacao:
`47816c411efac8b585e98d2f7526e9ccf30c96aa4824599f3684270adaf5f25b`.

O botão de teste envia somente ambiente, UF e CNPJ ao bridge local. A resposta
do diagnóstico informa explicitamente que não houve transmissão, reserva de
numeração, alteração fiscal ou mudança de autorização. A disponibilidade do
serviço não comprova credenciamento do emitente.

## Impressora

O computador precisa ter o driver Epson instalado no Windows.
O aplicativo detecta impressoras pelo sistema. A detecção do driver não comprova
impressão física; use o botão de teste e confira a saída na impressora.

## Limitacoes

- A impressora precisa ser testada fisicamente no Windows.
- O leitor HID pode ser exercitado no campo local da tela Equipamentos; uma entrada recebida nao comprova que veio do leitor fisico, pois o app nao distingue leitor de teclado.
- A balanca depende do modelo, porta COM e protocolo.
- Este ambiente de desenvolvimento é Linux; o instalador, driver, armazenamento Windows/DPAPI,
  login e persistência devem ser validados na máquina da empresa.
- A primeira NF-e 55 depende de certificado válido, credenciamento, tributação confirmada e
  autorização expressa para um teste de homologação. Nenhuma autorização foi simulada.
- O executavel atual nao possui certificado de assinatura de codigo.

## Gerar o instalador no Linux (sem Wine) e conferir a integridade

`npm run desktop:build` ja roda `apps/desktop/scripts/prepare-nsis-build.cjs`
antes do electron-builder. Esse passo e obrigatorio fora do Windows: sem ele,
o electron-builder tentaria usar o Wine para escrever o desinstalador, e o
extrator nativo alternativo monta o desinstalador sem o CRC final do NSIS
(foi a causa do "Installer integrity check has failed" ate a 1.0.9). O script
aplica o ajuste de forma idempotente em `node_modules/app-builder-lib` e
falha alto se a versao do electron-builder mudar o padrao esperado.

Depois de gerar, confira a integridade sem precisar do Windows:

```bash
node apps/desktop/scripts/verify-installer.cjs apps/desktop/dist/SuperMarket-<versao>-Setup.exe
# desinstalador embutido: extraia com 7-Zip e confira o arquivo extraido
7z e apps/desktop/dist/SuperMarket-<versao>-Setup.exe '$R0/Uninstall SuperMarket.exe'
node apps/desktop/scripts/verify-installer.cjs 'Uninstall SuperMarket.exe'
```

Os dois precisam responder `OK ... CRC NSIS valido`. A atualizacao por cima
de versoes <= 1.0.9 (desinstalador quebrado) e tratada por
`apps/desktop/resources/installer.nsh`; ver `docs/INSTALACAO-LOJA.md`.
