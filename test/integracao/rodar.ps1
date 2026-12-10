<#
.SYNOPSIS
    Roda o roteiro de integração (test/integracao/roteiro.ts) num VS Code separado, com a extensão em
    desenvolvimento e a pasta do processador aberta. Usa perfil e extensões temporários (não mexe no
    VS Code do dia a dia). Roda scripts de verdade: ~2 min, sem síntese.

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\test\integracao\rodar.ps1
#>
param(
    [string]$Processador = 'D:\valuc\tcc\processador_riscV',
    [string]$Code = "$env:LOCALAPPDATA\Programs\Microsoft VS Code\bin\code.cmd"
)
$ErrorActionPreference = 'Stop'
$Raiz = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$Tmp  = Join-Path $env:TEMP 'riscv-vscode-integracao'
New-Item -ItemType Directory -Force $Tmp | Out-Null
$env:RISCV_RELATORIO = Join-Path $Tmp 'relatorio.txt'
Remove-Item $env:RISCV_RELATORIO -ErrorAction SilentlyContinue

Push-Location $Raiz
try { npm run compile } finally { Pop-Location }

& $Code --user-data-dir (Join-Path $Tmp 'dados') --extensions-dir (Join-Path $Tmp 'extensoes') `
    --disable-workspace-trust --skip-welcome --skip-release-notes --wait `
    "--extensionDevelopmentPath=$Raiz" "--extensionTestsPath=$(Join-Path $Raiz 'out\test\integracao\roteiro.js')" `
    $Processador
$codigo = $LASTEXITCODE
Get-Content $env:RISCV_RELATORIO -ErrorAction SilentlyContinue
exit $codigo
