# Empresas e integracao fiscal

## Cadastro

O cadastro usa o RPC `create_company` e vincula o primeiro usuario como proprietario.
Campos obrigatorios:

- Nome completo do responsavel
- Razao social
- Nome fantasia
- CNPJ valido
- Regime tributario

CPF do responsavel, IE, telefone, endereco e demais dados sao opcionais ou exigidos conforme a realidade da empresa.

Empresas existentes sao preservadas. Na entrada, o sistema solicita o cadastro/atualizacao do CNPJ usando `update_company`.

## Configuracao fiscal

A configuracao fica em `fiscal_configurations`, isolada por `store_id`.

Campos:

- Ambiente: homologacao ou producao
- NF-e habilitada
- NFC-e habilitada
- Serie e numeracao NF-e
- Serie e numeracao NFC-e
- Identificador CSC
- Certificado A1 PFX/P12

Na interface, NFC-e e NF-e possuem abas separadas. Ambiente e certificado A1 sao compartilhados; CSC e dados municipais aparecem na aba NFC-e.

## Status de emissao

A aba NF-e salva os parametros basicos (habilitacao, serie e proximo numero), mas a emissao NF-e ainda nao esta implementada: nao existe fluxo para criar/transmitir NF-e, endpoint NF-e no Local Bridge ou impressao DANFE. Nao habilite nem anuncie a emissao NF-e como pronta.

NFC-e possui fluxo de documento pendente e endpoints de bridge, mas a autorizacao real continua condicionada a certificado/CSC, provedor fiscal e homologacao confirmada na SEFAZ.

## Credenciais

- Senha do certificado e CSC sao enviados ao RPC.
- Os valores devem ser guardados no Supabase Vault.
- O banco nao deve armazenar senha ou CSC em texto plano.
- Certificados ficam no bucket privado `fiscal-certificates`.
- Somente o proprietario pode enviar ou alterar o certificado da empresa.

O arquivo CSV/Migration nao deve conter senha, certificado ou chave privada.

## SEFAZ

A emissao real ainda depende de:

- Certificado A1 valido e com senha que possa ser desbloqueada no ambiente local seguro.
- Biblioteca fiscal homologada.
- UF, codigo municipal e codigo da empresa.
- XML e assinatura digital validados.
- Integracao autorizada com o ambiente da SEFAZ.
- QR Code/NFC-e.
- Armazenamento do XML autorizado.
- Cancelamento e contingencia.

O sistema bloqueia `producao` no RPC fiscal e deve iniciar em `homologacao`.

## Testes

Testes disponiveis sem credenciais fiscais:

- Validacao numerica de CNPJ e CPF.
- Duplicidade de CNPJ por indice unico.
- Isolamento por RLS.
- Protecao dos RPCs por usuario autenticado.
- Upload privado de certificado PFX/P12.

Nao declarar SEFAZ/NFC-e aprovado sem comunicacao real em homologacao e evidencias de protocolo ou rejeicao.

## Estado atual da conexao SEFAZ

A conexao esta bloqueada ate existirem:

- certificado A1 valido
- senha do certificado
- CSC e identificador CSC
- codigo municipal IBGE
- autorizacao e ambiente da SEFAZ
- implementacao da camada de emissao do fornecedor fiscal escolhido

Os endpoints `/fiscal/status` e `/fiscal/nfce/authorize` do Local Bridge existem,
mas o teste atual retorna 501 enquanto os dados externos nao estiverem configurados.

## NFC-e homologacao

A migration `202612180007_nfce_homologation.sql` cria documentos fiscais pendentes por venda.

Estados garantidos pela integracao atual:

- `pending`: documento criado, aguardando transmissao
- `not_signed`: assinatura ainda nao realizada
- `not_transmitted`: nao enviado a SEFAZ
- `authorized`, `rejected`, `cancelled` e `contingency`: somente apos implementacao e evidencias de transmissao

A emissao continua bloqueada em producao.
