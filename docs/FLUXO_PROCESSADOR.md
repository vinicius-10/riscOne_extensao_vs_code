# Fluxo do processador RISC-V: contrato entre scripts, terminal, Claude e extensão

Data: 2026-12-09. Repositório do processador: `D:\valuc\tcc\processador_riscV` (chamado de **raiz** abaixo).

Este documento descreve **todo o fluxo atual** de compilar, simular, sintetizar, gerar bitstream e gravar
a placa. Ele é o contrato entre três formas de rodar a mesma coisa:

| Quem roda | Como |
| :-- | :-- |
| Usuário no terminal | `powershell -ExecutionPolicy Bypass -File .\scripts\<script>.ps1 ...` na raiz |
| Claude (Claude Code) | Os mesmos comandos, pela ferramenta PowerShell (nunca Git Bash para o xsim: `xsim -R` trava) |
| Extensão do VS Code | Os mesmos comandos, como processo filho, lendo a saída e os arquivos descritos aqui |

**Regra principal:** toda a lógica fica nos scripts do repositório do processador. A extensão só
descobre o que existe (apps, testbenches, bases, implementações), monta a linha de comando, mostra a
saída e lê os arquivos de resultado. Se a extensão precisar de algo que os scripts não fazem, o
script ganha a opção (no repositório do processador) e este documento é atualizado. Nada de
reimplementar em TypeScript o que um `.ps1` já faz.

Se o formato de saída de um script mudar (linhas, arquivos, códigos de saída), atualizar este
documento **e** o parser da extensão no mesmo passo.

**Versão do contrato:** campo `contrato` do `processador.json`, na raiz do processador (§12). Hoje
**1.8.0**. Onde o comportamento mudou de uma versão para outra, a seção diz "até 1.0.0" / "desde
1.1.0" etc.; a extensão continua aceitando os scripts antigos (sem descritor = 1.0.0).

---

## 1. Ambiente

| Item | Valor padrão | Como trocar |
| :-- | :-- | :-- |
| Vivado 2025.2 (`vivado.bat`, `xvlog.bat`, `xelab.bat`, `xsim.bat`) | `D:\ProgramFiles\AMDVitis\2025.2\Vivado\bin` (fora do PATH) | `-VivadoBin` ou `$env:VIVADO_BIN` |
| riscv-gcc (xPack 15.2.0) | `D:\ProgramFiles\xpack-riscv-none-elf-gcc-15.2.0-1\bin` | `-GccBin` ou `$env:RISCV_GCC_BIN` |
| pdfLaTeX (TeX Live 2021) | `D:\ProgramFiles\texlive\2021\bin\win32` | `-TexBin` ou `$env:TEXLIVE_BIN` |
| Projeto do Vivado (desde 1.2.0) | `vivado/processador_riscV.xpr`; dele saem `<nome>.srcs` (RTL, sim, XDC, `.mem` instalados) e `<nome>.runs` (`-Run`) | `$env:RISCV_PROJETO_VIVADO`, senão `pastas.projetoVivado` do `processador.json` |
| Pasta dos programas (desde 1.2.0) | `software/apps` | `$env:RISCV_PASTA_APPS`, senão `pastas.apps` do `processador.json` |
| Shell | Windows PowerShell 5.1 (`powershell.exe`) | — |
| Placa | Digilent Nexys A7-100T (`xc7a100tcsg324-1`), JTAG pelo USB | — |

- Sempre rodar com `powershell -NoProfile -ExecutionPolicy Bypass -File <script> <args>` e
  **diretório de trabalho = raiz**. A extensão deve passar os caminhos de ferramenta como variáveis de
  ambiente (`VIVADO_BIN`, `RISCV_GCC_BIN`) a partir das configurações dela, e não como
  argumentos, porque nem todo script aceita todos os `-*Bin`. O TeX Live (`TEXLIVE_BIN`) só serve ao
  `build_tcc.ps1` (§9), que a extensão não chama: ela não tem configuração para ele.
- **Caminhos configuráveis (desde 1.2.0, `scripts/comum.ps1`):** prioridade variável de ambiente >
  `pastas` do descritor > caminho de sempre; absolutos ou relativos à raiz. A extensão passa
  `RISCV_PROJETO_VIVADO` e `RISCV_PASTA_APPS` (absolutos) a partir das configurações `riscv.projetoVivado`
  e `riscv.pastaApps`; o `build_sw` chamado por outro script herda as variáveis. As saídas não mudam de
  lugar (`build/...`, `software/build/<app>/`). Quem resolve o quê: `build_sw` a pasta de apps (e o
  projeto só no `-Install`); `run_tb`, `synth` e `trocar_programa` o projeto, logo no começo (antes do
  `-List`/`-Compare` também); `programar_placa` o projeto só no `-Run`. Caminho que não existe =
  `Write-Error` com a origem, código 1 (fixtures em `test/fixtures/caminhos/`):

  ```text
  Get-Caminho : Projeto do Vivado nao encontrado: D:\...\vivado\nao_existe.xpr (de variavel
  RISCV_PROJETO_VIVADO)
  ```

  Origens: `variavel <NOME>`, `processador.json, pastas.<campo>`, `caminho padrao`. JSON quebrado:
  `Get-Descritor : processador.json nao e um JSON valido: <caminho>`. O `erroPowerShell` tira o
  `Get-Caminho : ` e junta a quebra de 120 colunas.
- **Como reconhecer o workspace do processador:** existem `scripts/run_tb.ps1`,
  `software/build_sw.ps1` e `vivado/processador_riscV.xpr` na pasta aberta; desde o contrato 1.0.0 há
  também o `processador.json` na raiz (§12).
- **Números com vírgula decimal:** o Windows está em pt-BR, então o PowerShell escreve `-5,409` em
  `resumo.txt` e em `historico.csv`. O parser tem que aceitar vírgula **e** ponto.
- **Saída dos scripts:** texto sem acentos (ASCII) no console. `resumo.txt` é UTF-8 sem BOM;
  `historico.csv` é UTF-8 **com** BOM (`Export-Csv` do PowerShell 5.1).
- Cores no console (`Write-Host -ForegroundColor`) não viram códigos ANSI quando a saída é
  redirecionada: o processo filho entrega texto puro. A extensão decide o status pelo **código de
  saída** e pelas linhas marcadas, nunca pela cor.

### Saída redirecionada na prática (conferido em 09/12/2026, fixtures em `test/fixtures/`)

- **Codificação:** com a saída redirecionada, o PowerShell 5.1 escreve na página de código OEM do
  Windows (**CP850** em pt-BR), não em UTF-8: `ç` chega como o byte `0x87`. Os scripts imprimem ASCII,
  mas caminhos e nomes de run podem ter acento (existe um run `maior_esforço`). A extensão decodifica
  CP850.
- **Fim de linha misturado:** `Write-Host` termina com LF; os blocos de erro do PowerShell e algumas
  ferramentas nativas (ld) com CRLF. Separar por `\r?\n`.
- **Mensagens de erro do PowerShell** (`Write-Error` e `NativeCommandError`) saem no formato abaixo,
  em português, com a mensagem **quebrada em até 120 colunas** (num espaço, num hífen ou no meio da
  palavra, sem acrescentar caracteres): juntar as linhas sem separador devolve o texto original.

  ```text
  D:\...\build_sw.ps1 : dados+bss ate 0x320
  deixam menos de 256 B para a pilha (DMEM = 1024 B)
  No D:\...\build_sw.ps1:113 caractere:36
  + ...
      + CategoryInfo          : NotSpecified: (:) [Write-Error], WriteErrorException
      + FullyQualifiedErrorId : Microsoft.PowerShell.Commands.WriteErrorException,build_sw.ps1
  ```

  A mensagem vai da linha `<origem> : ` até a linha `No <script>:<linha> caractere:<coluna>` (em
  inglês, `At ... char:`). Quando a origem é uma função do script, aparece o nome dela (`Run : falhou: ...`).
