# Plano da extensão do VS Code para o processador RISC-V

Data: 2026-12-09 · Status: **F0 a F6 concluídas; mudanças 1 a 8 feitas no processador (contrato 1.8.0); teste final da extensão instalada aprovado em 10/12 ([roteiro](2026-12-10-teste-final.md)). Ajustes de usabilidade ficaram para depois ([lista](2026-12-10-usabilidade.md)).** · Contrato com os scripts: [`../FLUXO_PROCESSADOR.md`](../FLUXO_PROCESSADOR.md) · Ideias vindas de outras extensões: [`2026-12-09-comparativo-extensoes.md`](2026-12-09-comparativo-extensoes.md)

## Objetivo e critério de pronto

Parar de digitar comandos para o trabalho do dia a dia com o processador: levar um programa até a
placa, simular um programa e rodar os testbenches do RTL. Escolher a rota de implementação (base do
`synth.ps1` ou `impl_N` da GUI) na hora de gerar o bitstream, e comparar as bases. Saber a qualquer
momento o que está rodando, em que etapa, e se travou, mesmo quando o script foi chamado pelo terminal.

**Pronto quando** (por fase, ver abaixo) as ações da fase funcionam no Extension Development Host com o
repositório real, os parsers passam nos testes com saídas reais e o `.vsix` instala e roda no VS Code
normal.

## Decisões (dúvida → escolha → motivo)

As letras entre parênteses são as ideias do [comparativo](2026-12-09-comparativo-extensoes.md), onde
estão os detalhes.

