# CLAUDE.md

Extensão do VS Code que dá uma interface (painel, botões, barra de status) para o fluxo do processador
RISC-V do TCC, que fica em outro repositório: `D:\valuc\tcc\processador_riscV`.

## Leia primeiro

`docs/FLUXO_PROCESSADOR.md`: contrato com os scripts do processador (comandos, parâmetros, saídas,
arquivos de resultado, códigos de saída, regex para parsear) e o escopo combinado da extensão (§11).

## Regras

- **A lógica fica nos scripts do processador.** A extensão só descobre, chama `powershell -NoProfile
  -ExecutionPolicy Bypass -File <script>` com cwd = raiz do processador, mostra a saída e lê os
  resultados. Não reimplementar em TypeScript o que um `.ps1` faz.
- Se faltar algo nos scripts (opção, formato de saída), **não editar o repositório do processador
  daqui**: descrever a mudança ao usuário (ela é feita lá, com o `CLAUDE.md` de lá) e atualizar
  `docs/FLUXO_PROCESSADOR.md` junto com o parser.
- Nunca escrever no `.xpr` nem em `vivado/processador_riscV.runs/` do processador: a extensão só lê esses
  arquivos. **Exceção (combinada com o usuário em 10/12/2026):** para rodar uma implementação da GUI que
  ainda não tem checkpoint, a extensão pode pedir ao **próprio Vivado** que resete e rode a run
  (`reset_run`/`launch_runs`), pela ponte (`tcl/ponte_vivado.tcl`, carregada na GUI aberta) ou, com a GUI
  fechada, por um Vivado em lote (`tcl/rodar_run.tcl`). Quem mexe no projeto é sempre o Vivado; nunca dois
  Vivados no mesmo projeto (GUI aberta sem a ponte = recusar). Esses Tcl (e o `tcl/rodar_run.ps1`, que
  chama o do lote) ficam em `tcl/` da extensão, e não nos scripts do processador, porque conversam com a
  GUI e o projeto dela, não com o fluxo em lote.
- Testar a extensão pela janela de desenvolvimento (F5, Extension Development Host) com a pasta do
  processador aberta como workspace.
- Textos da interface, comentários e documentação em português; identificadores em inglês.
- Simplicidade: o mínimo que resolve; sem abstrações para uso único.
- **Commit a cada alteração significativa, sem esperar pedido**: cada função implementada, parser,
  correção ou mudança de documento vira um commit na hora, mesmo no meio de uma fase, para ter pontos
  de retorno. Só commitar o que está funcionando (compila e os testes que existem passam); nunca
  arquivos com segredos. Conventional Commits com o resumo em português. `git push` só quando o
  usuário pedir. Projeto individual: sem PR nem branches, a não ser que o usuário peça.

## Ambiente

- Windows 11, Windows PowerShell 5.1. Node/npm: conferir a versão instalada antes de escolher
  dependências.
- Ferramentas do processador fora do PATH (caminhos na §1 do FLUXO); a extensão expõe esses caminhos
  como configurações e os repassa como `VIVADO_BIN` e `RISCV_GCC_BIN` (o TeX Live não: só o `build_tcc.ps1`
  usa, e a extensão não o chama).
- Cancelar job = matar a árvore de processos (`taskkill /T /F`), senão o Vivado continua rodando.
- O antivírus AVG pode interferir em conexões locais (`127.0.0.1`); se algo local falhar sem motivo,
  lembrar o usuário de desligá-lo temporariamente.
