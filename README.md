# SuperMarket

Sistema de gestão de supermercado com React, TypeScript, Vite e Supabase.

## Executar o frontend

```bash
npm install
npm run web:dev
```

A interface fica disponível em `http://localhost:5173`.

## Configurar o Supabase

1. Crie um projeto no Supabase.
2. Copie `.env.example` para `apps/web/.env`.
3. Preencha `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY`.
4. Execute as migrations com `supabase db push`.

Não coloque a Service Role Key no frontend.

## Local Bridge

```bash
npm install --workspace=apps/local-bridge
npm run bridge
```

O bridge inicial atende `http://127.0.0.1:8847/health`. Os drivers físicos ainda dependem dos modelos e protocolos dos equipamentos.
