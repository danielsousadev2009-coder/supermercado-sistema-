# Painel administrador do SaaS (mensalidades)

Conta do Daniel, separada das lojas, para acompanhar mensalidade dos
clientes e ativar o acesso quando o pagamento cair.

## Como funciona

- Papel `platform_admin`: não é membro de loja nenhuma e não vê dados
  operacionais (vendas, produtos). Só vê a assinatura de cada loja:
  plano, valor, vencimento, status (ativa, vencida, bloqueada) e
  último pagamento.
- **Marcar pago** registra o pagamento e renova o vencimento em um mês
  (se ainda não venceu, soma do vencimento atual; se já venceu, soma de
  hoje) e reativa a loja.
- **Bloquear** suspende o acesso sem apagar nada: a loja não registra
  venda nova e vê o aviso na tela, mas os dados ficam guardados e a
  NFC-e já autorizada continua válida, consultável e reimprimível.
- Loja nova nasce com assinatura ativa de 30 dias (plano Mensal,
  R$ 179,00) para o administrador ajustar valor e vencimento no painel.
- A loja atual (Mercearia Tradição) entrou ativa na migration
  `202612260025`, com vencimento 30 dias após a aplicação.

## Primeira conta administrador (promoção segura)

Nenhuma senha é criada ou passada pelo chat. O caminho é:

1. Daniel se cadastra na tela de login do sistema com o e-mail dele e
   a senha que ele mesmo definir na tela. A conta nasce sem loja; ao
   abrir, aparece o cadastro de loja — não precisa concluir.
2. Quem tem acesso administrativo ao Supabase promove essa conta por
   SQL, conferindo o e-mail exato:

```sql
insert into public.platform_admins (user_id)
select id from auth.users
where lower(email) = lower('EMAIL_DO_ADMIN_AQUI')
on conflict (user_id) do nothing;
```

3. Daniel sai e entra de novo: o menu **Administração** aparece, sem
   precisar cadastrar loja.

Depois que existir um administrador, ele promove outros pelo próprio
painel, no campo "Promover outro administrador", informando o e-mail
já cadastrado da pessoa.

## Segurança

- Tabelas `platform_admins`, `store_subscriptions` e
  `subscription_payments` sem acesso direto para `anon`/`authenticated`;
  tudo passa por RPC `security definer` que confere `platform_admin`.
- Dono/gerente/operador de loja não veem o painel nem chamam as RPCs
  de administração (recebem erro).
- Bloqueio é aplicado no banco (trigger em `sales`), não só na tela.
