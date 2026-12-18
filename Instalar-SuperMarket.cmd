@echo off
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0apps\local-bridge\windows\install-startup.ps1"
if errorlevel 1 (
  echo.
  echo O instalador nao conseguiu concluir a configuracao.
  echo Veja a mensagem acima e tente novamente.
  pause
)
