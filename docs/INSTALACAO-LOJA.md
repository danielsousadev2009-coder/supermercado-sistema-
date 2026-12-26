# Instalação na loja — ZENIRA SUPERMERCADO

Roteiro curto para colocar o sistema para funcionar no computador da loja.
Banco de dados: migrations aplicadas e função fiscal implantada em 25/12/2026
(ver `docs/SUPABASE-APLICACAO-2026-12-25.md`).

## 1. Instalar o desktop (Windows)

1. Guarde o instalador atual como reserva (rollback), se já houver um instalado.
2. Rode o instalador novo `SuperMarket-<versão>-Setup.exe` como administrador.
3. Abra o SuperMarket pelo atalho da área de trabalho e confira se a tela
   inicial carrega sem erro.

### Atualizar por cima da versão anterior

A partir da 1.0.10, atualizar é só rodar o instalador novo por cima, sem
desinstalar antes e sem apagar pasta na mão. O instalador fecha o SuperMarket
se ele estiver aberto, substitui os arquivos e mantém conta, loja e dados
(eles ficam no Supabase e nas configurações locais do computador).

**Por que as versões até a 1.0.9 travavam:** o desinstalador embutido nelas
foi gerado sem o CRC final do NSIS. Desinstalar dava "NSIS Error: Installer
integrity check has failed" e instalar por cima travava em "Não é possível
fechar o SuperMarket" mesmo sem nenhum processo aberto — era o instalador
novo tentando executar o desinstalador antigo quebrado. O instalador da
1.0.10 em diante reconhece esse desinstalador quebrado, ignora ele e instala
por cima; e o desinstalador novo já sai íntegro do build.

### Plano B manual (só se a atualização por cima falhar)

1. Feche o SuperMarket e confira no Gerenciador de Tarefas que não há
   `SuperMarket.exe` rodando.
2. Apague a pasta de instalação antiga (por padrão
   `%LOCALAPPDATA%\Programs\SuperMarket` na instalação só para o usuário
   atual, ou `C:\Program Files\SuperMarket` na instalação para todos).
   Isso **não** apaga conta, loja, produtos nem vendas, que ficam no
   Supabase; certificado A1 e CSC ficam fora dessa pasta.
3. Rode o instalador novo como administrador e abra o SuperMarket.
4. Se mesmo assim falhar, anote a mensagem exata da tela e pare — não apague
   outras pastas nem o registro do Windows por conta própria.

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

## Esqueci minha senha

1. Na tela de login, clique em **Esqueci minha senha** e informe o e-mail
   da conta.
2. Abra o e-mail recebido e clique no link de redefinição (vale por pouco
   tempo e só pode ser usado uma vez). O link abre no navegador, mesmo
   pedindo pelo aplicativo da loja.
3. Defina a nova senha (mínimo de 8 caracteres), confirme e salve. Ao ver
   **Senha alterada com sucesso**, volte ao login e entre com a nova senha.
4. Se o link expirar, peça um novo em **Esqueci minha senha**.

Observação: no plano gratuito do Supabase, o e-mail de redefinição sai no
modelo padrão (em inglês) porque personalizar o template exige SMTP
próprio ou plano pago. O fluxo funciona normalmente mesmo assim.
