# Plano da extensão do VS Code para o processador RISC-V

Data: 2026-12-09 · Status: **rascunho para aprovação** · Contrato com os scripts: [`../FLUXO_PROCESSADOR.md`](../FLUXO_PROCESSADOR.md)

## Objetivo e critério de pronto

Parar de digitar comandos para o trabalho do dia a dia com o processador: levar um programa até a
placa, simular um programa e rodar os testbenches do RTL. Escolher a rota de implementação (base do
`synth.ps1` ou `impl_N` da GUI) na hora de gerar o bitstream, e comparar as bases.

**Pronto quando** (por fase, ver abaixo) as ações da fase funcionam no Extension Development Host com o
repositório real, os parsers passam nos testes com saídas reais e o `.vsix` instala e roda no VS Code
normal.

## Decisões (dúvida → escolha → motivo)

| Dúvida | Escolha | Motivo |
| :-- | :-- | :-- |
| Projeto separado ou dentro do processador | Separado (`D:\valuc\tcc\riscv-vscode`, git próprio) | Ecossistema Node/TS não polui o repositório do RTL (público) |
| Onde fica a lógica | Nos scripts `.ps1` do processador; a extensão só descobre, chama e mostra | Um só lugar para o fluxo: terminal, Claude e extensão fazem igual |
| Ações a um clique | Programa → placa, simular programa, testbenches do RTL | Escolha do usuário (09/12) |
| Interface | **Híbrida**: árvores no painel lateral para escolher/disparar; painel web (webview) para resultados e comparação | Escolha do usuário (09/12) |
| Rota de implementação | **As duas**: bases do `synth.ps1` (presets de diretivas) e `impl_N` da GUI | Escolha do usuário (09/12) |
| Extras | Síntese + `.bit` num passo; comparar bases | Escolha do usuário (09/12). Fora: gravar na flash, TCC |
| Rascunho de 09/12 (`src/*.ts`, 969 linhas, sem revisão) | Guardado como referência; aproveitar trechos só depois de revisados | Escolha do usuário (09/12) |
| `synth.ps1 -Bitstream` salva o checkpoint? | Sim: `-Bitstream` implica `-SaveDcp` | A base nova também serve para trocas de programa depois (usuário, 09/12) |
| Testbenches rodam ao salvar um `.sv`? | Não: só sob demanda | O VS Code do usuário salva automaticamente; rodar ao salvar falharia no meio das edições (usuário, 09/12) |

## Arquitetura

```text
extension.ts          ativação (workspace tem scripts/run_tb.ps1 + vivado/*.xpr), registra tudo
├── descoberta.ts     lê pastas: apps, testbenches (run_tb -List), bases (build/synth/*/dcp), impl_N (.runs)
├── jobs.ts           fila: 1 job Vivado por vez + jobs leves em paralelo; spawn powershell; cancelar = taskkill /T /F
├── parse.ts          funções puras: linha/arquivo -> objeto (regex do FLUXO); testadas com saídas reais
├── arvores.ts        TreeViews: Programas, Testbenches, Bases, Placa
├── painel/           webview: Resultados (último job), Bases (comparação), detalhe de uma base
└── statusbar.ts      base selecionada (WNS/Fmax) + job em andamento (clique = cancelar)
```

- **Rota escolhida = "base selecionada"**: um item único (tag do `synth.ps1` ou `impl_N`), salvo por
  workspace, usado por "Gerar bitstream" e pela ação composta. Trocar pela árvore Bases ou pela barra
  de status.
- **Ação composta "Programa → placa"**: `trocar_programa.ps1 <app> -Base|-Run <base>` → `programar_placa.ps1 <app>`.
  A compilação já acontece dentro do `trocar_programa.ps1`. Para antes do `programar` se a troca falhar.
- **Problem matchers** do gcc e do xvlog (regex no FLUXO §3 e §4) declarados no `package.json`.
- **Webview**: HTML simples sem framework, com `postMessage` para pedir ações à extensão. Tabela de bases
  (do `historico.csv` + `resumo.txt` de cada tag + timing das `impl_N`), ordenável, com marcação da base
  selecionada e botão "usar esta base".

## Mudanças necessárias nos scripts do processador

Feitas **no repositório do processador** (com o `CLAUDE.md` e o `fazer-commit` de lá), antes da fase que
as usa, e documentadas no FLUXO:

1. `synth.ps1 -Bitstream`: depois do route, `write_bitstream` → `build/synth/<tag>/top_core.bit` (síntese +
   `.bit` num passo). Implica `-SaveDcp` (decidido em 09/12).
2. `programar_placa.ps1 -Base <tag>`: grava `build/synth/<tag>/top_core.bit` (fecha o caminho do item 1).

## Fases

| Fase | Entrega | Depende de |
| :-- | :-- | :-- |
| F0 | Revisar o rascunho; decidir o que aproveitar; esqueleto limpo, testes de parser com saídas reais em `test/fixtures/` | — |
| F1 | Árvores Programas, Testbenches, Placa; base selecionada (as duas fontes); ação composta; fila e cancelamento; barra de status; problem matchers; output channel | F0 |
| F2 | Webview: resultados do último job e comparação de bases | F1 |
| F3 | "Nova base" com presets + opção síntese + `.bit` num passo | mudanças 1 e 2 nos scripts |
| F4 | Empacotar `.vsix`, README de instalação e uso | F1–F3 |

Cada fase termina com teste manual no Extension Development Host e um commit (quando o usuário pedir).

## Verificação

- **Parsers:** testes unitários (sem VS Code) com saídas reais: console do `build_sw`, `run_tb`
  (PASS e FAIL), `trocar_programa`, `programar_placa` (com e sem placa), `resumo.txt`, `historico.csv`
  (vírgula decimal, BOM), timing de uma `impl_N`.
- **Sem sínteses longas** nos testes: usar bases e `impl_N` que já existem. Uma síntese real só na F3,
  em segundo plano, com aviso.
- **Placa:** gravar só com o usuário confirmando que ela está ligada.
- **Checklist manual por fase** no fim deste arquivo, preenchido ao executar.

## Riscos e pontos em aberto

- Cancelar o Vivado: confirmar que `taskkill /T /F` mata `vivado.exe` e `hw_server` sem deixar lock na
  pasta de saída.
- Bases antigas (antes do protótipo A) aparecem na lista mas falham na troca: marcar como "não serve
  para troca" (sem LUTRAM na IMEM)? Precisa de um jeito barato de saber (talvez data ou um arquivo
  marcador escrito pelo `synth.ps1`).
- `.mem` instalados trocados depois de uma `impl_N` invalidam a troca por `-Run`: mostrar aviso
  comparando as datas.
- Nenhuma ação dispara sozinha ao salvar arquivos (o VS Code do usuário salva automaticamente): tudo
  roda só sob demanda.

## Checklist de execução

- [ ] F0
- [ ] F1
- [ ] F2
- [ ] Mudanças 1 e 2 nos scripts do processador
- [ ] F3
- [ ] F4
