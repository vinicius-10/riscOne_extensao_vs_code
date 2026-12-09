# Comparativo com extensões existentes

Data: 2026-12-09 · Status: **decidido em 09/12** · Plano: [`2026-12-09-plano-extensao.md`](2026-12-09-plano-extensao.md)

Pesquisa no Marketplace do VS Code, no GitHub e na web (09/12/2026) por extensões parecidas com a
nossa. Nenhuma faz o que planejamos (processador próprio + Vivado no Windows + bases `.dcp` + scripts
`.ps1`), mas algumas têm ideias que valem trazer. A seção 1 avalia cada extensão; a seção 2 lista as
ideias candidatas, com a minha recomendação e um campo para a sua decisão.

## 1. Extensões analisadas

| Extensão | Onde | O que faz | Pontos positivos | Pontos negativos | O que aproveitar |
| :-- | :-- | :-- | :-- | :-- | :-- |
| **X-HEEP IDE (Alpha)** | Marketplace (`luigigiuffrida98.x-heep-ide-alpha`) | Desenvolvimento de software para o SoC RISC-V X-HEEP: apps, build, simulação, FPGA, debug | UX mais bem resolvida de todas: lista de apps, status bar com app ativo + modo (simulação/FPGA) + botão ▷; ícone de estado do build; erros no painel Problemas; apps viram testes na aba Testing; verificação do ambiente | Só Linux/macOS (Windows via WSL); amarrado ao X-HEEP (Make, Verilator, OpenOCD); grande e complexa | Seletor de app, modo de execução, botão ▷, aba Testing, verificar ambiente (ideias A, C, E, F, H) |
| **Insper RISC-V Live** | GitHub (`insper-riscv/VSCode`) | Botões para programar um RV32 de faculdade em C/Rust: gravar FPGA, atualização rápida, simular | Mesma arquitetura que a nossa: extensão em repositório separado e lógica num SDK do processador; salva os arquivos antes de rodar; bloqueia ações sobrepostas | Quartus/Intel, Linux, Docker/Dev Container; só 3 botões no editor, sem árvores nem comparação de implementações | Confirma a decisão "lógica nos scripts"; salvar antes de rodar (ideia S) |
| **Vivado for VS Code** | Marketplace (`La-Theresa.vivado-for-vscode`) | Projetos Vivado, diagnósticos, síntese/implementação, simulação, gravação | Windows + Vivado (2018.3), mesmo ambiente que o nosso | Preview ("não recomendado para uso sério"); trabalha sobre o `.xpr`, que nós não podemos escrever; build exige Rust | Nada específico; serve de referência de como chamar o `hw_server` |
| **cosgroma/vscode-vivado** | GitHub | Descobre `.xpr`, árvore de fontes/runs/relatórios, síntese/bitstream via Tcl, erros no Problems | Resumo de timing/utilização na árvore; mostra o Tcl gerado antes de rodar | Genérico (projeto Vivado comum); começou como extensão de HLS; muita coisa ainda no roadmap | Mostrar o comando antes de rodar (ideia K); resumo de timing (já no plano) |
| **VHDL-VXS** | Marketplace (`excubitor.vhdl-vxs`) | Compilar, gravar e simular projeto Vivado; gera testbench VHDL | Tudo pela status bar (projeto, top, testbench); pergunta se quer compilar quando o `.bit` está desatualizado | Só VHDL; depende do `.xpr`; ondas por extensão de terceiros | Seletores na status bar (ideia A); aviso de `.bit` desatualizado (ideia I) |
| **Digital IDE** / **TerosHDL** | Marketplace (62 mil / 170 mil instalações) | Ferramentas completas de HDL: linguagem, lint, netlist, simulação, Vivado | Maduras, muito usadas, boa navegação no RTL | Enormes; fluxo próprio de projeto; não conhecem nosso processador | Não copiar: usar ao lado da nossa para editar o RTL (ideia Q) |
| **MFSC – My First Soft Core** | GitHub (TCC do Imperial College) | Rodar C num soft-core na FPGA em poucos cliques | Mesma proposta de TCC | Só Lattice ECP5; abandonado desde 2023 | Nada além da referência |
| **RISC-V Toolchain** | Marketplace (`ranaumarnadeem.riscv-toolchain`) | Compilar C para RISC-V via Docker, desmontar, gerar `.bin` | Sidebar simples de build | Não conhece processador nem placa; exige Docker | Nada (nosso `build_sw` já faz isso) |