| Dúvida | Escolha | Motivo |
| :-- | :-- | :-- |
| Projeto separado ou dentro do processador | Separado (`D:\valuc\tcc\riscv-vscode`, git próprio) | Ecossistema Node/TS não polui o repositório do RTL (público) |
| Onde fica a lógica | Nos scripts `.ps1` do processador; a extensão só descobre, chama e mostra | Um só lugar para o fluxo: terminal, Claude e extensão fazem igual |
| Ações a um clique | Programa → placa, simular programa, testbenches do RTL | Escolha do usuário (09/12) |
| Interface | **Híbrida**: barra de status e árvores no painel lateral para escolher/disparar; painel web (webview) para resultados e comparação | Escolha do usuário (09/12) |
| Rota de implementação | **As duas**: bases do `synth.ps1` (presets de diretivas) e `impl_N` da GUI | Escolha do usuário (09/12) |
| Extras | Síntese + `.bit` num passo; comparar bases | Escolha do usuário (09/12). Fora: gravar na flash, TCC |
| Rascunho de 09/12 (`src/*.ts`, 969 linhas, sem revisão) | Guardado como referência na tag `rascunho-2026-12-09`; trechos aproveitados só depois de revisados (ver "Revisão do rascunho (F0)") | Escolha do usuário (09/12) |
| `synth.ps1 -Bitstream` salva o checkpoint? | Sim: `-Bitstream` implica `-SaveDcp` | A base nova também serve para trocas de programa depois (usuário, 09/12) |
| Testbenches rodam ao salvar um `.sv`? | Não: só sob demanda | O VS Code do usuário salva automaticamente; rodar ao salvar falharia no meio das edições (usuário, 09/12) |
| Projeto do Vivado e pasta dos apps | Escolhidos na primeira abertura (sugere o único `.xpr` e `software/apps/`), guardados no `.vscode/settings.json` do processador e editáveis pela barra de status, por comando e pelas Configurações; os scripts passam a aceitar esses caminhos (T) | Facilitar reestruturar as pastas no futuro (usuário, 09/12) |
| Qual app as ações usam | **App ativo**, escolhido num seletor na barra de status; a lista acompanha `software/apps/` sozinha (A). Não muda ao abrir um arquivo (B recusada) | Um clique por ação sem escolher o app toda vez (usuário, 09/12) |
| Simular ou gravar | **Modo** (Simulação / Placa) + botão ▷ na barra de status (C) | Usuário, 09/12 |
| Testbenches | Na **aba Testing** do VS Code (`TestController`), no lugar de uma árvore própria (E) | Ícones PASS/FAIL, "rodar todos" e filtros prontos (usuário, 09/12) |
| Testbenches que rodam um programa | `tb_program` e `tb_netlist_program` usam o **app ativo** (`-App <app ativo>`), o mesmo do botão Simular; o item mostra "app ativo: <app>". `tb_autoteste` usa sempre `autoteste_perifericos` (regra do script) | Usuário, 09/12 |
| Programa que não cabe na memória | O limite continua no `build_sw.ps1`, que já bloqueia; a extensão mostra a ocupação de IMEM/DMEM por app e uma mensagem clara quando não cabe (G) | Usuário, 09/12 |
| Compilar antes da troca e da simulação | Sim: "Programa → placa", "Gerar bitstream" e os testbenches com programa (`tb_program`, `tb_netlist_program`) rodam o `build_sw` antes, mesmo o `trocar_programa` e o `run_tb` compilando por dentro. Se não compilar, a ação para ali (na aba Testing, só os testbenches com programa ficam com erro) | O `build_sw.txt` da troca fica vazio quando ela aborta e o `NativeCommandError` esconde a causa (mudança 8); assim a mensagem é clara, os erros do gcc vão para Problemas e a ocupação atualiza. Custa 1–2 s (F2, 09/12) |
| Ferramentas ausentes | Sem comando "Verificar ambiente": antes de cada job, conferir só a ferramenta que ele usa (H) | Verificar só o que tem demanda (usuário, 09/12) |
| Placa conectada | Indicador na barra em dois níveis: rápido pelo USB (frequente) e completo pelo JTAG (`-Detect`, só ao clicar e antes de gravar) (U) | Usuário, 09/12 |
| Scripts desatualizados | **Versão do contrato** (SemVer) no campo `contrato` do descritor `processador.json`; a extensão bloqueia ou desativa recursos conforme a versão. **Não** atualiza scripts sozinha (V) | Não sobrescrever o repositório do processador (usuário, 09/12) |
| Identidade do processador | **Descritor `processador.json`** na raiz do processador, no lugar do `VERSAO_CONTRATO`: nome, descrição, versão do contrato, módulo top, memórias (tamanho e arquivo `.mem` de cada uma) e pastas padrão. Lido pelos scripts e pela extensão; a extensão **só lê**. Aparece no item `⚙` da barra (nome; tooltip com o resto) e numa seção **Processador** no topo do painel, recolhida por padrão, com "Abrir descritor". As pastas do descritor são as sugestões da primeira abertura (T) | Um lugar só para o que hoje está espalhado, e a extensão funciona com outro processador que tenha o próprio descritor (usuário, 09/12) |
| O que está rodando | **Indicador de atividade**: script, etapa (lida do `vivado.log`), tempo decorrido com estimativa, aviso "sem atividade" e "interrompido"; inclui jobs rodados pelo terminal (X, Y) | Saber se travou; os scripts do Vivado não imprimem nada durante a execução (usuário, 09/12) |
| Comando no output channel | Mostrado no início de cada job, entre linhas de separação (K) | Usuário, 09/12 |
| Muitas bases (48 do `synth.ps1` + 15 `impl_N` em 09/12) | Árvore Bases curta: **em uso**, **fixadas** (o usuário fixa/desafixa; salvas por workspace) e **recentes** (3 a 5, juntando as duas fontes), mais "Todas as bases (N)…". A lista completa fica numa **busca** (QuickPick): separada por fonte, com WNS, Fmax e data, filtra também pela descrição (ex.: diretiva), ordena por data ou WNS e esconde as que não servem para troca. A mesma busca abre pela lupa da árvore e pelo item `Base:` da barra. O painel web de comparação ganha busca e filtros | Lista plana de ~60 itens fica ruim de escolher (usuário, 09/12) |
| Muitos programas | Árvore Programas sem grupos: app ativo + os **4 últimos usados** e "Todos os programas (N)…"; os demais ficam na **busca** (a mesma do seletor `App:` da barra) | A lista de apps vai crescer (usuário, 09/12) |
| Onde ficam os botões | Compilar · Simular · Gravar no **título da árvore Programas** (agem no app ativo) e **ao passar o mouse** em cada app (agem naquele app, sem trocar o ativo); ações raras no clique direito; 🔨 ao lado do ▷ na barra; testbenches na aba Testing. Desenho: [`2026-12-09-esboco-interface.svg`](2026-12-09-esboco-interface.svg) | Ações principais sempre visíveis (usuário, 09/12) |
| Comparação e último job | **Duas abas separadas** do editor (webviews): "Comparação de bases" (abre pelo ▦ de Bases ou por comando; reaproveita a aba se já aberta) e "Último job" (abre por "Ver resultado" na notificação do fim do job ou clicando no indicador já parado). A Saída abre sozinha embaixo quando um job começa | Não misturar resultado de testbench com a tabela de bases (usuário, 09/12) |
| Tamanho das memórias (IMEM/DMEM) | **A extensão não guarda nenhum tamanho**: lê do descritor (`memorias`, quando existir) e, para cada build, o total da IMEM (`/ 4096 B`) e da DMEM (`pilha a partir de 0x400`) da linha de saída do `build_sw`; mostra no tooltip do `⚙` e na seção Processador. **Não** vira configuração da extensão (ficaria diferente do hardware). No processador, os tamanhos passam a ter **uma fonte só**, o descritor (mudança 7) | O usuário pode mudar as memórias; hoje o valor está repetido em 5 lugares (usuário, 09/12) |
| Recusadas no comparativo | Botões no título do editor (D), pasta própria de logs (L), criar app por modelo (M), formas de onda (N), mapa de memória (O), GDB (P), suporte HDL próprio (Q), acesso remoto (R), salvar antes de rodar (S), repetir última ação (W) | Usuário, 09/12 |

## Arquitetura

```text
extension.ts          ativação (qualquer .xpr ou scripts/run_tb.ps1 no workspace), registra tudo
├── config.ts         projeto Vivado, pasta de apps, caminhos de ferramentas; primeira abertura e edição (T);
│                     confere a ferramenta de cada job antes de rodar (H)
├── descritor.ts      lê processador.json (watcher); versão do contrato: bloqueia (MAIOR) ou desativa
│                     recursos (MENOR) (V); nome, memórias e pastas para a barra, a seção Processador e T
├── descoberta.ts     apps (watcher na pasta de apps), bases (build/synth/*/dcp), impl_N (<nome>.runs do .xpr),
│                     testbenches (run_tb -List)
├── estado.ts         app ativo e últimos usados, modo, base selecionada/fixadas/recentes (workspaceState), último
│                     build de cada app e estado da placa
├── jobs.ts           fila: 1 job Vivado por vez + jobs leves em paralelo; spawn powershell; cancelar = taskkill /T /F;
│                     comando entre separadores (K); duração por script para a estimativa (X)
├── acoes.ts          compilar, gerar bitstream, "Programa → placa", gravar .bit, com os avisos (I); placa pelo
│                     -Detect (sob demanda) e pelo USB (-Detect -Rapido, periódico no modo Placa) (U)
├── execucoes.ts      jobs rodados fora da extensão (terminal, Claude) por build/execucoes/*.json (Y parte 2):
│                     etapa pelo vivado.log, tempo, "sem atividade", "interrompido"; segura a fila do Vivado
├── parse.ts          funções puras: linha/arquivo -> objeto (regex do FLUXO); testadas com saídas reais
├── arvores.ts        TreeViews: Processador (recolhida), Programas (app ativo + 4 últimos, ícone do build, ocupação), Bases (em uso,
│                     fixadas, recentes), Placa; item "Todos/Todas…" abre a busca
├── busca.ts          QuickPicks de apps e de bases (filtro, ordem, fixar), usados pela árvore e pela barra
├── testes.ts         TestController: testbenches na aba Testing (E)
├── painel/           webviews em abas separadas: "Último job" e "Comparação de bases"; detalhe de uma base
└── statusbar.ts      itens da barra de status (abaixo)
```

