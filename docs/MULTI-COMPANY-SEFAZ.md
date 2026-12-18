# Operacao multiempresa

O sistema suporta varias empresas em uma mesma plataforma.

Cada empresa possui:

- CNPJ proprio
- Usuario proprietario proprio
- Dados cadastrais isolados
- Produtos isolados
- Estoque isolado
- Vendas isoladas
- Configuracao fiscal propria
- Certificado A1 proprio
- CSC proprio
- Series e numeracao proprias

## Fluxo

1. Cada empresa cria uma conta.
2. Cada proprietario informa CNPJ e dados cadastrais.
3. O sistema vincula a conta ao estabelecimento.
4. O proprietario informa certificado A1, CSC e dados de homologacao.
5. O sistema prepara o documento fiscal daquela empresa.
6. Nao ativa producao sem homologacao real da SEFAZ.

## Isolamento

RLS impede que uma empresa acesse registros de outra empresa.
O CNPJ e unico no banco.
Cada certificado e CSC pertencem ao store_id da empresa.

## Proxima integracao fiscal

Cada empresa precisara de:

- Certificado A1 PFX/P12
- CSC e identificador CSC
- UF
- Codigo municipal IBGE
- Serie fiscal
- Credenciamento fiscal na SEFAZ
- Ambiente de homologacao aprovado
