# Primeiro uso da operadora — Zenira

## Projeto já configurado nesta máquina

- O frontend usa `apps/web/.env.local`.
- O projeto configurado no ambiente atual é `jqcbwpxcprkcgslsahrx`.
- Não registre senha, `service_role`, token administrativo, PFX ou senha A1 aqui.

## Abrir o aplicativo

1. Instale o candidato 1.0.4 no Windows.
2. Abra o Zenira.
3. Entre com o usuário/e-mail e senha cadastrados no Supabase.
4. Não envie a senha pelo chat.
5. Se o login não funcionar, confirme o projeto, o usuário e o reset de senha
   pelo canal seguro de administração do Supabase.

## Verificações que a operadora pode executar

1. Abrir **Conexão e Banco de Dados**.
2. Executar o teste de conexão e estruturas.
3. Abrir **Diagnóstico** e executar verificações.
4. Confirmar que HTTP 200 não significa banco pronto.
5. Abrir produtos, caixa e vendas apenas após login.

## O que não pode ser presumido

- Tabelas visíveis pela API não comprovam migrations completas.
- Auth health não comprova login ou RLS.
- Migrations não foram confirmadas remotamente nesta sessão.
- Produção NF-e permanece bloqueada.
- Certificado, credenciamento e impressora dependem de validação no Windows.

## Problemas comuns

- `PGRST205`: não reaplicar migration; verificar tabela/schema/cache/grants.
- `PGRST202`: RPC não visível/não encontrada/no cache; não chamar com dados reais.
- Falha de login: confirmar usuário, projeto e senha no canal seguro.
- Sem caixa: confirmar migration/conta/loja; não finalizar venda.

## Pendências externas

- Responsável pelo Supabase: catálogo/migrations/RLS/grants.
- Operadora/empresa: conta de acesso e dados reais.
- Contador: dados fiscais.
- SEFAZ: credenciamento/homologação.
- Windows: A1/impressora/periféricos.
