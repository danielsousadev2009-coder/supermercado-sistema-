# Implementação UniNFe no Zenira

Data: 22/12/2026

Este documento descreve a integração atual baseada no monitor UniNFe por arquivos.
Nenhuma emissão fiscal real foi executada nesta implementação. Homologação e produção
continuam dependentes de certificado, CSC, credenciamento e autorização da SEFAZ-MA.

## Arquitetura final ativa

```text
PDV React
  -> reserva fiscal no Supabase
  -> início da transmissão no Supabase
  -> Electron Local Bridge
  -> adaptador UniNFe
  -> XML unsigned na Pasta de Envio
  -> UniNFe Monitor/Serviço
  -> SEFAZ
  -> Pastas de Retorno/Processados
  -> reconciliação no Electron
  -> validação fiscal
  -> Edge Function/Supabase
  -> DANFCE/DANFE
  -> impressora Windows
```

O adaptador ativo é [uninfe-adapter.cjs](../apps/desktop/src/uninfe-adapter.cjs).
Os endpoints do Electron ficam centralizados em [main.cjs](../apps/desktop/src/main.cjs).

## Componentes preservados

- cadastro e configuração da empresa;
- CRT e natureza da operação;
- perfil tributário de produtos;
- reserva de série e numeração no Supabase;
- idempotência comercial;
- controle de caixa, estoque e vendas;
- RLS/RPC fiscal;
- armazenamento fiscal no Supabase;
- validação da chave, protocolo e ambiente;
- comprovante não fiscal;
- seleção de impressora.

## Componentes substituídos na arquitetura ativa

As rotas NFC-e e NF-e do Electron deixam de usar o provedor direto de transmissão:

- não usam `NFeCore.transmitir` nas emissões UniNFe;
- não usam o transporte SOAP direto nas emissões UniNFe;
- não usam assinatura fiscal própria para o documento enviado ao UniNFe;
- não consideram uma venda autorizada sem XML/processamento de retorno.

Os arquivos antigos `nfce-emission.cjs` e os módulos de transporte no `fiscal.cjs`
ficam preservados temporariamente como referência/rollback. Eles não são chamados
pelos endpoints ativos de emissão UniNFe.

Ainda não é seguro declarar todos esses componentes removidos enquanto não houver
homologação real. Exclusão definitiva exige teste, backup e aprovação operacional.

## Pastas monitoradas

O adaptador cria uma raiz por usuário do Windows:

```text
<userData>/fiscal/uninfe/
  Geral/
  Geral/Retorno/
  Envio/
  Retorno/
  Enviados/
  Erros/
  Backup/
  Validar/
  Validar/Validado/
  queue/<documentId>/operation.json
  certificado-a1.pfx
```

As pastas são criadas com permissões restritas no Windows/Linux; no Windows devem
ser protegidas por ACL da conta do UniNFe e do aplicativo. Não compartilhe as
pastas ou exponha o certificado pela rede.

## Configuração automática

A rota `/uninfe/prepare` gera `Geral/uninfe-alt-con.xml` usando o formato oficial
de configuração automática por arquivo:

- CNPJ;
- serviço NFe/NFCe;
- pastas;
- UF/MA;
- ambiente;
- envio síncrono;
- certificado A1 em arquivo;
- CSC/ID Token para NFCe;
- pastas de validação.

O PFX é escrito temporariamente para uma pasta protegida e copiado pelo adaptador.
O arquivo temporário é removido após o preparo. O CSC permanece criptografado no
Electron e não é enviado ao Supabase.

## Fluxo NFC-e

1. a venda finaliza no Supabase;
2. o frontend reserva documento e inicia transmissão;
3. o Electron prepara o certificado e o CSC;
4. o adaptador gera o XML modelo 65;
5. o XML é escrito em `<chave>-nfe.xml`;
6. o UniNFe valida, assina e transmite;
7. o Electron reconcilia `<chave>-procNFe.xml`, `-sit.xml` ou `.err`;
8. somente status 100/150 com protocolo de 15 dígitos é considerado autorizado;
9. o XML autorizado é gerado para o DANFCE;
10. o frontend pede registro seguro ao Supabase;
11. o DANFCE pode ser baixado e enviado à impressora fiscal Windows.

Se uma consulta confirmar 100/150 antes da chegada do `nfeProc`, o adaptador só
reconstrói o XML processado quando encontra o XML assinado e o `protNFe` da mesma
chave; sem ambos, mantém a venda pendente e não retransmite.

Arquivos em processamento não são retransmitidos. A operação fica pendente até
consulta de situação ou retorno conclusivo.

## Fluxo NF-e

O Electron aceita `/fiscal/nfe/emit` e utiliza o adaptador para o modelo 55.
O ambiente inicial é homologação. A produção NF-e não é liberada por esta
implementação até credenciamento e validação externa.

Após autorização, `/fiscal/nfe/reconcile` usa o XML processado e gera o DANFE
pela biblioteca documental existente. Consulta de status e reconciliação ficam
nos endpoints locais do UniNFe.

## Endpoints

### Fiscal NFC-e

- `POST /fiscal/nfce/emit`
- `POST /fiscal/nfce/reconcile`
- `POST /fiscal/nfce/test-connection`
- `POST /fiscal/nfce/cancel`
- `GET /fiscal/nfce/csc/status`
- `POST /fiscal/nfce/csc/configure`
- `POST /fiscal/nfce/clear`

### Fiscal NF-e

