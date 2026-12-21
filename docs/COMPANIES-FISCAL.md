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

- Ambiente NFC-e modelo 65, serie e proxima numeracao
- Perfil tributario da venda
- CSC separado por ambiente
- Certificado A1 PFX/P12

O sistema apresenta apenas a configuracao NFC-e. O CSC e o certificado A1 sao configurados no computador que executa o aplicativo desktop.

## Status de emissao

As operacoes NF-e modelo 55 estao desativadas. Rotas fiscais legadas nao autorizam emissao.

O PDV reserva a numeracao no banco antes de oferecer a transmissao. A autorizacao e registrada somente depois que a Edge Function valida a assinatura, chave, protocolo, ambiente, QR Code e DANFCE.

O teste de conexao consulta apenas a disponibilidade do servico NFC-e da SEFAZ; nao valida o CSC nem autoriza documentos. A liberacao de producao e uma acao explicita do proprietario e exige uma NFC-e de homologacao autorizada e verificada neste sistema, credenciamento, CSC de producao local e perfis fiscais confirmados.

## Credenciais

- CSC de homologacao e de producao e senha do certificado ficam somente no computador local; o CSC e criptografado com `safeStorage` do Electron.
- O CSC e a senha do A1 nao sao enviados ao Supabase.
- O certificado A1 e selecionado pelo aplicativo desktop; nao envie arquivo ou senha pelo frontend.

Arquivos CSV e migrations nunca devem conter CSC, senha, certificado ou chave privada.

## SEFAZ

A entrada em producao ainda depende de:

- Certificado A1 valido e com senha que possa ser desbloqueada no ambiente local seguro.
- Aplicar a migration `202612210001_nfce_production_readiness.sql` no Supabase e implantar a Edge Function `nfce-authorized-result`.
- Confirmar uma NFC-e de homologacao autorizada pelo fluxo integrado antes de liberar producao.
- CSC de producao configurado no computador emissor, credenciamento confirmado e series/numeracao de producao informadas.
- Revisao fiscal de todos os produtos ativos.

O ambiente de producao nao e ativado automaticamente pelo teste de status nem pela primeira autorizacao de homologacao. A emissao em producao permanece bloqueada: o Local Bridge ainda nao valida diretamente a reserva fiscal no Supabase, e o cancelamento de NFC-e de producao ainda nao e persistido pelo sistema. Mantenha o processo oficial externo de cancelamento disponivel; nao considere a producao liberada.

## Testes

Testes disponiveis sem credenciais fiscais:

- Validacao numerica de CNPJ e CPF.
- Duplicidade de CNPJ por indice unico.
- Isolamento por RLS.
- Protecao dos RPCs por usuario autenticado.
- Upload privado de certificado PFX/P12.

Nao declarar SEFAZ/NFC-e aprovado sem comunicacao real em homologacao e evidencias de protocolo ou rejeicao.

## NFC-e e producao

O endpoint de status identifica somente a disponibilidade do servico. A emissao exige configuracao local do A1 e CSC, venda com perfil tributario completo e autorizacao valida da SEFAZ. Testes automatizados nao substituem uma transmissao real em homologacao; o deploy das migrations e da Edge Function deve ser verificado no projeto Supabase da empresa.
