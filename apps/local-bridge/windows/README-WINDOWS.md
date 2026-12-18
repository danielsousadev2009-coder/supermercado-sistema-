# Local Bridge no Windows

## Instalar para iniciar automaticamente

1. Instale o Node.js LTS.
2. Abra a pasta do projeto.
3. Execute `apps/local-bridge/windows/install.bat`.
4. O bridge iniciará minimizado e será executado na inicialização do Windows.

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