- `POST /fiscal/nfe/emit`
- `POST /fiscal/nfe/reconcile`
- `POST /fiscal/nfe/test-status`
- `GET /fiscal/nfe/certificate/status`
- `POST /fiscal/nfe/certificate/configure`
- `POST /fiscal/nfe/certificate/clear`

### UniNFe

- `POST /uninfe/prepare`
- `GET /uninfe/status`
- `GET /uninfe/operations`
- `POST /uninfe/reconcile`
- `POST /uninfe/situation`

### Impressão

- `POST /printer/fiscal`

## Cancelamento

O cancelamento gera `-ped-eve.xml` com evento 110111 e aguarda `-eve.xml` ou
`-eve.err`. Homologação ainda é obrigatória para validar o resultado real.

O cancelamento NFC-e de produção continua bloqueado no Electron até persistência
verificável no banco.

## Inutilização

Foi implementado no adaptador o padrão de arquivos definidos pela documentação
UniNFe, mas não existe ainda uma tela ou RPC completa para inutilização no
frontend. A integração deve ser concluída após homologação real.

## Contingência

O adaptador usa pastas `Validar` e `Validado` preparadas para contingência
offline. O modo somente é seguro após:

- confirmar `tpEmis`;
- preservar a chave original;
- imprimir o DANFE/DANFCE de contingência;
- transmitir a mesma chave depois de restabelecer a conexão;
- consultar situação antes de retransmitir.

Os modos SVC/EPEC não são declarados validados.

## Segurança

Controles obrigatórios:

- não enviar A1 ou senha ao frontend/Supabase;
- não enviar CSC ao Supabase;
- manter PFX com permissões 0600;
- restringir acesso às pastas da loja;
- não registrar senha ou CSC em logs;
- usar idempotência e bloqueio de retransmissão;
- consultar situação após timeout;
- validar protocolo de 15 dígitos;
- validar chave, série, número, ambiente e modelo;
- não considerar um arquivo `.xml` comum como autorização;
- proteger o UniNFe como serviço do Windows;
- não executar interface e serviço simultaneamente.

## Supabase

As migrations já existentes continuam responsáveis pela reserva e pela proteção
de documentos. O UniNFe não substitui:

- `reserve_nfce_document`;
- `begin_nfce_transmission`;
- `record_nfce_non_authorized_result`;
- `nfce-authorized-result`;
- reservas NF-e;
- idempotência comercial;
- RLS e histórico fiscal.

Nenhuma migration foi aplicada nesta implementação.

## Instalação no Windows

Use o script [install-uninfe.ps1](../apps/desktop/scripts/install-uninfe.ps1):

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass `
  -File apps\desktop\scripts\install-uninfe.ps1 `
  -InstallerPath C:\Downloads\UniNFe-Setup.exe
```

O script:

- exige Windows;
- exige `.NET Framework 4.8 ou superior`;
- impede instalação com o UniNFe aberto;
- exige assinatura Authenticode válida;
- instala no modo silencioso;
- localiza o executável.

O instalador oficial deve ser obtido da Unimake ou de URL oficial definida pela
empresa. O projeto não baixa nem incorpora o instalador automaticamente.

## Testes executados

Testes locais aprovados nesta implementação:

- adaptador cria pastas;
- configuração automática é gerada;
- XML NFC-e modelo 65 é preparado sem transmissão direta;
- chave de acesso é validada;
- `-nfe.err` é reconhecido como falha;
- reconciliação não autoriza documentos sem confirmação;
- 66 testes desktop passaram;
- build web TypeScript/Vite passou.

Não existem nesta implementação:

- processo UniNFe real instalado no ambiente Linux;
- certificado real;
- CSC real;
- comunicação SEFAZ-MA;
- autorização homologada;
- autorização de produção;
- impressão fiscal física;
- instalação Windows real.

## Problemas e pendências

1. confirmar se o instalador do UniNFe suporta a versão `.NET` escolhida;
2. confirmar se o formato da configuração automática aceita todos os campos;
3. confirmar a configuração exata do serviço no Windows;
4. homologar NFC-e modelo 65;
5. homologar NF-e modelo 55;
6. validar QR Code/DANFCE na SEFAZ-MA;
7. validar cancelamento e inutilização;
8. implementar UI de histórico completo;
9. validar printer-to-PDF no Windows;
10. validar backup das pastas;
11. aplicar migrations remotas somente após inspeção privilegiada.

## Procedimento de recuperação

1. não retransmitir a venda;
2. verificar `operation.json`;
3. verificar `EmProcessamento`;
4. verificar `Retorno`;
5. gerar `-ped-sit.xml` pela chave;
6. aguardar `-sit.xml`;
7. validar o XML processado;
8. persistir protocolo somente após validação;
9. fazer nova venda somente após a situação estar concluída.

## Como operar no comércio

A operação em produção só é liberada depois de:

- credenciamento fiscal confirmado;
- CSC oficial configurado;
- certificado A1 válido no Windows;
- homologação NFC-e autorizada;
- homologação NF-e autorizada;
- tributação revisada pelo contador;
- impressão validada;
- instalação Windows validada;
- migrações remotas validadas.

## Fonte oficial

- [UniNFe - projeto oficial](https://github.com/Unimake/Uninfe)
- [Documentação UniNFe](https://www.unimake.com.br/uninfe/docs/)
- [Licença MIT](https://raw.githubusercontent.com/Unimake/Uninfe/main/LICENSE)
- [Auditoria prévia](AUDITORIA-VIABILIDADE-UNINFE.md)
