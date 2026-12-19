# Aplicativo Windows SuperMarket

## Arquivo de instalacao

O instalador de teste e:

`apps/desktop/dist/SuperMarket-1.0.4-Setup.exe`

O instalador:

- Instala o aplicativo SuperMarket no Windows.
- Cria atalho no Desktop e no Menu Iniciar.
- Abre o sistema como aplicativo.
- Inicia o Local Bridge integrado na porta 127.0.0.1:8847.
- Configura inicializacao com o Windows.
- Mantem o aplicativo na bandeja ao fechar a janela.

## Teste no Windows

1. Instale o arquivo `.exe`.
2. Abra o SuperMarket pelo atalho.
3. Confirme que a interface abre.
4. Abra `http://127.0.0.1:8847/health`; o bridge fiscal integrado deve informar `online`.
5. Se a porta 8847 estiver ocupada, confirme o diagnóstico nas portas 8848 e 8849 pela tela Integração Fiscal.
6. Conecte a Epson TM-T20X pelo USB e execute o teste em Equipamentos.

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

O botão de teste envia somente ambiente, UF e CNPJ ao bridge local. A resposta
do diagnóstico informa explicitamente que não houve transmissão, reserva de
numeração, alteração fiscal ou mudança de autorização. A disponibilidade do
serviço não comprova credenciamento do emitente.

## Impressora

O computador precisa ter o driver Epson instalado no Windows.
O aplicativo detecta impressoras pelo sistema e pode ser testado no painel de Equipamentos.

## Limitacoes

- A impressora precisa ser testada fisicamente no Windows.
- O leitor HID ainda depende de implementacao no PDV.
- A balanca depende do modelo, porta COM e protocolo.
- A primeira NF-e 55 depende de teste real de conectividade, certificado e credenciamento em homologacao.
- O executavel atual nao possui certificado de assinatura de codigo.