**Barra de status**, da esquerda para a direita:

| Item | Mostra | Clique |
| :-- | :-- | :-- |
| `⚙ processador_riscV` | Projeto Vivado configurado; tooltip com a pasta de apps e a versão do contrato | Menu: trocar projeto, trocar pasta dos apps, abrir configurações (T) |
| `App: leds ✔` | App ativo e o estado do último build; tooltip com a ocupação (`IMEM 30% · DMEM 41%`) | Seletor com todos os apps, cada um com ícone e ocupação (A, F, G) |
| `Modo: Simulação` | Simulação ou Placa | Alterna (C) |
| `▷` | — | Simulação: `run_tb.ps1 tb_program -App <app>`; Placa: ação composta com a base selecionada (C) |
| `🔨` | — | Compila o app ativo (`software\build_sw.ps1 <app>`) |
| `Base: <tag> · WNS/Fmax` | Base selecionada | Seletor de bases (J) |
| `Placa: ligada / ok / desligada / verificando…` | Estado da placa; tooltip com a hora da última conferência | Roda o `-Detect` (U) |
| `synth · route_design · 4:12 / ~7 min` | Job em andamento (ou `2 jobs`), `· terminal` se veio de fora, `⚠ sem atividade há 3:40`, `interrompido` | Menu: ver log ao vivo, ver saída, cancelar (confirma para jobs do terminal) (X, Y) |

- **Rota escolhida = "base selecionada"**: um item único (tag do `synth.ps1` ou `impl_N`), salvo por
  workspace, usado por "Gerar bitstream" e pela ação composta. Trocar pela árvore Bases ou pela barra
  de status.
- **Ação composta "Programa → placa"**: `build_sw.ps1 <app>` → `trocar_programa.ps1 <app> -Base|-Run <base>`
  → `programar_placa.ps1 -Bit <.bit gerado>`, parando no primeiro passo que falhar. O `build_sw` antes
  dá a mensagem clara e os Problemas (ver Decisões; o `trocar_programa` compila de novo por dentro). Sem
  base selecionada, abre a busca de bases. Avisos (I): numa base `-Run`, `.mem` instalados mais novos
  que o checkpoint da `impl_N` (a conferência vai recusar); ao gravar um `.bit` existente de
  `build/programa/<app>/`, `.bit` mais velho que o último build do app. Na F4, também se a placa não
  aparece no USB (U).
- **Ambiente dos scripts**: além de `VIVADO_BIN` e `RISCV_GCC_BIN` (o `TEXLIVE_BIN` saiu em 10/12: nenhum script que a extensão chama usa o TeX Live), a extensão repassa a
  pasta de runs e a pasta de apps configuradas (nomes das variáveis definidos no processador, mudança 3).
- **Indicador de atividade (Y)**: para jobs da extensão, ela já sabe a pasta de saída e lê o
  `vivado.log` enquanto cresce. Para jobs do terminal, lê `build/execucoes/<script>-<pid>.json` (mudança 6)
  com watcher, sem consultar processos em laço. A fila também respeita um Vivado rodando pelo terminal.
  Etapas tiradas das linhas padrão do Vivado (`Starting synth_design`, `Starting Placer Task`,
  `Starting Routing Task`, `write_bitstream`) e das `PLACA:`/`TROCA:` dos Tcl; limite de "sem
  atividade" configurável (padrão 3 min); só avisa, nunca mata sozinho.
- **Output channel**: cada job começa com uma linha em branco, `-----`, `> <comando completo>`, `-----` e
  outra linha em branco (K).
- **Problem matchers** do gcc e do xvlog (regex no FLUXO §3 e §4) declarados no `package.json`.
- **Webview**: HTML simples sem framework, com `postMessage` para pedir ações à extensão. Tabela de bases
  (do `historico.csv` + `resumo.txt` de cada tag + timing das `impl_N`), ordenável, com marcação da base
  selecionada e botão "usar esta base".

## Mudanças necessárias nos scripts do processador

Feitas **no repositório do processador** (com o `CLAUDE.md` e o `fazer-commit` de lá), antes da fase que
as usa, e documentadas no FLUXO. Cada uma sobe a versão do contrato (campo `contrato` do descritor,
mudança 5) pela regra do SemVer. O pedido para a sessão de lá, em três lotes (5 e 8; 3, 4 e 6; 1 e 2) e
com o relatório que esta sessão confere, está em [`2026-12-10-prompt-processador.md`](2026-12-10-prompt-processador.md).

1. `synth.ps1 -Bitstream`: depois do route, `write_bitstream` → `build/synth/<tag>/top_core.bit` (síntese +
   `.bit` num passo). Implica `-SaveDcp` (decidido em 09/12).
