# Auditoria profunda — correções da 1.0.18

Migration `202612260020_auditoria_profunda.sql` aplicada no Supabase real
(44 migrations). Suíte: 332 testes passando, `tsc` e build web limpos.

## Corrigido (resumo)

- **PDV/dinheiro**: half-up igual ao Postgres (4,35 × 0,5 = 2,18), milhar
  pt-BR (`1.500` = 1500), casas decimais (preço 2, estoque 3, desconto 2),
  recebido inválido não finaliza, troco com `50,00`, edição travada
  durante a finalização sem apagar a próxima venda, quantidade de unidade
  fracionada recusada, pesável até 3 casas, limpar venda reseta
  fiado/cliente/parcelas, parcela única acompanha o total, foco volta à
  busca, busca sem acento.
- **Paginação** com desempate por `id` em PDV, painel, financeiro,
  estoque, compras, diagnóstico, exportação, produtos, fornecedores,
  perfil tributário e relatórios; financeiro não trunca pendentes com
  pagas antigas.
- **Fiscal builder**: CSOSN 101/201/202/203 proibido na NFC-e 65
  (rejeição 383) com mensagem local, CSOSN 500 exige CFOP
  5405/5656/5667/5910, CFOP fora da lista aceita barrado, CRT 2/3 usa CST
  (só CRT 1 usa CSOSN) com erro claro, GTIN com dígito inválido vira
  SEM GTIN, xProd truncado em 120, IE só dígitos, seed do catálogo
  refrigerante 500+5102 corrigido para 5405 (catálogo, catálogo da loja e
  perfis já criados do seed, sem derrubar confirmação).
- **Reserva**: unicidade por ambiente (homologação autorizada não bloqueia
  produção; NF-e 55 × NFC-e 65 no mesmo ambiente continua bloqueando),
  rejeição de duplicidade 204/205/241/539/573 não reciclável, teto de
  numeração sem violar constraint (`next = 1000000000` = esgotado, ainda
  recicla rejeitado; reserva nova pede nova série).
- **DF-e**: evento de cancelamento 110111 atualiza a situação e bloqueia a
  entrada (inclusive evento antes da nota), manifestação só grava cStat
  135/136/573 (573 = sucesso idempotente), duplicatas só geram contas se
  somarem o total (senão conta única do total com aviso na compra, nunca
  parcela impagável), replay de página antiga não rebaixa nota/cursor nem
  muta entrada feita.
- **Atestação**: desktop anexa as raízes ICP-Brasil de `sefaz-ca.cjs`
  quando o PFX não traz a raiz, para não falhar pós-autorização.
- **Papel/RLS**: menu mínimo até o papel carregar (fail-closed), operador
  não monta tela restrita e começa em Vendas; no banco, financeiro,
  compras, fornecedores, DF-e e logs fiscais só owner/manager. Operador
  mantém PDV/produtos e clientes (`id`/`nome`) para o fiado, sem telefone
  em massa. `fiscal_documents` e o perfil tributário do produto continuam
  legíveis por membros porque o PDV do operador emite NFC-e com eles — a
  reserva e as travas são no servidor.
- **Bridge/desktop**: manifestar, trocar/limpar CSC e remover A1 exigem
  confirmação nativa (sem o diálogo, fail-closed); lock fiscal libera em
  `close` após o handler; diagnóstico não reprova produção NFC-e nem fixa
  MA/homologação e usa UF/ambiente/impressora selecionada; histórico de
  diagnóstico corrompido vai para quarentena; Epson com UTF-8 explícito e
  `printerName` validado com fallback para a térmica detectada.
- **CSV/XLSX**: round-trip não derruba confirmação nem perde
  `aliquotaCreditoSN` (exporta e faz merge jsonb), prévia avisa produto
  novo sem preço, estoque diferente e duplicidade nome+marca, escape de
  fórmula `=+-@`, validações de CST/CSOSN/CFOP/unidade/KG pesável; XLSX
  passa pela mesma prévia do CSV.
- **Produto/financeiro/auth**: barcode só dígitos com GTIN válido, limpar
  categoria/marca salva `null`, categoria/marca duplicada por caixa
  reaproveita, imagem órfã tratada com erro checado, mensagens amigáveis,
  NaN validado campo a campo, duplo clique não duplica pagamento,
  fornecedor sem loja avisa, nota duplicada em pt-BR, recuperação de senha
  sem token tem saída para o login, signup com `emailRedirectTo`, policy
  residual do bucket legado `fiscal-certificates` removida, build desktop
  falha sem web/env (gate), comprovante com número/data reais da venda.
- Sem `window.prompt`/`alert` cru restantes nas telas (morrem no Electron).

## Pendências honestas (não implementadas nesta versão)

- **Cancelamento de NFC-e** (evento 110111 de saída) — função nova grande.
- **Contingência offline** (EPEC/contingência) — função nova grande.
- **IBS/CBS completo** (reforma tributária) — aguardar definição do
  contador/layout vigente.
- **Balança** integrada ao PDV.
- **Auto-update** do aplicativo desktop.
- **Assinatura digital do instalador** (certificado de code signing) — o
  Windows pode mostrar aviso de editor desconhecido.
- Idempotência RPC de pagamento/recebimento financeiro: hoje a trava é no
  handler da tela (duplo clique não duplica); chave de idempotência no
  servidor fica para uma próxima etapa.

## O que só o teste real prova

- Primeira emissão real de NFC-e na loja (A1/CSC reais, SEFAZ de produção).
- Impressora Epson, leitor e comprovante no Windows da loja.
- Busca DF-e real com a Zenira presente e entrada de uma nota real.
- Instalação do 1.0.18 por cima da versão anterior no computador da loja.
