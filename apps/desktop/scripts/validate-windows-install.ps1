[CmdletBinding()]
param(
  [string]$InstallerPath,
  [string]$InstallDir = (Join-Path $env:LOCALAPPDATA 'Programs\SuperMarket-Validation'),
  [string]$ExpectedInstallerSha256,
  [switch]$SkipInstall
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) {
  throw 'Este roteiro só pode ser executado no Windows.'
}

$applicationPath = Join-Path $InstallDir 'SuperMarket.exe'
$appDataRoot = Join-Path $env:TEMP 'Zenira-Windows-Validation'
$isolatedRoaming = Join-Path $appDataRoot 'Roaming'
$isolatedLocal = Join-Path $appDataRoot 'Local'

if (Get-Process -Name 'SuperMarket' -ErrorAction SilentlyContinue) {
  throw 'Feche o SuperMarket antes de iniciar ou repetir a validação.'
}

if ($SkipInstall) {
  if (-not (Test-Path -LiteralPath $applicationPath -PathType Leaf)) {
    throw "Aplicativo não encontrado em '$applicationPath'. Execute primeiro sem -SkipInstall."
  }
  $installerHash = $null
  $installerSizeBytes = $null
  $installerSignatureStatus = 'not_checked'
} else {
  if (-not $InstallerPath) {
    $distDirectory = Join-Path $PSScriptRoot '..\dist'
    $desktopRoot = Split-Path -Parent $PSScriptRoot
    $desktopPackage = Get-Content -LiteralPath (Join-Path $desktopRoot 'package.json') -Raw |
      ConvertFrom-Json
    $currentInstaller = Join-Path $distDirectory "SuperMarket-$($desktopPackage.version)-Setup.exe"
    if (-not (Test-Path -LiteralPath $currentInstaller -PathType Leaf)) {
      throw "Instalador da versão $($desktopPackage.version) não encontrado em '$distDirectory'. Execute npm run desktop:build ou informe -InstallerPath."
    }
    $InstallerPath = $currentInstaller
  }

  if (-not (Test-Path -LiteralPath $InstallerPath -PathType Leaf)) {
    throw "Instalador não encontrado: '$InstallerPath'."
  }
  if (Test-Path -LiteralPath $InstallDir) {
    throw "O diretório de teste já existe. Use -SkipInstall ou escolha um -InstallDir vazio."
  }

  $installerHash = (Get-FileHash -LiteralPath $InstallerPath -Algorithm SHA256).Hash.ToLowerInvariant()
  $installerSizeBytes = (Get-Item -LiteralPath $InstallerPath).Length
  $installerSignatureStatus = (Get-AuthenticodeSignature -FilePath $InstallerPath).Status.ToString()
  $expectedHash = $ExpectedInstallerSha256
  if (-not $expectedHash) {
    $checksumPath = "$InstallerPath.sha256"
    if (-not (Test-Path -LiteralPath $checksumPath -PathType Leaf)) {
      throw "Checksum esperado ausente. Gere '$checksumPath' no build ou informe -ExpectedInstallerSha256 com o digest publicado."
    }
    $checksumContents = (Get-Content -LiteralPath $checksumPath -Raw).Trim()
    $expectedHash = ($checksumContents -split '\s+')[0]
  }
  if ($expectedHash -notmatch '^[A-Fa-f0-9]{64}$') {
    throw 'O SHA-256 esperado deve conter exatamente 64 caracteres hexadecimais.'
  }
  if ($installerHash -ne $expectedHash.ToLowerInvariant()) {
    throw "SHA-256 inesperado. Esperado '$expectedHash'; encontrado '$installerHash'."
  }
  $installArgument = '/D="' + $InstallDir + '"'
  $installerProcess = Start-Process -FilePath $InstallerPath `
    -ArgumentList @('/S', $installArgument) -Wait -PassThru
  if ($installerProcess.ExitCode -ne 0) {
    throw "O instalador encerrou com código $($installerProcess.ExitCode)."
  }
  if (-not (Test-Path -LiteralPath $applicationPath -PathType Leaf)) {
    throw "Instalação terminou, mas '$applicationPath' não foi criado."
  }
}

New-Item -ItemType Directory -Force -Path $isolatedRoaming, $isolatedLocal | Out-Null
$originalAppData = $env:APPDATA
$originalLocalAppData = $env:LOCALAPPDATA
try {
  $env:APPDATA = $isolatedRoaming
  $env:LOCALAPPDATA = $isolatedLocal
  $applicationProcess = Start-Process -FilePath $applicationPath -PassThru
} finally {
  $env:APPDATA = $originalAppData
  $env:LOCALAPPDATA = $originalLocalAppData
}

$health = $null
$lastHealthError = 'Sem resposta nas portas 8847, 8848 e 8849.'
for ($attempt = 0; $attempt -lt 30 -and -not $health; $attempt++) {
  foreach ($port in @(8847, 8848, 8849)) {
    try {
      $candidate = Invoke-RestMethod -Uri "http://127.0.0.1:$port/health" -TimeoutSec 2
      if ($candidate.status -eq 'online' -and $candidate.bridge -eq 'supermarket-desktop') {
        $health = $candidate
        break
      }
    } catch {
      $lastHealthError = $_.Exception.Message
    }
  }
  if (-not $health) Start-Sleep -Seconds 2
}

if (-not $health) {
  throw "O aplicativo iniciou, mas o Local Bridge não respondeu. Último erro: $lastHealthError"
}
if ($health.productionEnabled -ne $false -or $health.environment -ne 'homologacao') {
  throw 'Estado fiscal inesperado: produção deve permanecer bloqueada e o ambiente deve ser homologação.'
}

function Read-ManualCheck([string]$Prompt) {
  $answer = (Read-Host "$Prompt [s/n/nv]").Trim().ToLowerInvariant()
  switch ($answer) {
    's' { return 'confirmed_by_operator' }
    'n' { return 'failed_by_operator' }
    default { return 'not_verified' }
  }
}

Write-Host "Instalação verificada. Versão: $($health.version); bridge: online na porta $($health.port)."
Write-Host 'Não transmita NF-e durante este roteiro. Ele não executa emissão nem altera dados fiscais.'
Write-Host "Para reabrir com os mesmos dados isolados, feche o app e rode novamente com -SkipInstall -InstallDir `"$InstallDir`"."
Write-Host 'Entre no sistema e, se possível, abra Diagnóstico > Executar verificações antes de responder.'

$manualChecks = [ordered]@{
  loginAndReadOnlyData = Read-ManualCheck 'Login concluído e dados existentes carregados sem criar ou editar registros?'
  pdvReadOnlyFlow = Read-ManualCheck 'PDV abriu; produtos, estoque e totais foram conferidos sem finalizar venda?'
  certificateLocalValidation = Read-ManualCheck 'A1 validado localmente; sem copiar arquivo ou senha para o relatório?'
  sefazHomologationStatus = Read-ManualCheck 'O botão de status em homologação recebeu resposta SEFAZ (sem transmitir NF-e)?'
  thermalPrinter = Read-ManualCheck 'A impressão de teste funcionou na impressora Windows?'
}

Write-Host 'Feche o SuperMarket pelo menu da bandeja > Sair para validar a persistência após reinicialização.'
$null = Read-Host 'Depois que o aplicativo fechar completamente, pressione Enter para reabri-lo'
$applicationProcess.Refresh()
for ($attempt = 0; $attempt -lt 30 -and -not $applicationProcess.HasExited; $attempt++) {
  Start-Sleep -Seconds 2
  $applicationProcess.Refresh()
}
if (-not $applicationProcess.HasExited) {
  throw 'O aplicativo não foi fechado normalmente. Nenhum processo foi encerrado à força e o relatório final não foi criado.'
}

$originalAppData = $env:APPDATA
$originalLocalAppData = $env:LOCALAPPDATA
try {
  $env:APPDATA = $isolatedRoaming
  $env:LOCALAPPDATA = $isolatedLocal
  $applicationProcess = Start-Process -FilePath $applicationPath -PassThru
} finally {
  $env:APPDATA = $originalAppData
  $env:LOCALAPPDATA = $originalLocalAppData
}

$restartedHealth = $null
for ($attempt = 0; $attempt -lt 30 -and -not $restartedHealth; $attempt++) {
  foreach ($port in @(8847, 8848, 8849)) {
    try {
      $candidate = Invoke-RestMethod -Uri "http://127.0.0.1:$port/health" -TimeoutSec 2
      if ($candidate.status -eq 'online' -and $candidate.bridge -eq 'supermarket-desktop') {
        $restartedHealth = $candidate
        break
      }
    } catch { }
  }
  if (-not $restartedHealth) Start-Sleep -Seconds 2
}
if (-not $restartedHealth) {
  throw 'O aplicativo não voltou a responder após reinicialização. Nenhum relatório final foi criado.'
}

$certificateConfiguredAfterRestart = $false
$certificateValidAfterRestart = $false
$certificatePersistenceError = $null
try {
  $certificateStatus = Invoke-RestMethod `
    -Uri "http://127.0.0.1:$($restartedHealth.port)/fiscal/nfe/certificate/status" `
    -TimeoutSec 10
  $certificateConfiguredAfterRestart = [bool]$certificateStatus.configured
  if ($certificateConfiguredAfterRestart -and $certificateStatus.certificate) {
    $certificateValidAfterRestart = [bool]$certificateStatus.certificate.valid
  }
} catch {
  $certificatePersistenceError = 'Não foi possível consultar o estado local do A1 após reiniciar.'
}
$manualChecks['existingDataPersistedAfterRestart'] = Read-ManualCheck 'Após reabrir, os mesmos dados existentes foram carregados novamente sem criar ou editar registros?'
$manualChecks['certificatePersistedAfterRestart'] = Read-ManualCheck 'Após reabrir, a tela fiscal ainda mostra o A1 configurado e válido?'
$manualChecks['guidedDiagnosticCenter'] = Read-ManualCheck 'Após reiniciar, abriu Diagnóstico e executou as verificações?'

$diagnosticResponse = $null
try {
  $diagnosticResponse = Invoke-RestMethod `
    -Uri "http://127.0.0.1:$($restartedHealth.port)/diagnostics/run" `
    -Method Post `
    -ContentType 'application/json' `
    -Body '{}' `
    -TimeoutSec 120
} catch {
  throw "O diagnóstico automático do Desktop falhou. Nenhum relatório de sucesso foi criado. Erro: $($_.Exception.Message)"
}
if (-not $diagnosticResponse.success -or -not $diagnosticResponse.report) {
  throw 'O diagnóstico automático do Desktop não retornou um relatório válido.'
}

$printerCount = 0
$thermalPrinterDetected = $false
$printerDetectionError = $null
try {
  $printerResponse = Invoke-RestMethod -Uri "http://127.0.0.1:$($restartedHealth.port)/printers" -TimeoutSec 10
  $printers = @($printerResponse.printers)
  $printerCount = $printers.Count
  $thermalPrinterDetected = [bool]($printers | Where-Object {
    "$($_.name) $($_.driver)" -match 'epson|tm-|t20|t88|tmt|receipt'
  } | Select-Object -First 1)
} catch {
  $printerDetectionError = 'Consulta de impressoras falhou.'
}

$latestCentralDiagnostic = $null
$centralHistoryError = $null
try {
  $historyResponse = Invoke-RestMethod -Uri "http://127.0.0.1:$($restartedHealth.port)/diagnostics/history" -TimeoutSec 10
  $latestCentralDiagnostic = @($historyResponse.reports |
    Where-Object { $_.checks.id -contains 'supabase_session' } |
    Sort-Object completedAt -Descending |
    Select-Object -First 1)[0]
} catch {
  $centralHistoryError = 'Histórico da central não pôde ser lido.'
}

try {
  $finalHealth = Invoke-RestMethod -Uri "http://127.0.0.1:$($restartedHealth.port)/health" -TimeoutSec 2
} catch {
  throw "Não foi possível reler o estado final do Local Bridge: $($_.Exception.Message)"
}
if ($finalHealth.status -ne 'online' -or $finalHealth.bridge -ne 'supermarket-desktop' -or $finalHealth.productionEnabled -ne $false -or $finalHealth.environment -ne 'homologacao') {
  throw 'O estado final do aplicativo/bridge é inesperado; não foi gerado relatório de sucesso.'
}

$report = [ordered]@{
  timestampUtc = [DateTime]::UtcNow.ToString('o')
  installerSha256 = $installerHash
  installerSizeBytes = $installerSizeBytes
  installerSignatureStatus = $installerSignatureStatus
  installDirectoryName = Split-Path -Path $InstallDir -Leaf
  applicationVersion = $finalHealth.version
  windowsVersion = [Environment]::OSVersion.Version.ToString()
  is64BitWindows = [Environment]::Is64BitOperatingSystem
  bridgeStatus = $finalHealth.status
  bridgePort = $finalHealth.port
  fiscalEnvironment = $finalHealth.environment
  productionEnabled = $finalHealth.productionEnabled
  automaticDesktopChecks = $diagnosticResponse.report.checks
  latestAuthenticatedCentralReport = $latestCentralDiagnostic
  certificatePersistence = [ordered]@{
    configuredAfterRestart = $certificateConfiguredAfterRestart
    validAfterRestart = $certificateValidAfterRestart
    error = $certificatePersistenceError
  }
  printerDetection = [ordered]@{
    count = $printerCount
    thermalModelOrDriverDetected = $thermalPrinterDetected
    error = $printerDetectionError
  }
  centralHistoryError = $centralHistoryError
  manualChecks = $manualChecks
  emissionAttempted = $false
}

$reportPath = Join-Path $appDataRoot "validation-report-$([DateTime]::UtcNow.ToString('yyyyMMdd-HHmmss')).json"
$reportJson = $report | ConvertTo-Json -Depth 8
Set-Content -LiteralPath $reportPath -Value $reportJson -Encoding UTF8
Write-Host "Relatório sanitizado salvo em: $reportPath"
$reportJson