## 2. Ideias candidatas

Legenda da recomendação: **Adicionar** (entra no plano), **Depois** (vale, mas fora das fases atuais),
**Não** (não vale a pena). "Já no plano" marca o que o plano atual já cobre.

Para decidir, marque na última coluna `Sim` ou `Não` (ou escreva uma observação).

| # | Ideia | Inspirada em | Como ficaria na nossa | Custo | Recomendação | Motivo | Decisão do usuário |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| A | **Seletor de app ativo + lista sempre atualizada** | X-HEEP, VHDL-VXS | Item na barra de status `App: leds`; clique abre um seletor (QuickPick) com todos os apps de `software/apps/`. A lista se atualiza sozinha quando uma pasta é criada ou apagada (watcher; o rascunho já tem um em `src/extension.ts:147`). As ações usam o app ativo, que fica salvo por workspace. A árvore Programas continua e marca o app ativo | Baixo | **Adicionar** | Pedido seu; deixa as ações a um clique sem escolher o app toda vez. O watcher só atualiza a lista, não dispara nada (respeita "nada roda ao salvar") || **Sim** |
| B | App ativo segue o arquivo aberto | X-HEEP | Abrir `software/apps/leds/main.c` torna `leds` o app ativo | Baixo | **Não** | Briga com o seletor explícito (A): o app mudaria sem você perceber só por abrir um arquivo || Não |
| C | **Modo de execução + botão ▷ na barra de status** | X-HEEP | Barra: `App: leds` · `Modo: Simulação / Placa` · `▷`. O ▷ roda "Simular" (`tb_program -App`) ou "Programa → placa" (ação composta com a base selecionada), conforme o modo | Baixo | **Adicionar** | Junta A com as duas ações principais num clique, sem abrir o painel lateral || **Sim** |
| D | Botões na barra de título do editor | Insper | Ao abrir um `.c` de um app, botões Simular/Placa no canto do editor | Baixo | **Não** | Duplica o ▷ da barra de status (C); mais um lugar para manter || Não |
| E | **Testbenches na aba Testing nativa** | X-HEEP | Os testbenches do `run_tb.ps1 -List` aparecem na aba Testing do VS Code: rodar um/todos, ícone PASS/FAIL, log do run em cada teste, "rodar só os que falharam" | Médio | **Adicionar** (no lugar da árvore Testbenches) | O VS Code já dá ícones, filtros e "rodar todos" prontos; menos código nosso que uma árvore própria. Continua só sob demanda || **Sim** |
| F | **Ícone do último build em cada app** | X-HEEP | Na árvore Programas e no seletor: ✔ compilou, ✗ falhou, nada = não compilado nesta sessão | Baixo | **Adicionar** | Barato (sai do código de saída do job) e mostra na hora o que está quebrado || **Sim** |
| G | Diagnóstico de falhas conhecidas | X-HEEP, FPGA Error Decoder | Mensagem explicando o erro: "programa não cabe na IMEM", "placa não encontrada" etc. | Médio | **Depois** | A detecção tem que vir dos scripts (mensagem padronizada no `.ps1`), senão viramos reimplementação; pedir a mudança no processador quando aparecer o caso || **Sim, só a parte de memória** (ver G1); o resto fica para depois |
| H | **Verificar ambiente** | X-HEEP, Insper | Comando "RISC-V: Verificar ambiente": confere se os caminhos configurados de Vivado, gcc e TeX Live existem e mostra o que falta | Baixo | **Adicionar** | Evita erro confuso na primeira execução; só testa a existência dos executáveis das configurações || **Sim, automático**: conferir antes de cada job só a ferramenta que ele usa (ver H1) |
| I | Aviso de `.bit`/troca desatualizada | VHDL-VXS, Insper | Ao gravar, avisar se o `.bit` é mais velho que os `.mem` do app | Baixo | **Já no plano** (Riscos) | Já previsto: comparar datas antes da troca por `-Run` || **Sim** |
| J | Resumo de timing das implementações | cosgroma, VHDL-VXS | WNS/Fmax por base | — | **Já no plano** | Árvore Bases + webview de comparação (F1/F2) || **Sim** |
| K | **Mostrar o comando antes de rodar** | cosgroma | Primeira linha de cada job no output channel: o comando `powershell ... -File script.ps1 args` completo | Muito baixo | **Adicionar** | Dá para repetir no terminal e depurar; é uma linha de código || **Sim**, com linhas de separação antes e depois (ver K1) |
| L | Guardar logs da extensão em pasta própria | Insper | `logs/` com a saída de cada job | Baixo | **Não** | Os scripts já gravam logs e `resumo.txt`; o output channel basta || Não |
| M | Criar app novo a partir de modelo | X-HEEP, Insper | Botão `+` em Programas: pede o nome e cria `software/apps/<nome>/` | Médio | **Depois** | Precisa de um script `novo_app.ps1` (ou modelo) no processador, para a lógica ficar lá; o watcher (A) já mostra o app novo || Não |
| N | Abrir forma de onda da simulação | X-HEEP, VHDL-VXS | Botão "Abrir ondas" depois de simular | Médio | **Depois** | Depende do formato que o `tb_program` gera (`.wdb` do XSim abre só no Vivado); avaliar quando precisar || Não |
| O | Mapa de memória / periféricos | X-HEEP | Árvore com regiões de memória e registradores | Alto | **Não** | Fora do escopo (§11 do FLUXO); a documentação do processador já cobre || Não |
| P | Debug com GDB | X-HEEP | Breakpoints no C rodando no processador | Muito alto | **Não** | O processador não tem módulo de debug; fora do escopo do TCC || Não |
| Q | Suporte à linguagem HDL (lint, navegação) | Digital IDE, TerosHDL | — | — | **Não** (usar as existentes) | Já existe e é maduro: indicar no README uma extensão de Verilog (ex.: `mshr-h.VerilogHDL` com lint `xvlog`) para usar junto || Não |
| R | Dev Container / acesso remoto por SSH | Insper | — | Alto | **Não** | Uso individual, no Windows, com a placa na mesma máquina || Não |
| S | **Salvar arquivos antes de rodar** | Insper | Antes de compilar/simular/sintetizar, salvar todos os editores abertos | Muito baixo | **Adicionar** | Garante que o job usa o que está na tela, mesmo com o salvamento automático por atraso || Não: dificilmente algo fica sem salvar antes de testar |
| T | **Configuração inicial do projeto (editável depois)** | Ideia do usuário (09/12); VHDL-VXS e fpga-go também pedem para escolher o `.xpr` | Ver detalhes na seção 2.1 | Baixo (parte 1) / médio (parte 2) | **Adicionar** a parte 1; parte 2 **Depois** | Parte 1 tira caminhos fixos da extensão e deixa tudo visível e editável. Parte 2 só faz sentido se o processador mudar de lugar algum dia || **Sim, partes 1 e 2 agora**: poder trocar facilita reestruturar as pastas de novo |
| U | **Indicador de placa conectada na barra de status** | Ideia do usuário (09/12); X-HEEP confere placa e adaptador antes de rodar | Ver detalhes na seção 2.2 | Baixo (parte 1) / baixo, com mudança no script (parte 2) | **Adicionar** as duas partes | Mostra antes de gravar se a placa está lá, sem abrir o Vivado à toa || **Sim, as duas partes** |
| V | **Versão do contrato dos scripts (em vez de atualizar arquivos sozinha)** | Ideia do usuário (09/12): a extensão baixar/atualizar os scripts sozinha | Ver detalhes na seção 2.3 | Baixo (extensão) + um arquivo novo no processador | **Adicionar** a verificação de versão; **Não** à atualização automática | Avisa quando extensão e scripts não combinam, sem sobrescrever nada no repositório do processador || **Sim** |
| W | **Repetir a última ação (com atalho)** | Comum em IDEs (ex.: "Run last task") | Comando "RISC-V: Repetir última ação" com atalho de teclado (ex.: `Ctrl+Alt+R`): roda de novo o último job com os mesmos argumentos (compilar/simular/gravar o mesmo app, o mesmo testbench) | Muito baixo | **Adicionar** | No ciclo "edita o C → simula de novo" é o clique que mais se repete; a fila de jobs já guarda o último comando | Não precisa |
| X | **Tempo do job e estimativa pela última vez** | X-HEEP (mostra o estado do build na barra) | O item do job na barra mostra o tempo decorrido (`$(sync~spin) synth 3:12 / ~7 min`); a estimativa é a duração da última execução do mesmo script, guardada pela extensão | Baixo | **Adicionar** | Síntese e implementação levam minutos; saber quanto falta ajuda a decidir se espera ou faz outra coisa | **Sim**, junto com Y (a estimativa usa também as execuções feitas pelo terminal) |
| Y | **Indicador de atividade: o que está rodando, em que etapa e se travou (inclusive pelo terminal)** | Ideia do usuário (09/12) | Ver detalhes na seção 2.4 | Baixo (parte 1) / baixo, com mudança nos scripts (parte 2) | **Adicionar** as duas partes | Hoje os scripts do Vivado ficam minutos sem imprimir nada no console (o progresso só vai para o `vivado.log`); sem isso não dá para saber se travou | **Sim, as duas partes** |