2. `programar_placa.ps1 -Base <tag>`: grava `build/synth/<tag>/top_core.bit` (fecha o caminho do item 1).
3. **Caminhos configuráveis (T parte 2):** `build_sw`, `run_tb`, `synth`, `trocar_programa` e
   `programar_placa` leem o projeto do Vivado (e daí a pasta de runs) e a pasta de apps do **descritor**
   (`pastas` em `processador.json`), em vez de caminhos fixos; sem o campo, os caminhos de hoje. Se a
   extensão precisar passar outro caminho (configuração do workspace diferente do descritor), usa uma
   variável de ambiente que tem prioridade sobre o descritor (nome decidido no processador).
4. **`programar_placa.ps1 -Detect -Rapido` (U parte 2):** procura o adaptador USB-JTAG da placa nos
   dispositivos do Windows, sem abrir o Vivado; códigos de saída 0 e 3 como no `-Detect`.
5. **Descritor do processador `processador.json` (V), na raiz do processador** (no lugar do
   `scripts/VERSAO_CONTRATO` combinado antes): diz quem é o processador para os scripts e a extensão.
   Feita primeiro, só com `nome`, `descricao`, `contrato` (`1.0.0` = contrato de hoje), `top` e os nomes
   dos arquivos de memória; `memorias` (tamanhos) entra na mudança 7 e `pastas` na mudança 3. Mais uma
   seção "Versão do contrato" no FLUXO com o histórico. Exemplo (formato final decidido no processador):

   ```json
   {
     "nome": "processador_riscV",
     "descricao": "RV32I do TCC, Nexys A7",
     "contrato": "1.0.0",
     "top": "top_core",
     "memorias": {
       "imem": { "palavras": 1024, "arquivo": "program_bytes.mem" },
       "dmem": { "palavras": 256, "arquivo": "data.mem", "pilhaMinima": 256 }
     },
     "pastas": { "projetoVivado": "vivado/processador_riscV.xpr", "apps": "software/apps" }
   }
   ```
6. **Registro de execução (Y parte 2):** cada script cria `build/execucoes/<script>-<pid>.json` ao começar
   (`script`, `args`, `pid`, `inicio`, `log`) e grava `fim` e `codigo` ao terminar, num bloco `finally`;
   um `.ps1` comum evita repetir o código; limpa os arquivos antigos (fica com os últimos 20).
7. **Tamanho das memórias numa fonte só:** hoje o mesmo valor está em `core.sv`
   (`INSTR_MEM_DEPTH = 1024`, `DATA_MEM_DEPTH = 256`), `software/common/link.ld` (`LENGTH = 4K` / `1K`),
   `software/build_sw.ps1` (`$ImemBytes`, `$DmemBytes`), `scripts/trocar_programa.tcl` (`IMEM_WORDS`,
   `DMEM_WORDS`) e `tb_core.sv`. Proposta: os tamanhos vão para `memorias` do descritor; os scripts
   leem de lá e o `link.ld` recebe os tamanhos pelo `build_sw`. O RTL continua com os parâmetros do
   `core.sv`: como garantir que batem com o descritor (script que confere, ou o descritor gerando os
   parâmetros) é decidido no processador. Junto: o `synth.ps1` grava os tamanhos da base (ex.: no
   `resumo.txt`), e uma base com tamanho diferente do atual aparece como "não serve para troca".
   Nenhuma fase da extensão depende disso (ela já não guarda tamanhos).
8. **Chamada do `build_sw` dentro de outro script (achado na F0):** o `run_tb.ps1` e o
   `trocar_programa.ps1` chamam `& powershell -File build_sw.ps1 ... *> <log>` com
   `$ErrorActionPreference = 'Stop'`; quando o `build_sw` falha, o stderr do filho vira
   `NativeCommandError` e **aborta o script pai** com código 1. O `run_tb` não imprime o status `BUILD`
   nem o resumo (e não roda os testbenches seguintes); o `trocar_programa` sai com 1, que o contrato
   reserva para "simulação do netlist falhou", sem a mensagem `build_sw.ps1 <app> falhou`. Correção
   sugerida: `$ErrorActionPreference = 'Continue'` só durante essa chamada (ou `cmd /c ... > log 2>&1`)
   e decidir pelo `$LASTEXITCODE`, como o script já pretende. Saídas reais em
   `test/fixtures/run_tb/build_falhou.txt` e `test/fixtures/trocar/app_inexistente.txt`. A extensão
   trata os dois casos como "script interrompido" e mostra a primeira linha do erro; a correção só
   melhora a mensagem e o status. Sobe o MENOR do contrato. Pode entrar junto com a mudança 5.

## Revisão do rascunho (F0)

O rascunho de 09/12 está na tag `rascunho-2026-12-09` (`git show rascunho-2026-12-09:src/jobs.ts`). O
que se aproveita e onde:

| Arquivo | Destino | Observações da revisão |
| :-- | :-- | :-- |
| `parse.ts` | Revisado na F0, com testes em `test/parse.test.ts` e saídas reais em `test/fixtures/` | Regex do `build_sw` ganhou o tamanho da DMEM; novos parsers para erro do PowerShell (mensagem quebrada em 120 colunas), erro do `build_sw` (o ligador recusa antes do script), `run_tb`, troca, placa, `historico.csv` e etapas do `vivado.log`; BOM tirado por código, não por um caractere invisível no regex |
| `jobs.ts` | F1 (`jobs.ts`) | Aproveitar: `spawn` com `cwd` e variáveis de ambiente, leitor de linhas, fila de 1 job do Vivado, `taskkill /T /F`, `DiagnosticCollection` com as regex do gcc/xvlog. Corrigir: decodificar **CP850** (o rascunho lia UTF-8 e estragava acentos), limpar Problemas só da fonte do job (o rascunho limpava tudo a cada job, apagando os de outro job em paralelo), comando entre separadores (K), conferência da ferramenta (H), tempo e etapa (X, Y) |
| `arvores.ts` | F2 (`descoberta.ts`, `arvores.ts`) | Aproveitar a descoberta de bases e `impl_N` e o tooltip da base. Corrigir: caminhos fixos (`software/apps`, `processador_riscV.runs`) passam a vir da configuração (T); árvores na estrutura do plano (em uso, fixadas, recentes) |
| `extension.ts` | F2 (`acoes.ts`, `testes.ts`) | Ações compostas refeitas: o `build_sw` antes da troca ficou, agora de propósito (ver Decisões), com a mensagem e a ocupação; `tb_program` usa o app ativo (o rascunho perguntava); TCC fora do escopo; árvore Testbenches virou a aba Testing |
| `package.json` | F1–F2 | Os `problemMatchers` declarados só valem para tarefas (`tasks.json`), não para processos que a extensão abre: ficam para quem roda os scripts por tarefa; a extensão usa a `DiagnosticCollection` com as mesmas regex |
| `.vscode/launch.json` | Corrigido na F0 | O caminho `D:\valuc\tcc\...` no JSON virava tabulação (`\t`); agora com `/` |