- **Script chamando outro `.ps1` com a saída redirecionada** (o `build_sw` dentro do `run_tb.ps1`, do
  `trocar_programa.ps1` e do `synth.ps1`). **Até 1.0.0:** se o filho escreve em stderr (qualquer erro do
  `build_sw`), o `$ErrorActionPreference = 'Stop'` do pai transforma isso em `NativeCommandError` e
  **aborta o pai** no meio, com código 1, mostrando só a primeira linha do erro do filho. **Desde
  1.1.0** (mudança 8 do plano): a chamada fica em `scripts/comum.ps1` (`Invoke-BuildSw`) e não aborta
  mais; cada script decide pelo código de saída do filho (§4, §5, §6).

### Processos do Vivado e cancelamento

Os scripts chamam o Vivado com `Start-Process ... -PassThru` e esperam com timeout. O `vivado.bat`
abre `cmd` → `vivado.exe` (e às vezes `java`/`hw_server`). **Matar só o `powershell.exe` não mata o
Vivado.** Para cancelar, a extensão tem que matar a árvore inteira de processos (no Windows:
`taskkill /PID <pid do powershell> /T /F`).

- Só um Vivado em lote por vez faz sentido (cada run usa 8 threads e vários GB). A extensão deve
  enfileirar ou recusar um segundo job do Vivado (síntese, troca, gravação) enquanto outro roda.
  Compilar software (`build_sw.ps1`) e simular (`run_tb.ps1`) podem rodar junto.
- O `hw_server` iniciado pelo `programar_placa.ps1` pode continuar vivo depois; isso é normal e não
  atrapalha a GUI do Vivado.

---

## 2. Visão geral do fluxo

```text
software/apps/<app>/*.c|*.S
        │  build_sw.ps1 <app>                         (segundos)
        ▼
software/build/<app>/program_bytes.mem, data.mem, .elf, .lst, .map
        │
        ├── run_tb.ps1 tb_program -App <app>          simula o programa no core (segundos)
        │
        │   Bitstream rápido (troca o programa num checkpoint já roteado, sem síntese):
        ├── trocar_programa.ps1 <app> -Base <tag>     base = synth.ps1 -Tag <tag> -SaveDcp
        │   trocar_programa.ps1 <app> -Run impl_N     base = implementação da GUI do Vivado
        │        ▼                                    (cerca de 1 min)
        │   build/programa/<app>/top_core.bit
        │        │  programar_placa.ps1 <app>         (cerca de 20–40 s)
        │        ▼
        │   placa gravada (volátil)
        │
        │   Base nova (refaz síntese + implementação com a rota escolhida):
        └── synth.ps1 -Tag <tag> -App <app> -SaveDcp [diretivas]   (vários minutos, rodar em 2º plano)
                 ▼
            build/synth/<tag>/top_core_routed.dcp + resumo.txt (timing/área)
```

"Rota de implementação" = o conjunto de diretivas de `synth.ps1` (seção 5) **ou** uma implementação
`impl_N` feita na GUI com uma estratégia (seção 7). As duas geram um checkpoint roteado que serve de
base para o `trocar_programa.ps1`.

**Requisito da base:** a IMEM tem que estar como LUTRAM gravável (protótipo A, `docs/planos/2026-12-08-troca-programa.md`
no repositório do processador). Num checkpoint em que a IMEM virou ROM em LUTs, a troca falha na
conferência de cobertura. Checkpoints antigos (antes de 08/12/2026) geralmente não servem.

**Síntese + `.bit` num passo (desde 1.5.0):** `synth.ps1 -Tag <tag> -App <app> -Bitstream` grava também
`build/synth/<tag>/top_core.bit` (e o checkpoint: `-Bitstream` implica `-SaveDcp`), e
`programar_placa.ps1 -Base <tag>` (desde 1.6.0) grava esse `.bit` na placa. Até 1.4.0 o caminho era
`synth.ps1 -SaveDcp` seguido de `trocar_programa.ps1` com o mesmo app.

---

## 3. `software/build_sw.ps1`: compilar um programa

```powershell
powershell -ExecutionPolicy Bypass -File .\software\build_sw.ps1 <app> [-Install] [-Opt -Os]
powershell -ExecutionPolicy Bypass -File .\software\build_sw.ps1 -List
```

| Parâmetro | Efeito |
| :-- | :-- |
| `<app>` (posicional) | pasta `software/apps/<app>/`; compila todos os `*.c`, `*.S`, `*.s` dela (recursivo) + `software/common/crt0.S` e `libc_min.c` |
| `-List` | imprime um nome de app por linha e sai com 0 |
| `-Install` | copia os `.mem` para `vivado/processador_riscV.srcs/sources_1/imports/new/` (os da GUI/placa), com backup em `software/build/_backup/<aaaaMMdd_HHmmss>/` |
| `-Opt` | nível de otimização do gcc (padrão `-Os`) |

**Descobrir apps:** subpastas da pasta de apps (§1; padrão `software/apps/`) (hoje: `asm_exemplo`, `autoteste_perifericos`,
`autoteste_placa`, `calculadora`, `leds`, `selftest`). Não precisa chamar `-List`.

**Saída em `software/build/<app>/`:** `<app>.elf`, `<app>.map`, `<app>.lst` (disassembly com fonte),
`program_bytes.mem` (uma palavra por linha + comentário com endereço e instrução), `data.mem`
(4 bytes por linha, em ordem de endereço).

**Console em caso de sucesso** (última linha útil):

```text
<app>: codigo 1234 B / 4096 B, dados 56 B, dados+bss ate 0x1A0 (pilha a partir de 0x400)
saida: D:\...\software\build\<app>
```

Regex usada: `^(\S+): codigo (\d+) B / (\d+) B, dados (\d+) B, dados\+bss ate 0x([0-9A-F]+) \(pilha a partir de 0x([0-9A-F]+)\)`.
O total da IMEM é o `/ 4096 B` e o da DMEM é o `pilha a partir de 0x400` (1024 B, com 256 B reservados
para a pilha): a extensão tira os dois daqui, sem guardar tamanho nenhum.

**Erros** (saídas reais em `test/fixtures/build_sw/`):