### Detalhes das decisões de 09/12

**G1: memória do programa (aprovado).** O `build_sw.ps1` **já bloqueia** programa que não cabe: se o código
passa de 4096 B (IMEM), ou se dados + bss deixam menos de 256 B para a pilha (DMEM de 1024 B), ele sai
com erro e não gera os `.mem` (FLUXO §3). Como `trocar_programa.ps1` e `run_tb.ps1 tb_program -App`
compilam pelo `build_sw`, a ação composta para antes de gravar. O que a extensão acrescenta:

- **Ocupação de cada app**: da última linha do build (`<app>: codigo 1234 B / 4096 B, dados 56 B,
  dados+bss ate 0x1A0`), mostrar no tooltip do app e no seletor (A), por exemplo
  `IMEM 30% · DMEM 41% (pilha 256 B)`, com aviso a partir de ~90%.
- **Mensagem clara quando não cabe**: notificação "Programa não cabe na IMEM: 5000 B de 4096 B" em vez de
  só "falhou (código 1)", lida do `Write-Error` do script. A regra de quanto cabe continua no script.
- **A confirmar no teste da F1:** que o `tb_program -App` também para quando o `build_sw` falha.

**H1: verificação automática (aprovado).** Sem comando separado: antes de cada job, a extensão confere
só a ferramenta que aquele job usa (compilar → gcc; síntese, testbench, troca e gravação → Vivado;
TeX Live só para o que usar LaTeX). Se o executável configurado não existe, não roda o job e mostra
"Vivado não encontrado em `<caminho>`", com o botão "Abrir configurações". A versão do contrato (V)
continua sendo conferida uma vez, ao abrir.

