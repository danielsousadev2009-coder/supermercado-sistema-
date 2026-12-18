$startupFolder = [Environment]::GetFolderPath("Startup")
$shortcutPath = Join-Path $startupFolder "SuperMarket-Local-Bridge.lnk"

if (Test-Path $shortcutPath) {
  Remove-Item $shortcutPath -Force
  Write-Host "Local Bridge removido da inicializacao."
} else {
  Write-Host "Nenhum atalho de inicializacao encontrado."
}
