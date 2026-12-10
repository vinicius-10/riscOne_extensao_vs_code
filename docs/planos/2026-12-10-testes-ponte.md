# Testes da ponte com a GUI do Vivado e casos extremos da extensão (2026-12-10)

Objetivo: decidir como a extensão roda uma implementação da GUI que ainda não tem checkpoint ("precisa
rodar"). A cópia do projeto fora do repositório foi descartada. Foi testada a opção 1: a **ponte**
(`tcl/ponte_vivado.tcl`), carregada na GUI, que roda o que a extensão pede. Assim só um Vivado mexe no
projeto, e a GUI mostra a execução em Design Runs. Os testes foram do uso ideal ao caos, sem reiniciar
o computador: matar todos os processos de uma vez faz o mesmo efeito nos arquivos, exceto pelo cache de
disco (ver o fim).

## Como a ponte conversa

A conversa usa arquivos em `<processador>/build/ponte_vivado/`, sem rede (o AVG não interfere):

- `ponte-<pid>.txt` é o batimento: a GUI o reescreve a cada segundo (Tcl `after`, que roda na GUI).
- `pedido-<id>.txt` traz uma linha: `ping`, `estado <run>` ou `rodar <run> [forcar] [reiniciar]`.
- `resposta-<id>.txt` é escrito por inteiro (`.tmp` + rename).

O pedido é reivindicado por rename: com duas GUIs abertas, só uma executa. Um pedido com mais de 30 s é
descartado.

## Ponte: resultados

| # | Caso | Resultado |
| :-- | :-- | :-- |
| 0 | Timer na GUI | O batimento chega a cada 1 s. A GUI continua usável. |
| 1 | `ping`, `estado` | Respondem em 0,2–1 s (o atraso é o intervalo de 1 s). |
| 2 | `rodar impl_6` (sem checkpoint) | Lançada na hora. A GUI mostra a run em Design Runs, termina em ~4 min com `top_core_routed.dcp`, e a GUI segue respondendo durante a execução. |
| 3 | Pedido repetido com a run rodando | `erro ja_rodando`. |
| 4 | Lixo: pedido vazio, texto aleatório, `estado [exit]`, `rodar impl_6;exit` | Erro claro (`comando_desconhecido`, `run_inexistente`). Nada é avaliado como Tcl. |
| 5 | Curinga: `estado impl_?` | **Falha achada**: o `get_runs` aceita curinga e devolveu 9 runs, então `rodar impl_?` lançaria as 9. **Corrigido**: nome de run só `[A-Za-z0-9_]`, senão `erro run_invalido`. |
| 6 | Pasta da ponte apagada com a GUI aberta | Recriada no segundo seguinte. |
| 7 | Pedido com 2 min (feito com a GUI fechada) | Descartado. Um pedido de menos de 30 s feito antes de a GUI abrir é atendido (ver §Desenho, cancelamento). |
| 8 | Fechar a GUI pelo X no meio da run | O Vivado pergunta se quer sair. Com o diálogo aberto, a ponte continua respondendo. |
| 9 | Matar só a GUI no meio da run | **A run continua**: o servidor de execuções (`vrs.exe`) e o Vivado em batch são outros processos. Ela termina sozinha, e a GUI reaberta mostra o resultado certo (`route_design Complete, Failed Timing!`). |
| 10 | Duas GUIs no mesmo projeto | As duas respondem, cada pedido vai para uma. **A visão diverge**: a GUI que não lançou a run a vê como `Not started`. Essa GUI aceitou `rodar` e relançou a run em andamento: o segundo lançamento falhou com "Permissão negada" no `runme.log` e o status ficou preso em `Running Design Initialization` nas duas, enquanto o Vivado de verdade seguia. |
| 11 | Matar só o Vivado da run | A GUI que lançou marca `place_design ERROR`. O relançamento precisa de `reset_run`, e a ponte agora reseta sempre que o status não é `Not started`. |
| 12 | GUI fechada, run em batch (`open_project` + `launch_runs` + `wait_on_run`) | Funciona. Uma GUI aberta no meio acompanha a run até o fim e recusa relançá-la (`ja_rodando`). |
| 13 | **Falta de energia**: GUI, `vrs` e Vivado da run mortos de uma vez no meio do roteamento | Tudo morre em 0,2 s. A GUI reaberta mostra a run como `Running route_design...` **para sempre**: uma run fantasma, porque o Vivado não confere o PID do `.vivado.begin.rst`. `rodar` responde `ja_rodando`. **Corrigido** com `rodar <run> reiniciar`, que reseta mesmo "Running": o `reset_run` funciona no fantasma, e a run relançada terminou normalmente. |
| 14 | Batimentos de GUIs mortas | Os arquivos `ponte-<pid>.txt` ficam na pasta. Vale a `hora` de dentro: um batimento com mais de 3 s é de uma GUI fechada. |

Observações:

- **Nenhum `.xpr` corrompido** em todos os casos. O Vivado reescreve o `.xpr` ao lançar e ao resetar
  runs, e isso já acontecia com a GUI sozinha. A cópia de antes dos testes está no backup.
- **Uma run lenta não está travada**: a `impl_2` (ExtraNetDelay_high) leva ~18 min e fica minutos em
  "Post Placement Timing Optimization" sem escrever no log, com a CPU cheia. Silêncio no log não é sinal
  de travamento.

## Desenho que sai dos testes (lado da extensão)

1. **GUI aberta com a ponte** (batimento fresco, ≤ 3 s, do mesmo `.xpr`): a extensão pede
   `rodar <run>`. Antes de pedir, ela recusa nestes casos:
   - **duas GUIs com o mesmo projeto**: "feche uma" (caso 10);
   - **a run já está rodando**: há um processo com `runs/<run>/runme.bat` na linha de comando, conferido
     pelo Windows (CIM), o que vale também para runs de outra GUI ou em batch.

   Se a ponte diz `Running` mas nenhum processo roda a run, é um fantasma: a extensão manda
   `reiniciar` (caso 13).
2. **Cancelamento do pedido**: sem resposta em ~10 s, a extensão apaga o próprio `pedido-<id>.txt`. Se
   ela conseguiu apagar, nenhuma GUI o pegou (o rename de reivindicação torna isso seguro).
3. **GUI fechada**: a extensão roda em batch (`open_project`, `reset_run` se preciso, `launch_runs`,
   `wait_on_run`). Uma GUI aberta depois acompanha (caso 12).
4. **GUI aberta sem a ponte** (um `vivado.exe -mode gui` com o `.xpr` vivo e sem batimento): a
   extensão não roda em batch nem pede. Ela explica como carregar a ponte (Tools > Run Tcl Script ou
   `Vivado_init.tcl`).
5. **Acompanhamento**: pelo `estado <run>` da ponte (etapa e progresso) ou pelos marcadores `.rst`
   da pasta da run. A base aparece quando surge o `top_core_routed.dcp` (o watcher já existe).

## Extensão rodando implementações com o Vivado de verdade

Etapa opt-in `f6` do roteiro de integração (`test/integracao/rodar.ps1 -Etapas f6`, ~20 min). Ela chama
o `rodarImplGui` da extensão, o mesmo de escolher uma implementação "precisa rodar" na busca de bases.
As mensagens são anotadas e respondidas sem botão, e o "Rodar assim mesmo" (synth desatualizado) é
recusado: o roteiro nunca força o `synth_1`. A GUI é aberta e fechada pelo próprio roteiro. Outra
sessão rodava um Vivado em lote de outro projeto ao mesmo tempo. Ele não atrapalhou: não é GUI nem
roda uma run deste projeto.

| Caso | Resultado |
| :-- | :-- |
| GUI fechada, mas um job com Vivado rodando (`-Detect`) | Recusa na hora, com "O Vivado está ocupado (programar_placa)", e não entra na fila. |
| Lote até o fim (`impl_33`, Flow_RuntimeOptimized) | 1:40. A árvore mostra a etapa de `link_design` a `report_power`. O job sai com código 0 e `RESULTADO ok …` (a saída atravessa o `vivado.bat` e o `.ps1`). A base volta com o timing. |
| Lote cancelado no `place_design` (`impl_9`) | "cancelado" e, 10 s depois, nenhum processo sobra: nem o `runme` (cmd, cscript) nem o `vivado.exe` e o `vrs.exe` do lote. O `taskkill /T` do job alcança tudo, porque em lote o `launch_runs` cria a run como neta do Vivado. |
| Lote de novo depois do cancelar | Reseta e roda até o fim (3:27). |
| GUI abrindo, ponte ainda não carregada | `gui_sem_ponte` com o PID da GUI: não roda em lote. |
| Run pela ponte (`impl_20`, NetDelay_low) | Batimento em ~30 s depois de abrir a GUI. A run roda na GUI (6:37) e vira base. |
| Run pela ponte morta por fora no meio (árvore do `runme`) | A extensão solta em 58 s com "parou sem terminar". A GUI fica com a run em `Running Design Initialization...` (o fantasma do caso 13). |
| Lote com a run fantasma (GUI fechada) | O `rodar_run.tcl` reseta e roda até o fim (1:46, código 0). |

Não coberto pelo roteiro: o botão Cancelar da notificação da ponte, que precisa de um clique. Ele mata
a mesma árvore do caso "morta por fora".

## Extensão: casos extremos

Roteiro opt-in `test/integracao/caos.ps1`, ~10 min. Ele usa um VS Code de teste com perfil temporário e
só mata processos desse VS Code. No meio de uma Nova base real (`synth.ps1 -Bitstream` com `leds`), o
orquestrador dá o golpe 60 s depois de o Vivado começar. Em seguida abre outro VS Code (papel `depois`)
e anota o que ele encontra. Por último, confere se a fila anda com um `-Detect`.

| Cenário | Primeira rodada | Depois das correções |
| :-- | :-- | :-- |
| **matar_vivado**: o `vivado.exe` do job morre (o Vivado caiu) | synth sai com código 2 e a extensão avisa na hora. Não lista base, não deixa o "Criando…" preso e a fila segue livre. | igual |
| **fechar**: janela fechada pelo X com o job rodando | **Falha**: o PowerShell do job morre, mas o `cmd` e o `vivado.exe` **seguem sozinhos**. A extensão reaberta não os vê, porque o PID do registro morreu. O Vivado termina e escreve `top_core_routed.dcp` e `.bit` sem `resumo.txt`, e a próxima síntese roda junto com ele. | 10 s depois **nenhum processo do job vivo**. A extensão reaberta começa limpa: registro sem `fim` ignorado, pasta parcial fora da lista, fila livre. |
| **travar**: VS Code morto (crash), job intocado | **Falha**: a mesma do fechar. O registro fica sem `fim` e o órfão é invisível. | O órfão (`cmd` + `vivado`) aparece como **"Vivado órfão"** e **segura a fila**: o `-Detect` esperou. Quando ele acaba (`orfao`), a base aparece sozinha com o timing do `timing.rpt` e o `.bit`. "Refazer o resumo" (`synth.ps1 -ParseOnly`) escreve o `resumo.txt` e a linha do histórico. |
| **energia**: tudo morto de uma vez (18 processos em 0,27 s) | A extensão reaberta começa limpa: registro sem `fim` ignorado, pasta parcial fora da lista, fila livre. | igual |
| Registro cortado ou vazio em `build/execucoes/` (energia caiu durante a escrita) | Ignorado, e a extensão segue respondendo. | igual |
| `.xpr` cortado no meio da escrita | Teste de unidade: `implsDoXpr` devolve só as runs inteiras, sem erro. | igual |

**Causa das duas falhas.** O Node (libuv) põe cada processo filho num Job Object do Windows com
*kill-on-close* e *breakaway* silencioso. Quando o host de extensões morre, o Windows mata o filho
direto (o PowerShell), mas os netos (`cmd` do `vivado.bat`, `vivado.exe`) estão fora do job e ficam.
Foi confirmado fora do VS Code com um Node, um PowerShell e um `ping` neto. O `dispose` já tentava
matar a árvore com um `taskkill` assíncrono. Só que esse `taskkill` também era filho do host e morria
junto antes de agir.

**Correções** (extensão):

1. O `dispose` mata a árvore com `spawnSync` (`taskkill /T /F`), que espera terminar. Isso resolve o
   fechar.
2. Um registro sem `fim` com o script morto tem órfãos: processos cujo `ParentProcessId` é o PID morto
   (o Windows o guarda), criados depois do início e antes de um eventual processo novo com o mesmo PID.
   Eles contam como job rodando: aparecem no indicador e no menu, seguram a fila e podem ser
   encerrados. Isso resolve o travar.
3. Fim de um órfão de synth com checkpoint novo: um aviso oferece "Refazer o resumo". Enquanto isso,
   o timing da base vem do `timing.rpt`, e um watcher no `resumo.txt` atualiza a lista.

Não testado: gravação interrompida, porque a placa não estava no USB. A configuração da FPGA é volátil,
então uma gravação cortada deixa a placa sem programa até a próxima gravação, que deve funcionar
normalmente. Para testar à mão: tirar o cabo no meio de "Programa → placa" e gravar de novo.