**K1: formato do comando no output channel (aprovado).** Uma linha em branco e um separador antes e
depois, para destacar o início de cada job:

```text

----------------------------------------------------------------
> powershell -NoProfile -ExecutionPolicy Bypass -File scripts\run_tb.ps1 tb_program -App leds
----------------------------------------------------------------

(saída do script)
```

### 2.1 Detalhes da ideia T: configuração inicial do projeto

**Pedido:** na primeira vez que a extensão abre num repositório, escolher o projeto do Vivado (arquivo
`.xpr`) e a pasta dos apps. A partir do `.xpr` saem as pastas derivadas, como `<nome>.runs/` (rotas de
implementação da GUI). Poder editar isso depois, por exemplo pela barra de status.

**Parte 1: escolher, guardar e editar (recomendo adicionar na F1)**

- **Primeira abertura:** se o workspace ainda não tem a configuração, a extensão procura os `.xpr` da
  pasta. Achou um só (o caso de hoje, `vivado/processador_riscV.xpr`): já sugere esse e pede só a
  confirmação. Achou vários ou nenhum: abre um seletor de arquivo. Depois pergunta a pasta dos apps,
  já sugerindo `software/apps/` se ela existir.
- **Onde fica guardado:** nas configurações do workspace (`.vscode/settings.json` da pasta do
  processador), como `riscv.projetoVivado` e `riscv.pastaApps`, com caminhos relativos à raiz.
