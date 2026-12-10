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
    [string]$Code = "$env:LOCALAPPDATA\Programs\Microsoft VS Code\bin\code.cmd",
    # f1 a f6 ou várias separadas por vírgula (padrão: f1 a f4). A f5 roda uma síntese real; a f6 roda
    # implementações da GUI em lote e pela ponte, numa GUI do Vivado que ela abre e fecha (~20 min).
    [string]$Etapas = ''
)
$ErrorActionPreference = 'Stop'
$Raiz = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$Tmp  = Join-Path $env:TEMP 'riscv-vscode-integracao'
New-Item -ItemType Directory -Force $Tmp | Out-Null
$env:RISCV_RELATORIO = Join-Path $Tmp 'relatorio.txt'
$env:RISCV_ETAPAS = $Etapas
Remove-Item $env:RISCV_RELATORIO -ErrorAction SilentlyContinue

# Projeto e pasta dos programas como configuração do usuário do perfil temporário (caminhos absolutos),
# para não criar o .vscode/settings.json no repositório do processador.
$User = Join-Path $Tmp 'dados\User'
New-Item -ItemType Directory -Force $User | Out-Null
@{
    'riscv.projetoVivado' = Join-Path $Processador 'vivado\processador_riscV.xpr'
    'riscv.pastaApps'     = Join-Path $Processador 'software\apps'
} | ConvertTo-Json | Set-Content -Encoding UTF8 (Join-Path $User 'settings.json')

Push-Location $Raiz
try { npm run compile } finally { Pop-Location }

& $Code --user-data-dir (Join-Path $Tmp 'dados') --extensions-dir (Join-Path $Tmp 'extensoes') `
    --disable-workspace-trust --skip-welcome --skip-release-notes --wait `
    "--extensionDevelopmentPath=$Raiz" "--extensionTestsPath=$(Join-Path $Raiz 'out\test\integracao\roteiro.js')" `
    $Processador
$codigo = $LASTEXITCODE
Get-Content -Encoding UTF8 $env:RISCV_RELATORIO -ErrorAction SilentlyContinue
exit $codigo
