# Fase 2 — Entrada automática de compras via DF-e

Implementada localmente em 25/12/2026 na branch `fase-2-entrada-dfe`, a
partir da Fase 1. **Nada foi aplicado no Supabase real e nenhuma consulta ou
manifestação foi feita na SEFAZ real.** Pedido do proprietário: tudo que a
loja comprar aparecer no sistema, já preenchido, com produtos e parte fiscal.

## Como funciona

1. Em **Compras → Notas de compra recebidas (DF-e)**, o proprietário clica
   em **Buscar notas na SEFAZ** (produção exige confirmação explícita na
   tela; homologação serve para teste). O desktop consulta a distribuição
   DF-e (`NFeDistribuicaoDFe`) com o certificado A1 local — o certificado
   nunca sai do computador da loja.
2. A busca é incremental por NSU (`ultNSU`/`maxNSU` persistidos por loja e
   ambiente, com cStat e próxima busca permitida). Página vazia é cStat
   137: a próxima busca só depois de 1 hora, como manda a SEFAZ — consultar
   antes gera cStat 656 (consumo indevido). Com a tela aberta, a busca
   automática opcional roda a cada 65 minutos.
3. Cada NF-e de fornecedor para o CNPJ da loja vira uma **nota pendente**
   já preenchida: fornecedor, número, total e, quando o XML completo está
   disponível, todos os itens (descrição, EAN, NCM, CEST, quantidade, custo,
   impostos) e as parcelas.
4. Quando só vem o resumo (`resNFe`), o botão **Dar ciência e baixar XML
   completo** registra a ciência da operação (evento 210210) e baixa o XML
   pela chave. Confirmação, desconhecimento e operação não realizada só
   acontecem por clique explícito — nunca automáticos.
5. Na conferência, cada item casa com produto da loja por EAN; sem EAN,
   pelo vínculo fornecedor+código aprendido; ambíguo ou sem candidato, a
   usuária escolhe ou deixa **Cadastrar produto novo da nota**.
6. **Confirmar entrada em estoque** grava compra, itens, estoque, custo
   médio ponderado, movimentações e contas a pagar das parcelas da nota,
   numa transação só. É idempotente: confirmar de novo devolve a mesma
   compra sem duplicar estoque. **Preço de venda nunca muda na entrada.**
7. Produto novo nasce com descrição, EAN, unidade e custo da nota e perfil
   tributário pré-preenchido (NCM, CEST, origem, ICMS/PIS/COFINS/IPI), mas
   **não confirmado** (`tax_confirmed_by/at` vazios): quem confirma é o
   contador, e a trava C10 da Fase 1 continua bloqueando NFC-e de produção
   com perfil sem confirmação. O CFOP de entrada não vira CFOP de venda.

Também resolve o achado **C3** da auditoria: Compras, Fornecedores e
Financeiro entraram no menu (operador continua sem acesso).

## DANFE em PDF junto da nota

Ao abrir uma nota recebida em **Compras**, ficam disponíveis **Ver DANFE
(PDF)**, **Imprimir DANFE** e **Baixar XML**. O DANFE modelo 55 é gerado
localmente pelo aplicativo desktop (rota `POST /fiscal/danfe` do bridge, com
token) a partir do XML completo guardado da nota — layout padrão com
emitente, destinatário, itens, impostos, totais, transportador/volumes,
dados adicionais e chave de acesso com código de barras, fiel ao XML. Não
usa certificado, não consulta a SEFAZ de novo e não consome numeração; é a
mesma biblioteca fiscal que já gera o DANFE das notas emitidas (nas emitidas,
o botão em Documentos fiscais recentes também se chama **Ver DANFE (PDF)**).

Nota só com resumo (`resNFe`) mostra os três botões desabilitados com a
explicação: DANFE e XML só existem depois de dar ciência da operação e
baixar o XML completo. Se o navegador bloquear a janela do PDF, o arquivo é
baixado para abrir e imprimir manualmente.

## Limites honestos

- Só aparece compra com **NF-e emitida para o CNPJ da loja**. Compra sem
  nota, com nota no CPF ou de fornecedor que não faturou não aparece.
- A SEFAZ limita a frequência: nota nova pode levar minutos para aparecer,
  e após uma busca vazia a próxima só é liberada em 1 hora.
- O XML completo só é liberado após a ciência da operação; antes disso só
  o resumo (sem itens).
- Nota cancelada ou denegada aparece, mas não pode entrar em estoque.
- Frete/desconto da nota ficam registrados na nota; o custo de entrada usa
  o custo unitário dos itens (rateio de frete é decisão futura).