Achados com as saídas reais, registrados no FLUXO: codificação CP850, fim de linha misturado,
mensagens do PowerShell quebradas em 120 colunas, IMEM cheia recusada pelo ligador, `BUILD` que nunca
aparece (mudança 8), códigos de saída do `trocar_programa` além do contrato, `resumo.txt` com vírgula e
ponto, `-Detect` sem placa em 37 s. Falta uma saída real de gravação com a placa ligada (conferir na F2).

## Fases

| Fase | Entrega | Depende de |
| :-- | :-- | :-- |
| F0 | Revisar o rascunho; decidir o que aproveitar; esqueleto limpo; testes de parser com saídas reais em `test/fixtures/` (inclui ocupação e erro de memória do `build_sw` e etapas do `vivado.log`) | — |
| F1 | Base: configuração inicial e edição (T parte 1), versão do contrato (V), fila e cancelamento, comando com separadores (K), conferência da ferramenta por job (H), indicador de atividade e tempo para jobs da extensão (Y parte 1, X), output channel, problem matchers | F0; mudança 5 |
| F2 | Uso diário: app ativo e seletor (A), modo + ▷ (C), ícone do build e ocupação (F, G), árvores Programas, Bases e Placa, base selecionada (as duas fontes), ação composta com avisos (I), placa pelo `-Detect` (U parte 1), testbenches na aba Testing (E) | F1 |
| F3 | Webview: resultados do último job e comparação de bases (J) | F2 |
| F4 | Integração com os scripts novos: caminhos configuráveis (T parte 2), placa pelo USB (U parte 2), jobs do terminal no indicador (Y parte 2) | F2; mudanças 3, 4 e 6 |
| F5 | "Nova base" com presets + opção síntese + `.bit` num passo | mudanças 1 e 2 |
| F6 | Empacotar `.vsix`, README de instalação e uso (com a extensão de Verilog recomendada para usar junto) | F1–F5 |

Cada fase termina com teste manual no Extension Development Host; os commits vão sendo feitos ao longo da fase, a cada alteração significativa (regra do `CLAUDE.md`).

## Verificação

- **Parsers:** testes unitários (sem VS Code) com saídas reais: console do `build_sw` (sucesso, código que
  não cabe na IMEM, pilha curta na DMEM), `run_tb` (PASS e FAIL), `trocar_programa`, `programar_placa`
  (com e sem placa), `resumo.txt`, `historico.csv` (vírgula decimal, BOM), timing de uma `impl_N`,
  etapas de um `vivado.log` de síntese e de troca, `processador.json` (ausente, sem algum campo, MAIOR diferente, MENOR
  menor) e um `build/execucoes/*.json`.
- **Sem sínteses longas** nos testes: usar bases e `impl_N` que já existem. Uma síntese real só na F5,
  em segundo plano, com aviso.
- **Placa:** gravar só com o usuário confirmando que ela está ligada. Testar o indicador com e sem a
  placa no USB.
- **Apps:** criar e apagar uma pasta de app de teste e ver a lista atualizar sem recarregar a janela.
- **Indicador de atividade:** job da extensão e, na F4, o mesmo script rodado no terminal; "sem
  atividade" com limite baixo só no teste; fechar o terminal no meio para ver "interrompido".
- **Checklist manual por fase** no fim deste arquivo, preenchido ao executar.

## Riscos e pontos em aberto

- Cancelar o Vivado: confirmar que `taskkill /T /F` mata `vivado.exe` e `hw_server` sem deixar lock na
  pasta de saída.
- Bases antigas (antes do protótipo A) aparecem na lista mas falham na troca: marcar como "não serve
  para troca" (sem LUTRAM na IMEM)? Precisa de um jeito barato de saber (talvez data ou um arquivo
  marcador escrito pelo `synth.ps1`). A mudança 7 resolve o caso de memórias com outro tamanho.
- `.mem` instalados trocados depois de uma `impl_N` invalidam a troca por `-Run`: mostrar aviso
  comparando as datas.
- Nenhuma ação dispara sozinha ao salvar arquivos (o VS Code do usuário salva automaticamente): tudo
  roda só sob demanda. Os watchers (apps, `build/execucoes/`) só atualizam a tela.
- ~~Confirmar que `run_tb.ps1 tb_program -App` para quando o `build_sw` falha~~: para, mas abortado
  pelo `NativeCommandError`, sem o status `BUILD` (F0, mudança 8).
- Identificação USB exata do adaptador da placa (fabricante e produto, ex.: `VID_0403&PID_6010`):
  conferir com a placa ligada antes da mudança 4.
