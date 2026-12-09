# Comparativo com extensões existentes

Data: 2026-12-09 · Status: **aguardando decisão do usuário** · Plano: [`2026-12-09-plano-extensao.md`](2026-12-09-plano-extensao.md)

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
| A | **Seletor de app ativo + lista sempre atualizada** | X-HEEP, VHDL-VXS | Item na barra de status `App: leds`; clique abre um seletor (QuickPick) com todos os apps de `software/apps/`. A lista se atualiza sozinha quando uma pasta é criada ou apagada (watcher; o rascunho já tem um em `src/extension.ts:147`). As ações usam o app ativo, que fica salvo por workspace. A árvore Programas continua e marca o app ativo | Baixo | **Adicionar** | Pedido seu; deixa as ações a um clique sem escolher o app toda vez. O watcher só atualiza a lista, não dispara nada (respeita "nada roda ao salvar") | |
| B | App ativo segue o arquivo aberto | X-HEEP | Abrir `software/apps/leds/main.c` torna `leds` o app ativo | Baixo | **Não** | Briga com o seletor explícito (A): o app mudaria sem você perceber só por abrir um arquivo | |
| C | **Modo de execução + botão ▷ na barra de status** | X-HEEP | Barra: `App: leds` · `Modo: Simulação / Placa` · `▷`. O ▷ roda "Simular" (`tb_program -App`) ou "Programa → placa" (ação composta com a base selecionada), conforme o modo | Baixo | **Adicionar** | Junta A com as duas ações principais num clique, sem abrir o painel lateral | |
| D | Botões na barra de título do editor | Insper | Ao abrir um `.c` de um app, botões Simular/Placa no canto do editor | Baixo | **Não** | Duplica o ▷ da barra de status (C); mais um lugar para manter | |
| E | **Testbenches na aba Testing nativa** | X-HEEP | Os testbenches do `run_tb.ps1 -List` aparecem na aba Testing do VS Code: rodar um/todos, ícone PASS/FAIL, log do run em cada teste, "rodar só os que falharam" | Médio | **Adicionar** (no lugar da árvore Testbenches) | O VS Code já dá ícones, filtros e "rodar todos" prontos; menos código nosso que uma árvore própria. Continua só sob demanda | |
| F | **Ícone do último build em cada app** | X-HEEP | Na árvore Programas e no seletor: ✔ compilou, ✗ falhou, nada = não compilado nesta sessão | Baixo | **Adicionar** | Barato (sai do código de saída do job) e mostra na hora o que está quebrado | |
| G | Diagnóstico de falhas conhecidas | X-HEEP, FPGA Error Decoder | Mensagem explicando o erro: "programa não cabe na IMEM", "placa não encontrada" etc. | Médio | **Depois** | A detecção tem que vir dos scripts (mensagem padronizada no `.ps1`), senão viramos reimplementação; pedir a mudança no processador quando aparecer o caso | |
| H | **Verificar ambiente** | X-HEEP, Insper | Comando "RISC-V: Verificar ambiente": confere se os caminhos configurados de Vivado, gcc e TeX Live existem e mostra o que falta | Baixo | **Adicionar** | Evita erro confuso na primeira execução; só testa a existência dos executáveis das configurações | |
| I | Aviso de `.bit`/troca desatualizada | VHDL-VXS, Insper | Ao gravar, avisar se o `.bit` é mais velho que os `.mem` do app | Baixo | **Já no plano** (Riscos) | Já previsto: comparar datas antes da troca por `-Run` | |
| J | Resumo de timing das implementações | cosgroma, VHDL-VXS | WNS/Fmax por base | — | **Já no plano** | Árvore Bases + webview de comparação (F1/F2) | |
| K | **Mostrar o comando antes de rodar** | cosgroma | Primeira linha de cada job no output channel: o comando `powershell ... -File script.ps1 args` completo | Muito baixo | **Adicionar** | Dá para repetir no terminal e depurar; é uma linha de código | |
| L | Guardar logs da extensão em pasta própria | Insper | `logs/` com a saída de cada job | Baixo | **Não** | Os scripts já gravam logs e `resumo.txt`; o output channel basta | |
| M | Criar app novo a partir de modelo | X-HEEP, Insper | Botão `+` em Programas: pede o nome e cria `software/apps/<nome>/` | Médio | **Depois** | Precisa de um script `novo_app.ps1` (ou modelo) no processador, para a lógica ficar lá; o watcher (A) já mostra o app novo | |
| N | Abrir forma de onda da simulação | X-HEEP, VHDL-VXS | Botão "Abrir ondas" depois de simular | Médio | **Depois** | Depende do formato que o `tb_program` gera (`.wdb` do XSim abre só no Vivado); avaliar quando precisar | |
| O | Mapa de memória / periféricos | X-HEEP | Árvore com regiões de memória e registradores | Alto | **Não** | Fora do escopo (§11 do FLUXO); a documentação do processador já cobre | |
| P | Debug com GDB | X-HEEP | Breakpoints no C rodando no processador | Muito alto | **Não** | O processador não tem módulo de debug; fora do escopo do TCC | |
| Q | Suporte à linguagem HDL (lint, navegação) | Digital IDE, TerosHDL | — | — | **Não** (usar as existentes) | Já existe e é maduro: indicar no README uma extensão de Verilog (ex.: `mshr-h.VerilogHDL` com lint `xvlog`) para usar junto | |
| R | Dev Container / acesso remoto por SSH | Insper | — | Alto | **Não** | Uso individual, no Windows, com a placa na mesma máquina | |
| S | **Salvar arquivos antes de rodar** | Insper | Antes de compilar/simular/sintetizar, salvar todos os editores abertos | Muito baixo | **Adicionar** | Garante que o job usa o que está na tela, mesmo com o salvamento automático por atraso | |

## 3. Resumo da recomendação

- **Adicionar (7):** A, C, E, F, H, K, S. Entram na F1 do plano; E substitui a árvore Testbenches e
  pode ficar na F1 ou na F2, conforme o tamanho.
- **Depois (3):** G, M, N. Dependem de mudanças nos scripts do processador ou de uso real.
- **Não (7):** B, D, L, O, P, Q, R.
- **Já no plano (2):** I, J.

## 4. Decisão final do usuário

Aprovado para adicionar ao plano: _(preencher com as letras, ex.: A, C, E)_

Observações:

Depois da decisão, atualizar o [plano](2026-12-09-plano-extensao.md) (Decisões, Arquitetura e Fases).
