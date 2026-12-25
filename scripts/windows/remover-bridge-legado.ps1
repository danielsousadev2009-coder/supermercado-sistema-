# Remove o bridge legado (apps/local-bridge) de uma máquina Windows onde o
# antigo Instalar-SuperMarket.cmd foi executado. Idempotente: pode rodar
# mais de uma vez. Não remove o aplicativo desktop nem dados da loja.
#
# Uso (PowerShell, na máquina do caixa):
#   powershell -NoProfile -ExecutionPolicy Bypass -File remover-bridge-legado.ps1
$ErrorActionPreference = 'Continue'

# 1. Atalho de inicialização automática
$shortcut = Join-Path ([Environment]::GetFolderPath('Startup')) 'SuperMarket-Local-Bridge.lnk'
if (Test-Path $shortcut) {
  Remove-Item $shortcut -Force
  Write-Host "Atalho de inicialização removido: $shortcut"
} else {
  Write-Host 'Nenhum atalho de inicialização do bridge legado encontrado.'
}

# 2. Loop start-hidden.cmd e processo node do legado, filtrando pela linha
#    de comando (nunca mata todo node.exe). O loop precisa morrer junto,
#    senão ele reinicia o node em 5 segundos.
$legacyProcesses = Get-CimInstance Win32_Process |
  Where-Object { $_.CommandLine -and $_.CommandLine -match 'local-bridge|start-hidden' }
foreach ($process in $legacyProcesses) {
  try {
    Stop-Process -Id $process.ProcessId -Force -ErrorAction Stop
    Write-Host "Processo do bridge legado encerrado: $($process.Name) (PID $($process.ProcessId))"
  } catch {
    Write-Warning "Não foi possível encerrar o PID $($process.ProcessId): $($_.Exception.Message)"
  }
}
if (-not $legacyProcesses) {
  Write-Host 'Nenhum processo do bridge legado em execução.'
}

# 3. Verificação: nenhuma porta 8847-8849 pode responder como legado.
Start-Sleep -Seconds 2
$stillLegacy = $false
foreach ($port in 8847, 8848, 8849) {
  try {
    $health = Invoke-RestMethod -Uri "http://127.0.0.1:$port/health" -TimeoutSec 2
    if ($health.bridge -eq 'legacy-peripherals') {
      $stillLegacy = $true
      Write-Warning "Porta $port ainda responde como bridge legado."
    } else {
      Write-Host "Porta $port responde como: $($health.bridge)"
    }
  } catch {
    # 401 = bridge do desktop autenticado (esperado após a Fase 0);
    # sem resposta = nada escutando na porta.
    if ($_.Exception.Response -and $_.Exception.Response.StatusCode.value__ -eq 401) {
      Write-Host "Porta $port : bridge do desktop (autenticado)."
    } else {
      Write-Host "Porta $port : sem resposta."
    }
  }
}

if ($stillLegacy) {
  Write-Warning 'O bridge legado ainda está ativo. Reinicie o computador e rode este script de novo.'
  exit 1
}

Write-Host ''
Write-Host 'Bridge legado removido. Reinicie o SuperMarket Desktop (bandeja do'
Write-Host 'sistema > Reiniciar Local Bridge) para ele retomar a porta 8847 e'
Write-Host 'recarregue a tela. Depois, reinicie o computador uma vez para provar'
Write-Host 'que o legado não volta e o desktop sobe sozinho.'
