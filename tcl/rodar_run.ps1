<#
.SYNOPSIS
    Roda uma implementação da GUI num Vivado em lote (tcl/rodar_run.tcl), só com a GUI fechada.
.DESCRIPTION
    Chamado pela extensão (FLUXO §7.1), com o cwd na raiz do processador e o VIVADO_BIN no ambiente.
    O Vivado trabalha em build/ponte_vivado/lote para não deixar .Xil e logs na raiz.
#>
param(
    [Parameter(Mandatory = $true)][string]$Projeto,
    [Parameter(Mandatory = $true)][string]$Run,
    [switch]$Forcar
)
$ErrorActionPreference = 'Stop'
$vivado = Join-Path $env:VIVADO_BIN 'vivado.bat'
$pasta = Join-Path (Split-Path (Split-Path $Projeto)) 'build\ponte_vivado\lote'
New-Item -ItemType Directory -Force $pasta | Out-Null
$argumentos = @('-mode', 'batch', '-nojournal', '-nolog', '-notrace', '-source', (Join-Path $PSScriptRoot 'rodar_run.tcl'), '-tclargs', $Projeto, $Run)
if ($Forcar) { $argumentos += 'forcar' }
Push-Location $pasta
try {
    & $vivado @argumentos
    $codigo = $LASTEXITCODE
} finally {
    Pop-Location
}
exit $codigo
