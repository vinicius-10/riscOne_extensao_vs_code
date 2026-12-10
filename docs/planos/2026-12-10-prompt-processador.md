# Mudanças nos scripts para a extensão do VS Code

Você está no repositório do processador (`D:\valuc\tcc\processador_riscV`). Existe uma extensão do VS Code
para este processador, num repositório separado: `D:\valuc\tcc\riscv-vscode`. Ela só chama os scripts
daqui (`powershell -NoProfile -ExecutionPolicy Bypass -File <script>`, com a raiz como pasta de trabalho)
e lê o que eles imprimem e gravam; toda a lógica fica nos scripts. As próximas fases da extensão precisam
de sete mudanças aqui (numeradas como no plano da extensão: 5, 8, 3, 4, 6, 1 e 2). O pedido é fazer essas
mudanças em três lotes e, no fim de cada lote, entregar um relatório que a sessão da extensão vai conferir.

## Regras deste trabalho

- Siga o `CLAUDE.md` deste repositório. Se o `planejar-tarefa` se aplicar, escreva o plano dos três lotes
  em `docs/planos/` e me peça aprovação antes de editar. Depois de aprovado, **commite cada mudança** com
  o `fazer-commit` assim que ela funcionar (um commit por mudança, os testes de `run_tb.ps1` passando).
  Sem `git push`.
- **Antes de editar, rode `git status`.** Há trabalho meu sem commit na branch `exp/sem-keep-hierarchy`,
  inclusive em `scripts/trocar_programa.ps1` e `scripts/trocar_programa.tcl` (que a mudança 8 também
  mexe), em dois `.sv`, no `.xpr` e em `docs/`. Não misture com esse trabalho: me pergunte como seguir
  (commitar o meu antes, fazer em outra branch...) antes de mexer nesses arquivos, e nunca coloque no
  stage nada que não seja destas mudanças.
- O repositório da extensão é **só leitura** daqui: leia o que precisar, não edite nada lá. A
  documentação e o código de lá são atualizados pela sessão da extensão, a partir do seu relatório.
- Nunca escrever no `.xpr` nem em `vivado/processador_riscV.runs/` (já é regra daqui).
- **Compatibilidade:** sem os parâmetros novos, todo script continua igual ao de hoje (mesmos argumentos,
  linhas no console, arquivos e códigos de saída), exceto onde este pedido diz o contrário (mudança 8).
  O console continua em ASCII.
- A mudança 7 do plano da extensão (tamanhos das memórias numa fonte só) **não** faz parte deste pedido.

## Leia antes (no repositório da extensão, só leitura)

