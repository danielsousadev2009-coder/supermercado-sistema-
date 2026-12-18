@echo off
setlocal
cd /d "%~dp0..\..\.."

:loop
node apps/local-bridge/src/index.js
echo Local Bridge encerrou. Reiniciando em 5 segundos...
timeout /t 5 /nobreak >nul
goto loop