- **Derivados do `.xpr`:** pasta das implementações da GUI = `<pasta do .xpr>/<nome>.runs/`, e a
  estratégia de cada `impl_N` lida dentro do `.xpr` (só leitura, como manda o FLUXO §8).
- **Onde editar depois (três caminhos, todos simples):**
  1. **Barra de status:** um item `⚙ processador_riscV` (nome do `.xpr`); o clique abre um menu com
     "Trocar projeto do Vivado…", "Trocar pasta dos apps…" e "Abrir configurações".
  2. **Comando** "RISC-V: Configurar projeto" na paleta de comandos (refaz as perguntas da primeira
     abertura).
  3. **Tela de Configurações** do VS Code (aba Workspace, busca "riscv"), junto com os caminhos do
     Vivado, gcc e TeX Live.
- **Ativação:** hoje o plano só ativa a extensão se existir `vivado/*.xpr`. Passa a ativar se houver
  qualquer `.xpr` ou `scripts/run_tb.ps1` na pasta, e a configuração define o resto.

**Limitação importante (por isso a parte 2):** os scripts do processador têm esses caminhos fixos:
`trocar_programa.ps1` e `programar_placa.ps1` usam `vivado\processador_riscV.runs\<Run>`, e
`build_sw.ps1`, `run_tb.ps1` e `synth.ps1` usam `software/apps/<app>`. Se você escolher outro `.xpr` ou
outra pasta de apps, a extensão listaria uma coisa e os scripts usariam outra. Na parte 1, a extensão
**avisa** quando a escolha é diferente do que os scripts usam ("os scripts ainda usam
`software/apps`; a lista vai mostrar outra pasta, mas compilar vai falhar") em vez de fingir que
funciona.

**Parte 2: os scripts aceitarem outros caminhos** (recomendei deixar para depois; **aprovada agora**
pelo usuário em 09/12, para facilitar reestruturar as pastas no futuro)

- Mudança **no repositório do processador** (regra do `CLAUDE.md`): parâmetro ou variável de ambiente
  para a pasta de runs e a pasta de apps (ex.: `RISCV_RUNS_DIR`, `RISCV_APPS_DIR`, como já é feito com
  `VIVADO_BIN`), com o padrão atual quando não definidos. A extensão passaria a repassar a configuração
  aos scripts, e o aviso da parte 1 sai.
- Só vale se o projeto mudar de nome/lugar ou se a extensão for usada com outro processador. Hoje há um
  único `.xpr` e uma única pasta de apps.

### 2.2 Detalhes da ideia U: indicador de placa conectada

**Pedido:** um item na barra de status que mostre se a placa foi reconhecida.

**O que já existe:** `programar_placa.ps1 -Detect` (FLUXO §8) confere a placa pelo JTAG. Sai com
código 0 e a linha `placa encontrada (...)` quando acha a placa, ou com código 3 e
`Placa nao encontrada.` quando não acha. O problema é que ele abre o Vivado e leva 15–20 s; o próprio
FLUXO diz para não rodar em laço.

**Proposta em dois níveis:**

| Nível | Como confere | Tempo | Quando roda | O que garante |
| :-- | :-- | :-- | :-- | :-- |
| Rápido (USB) | Procura o adaptador USB-JTAG da Nexys A7 entre os dispositivos do Windows (chip FTDI, fabricante `VID_0403`) | menos de 1 s | Ao abrir a extensão, a cada ~10 s e quando a janela ganha foco | O cabo está ligado e a placa energizada |
| Completo (JTAG) | `programar_placa.ps1 -Detect` | 15–20 s | Só sob demanda (clique no item) e antes de gravar | O Vivado enxerga o FPGA pelo JTAG |

**Na barra de status** (ao lado do app ativo):

- `$(plug) Placa: ligada`: USB encontrado, JTAG ainda não conferido.
- `$(check) Placa: ok`: o `-Detect` confirmou (fica assim até o USB sumir).
- `$(circle-slash) Placa: desligada`: USB não encontrado.
- `$(sync~spin) Placa: verificando…`: `-Detect` rodando.
- **Clique:** roda o `-Detect` (entra na fila de jobs do Vivado). Tooltip: o resultado e a hora da
  última conferência.
- **Antes de gravar:** se o nível rápido diz "desligada", avisar e não abrir o Vivado ("Placa não
  encontrada no USB. Gravar mesmo assim?").

**Parte 1 (sem mexer no processador):** o item com o nível completo, só sob demanda e no resultado de
cada gravação (código 3 = desligada).

**Parte 2 (nível rápido):** a conferência do USB é lógica de detecção da placa, então, pela regra do
`CLAUDE.md`, ela fica num script do processador: por exemplo `programar_placa.ps1 -Detect -Rapido`
(consulta os dispositivos USB pelo PowerShell, sem abrir o Vivado; código 0 ou 3, como hoje). A extensão
só chama e mostra. Mudança pequena, feita no repositório do processador e documentada no FLUXO §8.

**A confirmar:** a identificação exata do adaptador (fabricante e produto USB, ex.:
`VID_0403&PID_6010`) com a placa ligada. Ela não estava conectada quando consultei a lista de
dispositivos em 09/12.

### 2.3 Detalhes da ideia V: versão do contrato dos scripts

**Pedido original:** se a pasta não existir ou algum arquivo estiver desatualizado, a extensão pegar os
scripts do GitHub dela e atualizar sozinha.

**Por que não atualizar sozinha:**

- Os scripts fazem parte do processador: dependem do RTL, dos `.mem`, do `.xpr` e do Tcl daquela
  versão. Uma cópia baixada pode não combinar com o resto da pasta.
- Duas fontes da verdade: a extensão sobrescreveria edições suas, e o git mostraria mudanças que você
  não fez.
- Contraria a regra do `CLAUDE.md`: a extensão não edita o repositório do processador.
- Sem a pasta do processador não há RTL nem projeto; baixar só os scripts não resolve. O certo é clonar
  o repositório do processador.

**No lugar: número de versão do contrato, no padrão SemVer (`MAIOR.MENOR.CORREÇÃO`, ex.: `2.3.1`)**

O padrão da indústria ([Semantic Versioning 2.0.0](https://semver.org/lang/pt-BR/)) diz o tamanho da
mudança pelo número que sobe. Aplicado ao contrato entre a extensão e os scripts:

| Parte | Sobe quando… | Exemplos no nosso caso | Efeito na extensão |
| :-- | :-- | :-- | :-- |
| **MAIOR** (`2`.3.1 → `3`.0.0) | Mudança **incompatível**: quem usava o contrato antigo quebra | Renomear ou remover um script ou parâmetro; mudar o formato de uma linha que a extensão lê (`placa encontrada`, PASS/FAIL, `resumo.txt`); mudar o significado de um código de saída; mudar pastas de saída | Versão MAIOR diferente da que ela conhece: **bloqueia** as ações e pede para atualizar a extensão ou o processador |
| **MENOR** (2.`3`.1 → 2.`4`.0) | **Novidade compatível**: o que existia continua igual | Parâmetro novo opcional (`-Detect -Rapido`), script novo, campo novo no `resumo.txt`, preset novo do `synth.ps1` | Funciona; recursos que pedem uma MENOR maior ficam **desativados**, com a dica "precisa dos scripts 2.4 ou mais novos" |
| **CORREÇÃO** (2.3.`1` → 2.3.`2`) | **Correção** sem mudar a interface | Corrigir um bug, mensagem de log, desempenho, comentário | Nenhum; nem precisa avisar |

Ao subir uma parte, as da direita voltam a zero (2.3.1 → 2.4.0 → 3.0.0). Mudanças só no RTL ou nos
programas C, que não mexem na interface dos scripts, **não** mudam o número.

**Como fica:**

1. **No processador** (mudança feita lá, com o `CLAUDE.md` de lá): um arquivo `scripts/VERSAO_CONTRATO`
   com uma linha só, ex.: `1.0.0` (a primeira versão, a do contrato documentado hoje no FLUXO). Quem
   muda um script atualiza o número junto, pela tabela acima, e anota no FLUXO o que mudou.
2. **No `docs/FLUXO_PROCESSADOR.md`:** uma seção "Versão do contrato" com o número atual e um histórico
   curto (`1.1.0 — programar_placa.ps1 -Detect -Rapido`).
3. **Na extensão:** uma constante com a faixa suportada (ex.: `>=1.0.0 <2.0.0`, a mesma MAIOR) e, por
   recurso, a MENOR mínima. Ao abrir, ela lê o arquivo e:
   - arquivo ausente: trata como `1.0.0` e avisa uma vez ("scripts sem versão do contrato");
   - MAIOR diferente: bloqueia e explica o que atualizar;
   - MENOR menor que a de um recurso: desativa só esse botão, com a dica;
   - tudo certo: mostra a versão no tooltip da barra de status (a ideia H virou conferência automática, sem comando).
4. **Opcional:** botão "Atualizar processador" que roda `git pull` na pasta do processador, só ao
   clicar e só se não houver mudanças locais. Os arquivos continuam vindo do próprio repositório.

A extensão em si também segue SemVer no `package.json` (sua própria versão, separada da do contrato).

### 2.4 Detalhes da ideia Y: indicador de atividade

**Pedido:** algo que mostre que um script está rodando e o que ele está fazendo, para saber se travou.
Deve aparecer também quando o script é rodado direto no terminal (por você ou pelo Claude).

**Problema que encontrei nos scripts:** `synth.ps1`, `trocar_programa.ps1`, `programar_placa.ps1` e
`run_tb.ps1` abrem o Vivado com `Start-Process` e esperam ele terminar. Nesse tempo (de segundos a
dezenas de minutos) o console fica parado: o progresso só vai para o `vivado.log` da pasta de saída
(ex.: `build/synth/<tag>/vivado.log`, `build/placa/vivado.log`). Então nem o output channel da extensão
mostraria movimento. O indicador precisa ler esse log enquanto ele cresce.

**Na barra de status** (o mesmo item do job, que já tinha o cancelar e ganha o tempo da ideia X):

- Rodando: `$(sync~spin) synth · route_design · 4:12 / ~7 min`, com `· terminal` quando o job não foi
  aberto pela extensão.
- Sem atividade: se o `vivado.log` (ou a saída) não muda há mais de N minutos (configuração, padrão 3),
  vira `$(warning) synth · sem atividade há 3:40`. Não mata nada sozinho; só avisa.
- Processo morto sem ter terminado (fechou o terminal, travou e foi morto): `$(error) synth interrompido`.
- **Tooltip:** script e argumentos, quem iniciou (extensão ou terminal), PID, início, etapa atual e a
  última linha do log com o horário.
- **Clique:** menu com "Ver log ao vivo" (abre o `vivado.log` e acompanha o fim), "Ver saída" e
  "Cancelar" (mata a árvore do processo com `taskkill /T /F`; para jobs do terminal pede confirmação).
- Mais de um job ao mesmo tempo (ex.: compilação + síntese): um item resume (`2 jobs`) e o clique lista
  cada um.

**Etapa atual:** tirada das linhas padrão do próprio Vivado no `vivado.log` (`Starting synth_design`,
`Starting Placer Task`, `Starting Routing Task`, `write_bitstream`, e as `PLACA:`/`TROCA:` que os Tcl
já escrevem). É leitura de saída, como os outros parsers; as regex vão para o FLUXO.

**Parte 1 (sem mexer no processador): jobs abertos pela extensão.** A extensão sabe a pasta de saída de
cada script, então acompanha o `vivado.log` dela e o próprio processo. Já resolve "está fazendo algo
ou travou?" para tudo que você rodar pelos botões.

**Parte 2 (mudança nos scripts): jobs rodados pelo terminal.** Pela regra do `CLAUDE.md`, quem sabe que
está rodando é o script, então ele avisa:

- Cada script, ao começar, cria `build/execucoes/<script>-<pid>.json` com `script`, `args`, `pid`,
  `inicio` e `log` (caminho do `vivado.log` que vai usar). Ao terminar (bloco `finally`, também em erro),
  grava `fim` e `codigo`. Um arquivo `.ps1` comum, chamado por todos os scripts, evita repetir código.
- A extensão observa a pasta (watcher, sem ficar consultando processos) e mostra o job igual aos dela,
  com `· terminal`. Se o PID não existe mais e não há `fim`, mostra "interrompido".
- **Bônus:** a fila da extensão passa a saber que há um Vivado rodando pelo terminal e espera (ou avisa)
  antes de abrir outro na mesma pasta de saída. As durações que terminam viram a estimativa da ideia X,
  inclusive as do terminal.
- Arquivos de jobs terminados são apagados pelo próximo script (ou ficam só os últimos 20), para a pasta
  não crescer.

## 3. Resumo da recomendação (antes da decisão)

- **Adicionar (10):** A, C, E, F, H, K, S, T (parte 1), U (parte 1 na F1; parte 2 depois que o
  processador ganhar o `-Detect -Rapido`), V (verificação de versão; o `VERSAO_CONTRATO` é criado no
  processador). Entram na F1 do plano; E substitui a árvore
  Testbenches e pode ficar na F1 ou na F2, conforme o tamanho. T (parte 1) vem primeiro, porque as
  outras leem a configuração dela.
- **Depois (4):** G, M, N, T (parte 2). Dependem de mudanças nos scripts do processador ou de uso real.
- **Não (7):** B, D, L, O, P, Q, R; e, dentro de V, a atualização automática dos scripts.
- **Já no plano (2):** I, J.

## 4. Decisão final do usuário

Decidido em 09/12/2026 (coluna "Decisão do usuário" da seção 2):

- **Aprovado:** A, C, E, F, G (só a memória, G1), H (automático, H1), I, J, K (com separadores, K1),
  T (partes 1 e 2), U (partes 1 e 2), V.
- **Recusado:** B, D, L, M, N, O, P, Q, R, S.
- **Aprovado depois (09/12):** X e Y (partes 1 e 2).
- **Recusado depois (09/12):** W.

**Mudanças que isso pede no repositório do processador** (feitas lá, com o `CLAUDE.md` de lá, e
documentadas no FLUXO): variáveis de pasta de runs e de apps (T parte 2), `programar_placa.ps1 -Detect
-Rapido` (U parte 2), o arquivo `scripts/VERSAO_CONTRATO` (V) e o arquivo de
execução em `build/execucoes/` (Y parte 2). Somam-se às mudanças 1 e 2 já previstas
no plano.

Observações:

Levado para o [plano](2026-12-09-plano-extensao.md) em 09/12/2026 (Decisões, Arquitetura, Fases e mudanças nos scripts).