- As etapas do indicador dependem do texto do `vivado.log`; as regex vão para o FLUXO e, se o Vivado
  mudar de versão, só a etapa some (tempo e "sem atividade" continuam funcionando).
- Arquivos órfãos em `build/execucoes/` (script morto sem `finally`): a extensão confere o PID e mostra
  "interrompido"; a limpeza fica com os scripts.

## Checklist de execução

- [x] F0 (09/12): esqueleto limpo, 22 testes de parser passando com saídas reais; rascunho na tag
  `rascunho-2026-12-09`
- [x] Mudanças 5 e 8 nos scripts do processador (10/12, lote 1 do
  [pedido](2026-12-10-prompt-processador.md); branch `extensão-auxiliar-vscode` do processador, commits
  `c1eff72` e `06d77d4`): `processador.json` com o contrato **1.1.0**; o `build_sw` falhando dentro do
  `run_tb`/`trocar_programa`/`synth` não aborta mais (`BUILD` com o erro no `run_tb`). Conferido aqui:
  diff, saídas reais nas fixtures (`*_1.1.txt`), FLUXO §1, §4–§6 e §12, extensão no contrato 1.1.0 e
  `test/integracao/rodar.ps1` com o processador real
- [x] F1 (09/12), feita antes da mudança 5: sem `processador.json` vale o contrato 1.0.0 (scripts de
  09/12); o descritor é lido no formato proposto e testado com fixtures. Conferido num VS Code de teste
  (`test/integracao/rodar.ps1`, scripts reais, perfil temporário):
  - [x] primeira abertura sugere o único `.xpr` (ignorando as cópias em `.claude/worktrees/`) e
    `software/apps`, e grava os dois relativos no `.vscode/settings.json` (testado numa pasta falsa do
    processador, para não criar o arquivo no repositório real); `⚙` troca pelo menu
  - [x] comando entre separadores (K) na saída "RISC-V", que abre sozinha
  - [x] ferramenta ausente: o job não inicia e a mensagem leva à configuração (H)
  - [x] fila: um job do Vivado por vez; cancelar na fila e cancelar rodando (a árvore inteira morre)
  - [x] indicador: `run_tb · tb_alu · 0:03`, `programar_placa · open_hw_manager · 0:07 / ~18 s`,
    `⚠ ... sem atividade há 0:06` com limite de 0,1 min, `✓`/`código N`/`cancelado` depois do fim
  - [ ] Problemas do gcc e do xvlog no editor: só as regex foram testadas (nenhum app real com erro;
    conferir na F2 com um app de teste criado e apagado pelo usuário)
  - Observação: a estimativa (X) só aparece depois de uma execução na mesma janela no perfil de teste,
    porque o VS Code de teste fecha antes de gravar o `workspaceState`; no uso normal ela persiste
- [x] F2 (09/12). Conferido com `test/integracao/rodar.ps1 -Etapas f2` (scripts reais; caminhos do
  processador como configuração do perfil temporário, sem `.vscode/settings.json` no processador) e
  clicando num VS Code de teste:
  - [x] descoberta pelos caminhos configurados: 6 programas, 1 base do `synth.ps1` com checkpoint
    (`sem_atrib_base`) e 14 da GUI (ativa: `impl_6`), com WNS/Fmax
  - [x] árvores Processador (recolhida), Programas (ativo com ✓ e `IMEM 7% · DMEM 2%` depois do 🔨),
    Bases (Em uso, Todas as bases) e Placa (último `.bit`); busca de bases por fonte, com WNS, Fmax,
    data e diretivas/estratégia
  - [x] barra: `⚙`, app ativo com ✓, modo (Simulação/Placa alterna e mostra base e placa só no modo
    Placa), ▷ com tooltip da ação, 🔨
  - [x] compilar com sucesso e com programa inexistente (mensagem `programa não encontrado: …`)
  - [x] simular `selftest` (`tb_program` passa, compilado antes); programa que não compila: `tb_program`
    com erro sem rodar o `run_tb`
  - [x] aba Testing: 12 testbenches do `run_tb -List`, "app ativo: …" nos que rodam programa,
    `tb_alu` rodado pelo botão do item (✓), o item abre o `.sv`
  - [x] gerar bitstream de `leds` com `sem_atrib_base` (compila antes; 111 s); `-Detect` sem placa →
    estado "não encontrada"
  - [x] gravar na placa (`Programa → placa` e `.bit` existente): conferido pelo usuário com a placa
    ligada (testes à mão de 10/12)
  - [x] watchers: criar e apagar uma pasta de app de teste e ver a árvore e a busca atualizarem
    (usuário, testes à mão de 10/12)
  - [ ] Problemas do gcc e do xvlog no editor (pendente da F1): não testado com um app real com erro
  - [x] botões ao passar o mouse nos itens e menu de contexto (usuário, testes à mão de 10/12)
- [x] F3 (09/12). Conferido com `test/integracao/rodar.ps1 -Etapas f3` e olhando o VS Code de teste:
  - [x] "Comparação de bases": 57 linhas (43 tags do `historico.csv`, só `sem_atrib_base` com
    checkpoint, e 14 implementações da GUI com WNS/TNS/Fmax do relatório de timing e LUTs/FFs/BRAM/DSP
    do `top_core_utilization_placed.rpt`); filtro, fonte, "só as que servem de base", ordenação pelo
    cabeçalho, ★ na selecionada, botões Usar e Relatório; a aba é reaproveitada
  - [x] "Último job": ocupação do `build_sw` com medidores e link do `.lst`, tabela do `run_tb` com os
    logs, troca (base, tempo do Vivado, "Gravar na placa") e placa; erro do script e últimas 40 linhas;
    abre pelo indicador parado e por "Ver resultado" nas notificações de falha e acompanha o próximo job
  - Decisão: a tabela mostra a **última** execução de cada tag (o `historico.csv` guarda todas); uma tag
    sem checkpoint aparece, mas sem "Usar"
  - [x] conferir com mais de uma base do `synth.ps1 -SaveDcp` (hoje só uma tag tem checkpoint); vem
    junto com a F5