- `docs/FLUXO_PROCESSADOR.md`: o contrato de hoje entre os scripts e a extensão (parâmetros, linhas do
  console com as regex, arquivos de resultado, códigos de saída) e os problemas encontrados (§1 "Saída
  redirecionada na prática"; §4 e §6 sobre o `NativeCommandError`).
- `docs/planos/2026-12-09-plano-extensao.md`, seção "Mudanças necessárias nos scripts do processador": o
  pedido original de cada mudança, com o motivo.
- `src/descritor.ts` e `test/fixtures/descritor/completo.json`: como a extensão lê o `processador.json` e
  o que ela considera compatível.
- `src/parse.ts`: as regex que a extensão aplica às saídas. Não quebre nenhuma sem dizer no relatório.

## Versão do contrato

A partir da mudança 5, o `processador.json` tem o campo `contrato` (SemVer); `1.0.0` = os scripts de hoje
(09/12/2026). Uma mudança que acrescenta algo compatível sobe o MENOR. Uma que quebra algo que a extensão
usa (tirar ou renomear parâmetro, linha, arquivo ou código de saída) sobe o MAIOR, e a extensão bloqueia
tudo até ser atualizada: evite. A extensão decide pela versão quais recursos existem, então o relatório
precisa dizer qual versão trouxe cada mudança.

Sequência sugerida: 5 → `1.0.0`, 8 → `1.1.0`, 3 → `1.2.0`, 4 → `1.3.0`, 6 → `1.4.0`, 1 → `1.5.0`,
2 → `1.6.0`. Guarde o histórico (versão, data, o que mudou) onde os scripts são documentados aqui.

## Lote 1: mudanças 5 e 8

### Mudança 5: descritor `processador.json` na raiz

Arquivo novo na raiz do repositório, que diz quem é o processador para os scripts e a extensão. Neste
lote, só com estes campos (`pastas` entra na mudança 3; os tamanhos das memórias, na 7):

```json
{
  "nome": "processador_riscV",
  "descricao": "RV32I do TCC, Nexys A7-100T",
  "contrato": "1.0.0",
  "top": "top_core",
  "memorias": {
    "imem": { "arquivo": "program_bytes.mem" },
    "dmem": { "arquivo": "data.mem" }
  }
}
```

- JSON puro (sem comentários), UTF-8. A extensão exige `contrato` no formato `MAIOR.MENOR.CORREÇÃO` e
  ignora os campos que não conhece.
- Nenhum script precisa ler o arquivo ainda; eles passam a ler na mudança 3.
- Documente o arquivo junto com os scripts.

### Mudança 8: o `build_sw` com erro não pode abortar o script que o chamou

Três scripts chamam `& powershell -NoProfile -ExecutionPolicy Bypass -File software\build_sw.ps1 <app> *> <log>`
com `$ErrorActionPreference = 'Stop'`:

- `scripts/run_tb.ps1`, perto da linha 121;
- `scripts/trocar_programa.ps1`, perto da linha 62;
- `scripts/synth.ps1`, perto da linha 83.

Quando o `build_sw` falha, o stderr do filho vira `NativeCommandError` e **aborta o pai** com código 1,
antes do `if ($LASTEXITCODE -ne 0)` que vem logo depois. Há saídas reais no repositório da extensão:
`test/fixtures/run_tb/build_falhou.txt` e `test/fixtures/trocar/app_inexistente.txt`.

- **Correção sugerida:** `$ErrorActionPreference = 'Continue'` só durante essa chamada (e restaurar
  depois), ou `cmd /c ... > log 2>&1`. Depois, decidir pelo `$LASTEXITCODE`, como os scripts já pretendem.
- **`run_tb.ps1` depois da correção:**
  - a linha do testbench sai com o status `BUILD` (`tb_program             BUILD`);
  - em seguida vêm as linhas de detalhe com 4 espaços, como nos outros status: o erro do `build_sw` e,
    por último, `    log: <caminho do build_sw.txt>`;
  - os testbenches seguintes da lista rodam;
  - o resumo `N/M testbenches passaram` aparece, com código 1.
- **`trocar_programa.ps1` e `synth.ps1` depois da correção:** saem pela mensagem
  `build_sw.ps1 <app> falhou (ver <build_sw.txt>)` (o `Write-Error` que já existe), com código 1 e sem
  abrir o Vivado. Seria bom imprimir também as primeiras linhas de erro do `build_sw.txt`.
- **Teste:**
  - `run_tb.ps1 tb_program tb_alu -App nao_existe`: `BUILD`, depois `tb_alu PASS`, resumo `1/2`, código 1;
  - `trocar_programa.ps1 nao_existe -Base sem_atrib_base`: a mensagem, código 1, sem Vivado;
  - `synth.ps1 -Tag teste_build -App nao_existe -SynthOnly`: a mensagem, código 1, sem Vivado (apague
    a pasta `build/synth/teste_build/` depois);
  - um caso que passa: `run_tb.ps1 tb_program -App selftest`.
- Sobe o MENOR: `1.1.0`.

**Fim do lote 1:** relatório (formato no fim) e **pare** até eu dizer para seguir.

## Lote 2: mudanças 3, 4 e 6

### Mudança 3: caminhos configuráveis

Hoje os scripts têm caminhos fixos:

- `vivado/processador_riscV.xpr`, e a partir dele `vivado/processador_riscV.srcs/...` (fontes e `.mem`
  instalados) e `vivado/processador_riscV.runs/...` (`-Run impl_N`);
- `software/apps`.

A extensão deixa o usuário escolher o projeto do Vivado e a pasta dos apps (guardados nas configurações
do workspace).

- O `processador.json` ganha `"pastas": { "projetoVivado": "vivado/processador_riscV.xpr", "apps": "software/apps" }`,
  com caminhos relativos à raiz.
- Os cinco scripts (`build_sw`, `run_tb`, `synth`, `trocar_programa`, `programar_placa`) passam a tirar
  daí todos os caminhos que hoje são fixos: a pasta de apps e, a partir do projeto do Vivado, as pastas
  `<nome>.srcs` e `<nome>.runs`.
- **Prioridade:** variável de ambiente, depois `pastas` do descritor, depois o caminho de hoje. Sem
  descritor ou sem o campo, tudo funciona como hoje.
- **Nomes sugeridos das variáveis:** `RISCV_PROJETO_VIVADO` (caminho do `.xpr`) e `RISCV_PASTA_APPS`,
  aceitando caminho absoluto ou relativo à raiz. A extensão vai passar as duas, como já passa
  `VIVADO_BIN` e `RISCV_GCC_BIN`.
- **Código comum:** um `.ps1` carregado com `.` (ex.: `scripts/comum.ps1`) evita repetir a leitura do
  descritor e a resolução dos caminhos; a mudança 6 usa o mesmo arquivo. A leitura do JSON deve tolerar
  o BOM.
- **Caminho inválido** (o `.xpr` ou a pasta não existe): erro claro, com o caminho e de onde ele veio
  (variável ou descritor).
- **Teste:**
  - sem as variáveis, tudo igual;
  - com `RISCV_PASTA_APPS` apontando para uma cópia temporária de `software/apps` fora do repositório,
    `build_sw.ps1 -List` e `build_sw.ps1 leds` usam a cópia;
  - `run_tb.ps1 tb_alu` continua igual.

### Mudança 4: `programar_placa.ps1 -Detect -Rapido`

A extensão quer mostrar "placa ligada" na barra de status, consultando com frequência. O `-Detect` abre
o Vivado (15–40 s) e não serve para isso.

- **O que o `-Rapido` faz** (só junto com `-Detect`): procura o adaptador USB-JTAG da placa entre os
  dispositivos do Windows presentes, **sem abrir o Vivado** e sem precisar de administrador. Meta: menos
  de 2 s; diga no relatório quanto levou.
- **Como reconhecer a placa:** a Nexys A7 usa um FTDI FT2232H (provavelmente `USB\VID_0403&PID_6010`,
  com descrição da Digilent). **Confira com a placa:**
  - peça para eu ligar a placa e liste os dispositivos;
  - peça para eu desligar e compare as listas;
  - escolha um critério que não confunda a placa com outro FTDI qualquer.

  Diga no relatório o critério escolhido e os dados do dispositivo.
- **Console e códigos iguais aos do `-Detect`:**
  - com placa: a última linha é `placa encontrada (<s> s)` (pode vir antes uma linha com o dispositivo
    encontrado), código 0;
  - sem placa: `SEM_PLACA <motivo>` e `Placa nao encontrada.`, código 3;
  - não escreve nada em `build/placa/`, para não apagar o log da última gravação.
- Sobe o MENOR.

### Mudança 6: registro de execução em `build/execucoes/`

A extensão quer mostrar no indicador de atividade também os jobs rodados pelo terminal (ou pelo Claude),
sem consultar processos em laço: ela observa esta pasta.

- **Quando o registro é escrito:** cada script (`synth`, `trocar_programa`, `programar_placa`, `run_tb`, e
  `build_sw` quando chamado direto) cria `build/execucoes/<script>-<pid>.json` ao começar. Ao terminar,
  grava `fim` e `codigo` no mesmo arquivo, num bloco `finally`. Isso vale também quando o script aborta
  por erro: aí `codigo` é 1. Se o processo for morto (`taskkill`), o arquivo fica sem `fim`; a extensão
  confere se o PID está vivo e mostra "interrompido".
- **Conteúdo** (UTF-8; o BOM é tolerado):

  ```json
  {
    "script": "synth",
    "args": ["-Tag", "x", "-App", "leds", "-SaveDcp"],
    "pid": 12345,
    "inicio": "2026-12-10T14:03:22-03:00",
    "log": "D:\\valuc\\tcc\\processador_riscV\\build\\synth\\x\\vivado.log",
    "fim": "2026-12-10T14:09:10-03:00",
    "codigo": 0
  }
  ```

  | Campo | Conteúdo |
  | :-- | :-- |
  | `script` | Nome do arquivo sem `.ps1`, o mesmo do nome do registro |
  | `args` | Os argumentos recebidos |
  | `pid` | `$PID` do `powershell.exe` que roda o script. É o PID do processo que a extensão abre, e é assim que ela reconhece os próprios jobs |
  | `inicio`, `fim` | ISO 8601 com fuso |
  | `log` | Caminho absoluto do `vivado.log` que o script vai escrever (onde a extensão lê a etapa), ou `null` se não há Vivado |
  | `fim`, `codigo` | Só aparecem quando o script termina |
- **Chamadas aninhadas** (o `build_sw` dentro do `run_tb`, `trocar_programa` ou `synth`) não criam registro
  próprio. Como reconhecer a chamada aninhada fica com você. Se usar uma variável de ambiente, não a
  deixe no terminal do usuário depois do script: um `.\scripts\x.ps1` roda no mesmo processo do terminal.
- **Limpeza:** ficam só os 20 registros mais recentes. Apague os mais velhos ao criar um novo, nunca o de
  um processo vivo. O código comum vai no `.ps1` da mudança 3.
- O registro não pode mudar o console nem o código de saída do script.
- **Teste:**
  - rode um `run_tb.ps1 tb_alu` e um `programar_placa.ps1 -Detect` e mostre os dois JSON;
  - mate um `-Detect` no meio com `taskkill /PID <pid> /T /F` e mostre o JSON sem `fim`.
- Sobe o MENOR.

**Fim do lote 2:** relatório e **pare**.

## Lote 3: mudanças 1 e 2

### Mudança 1: `synth.ps1 -Bitstream`

- Depois do route, roda o `write_bitstream`, que grava `build/synth/<tag>/top_core.bit`: síntese e `.bit`
  num passo, com o programa do `-App`.
- `-Bitstream` implica `-SaveDcp` (decidido em 09/12: a base nova também serve para trocas de programa
  depois). Junto com `-SynthOnly`, dá um erro claro.
- **Console:**
  - uma linha `bitstream: <caminho absoluto>` (a extensão já usa a regex `^bitstream: (.+\.bit)$` na
    troca);
  - gere o `.bit` mesmo com o timing violado (o código 1 continua querendo dizer "o timing viola, mas o
    run deu certo"); diga no relatório como ficou;
  - se o `write_bitstream` falhar, código 2.
- Se for simples, registre no `resumo.txt` uma linha `Bitstream: <caminho>` e o tempo do
  `write_bitstream`.
- **Teste:** uma síntese real com uma tag de teste. Leva minutos: rode em segundo plano e me avise antes.
  Só apague a tag de teste depois se eu pedir.
- Sobe o MENOR.

### Mudança 2: `programar_placa.ps1 -Base <tag>`

- Grava `build/synth/<tag>/top_core.bit`, o arquivo gerado pela mudança 1. Continua valendo: exatamente um
  de `<app>` / `-Run` / `-Bit` / `-Base`, ou o `-Detect`.
- `.bit` inexistente: o mesmo erro de hoje (`Bitstream nao encontrado: <caminho>`), com a dica de rodar
  `synth.ps1 -Tag <tag> -Bitstream`.
- **Teste:** sem placa, o script acha o `.bit` e sai com código 3. Gravar de verdade só com a placa
  ligada e com a minha confirmação.
- Sobe o MENOR.

**Fim do lote 3:** relatório.

## Relatório para a extensão (no fim de cada lote)

**Saídas reais:** salve a saída completa de cada caso novo ou alterado do jeito que a extensão a recebe.
Use `cmd /c "powershell -NoProfile -ExecutionPolicy Bypass -File <script> <args> > <arquivo> 2>&1"`, com
a raiz como pasta de trabalho, e não o `*>` do PowerShell 5.1, que grava em UTF-16. Grave em
`build\saidas-contrato\lote-N\` (fica fora do git, porque `build/` é ignorado). A sessão da extensão
copia esses arquivos para as fixtures dela.

**Formato:** escreva o relatório num bloco de código, para eu colar na sessão da extensão. Se você
conseguir mandar mensagem para outra sessão do Claude nesta máquina, mande para a sessão aberta em
`D:\valuc\tcc\riscv-vscode` e me avise.

```text
RELATÓRIO PARA A EXTENSÃO — lote N (mudanças ...)
Branch e commits: <branch>; <hash> <resumo> (um por linha)
Contrato: processador.json agora em <versão>; histórico em <arquivo>
Por mudança:
- Mudança X → versão <v>
  Uso: <linhas de comando novas>
  Console: <linhas novas ou alteradas, exatamente como saem>
  Arquivos: <arquivos novos ou alterados que a extensão pode ler, com o formato>
  Códigos de saída: <...>
  Variáveis de ambiente: <nomes e prioridade>
  Diferenças do pedido: <o que foi decidido diferente e por quê, ou "nenhuma">
Testes feitos: <comando → resultado, um por linha>
Saídas reais: <caminho de cada arquivo em build\saidas-contrato\lote-N\ e o caso que ele mostra>
Pendências: <o que ficou sem testar e por quê (ex.: precisa da placa)>
```

**O que acontece com o relatório:**

1. A sessão da extensão compara o relatório com o seu diff e as saídas reais.
2. Ela atualiza o `FLUXO_PROCESSADOR.md`, os parsers e os testes de lá.
3. Ela responde "confirmado" ou com ajustes, que eu trago para cá.
4. Se vierem ajustes, faça-os aqui antes do lote seguinte.
