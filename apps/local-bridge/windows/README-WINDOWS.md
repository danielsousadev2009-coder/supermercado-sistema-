# Local Bridge no Windows

## Instalar para iniciar automaticamente

1. Abra a pasta do projeto no computador da loja.
2. Dê duplo clique em `Instalar-SuperMarket.cmd`.
3. Na primeira vez, aceite a instalação do Node.js LTS caso o Windows solicite.
4. O bridge será instalado, iniciado minimizado e executado automaticamente na próxima inicialização.

Também pode ser executado pelo terminal:

```powershell
npm run bridge:install
```

## Remover da inicialização

```powershell
npm run bridge:uninstall
```

## Testar

Abra no navegador ou terminal:

```text
http://127.0.0.1:8847/health
```

O processo reinicia automaticamente após uma falha com intervalo de 5 segundos.
