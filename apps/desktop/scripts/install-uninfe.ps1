[CmdletBinding()]
param(
  [string]$InstallerPath,
  [switch]$SkipInstall,
  [switch]$Silent,
  [switch]$InstallService
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) {
  throw 'O UniNFe pode ser instalado somente no Windows.'
}

$release = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\NET Framework Setup\NDP\v4\Full' -ErrorAction SilentlyContinue
$releaseVersion = if ($release) { [int]$release.Release } else { 0 }
if ($releaseVersion -lt 528040) {
  throw '.NET Framework 4.8 ou superior é necessário. Instale a versão compatível antes do UniNFe.'
}

$processes = Get-Process -Name 'UniNFe','UniNFeServico' -ErrorAction SilentlyContinue
if ($processes) {
  throw 'Feche a interface UniNFe e pare o serviço UniNFeServico antes da instalação ou atualização.'
}

if (-not $SkipInstall) {
  if (-not $InstallerPath) {
    throw 'Informe -InstallerPath com o instalador oficial baixado de uma fonte confiável da Unimake.'
  }
  if (-not (Test-Path -LiteralPath $InstallerPath -PathType Leaf)) {
    throw "Instalador UniNFe não encontrado: $InstallerPath"
  }
  $signature = Get-AuthenticodeSignature -FilePath $InstallerPath
  if ($signature.Status -ne 'Valid') {
    throw "O instalador UniNFe não possui assinatura Authenticode válida nesta máquina: $($signature.Status)"
  }
  $arguments = if ($Silent) { @('/S') } else { @() }
  $process = Start-Process -FilePath $InstallerPath -ArgumentList $arguments -Wait -PassThru
  if ($process.ExitCode -ne 0) {
    throw "O instalador UniNFe terminou com código $($process.ExitCode)."
  }
}

$candidate = @(
  "${env:ProgramFiles}\Unimake\UniNFe\UniNFe.exe",
  "${env:ProgramFiles(x86)}\Unimake\UniNFe\UniNFe.exe"
) | Where-Object { $_ -and (Test-Path -LiteralPath $_ -PathType Leaf) } | Select-Object -First 1

if (-not $candidate) {
  throw 'UniNFe não foi localizado após a instalação. Configure o caminho manualmente e repita o diagnóstico.'
}

$serviceInstalled = $false
$serviceAccountConfigured = $false
if ($InstallService) {
  $serviceProcesses = Get-Process -Name 'UniNFe','UniNFeServico' -ErrorAction SilentlyContinue
  if ($serviceProcesses) {
    throw 'Feche a interface UniNFe e pare o serviço antes de registrar UniNFeServico.'
  }
  $installDirectory = Split-Path -Parent $candidate
  $serviceExecutable = Join-Path $installDirectory 'UniNFe.Service.exe'
  if (-not (Test-Path -LiteralPath $serviceExecutable -PathType Leaf)) {
    throw "UniNFe.Service.exe não foi encontrado em '$installDirectory'."
  }
  $serviceInstall = Start-Process -FilePath $serviceExecutable -ArgumentList 'install' -Wait -PassThru
  if ($serviceInstall.ExitCode -ne 0) {
    throw "Falha ao registrar UniNFeServico (código $($serviceInstall.ExitCode))."
  }
  $serviceInstalled = $true
}

$result = [ordered]@{
  installed = $true
  executable = $candidate
  dotNetRelease = $releaseVersion
  processRunning = [bool](Get-Process -Name 'UniNFe','UniNFeServico' -ErrorAction SilentlyContinue)
  serviceInstalled = $serviceInstalled
  serviceAccountConfigured = $serviceAccountConfigured
  nextStep = 'Configure o A1, CSC, pastas e conta do serviço pela interface ou pela preparação automática do Zenira.'
}
$result | ConvertTo-Json -Compress