- [x] Mudanças 3, 4 e 6 nos scripts do processador (10/12, lote 2; commits `fc1ffd0`, `7e91423` e
  `d264990`): contrato **1.4.0**; variáveis `RISCV_PROJETO_VIVADO` e `RISCV_PASTA_APPS` (prioridade
  sobre `pastas` do descritor); `-Detect -Rapido` em cerca de 1,5 s pelo USB, que vê o cabo e não o
  FPGA (com a chave POWER em OFF ainda diz "encontrada"); `build/execucoes/<script>-<pid>.json`.
  Conferido aqui: diff, saídas reais nas fixtures (`placa/rapido_*`, `caminhos/`, `execucoes/`), FLUXO
  §1, §8, §12 e §13, parsers (`lerExecucao`, linha `adaptador`) e `npm test`. A integração com o
  processador real fica para depois do lote 3 (a sessão de lá estava com o Vivado rodando e scripts
  sem commit).
  O `-Detect` com a chave em OFF saindo com 2 foi corrigido no lote 3 (contrato 1.7.0).
- [x] F4 (10/12). Integração completa (f1–f4) com o processador no contrato 1.7.0 e a placa ligada: 25
  etapas OK:
  - [x] T parte 2: cada job recebe `RISCV_PROJETO_VIVADO` e `RISCV_PASTA_APPS` (absolutos) da
    configuração; sem aviso de caminho a partir do contrato 1.2.0
  - [x] U parte 2: `-Detect -Rapido` fora da fila e da saída, a cada `riscv.intervaloPlacaUsb` s (padrão
    15) no modo Placa com a janela em foco; estado "conectada (USB)" (vê o cabo, não o FPGA) e "não
    encontrada" quando o cabo sai; antes de gravar, a placa fora do USB pede confirmação. Testado à mão:
    sem a placa, código 3 em 1,6 s
  - [x] Y parte 2: `execucoes.ts` com watcher em `build/execucoes/`; jobs de fora no indicador
    (`run_tb · 0:03 · terminal`, etapa pelo `vivado.log`, "sem atividade"), "interrompido" quando o PID
    morre sem `fim`, último resultado na barra; um Vivado de fora segura a fila; cancelar mata só os
    processos abertos pelo script (o PID pode ser o terminal do usuário)
  - [x] integração f4: pasta de programas por variável, placa pelo USB (código 0 em 1,4 s com a placa),
    `run_tb` rodado fora, fila esperando um `-Detect` de fora e "interrompido" ao matá-lo
  - [x] à mão: menu do indicador com um job de fora (ver log, cancelar com confirmação), pelo usuário em 10/12
- [x] Mudanças 1 e 2 nos scripts do processador (10/12, lote 3; commits `49d4898`, `89383e6` e, com a
  correção da chave OFF aprovada pelo usuário, `c6dbdd7`): contrato **1.7.0**. `synth.ps1 -Bitstream`
  (implica `-SaveDcp`; `.bit` mesmo com o timing violado, código 1), `programar_placa.ps1 -Base <tag>` e
  a placa desligada saindo como `SEM_PLACA`, código 3. Conferido aqui: diff, saídas reais nas fixtures
  (`synth/bitstream*`, `placa/base_*`, `placa/detect_chave_off*`), FLUXO §2, §5, §8 e §12, `npm test` e a
  integração completa
