# Bridge local no Windows

## Bridge do aplicativo desktop

Para NF-e, certificado A1 e integração fiscal, abra o **SuperMarket Desktop**. O bridge fiscal é iniciado pelo próprio aplicativo e a interface procura o serviço nas portas 8847, 8848 e 8849.

## Bridge legado de periféricos

O serviço separado deste diretório atende impressoras e periféricos; ele **não implementa NF-e**. Se já estiver instalado para iniciar com o Windows, pode ocupar a porta 8847. Nesse caso, o bridge do desktop usa outra porta automaticamente.

Este serviço legado não precisa ser instalado para usar NF-e. Para removê-lo da inicialização:

```powershell
npm run bridge:uninstall
```

Para diagnosticar o bridge fiscal, use **Integração Fiscal > Verificar comunicação** enquanto o SuperMarket Desktop estiver aberto no mesmo computador. O endpoint `/health` do serviço legado não confirma a disponibilidade fiscal.
