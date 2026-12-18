$ErrorActionPreference = "Stop"

$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..\..")).Path
$startupFolder = [Environment]::GetFolderPath("Startup")
$shortcutPath = Join-Path $startupFolder "SuperMarket-Local-Bridge.lnk"
$scriptPath = Join-Path $PSScriptRoot "start-hidden.cmd"

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
  $winget = Get-Command winget -ErrorAction SilentlyContinue
  if ($winget) {
    Write-Host "Node.js nao encontrado. Instalando Node.js LTS..."
    winget install OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements --silent
  }
  $node = Get-Command node -ErrorAction SilentlyContinue
  if (-not $node) {
    throw "Node.js nao foi encontrado. Reinicie o computador e execute o instalador novamente."
  }
}

Set-Location $projectRoot
npm install --ignore-scripts

$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($shortcutPath)
$shortcut.TargetPath = $scriptPath
$shortcut.Arguments = ""
$shortcut.WorkingDirectory = $projectRoot
$shortcut.WindowStyle = 7
$shortcut.Description = "SuperMarket Local Bridge"
$shortcut.Save()

Write-Host "Local Bridge instalado na inicializacao do Windows."
Write-Host "Atalho criado em: $shortcutPath"
Start-Process -FilePath $scriptPath -WorkingDirectory $projectRoot
