# Aplicativo Windows SuperMarket

## Arquivo de instalacao

O aplicativo Windows gerado e:

`apps/desktop/dist/SuperMarket-1.0.0-Setup.exe`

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
4. Abra `http://127.0.0.1:8847/health`.
5. O resultado deve informar status `online`.
6. Conecte a Epson TM-T20X pelo USB e execute o teste em Equipamentos.

## Impressora

O computador precisa ter o driver Epson instalado no Windows.
O aplicativo detecta impressoras pelo sistema e pode ser testado no painel de Equipamentos.

## Limitacoes

- A impressora precisa ser testada fisicamente no Windows.
- O leitor HID ainda depende de implementacao no PDV.
- A balanca depende do modelo, porta COM e protocolo.
- NFC-e nao transmite ate haver certificado, CSC, SEFAZ e homologacao real.
- O executavel atual nao possui certificado de assinatura de codigo.
