<#
.SYNOPSIS
    Casos extremos da extensão (opt-in; sínteses reais, ~20 min): no meio de uma Nova base, mata só o
    Vivado, fecha a janela do VS Code, mata o VS Code (o job fica órfão) ou mata tudo de uma vez (como
    numa falta de energia), e abre outro VS Code para ver o que ele encontra (test/integracao/caos.ts).
    Usa um VS Code de teste com perfil temporário (não mexe no do dia a dia) e só mata processos dele.
    Relatório em %TEMP%\riscv-vscode-caos\relatorio.txt.

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\test\integracao\caos.ps1 -Cenarios fechar,energia
#>
param(
    [string]$Processador = 'D:\valuc\tcc\processador_riscV',
    [string]$Code = "$env:LOCALAPPDATA\Programs\Microsoft VS Code\bin\code.cmd",
    # matar_vivado, fechar, travar (VS Code morto, job vivo), energia (tudo morto de uma vez)
    [string[]]$Cenarios = @('matar_vivado', 'fechar', 'travar', 'energia'),
    [int]$Atraso = 60   # segundos de Vivado rodando antes do golpe
)
$ErrorActionPreference = 'Stop'
$Raiz = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$Tmp  = Join-Path $env:TEMP 'riscv-vscode-caos'
$User = Join-Path $Tmp 'dados\User'
New-Item -ItemType Directory -Force $User | Out-Null
@{
    'riscv.projetoVivado' = Join-Path $Processador 'vivado\processador_riscV.xpr'
    'riscv.pastaApps'     = Join-Path $Processador 'software\apps'
} | ConvertTo-Json | Set-Content -Encoding UTF8 (Join-Path $User 'settings.json')
$env:RISCV_RELATORIO = Join-Path $Tmp 'relatorio.txt'
$env:RISCV_MARCA     = Join-Path $Tmp 'marca.txt'
$env:RISCV_ATRASO    = $Atraso
Set-Content -Encoding UTF8 $env:RISCV_RELATORIO "Casos extremos da extensão, $(Get-Date -Format 'yyyy-MM-dd HH:mm')"
function Anotar([string]$s) { Add-Content -Encoding UTF8 $env:RISCV_RELATORIO $s; Write-Host $s }

Push-Location $Raiz
try { npm run compile } finally { Pop-Location }

# Processos abaixo de $Pai (uma consulta só ao Windows).
function Get-Arvore([int]$Pai) {
    $todos = @(Get-CimInstance Win32_Process)
    $r = @(); $pilha = [System.Collections.Generic.Stack[int]]::new(); $pilha.Push($Pai)
    while ($pilha.Count) {
        $p = $pilha.Pop()
        foreach ($f in $todos | Where-Object { $_.ParentProcessId -eq $p }) { $r += $f; $pilha.Push([int]$f.ProcessId) }
    }
    $r
}
function Get-Vivos($procs) { @($procs | Where-Object { Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue }) }
function Format-Procs($procs) { if ($procs) { ($procs | ForEach-Object { "$($_.Name)/$($_.ProcessId)" }) -join ', ' } else { 'nenhum' } }

# Abre o VS Code de teste com o papel do caos.ts; devolve o cmd.exe do code.cmd (raiz da árvore).
function Open-Code([string]$Papel, [string]$Tag) {
    $env:RISCV_CAOS = $Papel; $env:RISCV_TAG = $Tag
    Remove-Item $env:RISCV_MARCA -ErrorAction SilentlyContinue
    Start-Process -FilePath $Code -PassThru -WindowStyle Hidden -ArgumentList @(
        '--user-data-dir', (Join-Path $Tmp 'dados'), '--extensions-dir', (Join-Path $Tmp 'extensoes'),
        '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes', '--wait',
        "--extensionDevelopmentPath=$Raiz", "--extensionTestsPath=$(Join-Path $Raiz 'out\test\integracao\caos.js')", $Processador)
}
function Wait-Code($p, [int]$Minutos, [string]$Papel) {
    if (-not $p.WaitForExit($Minutos * 60 * 1000)) {
        Anotar "[orquestrador] FALHA: a instância '$Papel' não terminou em $Minutos min; morta"
        taskkill /PID $p.Id /T /F | Out-Null
    }
}

foreach ($c in $Cenarios) {
    $tag = "caos_$c"
    Anotar ''
    Anotar "== $c =="
    if ($c -eq 'matar_vivado') { Wait-Code (Open-Code 'matar_vivado' $tag) 15 'matar_vivado'; continue }

    $p = Open-Code 'iniciar' $tag
    $t0 = Get-Date
    while (-not (Test-Path $env:RISCV_MARCA) -and ((Get-Date) - $t0).TotalMinutes -lt 5 -and -not $p.HasExited) { Start-Sleep 1 }
    if (-not (Test-Path $env:RISCV_MARCA)) { Anotar '[orquestrador] FALHA: o synth não começou'; taskkill /PID $p.Id /T /F | Out-Null; continue }
    $job = [int](Get-Content $env:RISCV_MARCA)
    Start-Sleep $Atraso
    $doJob = @(Get-CimInstance Win32_Process -Filter "ProcessId=$job") + @(Get-Arvore $job)
    $codes = @(Get-Arvore $p.Id | Where-Object { $_.Name -eq 'Code.exe' })
    switch ($c) {
        'fechar' {
            $janela = Get-Process -Id ($codes.ProcessId) -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
            $ok = $janela -and $janela.CloseMainWindow()
            Anotar "[orquestrador] fecha a janela do VS Code (como no X): $(if ($ok) { 'ok' } else { 'FALHOU' })"
        }
        'travar' {
            # Morto o processo principal, os outros Code.exe saem sozinhos: Stop-Process sem erro para os que já foram.
            foreach ($x in $codes) { Stop-Process -Id $x.ProcessId -Force -ErrorAction SilentlyContinue }
            Anotar "[orquestrador] mata o VS Code ($($codes.Count) processos Code.exe), sem tocar no job"
        }
        'energia' {
            $tudo = @(Get-Arvore $p.Id)
            $t = Get-Date
            taskkill /PID $p.Id /T /F | Out-Null
            Anotar "[orquestrador] mata tudo de uma vez ($($tudo.Count) processos) em $([int]((Get-Date) - $t).TotalMilliseconds) ms"
        }
    }
    Wait-Code $p 2 $c
    Start-Sleep 10
    Anotar "[orquestrador] 10 s depois, processos do job vivos: $(Format-Procs (Get-Vivos $doJob))"
    Wait-Code (Open-Code 'depois' $tag) 25 'depois'
}
# As linhas que o "Refazer o resumo" (-ParseOnly) acrescentou ao histórico não são do usuário.
$hist = Join-Path $Processador 'build\synth\historico.csv'
if (Test-Path $hist) {
    $linhas = [IO.File]::ReadAllLines($hist)
    $limpas = @($linhas | Where-Object { $_ -notmatch '^"[^"]*","caos_' })
    if ($limpas.Count -ne $linhas.Count) { [IO.File]::WriteAllLines($hist, $limpas, [Text.UTF8Encoding]::new($true)) }
}
Get-ChildItem (Join-Path $Processador 'build\synth') -Directory -Filter 'caos_*' | Remove-Item -Recurse -Force
Anotar ''
Anotar "Fim: $(Get-Date -Format 'HH:mm')"
