param([int]$Port = 4318, [switch]$NoBrowser)
$ErrorActionPreference = 'Stop'
$nodeCommand = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCommand) { throw '未找到 Node.js。请安装 Node.js 22 或更新版本，再运行本脚本。' }
$env:PORT = [string]$Port
Set-Location -LiteralPath $PSScriptRoot
if (-not $NoBrowser) { Start-Process "http://127.0.0.1:$Port" }
& $nodeCommand.Source (Join-Path $PSScriptRoot 'server.mjs')
exit $LASTEXITCODE
