# Configuração fiscal e hardware

## Impressora Epson

Modelo confirmado pela etiqueta:

- Modelo: Epson TM-T20X
- Modelo interno: M352A
- Conexão: USB

O aplicativo detecta impressoras Epson no Windows e oferece teste no painel.
A impressão física só deve ser aprovada após o teste real no computador da loja.

## Certificado A1

O sistema permite cadastrar o certificado no painel fiscal.
O certificado deve ser:

- Arquivo PFX/P12
- Válido
- Com senha conhecida pela empresa

A senha não deve ser armazenada no código ou no repositório.

## Dados já conhecidos

- UF: MA
- Código municipal IBGE: 2100055

## Dados pendentes

- CSC
- Identificador do CSC
- Modelo do leitor USB
- Modelo da balança
- Porta e protocolo da balança
- Contas e credenciais SEFAZ da empresa

## Estado fiscal

O sistema cria documentos com status `pending`.
Não cria protocolo, QR Code ou autorização sem resposta real da SEFAZ.

Produção fiscal deve permanecer bloqueada até:

- Homologação concluída
- Certificado validado
- CSC validado
- XML gerado e assinado
- Resposta da SEFAZ registrada
- QR Code autorizado registrado