- Erros e avisos do gcc saem no formato padrão `arquivo:linha:coluna: error|warning|note: mensagem`
  (caminho absoluto do Windows, com `\`). Serve para um *problem matcher* do VS Code:
  `^(.*?):(\d+):(\d+):\s+(warning|error|note):\s+(.*)$` (cuidado com o `D:` no começo do caminho; o
  `.*?` não guloso resolve).
- **Código maior que a IMEM:** quem recusa primeiro é o **ligador** (o `link.ld` tem `LENGTH = 4K`), com
  `ld.exe: ...\<app>.elf section `.text' will not fit in region `IMEM'` e `collect2.exe: error: ld
  returned 1 exit status`, seguido do `Run : falhou: riscv-none-elf-gcc.exe ...`. A conferência do
  próprio script (`codigo (5000 B) nao cabe na IMEM (4096 B)`) só aparece se o `link.ld` e o
  `$ImemBytes` ficarem diferentes.
- Erros do próprio script vêm do `Write-Error` (formato e quebra de linha na §1):
  `dados+bss ate 0x320 deixam menos de 256 B para a pilha (DMEM = 1024 B)`,
  `Programa nao encontrado: <pasta> (use -List)`.
- Código de saída: 0 sucesso, 1 em qualquer erro.

**Avisos sobre o programa:** `.rodata` vai para a DMEM (Harvard); `.data` só é carregado com o
bitstream (reset da CPU não restaura). Detalhes no skill `rv32i-programas` do processador.

---

## 4. `scripts/run_tb.ps1`: simular testbenches (xsim)

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\run_tb.ps1                       # todos
powershell -ExecutionPolicy Bypass -File .\scripts\run_tb.ps1 tb_alu tb_core        # alguns
powershell -ExecutionPolicy Bypass -File .\scripts\run_tb.ps1 tb_program -App leds  # programa no core
powershell -ExecutionPolicy Bypass -File .\scripts\run_tb.ps1 -List
```

| Parâmetro | Efeito |
| :-- | :-- |
| nomes (posicionais) | testbenches a rodar; `all` ou nenhum = todos |
| `-List` | um nome por linha (ordem da tabela `$Tests` do script). **Usar isto para descobrir os testbenches**, não a pasta `sim_1/new` (nem todo `.sv` lá está registrado) |
| `-App <app>` | programa usado por `tb_program` e `tb_netlist_program` (padrão `selftest`). `tb_autoteste` usa sempre `autoteste_perifericos` |
| `-ShowLog` | imprime a saída completa da simulação |
| `-TimeoutSec` | timeout por ferramenta (padrão 120) |

Testbenches hoje: `tb_alu`, `tb_control_unit`, `tb_core`, `tb_data_memory`, `tb_decoder`,
`tb_execution`, `tb_instruction_fetch`, `tb_register_file`, `tb_write_back`, `tb_program`,
`tb_autoteste`, `tb_netlist_program`.

**Console:** uma linha por testbench, `nome` alinhado em 22 colunas e o status:

```text
tb_alu                 PASS
tb_core                FAIL
    [FAIL] ... (até 15 linhas relevantes)
    log: D:\...\build\sim\tb_core\simulate.txt

11/12 testbenches passaram
```

- Regex da linha: `^(tb_\w+)\s+(PASS|FAIL|BUILD|COMPILE|ELAB|SIM)$`. Status: `PASS`; `FAIL` (simulou e
  algum teste falhou); `BUILD` (o `build_sw.ps1` do programa falhou); `COMPILE` (xvlog); `ELAB` (xelab);
  `SIM` (xsim falhou ou timeout).
- Linhas de detalhe começam com 4 espaços; a última delas é `    log: <caminho>`.
- Resumo final: `^(\d+)/(\d+) testbenches passaram$`.
- Código de saída: 0 se todos passaram, 1 se algum falhou.
- Logs por testbench em `build/sim/<tb>/`: `compile.txt`, `elaborate.txt`, `simulate.txt`
  (+ `*.err.txt`, `build_sw.txt`). Dentro do `simulate.txt` os testbenches imprimem `[PASS]` / `[FAIL]`
  e um resumo com contagem de erros. O `build_sw.txt` é **UTF-16 LE com BOM** (nos três scripts que
  chamam o `build_sw`), com o console do `build_sw` e, se ele falhou, o bloco do `Write-Error` dele.
- Erros de compilação do xvlog (em `compile.txt`, e repetidos no console do `run_tb.ps1` com 4 espaços
  na frente): `ERROR: [VRFC 10-2989] 'b' is not declared [D:/.../arquivo.sv:linha]` (caminho com `/`).
  Serve para um segundo *problem matcher*: `^\s*ERROR: \[(VRFC [\d-]+)\] (.*?)\s*\[(.*):(\d+)\]\s*$`.
  Conferido em 09/12: a mensagem e o `[arquivo:linha]` vêm **na mesma linha** (fixture
  `run_tb/xvlog_compile.txt`), então basta um matcher de uma linha.
- **Status `BUILD` desde 1.1.0:** quando o `build_sw` falha dentro de um
  `tb_program`/`tb_netlist_program`/`tb_autoteste`, sai o status `BUILD` e as linhas de detalhe são o
  erro: as linhas do gcc/ligador com `: error:`, `: fatal error:` ou `will not fit in region` (formato
  do gcc da §3, com os 4 espaços na frente) e, por último, a mensagem do `Write-Error` do `build_sw`
  juntada numa linha, sem o prefixo `<caminho>\build_sw.ps1 : ` (no erro de compilação ela é
  `falhou: riscv-none-elf-gcc.exe <linha de comando inteira>`, com mais de 700 colunas). Depois vem o
  `log:` do `build_sw.txt`, os testbenches seguintes rodam e o resumo aparece (código 1). Fixtures
  `run_tb/build_falhou_1.1.txt` e `run_tb/build_erro_gcc_1.1.txt`:

  ```text
  tb_program             BUILD
      Programa nao encontrado: D:\...\software\apps\nao_existe (use -List)
      log: D:\...\build\sim\tb_program\build_sw.txt
  tb_alu                 PASS

  1/2 testbenches passaram
  ```

- **Até 1.0.0 o status `BUILD` não aparecia** (ver §1): o `run_tb.ps1` era abortado pelo
  `NativeCommandError` antes de imprimir o status. O console ficava assim (código 1, sem resumo):

  ```text
  tb_program             powershell.exe : D:\...\software\build_sw.ps1 : Programa nao encontrado:
  No D:\...\scripts\run_tb.ps1:121 caractere:9
  ...
      + FullyQualifiedErrorId : NativeCommandError
  ```

  A extensão trata "código 1 sem a linha de resumo" como script interrompido e mostra a mensagem do
  erro. Os testbenches seguintes da lista não rodavam.

---

## 5. `scripts/synth.ps1`: síntese + implementação em lote (base nova, medição)

Não usa nem altera o `.xpr`. Leva **minutos** (padrão) a **dezenas de minutos** (`-MaxEffort`).

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\synth.ps1 -Tag <tag> -App <app> -SaveDcp [opções]
powershell -ExecutionPolicy Bypass -File .\scripts\synth.ps1 -Tag <tag> -App <app> -Bitstream [opções]   # desde 1.5.0
powershell -ExecutionPolicy Bypass -File .\scripts\synth.ps1 -Compare
powershell -ExecutionPolicy Bypass -File .\scripts\synth.ps1 -Tag <tag> -ParseOnly
```

| Parâmetro | Efeito |
| :-- | :-- |
| `-Tag <nome>` | pasta de saída `build/synth/<nome>/` (padrão `atual`). **Apaga o conteúdo anterior da pasta** |
| `-App <app>` | programa carregado nas memórias na síntese (padrão `selftest`); `placa` = os `.mem` instalados |
| `-SaveDcp` | grava `top_core_routed.dcp`, a base do `trocar_programa.ps1` |
| `-Bitstream` | (desde 1.5.0) depois do route e dos relatórios, `write_bitstream` → `top_core.bit` com o programa do `-App`; implica `-SaveDcp`. Com `-SynthOnly`: `Write-Error` `-Bitstream precisa do place e route: nao use junto com -SynthOnly`, código 1, sem apagar a pasta da tag |
| `-SynthOnly` | só síntese (timing estimado; não gera base) |
| `-PhysOpt` | `phys_opt_design` entre place e route |
| `-SynthDirective`, `-PlaceDirective`, `-RouteDirective` | `-directive` de cada etapa (ex.: `PerformanceOptimized`, `Explore`, `ExtraTimingOpt`, `NoTimingRelaxation`) |
| `-MaxEffort` | opt `ExploreWithRemap`, place/route `Explore` (se não informados), phys_opt `Explore` antes e depois do route |
| `-Compare` | tabela do `historico.csv` e sai |
| `-ParseOnly` | refaz o `resumo.txt` de um run existente, sem Vivado |
| `-TimeoutMin` | padrão 60 |

**Presets sugeridos para a extensão** (rótulo → argumentos):

| Rótulo | Argumentos |
| :-- | :-- |
| Padrão | (nenhum) |
| Padrão + phys_opt | `-PhysOpt` |
| Explore | `-PlaceDirective Explore -RouteDirective Explore -PhysOpt` |
| Esforço máximo | `-MaxEffort` |
| Personalizado | escolher cada diretiva numa lista |

**Console:** `Vivado (<etapa>) em <pasta> ...`, depois o conteúdo do `resumo.txt`. Com `-Bitstream`
(fixture `synth/bitstream.txt`), a etapa é `sintese + place + route + bitstream`, o resumo ganha a linha
`Bitstream: <caminho> (write_bitstream 7.388 s)` logo depois de `Latches inferidos` (tempo com ponto; vai
também para o `resumo.txt`) e a última linha do console é `bitstream: <caminho absoluto>` (minúscula,
mesma regex da troca: `^bitstream: (.+\.bit)$`). O `.bit` sai mesmo com o timing violado (código 1); se o
`write_bitstream` falhar ou o `.bit` não aparecer (`write_bitstream nao gerou <caminho>`), código 2. No
`vivado.log`: `Command: write_bitstream` (etapa do indicador) e `BITSTREAM: <s> s`; o `run.tcl` termina com
`write_bitstream` (o `-ParseOnly` reconhece por ele). No `historico.csv` a etapa continua `route`/`route-max`.

**`build/synth/<tag>/resumo.txt`** (UTF-8 sem BOM), linhas com prefixo fixo:

```text
Tag: <tag>  |  programa: <app>  |  pos-roteamento[, esforco maximo]  |  <min> min
Timing: periodo 10 ns | WNS -0,123 ns | TNS -4,5 ns | endpoints violando 12 | WHS 0,05 ns | Fmax estimada 98,8 MHz
Area: LUTs 1234 (LUTRAM 600) | FFs 345 | BRAM 0 | DSP 0 | F7 10 | F8 2
Consumo (estimativa vetorless): total 0,1 W | dinamico 0,02 W | estatico 0,09 W (ver power.rpt)
Latches inferidos: 0 | CRITICAL WARNINGs: 0
Methodology: N regras violadas (ver methodology.rpt)
...
Piores caminhos (setup):
1. slack ... ns | atraso ... ns (logica ... / roteamento ...) | niveis ...
   de:   <pino>
   para: <pino>
...
Pior folga por familia (ns; detalhe em familias_det.txt):
   ...
```

- **Última linha, só no arquivo** (desde 1.8.0; o console não mostra): `memorias imem=1024 dmem=256`,
  regex `^memorias imem=(\d+) dmem=(\d+)$` (em palavras). Vem do `MEM_DEPTH` com que a síntese montou
  `instruction_memory` e `data_memory` (lido do `vivado.log`): descreve a base, não o descritor atual.
  Sem esses parâmetros no log, a linha não sai: "tamanho desconhecido" (todas as bases de antes da 1.8.0
  até serem refeitas). `synth -ParseOnly` também escreve a linha, mas acrescenta uma linha ao
  `historico.csv` e sai com o código do timing da base.
- Regex do timing: `^Timing: periodo ([\d.,]+) ns \| WNS (-?[\d.,]+) ns \| TNS (-?[\d.,]+) ns .*Fmax estimada ([\d.,]+) MHz`.
- O `resumo.txt` mistura separadores: a linha `Timing:` usa vírgula (`WNS -0,224`), mas o consumo e a
  duração usam ponto (`total 0.161 W`, `2.9 min`). Fmax pode vir sem decimais (`96 MHz`).
- Timing fecha se `WNS >= 0`. Mostrar na barra de status: `WNS +0,12 ns ✓` ou `WNS -0,34 ns ✗`.
- Outros arquivos na pasta: `timing.rpt`, `paths.rpt`, `util.rpt`, `util_hier.rpt`, `methodology.rpt`,
  `power.rpt`, `familias.txt`, `familias_det.txt`, `vivado.log`, `run.tcl` (o Tcl exato que rodou: dá
  para ler as diretivas usadas), `app.txt` (programa da síntese), `program_bytes.mem`/`data.mem` (os
  `.mem` da síntese: a troca confere contra eles) e, com `-SaveDcp`, `top_core_routed.dcp` e, com
  `-Bitstream`, `top_core.bit`.

**`build/synth/historico.csv`** (uma linha por execução, UTF-8 com BOM, separador vírgula, números com
vírgula decimal entre aspas): `Data, Tag, Programa, Etapa (synth|route|route-max), WNS, TNS, Fmax_MHz,
LUTs, FFs, BRAM, DSP, Latches`. O fim de linha é misturado (as linhas antigas com CRLF, as novas com LF).

**Etapas no `vivado.log`** (para o indicador de atividade; vale também para a troca e a placa): o
Vivado escreve `Command: <comando> ...` quando um comando roda de fato (`synth_design`, `opt_design`,
`place_design`, `phys_opt_design`, `route_design`, `report_*`, `open_checkpoint`, `write_bitstream`).
Os comandos do Hardware Manager não têm essa linha; o eco do Tcl no nível de cima serve
(`# open_hw_manager`, `# connect_hw_server`, `# open_hw_target`). Linhas de eco com recuo
(`#     write_bitstream ...`) são o corpo de um `if` que pode nem rodar e não contam. Regex:
`^Command: (\w+)` e `^# (open_hw_manager|connect_hw_server|open_hw_target)\b`.

**Código de saída:** 0 timing fecha, 1 timing viola (o run deu certo!), 2 Vivado falhou ou timeout.
Um `Write-Error` do script (ex.: o `build_sw` do `-App` falhou) também sai com 1, sem abrir o Vivado:
desde 1.1.0, com as linhas de erro do `build_sw` (2 espaços) antes do `build_sw.ps1 <app> falhou (ver
<build_sw.txt>)`, como na §6 (fixture `synth/app_inexistente_1.1.txt`); até 1.0.0, abortado pelo
`NativeCommandError`. Só o `resumo.txt` (linha `Timing:`) separa as duas situações.

**Descobrir bases:** subpastas de `build/synth/` que contêm `top_core_routed.dcp`. Mostrar junto o
`app.txt`, a linha de timing do `resumo.txt`, as diretivas do `run.tcl` e a data do `.dcp`.

---

## 6. `scripts/trocar_programa.ps1`: bitstream com outro programa (sem síntese)

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\trocar_programa.ps1 <app> -Base <tag>
powershell -ExecutionPolicy Bypass -File .\scripts\trocar_programa.ps1 <app> -Run impl_N
powershell -ExecutionPolicy Bypass -File .\scripts\trocar_programa.ps1 <app> -Base <tag> -Sim
powershell -ExecutionPolicy Bypass -File .\scripts\trocar_programa.ps1 <app> -Base <tag> -CheckOnly
```

| Parâmetro | Efeito |
| :-- | :-- |
| `<app>` (posicional, obrigatório) | app de `software/apps` (o script já roda o `build_sw.ps1`) ou `placa` (`.mem` instalados) |
| `-Base <tag>` | base = `build/synth/<tag>/top_core_routed.dcp`, conferida contra os `.mem` dessa pasta |
| `-Run <impl_N>` | base = implementação da GUI: `vivado/processador_riscV.runs/<impl_N>/top_core_postroute_physopt.dcp` se existir, senão `top_core_routed.dcp`; conferida contra os `.mem` **instalados** (se foram trocados depois da implementação, a conferência falha e nada é gerado) |
| `-Sim` | também gera o netlist funcsim e roda o `tb_netlist_program` nele (prova que o programa novo roda) |
| `-CheckOnly` | só confere a cobertura e a leitura de volta, sem `.bit` |
| `-TimeoutMin` | padrão 30 |

Exatamente um de `-Base` / `-Run`.

**Console:** `base: <dcp>`, depois as mensagens `TROCA:` do Tcl sem o prefixo (números de um run real
de 08/12; os tempos do `write_bitstream` variam):

```text
base: D:\...\build\synth\base\top_core_routed.dcp
IMEM: 176 celulas cobrem 1024 x 32 bits
DMEM: 32 celulas cobrem 256 x 32 bits
instr_reg: 32 FFs (32 bits)
base vs .mem da base: IMEM 0, DMEM 0, instr_reg 0 INITs diferentes
544 INITs alterados; leitura de volta: IMEM 0, DMEM 0, instr_reg 0, folhas IMEM 0 diferentes
tempos: open_checkpoint 29.0 s, INIT 0.9 s, write_bitstream ... s
OK
Vivado (troca + write_bitstream): 58,3 s
bitstream: D:\...\build\programa\<app>\top_core.bit
```

Com `-Sim`, linhas `netlist: [PASS] ...` e no fim `Simulacao do netlist: PASS` ou `... FALHOU`.

- Sucesso = código 0 **e** linha `bitstream: <caminho>` (regex `^bitstream: (.+\.bit)$`).
- Código de saída: 0 ok, 1 simulação do netlist falhou, 2 Vivado falhou (erros `ERROR`/`CRITICAL` e as
  últimas 8 linhas do log, prefixadas com `  | `, aparecem no console).
- **Exceções ao código acima** (conferido em 09/12): um `Write-Error` do próprio script (base não
  encontrada, `-Base` e `-Run` juntos, o `build_sw` do app falhou) sai com **1**. Ou seja, o código 1
  não quer dizer só "simulação do netlist falhou": a extensão olha se houve a linha `Simulacao do
  netlist` antes de concluir isso.
- **`build_sw` do app falhando:** desde 1.1.0, o script imprime as linhas de erro do `build_sw` (as
  mesmas do `BUILD` da §4, com **2** espaços na frente) e sai pelo `Write-Error`
  `build_sw.ps1 <app> falhou (ver <build_sw.txt>)`, código 1, sem abrir o Vivado (cerca de 1 s). O
  `erroPowerShell` devolve essa mensagem; a causa está nas linhas de 2 espaços antes dela (fixture
  `trocar/app_inexistente_1.1.txt`). Até 1.0.0, o script era abortado pelo `NativeCommandError` (§1),
  sem essa mensagem (fixture `trocar/app_inexistente.txt`). A extensão compila antes da troca, então
  na prática esse caso só aparece quando o script é rodado pelo terminal.
- `-CheckOnly` com sucesso: as linhas `TROCA:` sem o `write_bitstream`, `OK` e
  `Vivado (troca, so check): <s> s`, sem a linha `bitstream:` (fixture `trocar/checkonly_ok.txt`).
- Saída em `build/programa/<app>/` (apagada a cada execução): `top_core.bit`, `top_core_trocado.dcp`,
  `vivado.log`, `build_sw.txt`, `stdout.txt` e, com `-Sim`, `top_core_funcsim.v` e logs do xsim.
- Falha típica `o checkpoint base nao bate com os .mem da base` → base de antes do protótipo A ou `.mem`
  instalados trocados depois da implementação da GUI.
- **Base com memórias de outro tamanho** que o do `processador.json` (desde 1.8.0): código **2**, sem
  `.bit`; o console mostra `base: ...`, `Vivado falhou (codigo 1). Erros:` e o fim do log citando
  `conferir_cobertura IMEM` (ou `DMEM`); a mensagem do Tcl (`IMEM: cobertura incompleta (...)`) só está
  no `vivado.log`. A extensão não chega nisso: compara a linha `memorias` do `resumo.txt` da base (§5)
  com o descritor e recusa a troca antes ("não serve para troca"). As implementações da GUI não têm
  essa linha e não são conferidas.

---

## 7. Implementações da GUI do Vivado (`-Run impl_N`)

O usuário cria implementações na GUI, cada uma com uma estratégia. A extensão **só lê** o `.xpr` e
`vivado/processador_riscV.runs/`; nunca escreve neles. A única exceção é rodar uma implementação que
ainda não tem checkpoint: quem reseta e roda a run é o **próprio Vivado**, a pedido da extensão (ponte na
GUI aberta ou Vivado em lote com a GUI fechada; ver §7.1).

- **Descobrir:** subpastas `<projeto>.runs/<nome>/` (§1; padrão `vivado/processador_riscV.runs/`) que contêm `top_core_routed.dcp`
  (ou `top_core_postroute_physopt.dcp`). Nem todas se chamam `impl_N` (ex.: `maior_esforco`); pastas
  vazias são runs nunca executados.
- **Estratégia:** no `.xpr`, dentro de `<Run Id="<nome>" ...>`, o filho `<Strategy ...>` tem
  `<StratHandle Name="Performance_Auto_1" .../>`. O atributo `State="current"` no `<Run>` marca a
  implementação ativa na GUI. Ler o XML só para mostrar; nunca escrever.
- **Diretivas reais:** `runs/<nome>/top_core.tcl` (linhas `opt_design -directive ...`,
  `place_design ...`, `phys_opt_design ...`, `route_design ...`).
- **Timing:** `runs/<nome>/top_core_timing_summary_routed.rpt` (bloco "Design Timing Summary", mesmo
  formato que o `synth.ps1` interpreta: primeira linha numérica depois do cabeçalho; WNS é o 1º número).
- **Bitstream da própria GUI:** `runs/<nome>/top_core.bit` (só existe se o usuário gerou na GUI).

### 7.1 Rodar uma implementação sem checkpoint (ponte com a GUI, desde 10/12/2026)

Implementações que existem no `.xpr` mas não têm checkpoint roteado aparecem como "precisa rodar". Ao
escolher uma, a extensão pede ao **Vivado** que rode a run; ela nunca escreve no projeto. Os dois Tcl
ficam no repositório da extensão (`tcl/`), não no do processador. Testes que levaram a este desenho:
`docs/planos/2026-12-10-testes-ponte.md`.

**Ponte (`tcl/ponte_vivado.tcl`)**, carregada pelo usuário na GUI (Tools > Run Tcl Script, ou uma linha
`source` no `Vivado_init.tcl`; só age no modo GUI). Conversa por arquivos em
`<raiz>/build/ponte_vivado/` (a raiz é a pasta acima da do `.xpr`; `build/` é ignorado pelo git):

| Arquivo | Quem escreve | Conteúdo |
|---|---|---|
| `ponte-<pid>.txt` | ponte, a cada 1 s (via `.tmp` + rename) | `pid <n>`, `projeto <dir>/<nome>.xpr` (barras `/`), `hora <ms>` |
| `pedido-<id>.txt` | extensão (via `.tmp` + rename) | uma linha: `ping` \| `estado <run>` \| `rodar <run> [forcar] [reiniciar]` |
| `resposta-<id>.txt` | ponte (via `.tmp` + rename) | resultado; a extensão lê e apaga |

- A ponte reivindica o pedido renomeando para `pedido-<id>.txt.<pid>` (com duas GUIs só uma executa) e
  descarta pedidos com mais de 30 s. Se ninguém reivindicar em ~10 s, a extensão apaga o próprio pedido
  (apagou = ninguém pegou; não achou = uma ponte pegou, continua esperando a resposta).
- Nome de run só com `[A-Za-z0-9_]` (o `get_runs` aceita curinga).
- Respostas: `ok ponte 1 pid <n> projeto <xpr>`; `ok` + uma linha `run_info` do `synth_1` + uma da run;
  `ok lancado <run_info>`; `erro <codigo> [...]` com código `ja_rodando`, `synth_desatualizado`,
  `run_invalido`, `run_inexistente`, `comando_desconhecido` ou `tcl <mensagem>`.
- `run_info`: `<run> status {<STATUS>} progress <N>% needs_refresh <0|1>`.
- `rodar`: recusa `ja_rodando` (STATUS com Running/Queued) sem `reiniciar`; recusa `synth_desatualizado`
  (synth_1 com NEEDS_REFRESH ou progresso ≠ 100%) sem `forcar`; reseta se STATUS ≠ "Not started"; depois
  `launch_runs <run> -jobs 4`. A GUI mostra a execução em Design Runs.

**Lote (`tcl/rodar_run.tcl`)**, só com a GUI fechada: `vivado -mode batch -source rodar_run.tcl -tclargs
<xpr> <run> [forcar]` abre o projeto, aplica as mesmas recusas da ponte (sem `reiniciar`: a extensão já
conferiu que nenhum processo roda a run), reseta se preciso, `launch_runs` e `wait_on_run`. Última linha
`RESULTADO ok <run_info>` ou `RESULTADO erro <codigo> [...]` (mesmos códigos da ponte, mais `falhou`); o
código de saída não é confiável através do `vivado.bat`. A extensão o chama como job pelo
`tcl/rodar_run.ps1 -Projeto <xpr> -Run <run> [-Forcar]` (Vivado em `build/ponte_vivado/lote`, para o
`.Xil` não cair na raiz; caminhos com `/` para o Tcl), com o `runme.log` da run como log da etapa. Se já
há um job ou script com Vivado, recusa em vez de entrar na fila: esperando, a GUI poderia ser aberta e
seriam dois Vivados no projeto.

**Qual caminho** (decidido uma vez, com os processos via `Get-CimInstance Win32_Process`):

1. Algum processo com `<pasta runs>/<run>/runme.bat` na linha de comando → já está rodando (recusa).
2. Duas ou mais pontes vivas no mesmo `.xpr` → recusa (duas GUIs no projeto).
3. Uma GUI (`vivado.exe` sem `-mode batch|tcl`) cujo pid não tem `ponte-<pid>.txt` → recusa e explica
   como carregar a ponte (rodar em lote com a GUI aberta = dois Vivados no projeto).
4. GUI com `ponte-<pid>.txt` velho (mais de 3 s) → ponte ocupada, tentar de novo.
5. Uma ponte viva no `.xpr` → `rodar` pela ponte (com `reiniciar` se o STATUS diz Running sem processo:
   fantasma de um Vivado morto).
6. Nenhuma GUI → lote.

**Acompanhar:** marcadores em `runs/<run>/` com data posterior ao lançamento: `.vivado.begin.rst` (início),
`.vivado.end.rst` (terminou bem), `.vivado.error.rst` (falhou); a etapa sai das linhas `Command:` do
`runme.log`. Log parado por 1 min (uma etapa lenta fica minutos sem escrever, então silêncio não é
travamento): procura um processo rodando o `runme.bat`; sem nenhum, pergunta o `estado` à ponte. Na fila
(Queued) ou sem resposta, continua esperando; senão (inclusive "Running" sem processo, conferido de novo) a
execução morreu. Cancelar mata a árvore do `runme.bat` (a GUI fica com a run "Running" até ser rodada de
novo, o que a extensão faz com `reiniciar`). O checkpoint novo aparece pela descoberta de bases (watcher
de `runs/*/*.dcp`), e a extensão oferece usá-lo como base.

---

## 8. `scripts/programar_placa.ps1`: gravar a placa (novo, 09/12/2026)

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\programar_placa.ps1 -Detect
powershell -ExecutionPolicy Bypass -File .\scripts\programar_placa.ps1 <app>            # build/programa/<app>/top_core.bit
powershell -ExecutionPolicy Bypass -File .\scripts\programar_placa.ps1 -Run impl_N      # runs/impl_N/top_core.bit (GUI)
powershell -ExecutionPolicy Bypass -File .\scripts\programar_placa.ps1 -Bit <arquivo.bit>
powershell -ExecutionPolicy Bypass -File .\scripts\programar_placa.ps1 -Base <tag>       # build/synth/<tag>/top_core.bit (desde 1.6.0)
```

Exatamente um de `<app>` / `-Run` / `-Bit` / `-Base`, ou `-Detect` (com ou sem `-Rapido`); senão
`Write-Error` `Informe o bitstream: <app>, -Bit <arquivo.bit>, -Run <impl_N> ou -Base <tag> (so um), ou use
-Detect` (o `-Base <tag>` entrou no texto em 1.6.0). `-Base` sem `.bit`: `Bitstream nao encontrado:
<caminho> (rode synth.ps1 -Tag <tag> -Bitstream)`, código 1. Usa `scripts/programar_placa.tcl` (Hardware
Manager em lote: `open_hw_manager` → `connect_hw_server` → `open_hw_target` → `program_hw_devices`).
Grava só o FPGA (volátil); gravar na flash não está implementado.

**Console** (testado na placa em 09/12/2026: `-Detect` cerca de 16 s; a gravação em si leva cerca de 2,4 s,
mais a abertura do Vivado):

```text
bitstream: D:\...\build\programa\calculadora\top_core.bit (2026-12-09 13:51)
alvo localhost:3121/xilinx_tcf/Digilent/210292BF6B0EA
dispositivo xc7a100t_0
gravado em 2.407 s
OK
placa gravada (... s)
```

Com `-Detect`, as linhas `bitstream:` e `gravado em` não aparecem e a última é `placa encontrada (15,8 s)`.

- Sem placa: `SEM_PLACA nenhum alvo JTAG encontrado (...)` e `Placa nao encontrada.`, código 3 (em
  09/12 o `-Detect` sem placa levou 37 s, a maior parte abrindo o Hardware Manager e o `hw_server`).
- Código de saída: 0 ok (ou placa encontrada, com `-Detect`), 2 Vivado falhou/timeout, 3 sem placa.
- Saída em `build/placa/` (apagada a cada execução): `vivado.log`, `stdout.txt`, `stderr.txt`.
- O `-Detect` leva uns 15–20 s (abre o Vivado). Para um indicador "placa conectada" na extensão, não
  rodar em laço: rodar sob demanda ou só antes de gravar. Com a placa (10/12, fixture
  `placa/detect_com_placa.txt`): `alvo ...`, `dispositivo xc7a100t_0`, `OK`, `placa encontrada (16,7 s)`.
- **Cabo ligado e chave POWER em OFF:** desde 1.7.0, no `-Detect` e na gravação, código **3** com
  `alvo ...`, `SEM_PLACA nenhum dispositivo na cadeia JTAG de <alvo> (placa desligada? confira a chave
  POWER)` e `Placa nao encontrada.` (na gravação vem antes a linha `bitstream:`; fixtures
  `placa/detect_chave_off.txt` e `placa/base_chave_off.txt`). O `vivado.log` continua com o `ERROR` do
  Vivado; o script decide pela linha `PLACA: SEM_PLACA`. Até 1.6.0, o `open_hw_target` falhava (`ERROR:
  [Labtools 27-2269] No devices detected on target ...`) e o script saía com **2** ("Vivado falhou"), sem
  `SEM_PLACA` (fixture `placa/detect_chave_off_1.4.txt`).
- **`-Detect -Rapido` (desde 1.3.0):** procura o adaptador USB-JTAG da Digilent nos dispositivos do
  Windows (CIM, sem Vivado, sem administrador), cerca de 1,5 s com o processo inteiro. Critério: dispositivo
  composto `USB\VID_0403&PID_6010\<série>` (FTDI FT2232H) presente, status OK, descrição do barramento
  com `Digilent`. Não escreve em `build/placa/` e não cria registro de execução (§13). Fixtures
  `placa/rapido_*.txt`:

  ```text
  adaptador USB\VID_0403&PID_6010\210292BF6B0E (Digilent USB Device)     (código 0)
  placa encontrada (1,3 s)

  SEM_PLACA nenhum adaptador USB-JTAG da Digilent conectado (USB\VID_0403&PID_6010)     (código 3)
  Placa nao encontrada.
  ```

  Adaptador com status diferente de OK: `SEM_PLACA adaptador <id> (<descrição>) com status <status>`,
  código 3. `-Rapido` sem `-Detect`: `Write-Error` `Use -Rapido junto com -Detect`, código 1.
  **Limitação:** o adaptador é alimentado pelo USB, então com o cabo ligado e a chave POWER em OFF o
  `-Rapido` diz "placa encontrada". Ele indica **cabo da placa conectado**, não FPGA ligado (e não
  distingue a Nexys A7 de outra placa da Digilent com o mesmo FTDI): a extensão mostra "placa
  conectada (USB)" e usa o `-Detect` normal antes de gravar.
- Se a GUI do Vivado estiver com o Hardware Manager aberto na mesma placa, a gravação ainda funciona
  (os dois conversam com o mesmo `hw_server`), mas o usuário pode ver o estado da GUI desatualizado.

---

## 9. `scripts/build_tcc.ps1` (opcional na extensão)

`powershell -ExecutionPolicy Bypass -File .\scripts\build_tcc.ps1 [-Clean] [-ShowLog]` → `build/tcc/main.pdf`.
Código 0 se gerou sem erros, 1 caso contrário. Pode virar um botão "Compilar TCC" e "Abrir PDF".

---

## 10. Regras do repositório do processador que a extensão herda

- **Nunca** escrever em `vivado/processador_riscV.xpr`, `vivado/processador_riscV.runs/`, `.cache`, `.sim`,
  `.hw`, `.ip_user_files`. Só leitura. Exceção: rodar uma implementação da GUI sem checkpoint, sempre pelo
  próprio Vivado (`reset_run`/`launch_runs`) e nunca com dois Vivados no mesmo projeto (§7.1).
- Instalar `.mem` para a placa/GUI só pelo `build_sw.ps1 -Install` (ele faz backup) e só por ação
  explícita do usuário (sobrescreve o que a GUI usa e invalida a conferência do `-Run impl_N`).
- `build/` e `software/build/` são saída, ignorados pelo git.
- Commits no repositório do processador seguem o skill `fazer-commit` de lá; a extensão não faz commit.
- Mudança de comportamento de script (parâmetro novo, formato de saída) é feita **no repositório do
  processador**, com o `CLAUDE.md` de lá, e este documento é atualizado junto.

---

## 11. O que a extensão deve oferecer (escopo combinado em 09/12/2026)

> Escopo inicial. Foi refinado no mesmo dia pelo comparativo com outras extensões; a versão que vale
> está no [plano](planos/2026-12-09-plano-extensao.md) (ex.: testbenches na aba Testing em vez de
> árvore, app ativo e modo na barra de status, indicador de atividade). As mudanças nos scripts que o
> plano pede entram neste documento quando forem feitas no processador: o descritor
> `processador.json`, a correção do `build_sw` aninhado, os caminhos configuráveis, o `-Detect -Rapido`,
> o `build/execucoes/`, o `synth.ps1 -Bitstream` e o `programar_placa.ps1 -Base` já entraram (§1, §2, §5,
> §8, §12, §13) e, por último, a mudança 7, os tamanhos das memórias no descritor (contrato 1.8.0).

1. **Painel lateral** (Activity Bar, ícone próprio) com árvores:
   - **Programas**: apps de `software/apps/`; ações Compilar, Simular (`tb_program -App`), Gerar
     bitstream (escolhe a base), Gravar na placa, Abrir `.lst`.
   - **Bases**: tags de `build/synth/` com `.dcp` + implementações da GUI com `.dcp`; mostrar programa,
     WNS/Fmax, diretivas/estratégia, data. Ação "Nova base" (formulário de `synth.ps1`, com presets).
   - **Testbenches**: lista do `run_tb.ps1 -List`; rodar um/todos, ícone PASS/FAIL do último run, abrir log.
   - **Placa**: detectar, gravar o último `.bit`, gravar um `.bit` qualquer.
2. **Ação composta "Compilar → Bitstream → Gravar"** para um app e uma base escolhida (lembrar a última
   base usada por workspace).
3. **Barra de status**: WNS/Fmax da base selecionada; job em andamento com botão de cancelar (mata a
   árvore de processos).
4. **Problem matchers**: gcc (seção 3) e xvlog (seção 4), para os erros aparecerem no editor e no painel
   Problemas.
5. **Output channel** com a saída ao vivo de cada script; notificação ao terminar com o resultado e
   botão para abrir o arquivo relevante (`resumo.txt`, log, `.bit`).
6. **Configurações**: caminhos de Vivado e gcc (padrões da seção 1; o TeX Live saiu, ver §1), base padrão, preset padrão.
7. Fila de jobs do Vivado (um por vez); síntese sempre em segundo plano.

---

## 12. Descritor `processador.json` e versão do contrato

Arquivo na raiz do processador (desde o contrato 1.0.0, criado em 10/12/2026) que diz quem é o
processador para os scripts e a extensão. JSON puro, UTF-8 sem BOM (quem lê tolera o BOM; o git do
processador usa `autocrlf`, então pode vir com CRLF). A extensão **só lê**, com watcher, e ignora os
campos que não conhece. Lido em `src/descritor.ts`.

```json
{
  "nome": "processador_riscV",
  "descricao": "RV32I do TCC, Nexys A7-100T",
  "contrato": "1.8.0",
  "top": "top_core",
  "memorias": {
    "imem": { "arquivo": "program_bytes.mem", "palavras": 1024 },
    "dmem": { "arquivo": "data.mem", "palavras": 256, "pilhaMinima": 256 }
  },
  "pastas": {
    "projetoVivado": "vivado/processador_riscV.xpr",
    "apps": "software/apps"
  }
}
```

| Campo | Conteúdo | Desde |
| :-- | :-- | :-- |
| `nome`, `descricao` | Para mostrar no `⚙` da barra e na seção Processador | 1.0.0 |
| `contrato` | Versão do contrato dos scripts, `MAIOR.MENOR.CORREÇÃO` (obrigatório) | 1.0.0 |
| `top` | Módulo top da síntese | 1.0.0 |
| `memorias.<nome>.arquivo` | Nome da imagem de memória (`program_bytes.mem`, `data.mem`) | 1.0.0 |
| `memorias.<imem\|dmem>.palavras` | Tamanho em palavras de 32 bits (inteiro JSON ≥ 1). Fonte única: `build_sw` (passa `--defsym=__imem_bytes`/`__dmem_bytes` ao `link.ld`) e `trocar_programa.tcl` leem daqui; `run_tb` e `synth` conferem o `INSTR_MEM_DEPTH`/`DATA_MEM_DEPTH` do `core.sv` e do `tb_core.sv` | 1.8.0 |
| `memorias.dmem.pilhaMinima` | Bytes reservados à pilha no fim da DMEM (inteiro ≥ 0; o antigo `$StackMargin` do `build_sw`) | 1.8.0 |
| `pastas.projetoVivado`, `pastas.apps` | Caminhos padrão, relativos à raiz (as variáveis de ambiente da §1 têm prioridade) | 1.2.0 |

**Regra da versão** (a mesma do `docs/CONTRATO_SCRIPTS.md` do processador, onde fica o histórico do lado
de lá): mudança compatível (parâmetro, linha ou arquivo novo, correção de um comportamento que o contrato
já previa) sobe o MENOR; mudança que quebra algo que a extensão usa sobe o MAIOR. A extensão bloqueia
tudo quando o MAIOR é diferente do dela e desativa os recursos que precisam de um MENOR maior que o
dos scripts. Sem `processador.json`, vale 1.0.0 (scripts de 09/12/2026).

**Histórico:**

| Versão | Data | O que mudou | Seções |
| :-- | :-- | :-- | :-- |
| 1.0.0 | 2026-12-10 | Descritor `processador.json` na raiz; os scripts são os de 09/12/2026 | §12 |
| 1.1.0 | 2026-12-10 | O `build_sw` falhando dentro de outro script não aborta mais quem chamou: `run_tb` com status `BUILD`, detalhe e resumo; `trocar_programa` e `synth` com as linhas de erro e o `Write-Error`, sem Vivado. Funções comuns em `scripts/comum.ps1` | §1, §4, §5, §6 |
| 1.2.0 | 2026-12-10 | Caminhos configuráveis: `pastas` no descritor e as variáveis `RISCV_PROJETO_VIVADO` e `RISCV_PASTA_APPS` nos cinco scripts | §1, §12 |
| 1.3.0 | 2026-12-10 | `programar_placa.ps1 -Detect -Rapido`: adaptador USB-JTAG pelo Windows, sem Vivado (cerca de 1,5 s) | §8 |
| 1.4.0 | 2026-12-10 | Registro de execução em `build/execucoes/<script>-<pid>.json` | §13 |
| 1.5.0 | 2026-12-10 | `synth.ps1 -Bitstream`: síntese + `.bit` num passo (implica `-SaveDcp`); linhas `Bitstream:` no resumo e `bitstream:` no fim do console | §2, §5 |
| 1.6.0 | 2026-12-10 | `programar_placa.ps1 -Base <tag>`: grava `build/synth/<tag>/top_core.bit` | §8 |
| 1.7.0 | 2026-12-10 | Cabo ligado e placa desligada (chave POWER em OFF): `-Detect` e gravação saem com `SEM_PLACA` e código 3, não mais 2 | §8 |
| 1.8.0 | 2026-12-10 | Tamanho das memórias só no descritor (`memorias.*.palavras`, `pilhaMinima`); linha `memorias imem=<n> dmem=<n>` no fim do `resumo.txt`; erros `Get-Memorias`/`Assert-MemoriasRtl` (código 1) sem o descritor ou com o RTL diferente | §5, §6, §12 |

**Erros da 1.8.0** (`Write-Error`, formato da §1; a extensão mostra pelo `erroPowerShell`). `build_sw`
(menos `-List`), `trocar_programa`, `run_tb` (menos `-List`) e `synth` (menos `-ParseOnly` e `-Compare`)
saem com **1**, antes de mexer em `build/`, quando:

- falta o `processador.json`, um campo ou o valor é inválido:
  `Get-Memorias : processador.json nao encontrado: <caminho> (...)`,
  `Get-Memorias : processador.json sem o campo memorias.dmem.palavras: <caminho>`,
  `Get-Memorias : processador.json com valor invalido em memorias.imem.palavras ("1024"; precisa ser inteiro >= 1): <caminho>`;
- (só `run_tb` e `synth`) o RTL não bate com o descritor:
  `Assert-MemoriasRtl : Tamanho das memorias no RTL diferente do processador.json (imem 1024, dmem 512 palavras): DATA_MEM_DEPTH = 256 em core.sv, DATA_MEM_DEPTH = 256 em tb_core.sv`
  (fixture `memorias/run_tb_rtl_diferente.txt`).

É a única quebra: um checkout sem `processador.json` funcionava e agora esses scripts saem com 1 (a
extensão já avisa que falta o descritor). O `build_sw` não confere o RTL; a única pista de um descritor
diferente do RTL é a DMEM na linha de ocupação (`pilha a partir de 0x800` em vez de `0x400`).

---

## 13. Registro de execução `build/execucoes/` (desde 1.4.0)

Para o indicador de atividade mostrar também os jobs rodados pelo terminal (ou pelo Claude), cada
script cria `build/execucoes/<script>-<pid>.json` ao começar e grava `fim` e `codigo` no mesmo arquivo
ao terminar (`finally`). A extensão observa a pasta com watcher (sem consultar processos em laço) e
lê com `lerExecucao` (`src/parse.ts`). Fixtures em `test/fixtures/execucoes/`.

```json
{
    "script":  "programar_placa",
    "args":  [
                 "-Detect"
             ],
    "pid":  11904,
    "inicio":  "2026-12-10T09:17:21-03:00",
    "log":  "D:\\valuc\\tcc\\processador_riscV\\build\\placa\\vivado.log",
    "fim":  "2026-12-10T09:17:36-03:00",
    "codigo":  3
}
```

| Campo | Conteúdo |
| :-- | :-- |
| `script` | Nome do script sem `.ps1` (o mesmo do nome do arquivo) |
| `args` | Parâmetros recebidos, normalizados como `-Nome valor` na ordem em que o PowerShell os ligou (nomeados antes dos posicionais): `run_tb tb_program -App selftest` vira `["-App","selftest","-Testbench","tb_program"]`; switch = só `-Nome` |
| `pid` | `$PID` do `powershell.exe` que roda o script: é o PID do processo que a extensão abre, e é assim que ela reconhece os próprios jobs. Rodado no terminal com `.\scripts\x.ps1`, é o PID do próprio terminal |
| `inicio`, `fim` | ISO 8601 com fuso, sem fração de segundo |
| `log` | `vivado.log` que o script escreve (onde a extensão lê a etapa): `synth` → `build/synth/<tag>/` (`null` no `-ParseOnly`), `trocar_programa` → `build/programa/<app>/`, `programar_placa` → `build/placa/`; `run_tb` e `build_sw` → `null` |
| `codigo` | Código de saída; erro, `Write-Error` ou Ctrl+C = 1 |

- **Sem `fim`:** o script ainda roda, ou o processo foi morto (`taskkill`): a extensão confere se o PID
  está vivo e mostra "interrompido".
- **Script morto, Vivado vivo (órfão):** se o VS Code cai no meio de um job da extensão, o Windows mata
  só o PowerShell do script (o Node o põe num Job Object com kill-on-close; os netos, `cmd` do
  `vivado.bat` e `vivado.exe`, ficam de fora) e o Vivado segue sozinho, sem `fim` no registro e, no
  `synth`, sem `resumo.txt` nem linha no `historico.csv`. A extensão acha o órfão pelo `ParentProcessId`
  (o Windows guarda o PID do pai morto), mostra "Vivado órfão" e segura a fila até ele acabar. Num
  `synth` com checkpoint novo, oferece "Refazer o resumo" (`synth.ps1 -Tag <tag> -ParseOnly`); enquanto
  isso, o timing da base vem do `timing.rpt` da pasta. Ao fechar a janela normalmente, a extensão mata a
  árvore antes de sair (`taskkill /T /F` síncrono), e não sobra órfão.
- **Sem registro:** o `build_sw` chamado por `run_tb`/`trocar_programa`/`synth` (variável
  `RISCV_EXECUCAO_ANINHADA`, só durante a chamada), as consultas rápidas `run_tb -List`, `build_sw -List`,
  `synth -Compare` e `programar_placa -Detect -Rapido`.
- UTF-8 sem BOM, `ConvertTo-Json` do PowerShell 5.1 (recuo irregular, JSON válido). O arquivo é escrito
  inteiro duas vezes (início e fim): lido no instante da escrita pode vir vazio ou cortado, e o
  `lerExecucao` devolve `undefined` (ler de novo no próximo aviso do watcher).
- Ficam os 20 registros mais recentes (por data de escrita), nunca o de um processo vivo.
- O registro não muda o console nem o código de saída dos scripts.
