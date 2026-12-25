# SuperMarket

Sistema de gestão de supermercado com React, TypeScript, Vite e Supabase.

## Executar o frontend

Requer Node 24 (ver `.nvmrc`; faixa suportada em `engines` no `package.json` raiz).
Instale sempre na raiz do repositório — é um monorepo npm workspaces e o único
lockfile válido é o da raiz.

```bash
npm install
npm run web:dev
```

## Testes

```bash
npm test          # desktop + web + rimraf-compat
npm run typecheck # tsc do frontend
npm run lint      # oxlint do frontend
```

A interface fica disponível em `http://localhost:5173`.

## Configurar o Supabase

1. Crie um projeto no Supabase.
2. Copie `.env.example` para `apps/web/.env`.
3. Preencha `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY`.
4. Execute as migrations com `supabase db push`.

Não coloque a Service Role Key no frontend.

## Deploy na Vercel

1. Importe o repositório GitHub na Vercel.
2. Use o arquivo `vercel.json` já configurado.
3. Defina `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` nas variáveis do projeto.
4. O diretório publicado é `apps/web/dist`.

## Migrations Supabase

Execute em ordem no SQL Editor:

1. `supabase/migrations/202612170001_initial.sql`
2. `supabase/migrations/202612170002_auth_bootstrap.sql`
3. `supabase/migrations/202612170003_product_operations.sql`
4. `supabase/migrations/202612170004_sales.sql`
5. `supabase/migrations/202612180005_companies_fiscal.sql`
6. `supabase/migrations/202612180006_existing_company_completion.sql`
7. `supabase/migrations/202612180007_nfce_homologation.sql`

## Equipamentos

Leitor, impressora e balança são preparados sem afirmar conexão física.
São necessários modelos, drivers, portas COM/protocolo e testes na loja para concluir
a integração real. Não configure a gaveta; este projeto não utiliza gaveta.

## Bridge local (desktop)

O bridge local é embutido no aplicativo desktop (Electron) e atende em
`127.0.0.1:8847-8849` com autenticação por token — impressão e fiscal só
funcionam dentro da janela do aplicativo, não no navegador puro. O antigo
bridge legado (`apps/local-bridge`) e o `Instalar-SuperMarket.cmd` foram
removidos na Fase 0; máquinas que ainda os tenham instalados devem rodar
`scripts/windows/remover-bridge-legado.ps1`. Os drivers físicos ainda
dependem dos modelos e protocolos dos equipamentos.
