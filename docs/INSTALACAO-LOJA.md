# Instalação na loja — ZENIRA SUPERMERCADO

Roteiro curto para colocar o sistema para funcionar no computador da loja.
Banco de dados: migrations aplicadas e função fiscal implantada em 25/12/2026
(ver `docs/SUPABASE-APLICACAO-2026-12-25.md`).

## 1. Instalar o desktop (Windows)

1. Guarde o instalador atual como reserva (rollback), se já houver um instalado.
2. Rode o instalador novo `SuperMarket-<versão>-Setup.exe` como administrador.
3. Abra o SuperMarket pelo atalho da área de trabalho e confira se a tela
   inicial carrega sem erro.

## 2. Limpar o bridge legado (se existir)

Se a máquina já teve o sistema antigo instalado, rode no PowerShell como
administrador, a partir da pasta do projeto:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\windows\remover-bridge-legado.ps1
```

Reinicie o computador depois e abra o SuperMarket de novo.

## 3. Login e loja

1. Entre com o usuário proprietário da loja.
2. Confira os dados da loja (CNPJ, inscrição estadual, endereço, regime
   tributário) em Configurações/Fiscal. Qualquer divergência, corrija antes
   de emitir qualquer nota.

## 4. Certificado A1 e CSC (só no computador da loja)

1. Em Fiscal/Equipamentos, confira se o certificado A1 está salvo e válido
   e se o CNPJ do certificado é o mesmo da loja.
2. Confira se o CSC e o identificador do CSC da NFC-e estão salvos.
3. **Nunca** envie certificado, senha do certificado ou CSC por chat, e-mail
   ou foto. Eles ficam somente neste computador.

## 5. Impressora, leitor e balança

1. Imprima uma página de teste na impressora térmica pelo Windows.
2. No PDV, passe um código de barras com o leitor e confira se o produto
   entra na venda.
3. Se houver balança, pese um item e confira o peso na tela.

## 6. Teste de conexão com a SEFAZ (homologação primeiro)

1. Em Fiscal, rode o teste de conexão da NFC-e em **homologação**.
2. Só avance se o retorno for de serviço em operação. Se der erro, anote a
   mensagem exata e pare — não tente emitir em produção.

## 7. Primeira busca de compras

1. Em Compras, clique em **Buscar notas na SEFAZ** com a Zenira do lado.
2. Confira uma nota recebida: itens, valores e o botão **Ver DANFE (PDF)**.
3. Confirme a entrada de uma nota pequena e confira estoque e custo.

## 8. Antes da primeira nota real

1. Cadastre poucos produtos e peça ao contador para confirmar o perfil
   tributário deles dentro do sistema.
2. Defina série e próximo número da NFC-e com o contador.
3. Emita uma venda real de baixo valor, conferindo protocolo, QR Code no
   portal da SEFAZ-MA e a impressão do DANFE na térmica.