- [x] F5 (10/12):
  - [x] "Nova base" (`riscv.novaBase`: + na árvore Bases, menu do programa e paleta): preset de
    diretivas (Padrão, Explore, Explore + phys_opt, Esforço máximo), nome da tag (sugere
    `<app>_<preset>`; avisa se a pasta já existe) e "Base e .bit" (`-Bitstream`, contrato 1.5.0) ou "Só
    a base" (`-SaveDcp`). Compila antes, roda o `synth.ps1` na fila do Vivado, seleciona a base nova e
    oferece "Gravar na placa" e "Comparar bases"; timing violado (código 1) ainda dá base, com aviso
  - [x] bases do `synth.ps1` com `top_core.bit` na descoberta (watcher também em
    `build/synth/*/top_core.bit`), no tooltip e no menu "Gravar o .bit desta base na placa"
    (`programar_placa -Base`, contrato 1.6.0)
  - [x] "Último job" do `synth`: timing e o `.bit` com "Gravar na placa"
  - [x] integração f5 (só com `-Etapas f5`: síntese real): `-Tag integracao_f5 -App leds -Bitstream`
    em 339 s, código 1 (WNS -0,224 ns, como a `teste_bitstream`), base nova com `.bit` e selecionada,
    3 tags com checkpoint na comparação, `-Base` de uma tag sem `.bit` dando o erro do script. A pasta da
    tag é apagada no fim; a linha dela fica no `historico.csv` (a comparação mostra sem "Usar")
  - [x] comparação com mais de uma base do `synth.ps1` com checkpoint (pendência da F3)
  - [x] à mão (usuário, 10/12): Nova base `asm_exemplo_explore_physopt` com `.bit` (5:34, código 1),
    gravação pela ação ▷ (calculadora, selftest), job de fora no indicador (ver log, cancelar). Relato e
    o que mudou:
    - a Nova base ficou parada na fila "esperando um job do Vivado rodado fora da extensão" que não
      existia: registro sem `fim` com o PID reusado pelo Windows. Agora o PID é conferido pelo horário
      de criação (CIM) e, sem processos filhos por 20 s (Ctrl+C num terminal aberto), vira
      "interrompido"; esperar um Vivado de fora avisa com "Ver o job"
    - "timing desconhecido" na mensagem final: o `resumo.txt` recém-escrito não foi lido (antivírus?);
      o timing cai para a saída do `synth`
    - perdido durante a criação: a base aparece em Bases como "Criando <tag>…" (ícone girando) e as
      ações com vários jobs (Nova base, Programa → placa, gerar bitstream, gravar) mostram uma
      notificação de progresso com o passo, a etapa do Vivado e o tempo, com cancelar
    - fluxo da placa confuso: a árvore Placa ganhou "Gravar <app ativo> na placa" (base selecionada) e
      "Gravar o .bit da base <selecionada>"
    - programa novo só achado em "Todos os programas": a árvore Programas mostra também até 2
      programas alterados nos últimos 7 dias (watcher nos arquivos de cada programa)
    - erros falsos do IntelliSense (stdint.h, uint32_t): a extensão C/C++ usava o compilador do PC;
      `riscv.configurarIntelliSense` (oferecido ao abrir um .c dos programas e no ⚙) põe o gcc RISC-V e
      as opções do `build_sw` no `.vscode/settings.json` do processador
    - sem as implementações da GUI: o projeto do Vivado não estava configurado. Agora vale o `pastas`
      do `processador.json` enquanto a configuração está vazia, e a busca de bases e o atualizar avisam
      sem projeto
    - um job de fora não troca a base selecionada (de propósito: a seleção é do usuário)
  - [x] à mão de novo (usuário, 10/12): tudo certo, menos as bases da GUI, que não apareceram. Causa:
    às 13:00 o `synth_1` foi refeito na GUI, o que reseta as `impl_N` (pastas vazias; a `impl_6`
    recomeçou e parou no place às 13:03): não havia checkpoint para mostrar. O "Atualizar" agora diz o
    que achou (programas, bases do `synth.ps1` e da GUI, também na saída) e explica quando as
    implementações estão sem checkpoint. Enquanto elas não forem refeitas, a etapa "descoberta" da
    integração f2 falha (espera alguma base da GUI)
  - [x] implementações do `.xpr` sem checkpoint (34 hoje) aparecem em "Todas as bases" como "precisa
    rodar", com a estratégia e a descrição do Vivado, e a contagem ao lado de "Todas as bases";
    escolher uma explica que ela precisa ser rodada na GUI. Rodar pela extensão espera a decisão do
    usuário (a regra de só leitura de `vivado/*.runs/` e um script novo no processador)
  - [x] rodar pela GUI: a cópia do projeto foi descartada. A ponte (`tcl/ponte_vivado.tcl`, carregada
    na GUI, conversa por arquivos) foi testada do uso ideal ao caos (`2026-12-10-testes-ponte.md`):
    funciona. Dos testes saíram a validação do nome da run (curinga) e o `reiniciar` para a run
    fantasma de um Vivado morto
  - [x] lado da extensão (FLUXO §7.1; regra do CLAUDE.md ajustada com o usuário em 10/12): escolher
    uma implementação "precisa rodar" pede ao Vivado que a rode, pela ponte com a GUI aberta ou em lote
    (`tcl/rodar_run.ps1`) com ela fechada, e recusa GUI sem ponte, duas GUIs e Vivado ocupado. Cliente em
    `src/ponte.ts` com testes de unidade (pedido com ponte de mentira, escolha do caminho com as linhas
    de comando reais, fim e etapa pela pasta da run). "Rodando impl_N…" na árvore Bases, notificação
    com a etapa e cancelar; no fim, "Usar como base"
  - [x] com o Vivado de verdade (etapa f6 do roteiro, `rodar.ps1 -Etapas f6`, ~20 min): lote recusado
    com o Vivado ocupado, lote até o fim, lote cancelado no place sem órfãos e rodado de novo, GUI sem
    ponte recusada, run pela ponte até o fim e run morta por fora (a extensão solta em ~1 min). Tudo
    passou de primeira; resultados em `2026-12-10-testes-ponte.md`
  - [x] teste à mão pelo usuário (F5): ponte carregada pelo `Vivado_init.tcl`, cancelar pela
    notificação e escolher de novo (reinicia a run fantasma sozinha), "Usar como base"; a base rodada
    passou a entrar em Recentes ao terminar
  - [x] casos extremos da extensão (`test/integracao/caos.ps1`): fechar ou derrubar o VS Code no meio
    de um job deixava o Vivado órfão e invisível. Corrigido com o kill síncrono no `dispose` e com o
    "Vivado órfão", que segura a fila e oferece "Refazer o resumo"
- [x] Mudança 7 nos scripts do processador (memórias no descritor): commit f66c53d do processador, contrato 1.8.0. Na extensão: linha `memorias` do `resumo.txt` nas bases, "não serve para troca" (árvore, busca, barra de status) e a troca recusada antes do Vivado quando o tamanho difere do descritor; pilha mínima na seção Processador; FLUXO §5, §6, §12
- [x] F6: `npm run package` gera o `.vsix` (com `vscode:prepublish`); README de instalação e uso
  (configurações, extensão de Verilog recomendada, ponte). A ponte é copiada na ativação para a pasta
  global da extensão (caminho fixo entre versões), e o comando "Carregar a ponte sempre que o Vivado
  abrir" põe a linha dela no `%APPDATA%\Xilinx\Vivado\Vivado_init.tcl` (troca a de uma ponte antiga).
  Conferido instalando o `.vsix` num perfil temporário: ativa na pasta do processador e copia a ponte