- A busca automática roda com a tela de Compras aberta no desktop; não há
  serviço em segundo plano fora do aplicativo.

## O que falta validar na loja

1. Aplicar as migrations pendentes na ordem (`202612240009`,
   `202612250010` e `202612260011`) com backup, e rodar
   `supabase/verification/test_fase2_entrada_dfe.sql` em staging antes.
2. Atualizar o desktop da loja e conferir o A1 local.
3. Primeira busca em **produção** com a proprietária presente: conferir se
   as notas recentes dos fornecedores aparecem, dar ciência numa nota,
   baixar o XML e conferir itens/valores contra a nota do fornecedor.
4. Dar entrada numa nota pequena e conferir estoque, custo médio, contas a
   pagar e o perfil tributário pré-preenchido (sem confirmação) do produto
   novo; confirmar o perfil com o contador antes de vender em produção.
5. Observar o comportamento real de cStat 137/656 e do prazo de liberação
   do XML após a ciência no autorizador nacional.

## Decisões tomadas (reversíveis)

- Ciência só por clique (não automática ao buscar), para nenhum evento
  fiscal sair sem a usuária ver.
- Entrada usa o total dos itens; contas a pagar só são criadas quando as
  parcelas da nota somam exatamente esse total.
- Produto novo nasce com preço de venda zerado, para a loja precificar
  antes de vender.
- Busca periódica na tela aberta (65 min), sem serviço em segundo plano.

## Planilha de produtos em CSV

Na tela **Produtos**:

- **Exportar planilha CSV de produtos** — todos os produtos da loja
  (cadastrados à mão e criados das notas de entrada) numa planilha que vai
  acumulando: código interno, EAN, descrição, marca, categoria, unidade,
  pesável, NCM, CEST, CFOP, CST/CSOSN e alíquotas de ICMS/PIS/COFINS,
  custo, estoque, estoque mínimo, preço de venda (só leitura), perfil
  tributário confirmado (sim/não), origem (manual ou nota de entrada +
  fornecedor) e imagem (URL). Formato Excel pt-BR: separador `;`, BOM
  UTF-8, decimais com vírgula.
- **Baixar modelo CSV** — cabeçalho + uma linha de exemplo.
- **Importar** — lê a planilha (a exportada, o modelo ou uma antiga com
  cabeçalhos `codigo_barras,nome,preco_venda...`), mostra a **prévia**
  (quantos novos, quantos atualizados, repetidos e erros por linha) e só
  grava após **Confirmar importação**. Casa por EAN e depois por código
  interno; importar o mesmo arquivo duas vezes não duplica.

Regras que a importação nunca quebra:

- **O valor não se mexe:** preço de venda de produto que já existe nunca é
  alterado pela planilha (nem pela tela, nem pelo banco). Produto novo
  entra com o preço da planilha se preenchido, senão zerado/pendente.
- Estoque de produto existente também não é alterado pela planilha; a
  coluna Estoque só vale como estoque inicial de produto novo.
- Perfil tributário importado entra **não confirmado** (C10). Se a
  importação mudar dado fiscal de perfil já confirmado, a confirmação cai
  e o contador revisa de novo na tela Perfil Tributário.

Banco: migration `202612260012_planilha_produtos_csv.sql` (não aplicada)
cria a RPC `import_products_spreadsheet`, restrita a proprietário/gerente,
com histórico em `product_imports` e erros por linha.

## Imagens de produtos no PDV

- No cadastro do produto (Produtos → Novo/Editar) há **Foto do produto**:
  enviar, trocar e remover. JPG/PNG/WebP/GIF até 2 MB.
- A foto sobe para o bucket `product-images` do Supabase Storage
  (migration `202612260013_imagens_produtos.sql`, não aplicada): leitura
  pública para o PDV carregar rápido, escrita só de proprietário/gerente na
  pasta da própria loja. A URL pública fica em `products.image_url` e vai
  também na coluna **Imagem (URL)** da planilha CSV.
- O PDV virou grade de cards com imagem grande no topo, nome, código,
  estoque e preço. A lista de Produtos mostra a miniatura ao lado do nome.
- Sem foto (ou se a imagem falhar), aparece placeholder com as iniciais do
  produto e a categoria, em cor estável por categoria — nada de ícone
  genérico nem espaço quebrado. Imagens carregam com `loading="lazy"`,
  para a grade não pesar na abertura do PDV.
- Nada muda no fluxo fiscal: imagem é só apresentação.
