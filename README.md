# RISC-V TCC

Extensão do VS Code para o processador RISC-V RV32I do TCC (`processador_riscV`). Com ela você compila
programas, simula, gera o bitstream a partir de uma base roteada e grava a Nexys A7 sem digitar comandos.

A extensão não refaz o fluxo: ela chama os scripts do processador (`scripts/*.ps1`), mostra a saída e lê
os resultados. O contrato com esses scripts (comandos, saídas, códigos de saída) está em
`docs/FLUXO_PROCESSADOR.md`, no repositório da extensão. Esta versão entende o contrato **1.7.0**. Com
scripts mais novos de outra versão maior, ela avisa e bloqueia o que não sabe fazer.

## Instalar

1. Gere o pacote (ou use um `.vsix` já gerado):

   ```powershell
   npm install; npm run package
   ```

2. Instale no VS Code: **Extensões → ⋯ → Instalar do VSIX…** e escolha `riscv-tcc-<versão>.vsix`, ou:

   ```powershell
   code --install-extension .\riscv-tcc-0.1.0.vsix
   ```

3. Abra a **pasta do processador** (`processador_riscV`) no VS Code. A extensão ativa sozinha quando a
   pasta tem um `.xpr` ou `scripts/run_tb.ps1`, e o ícone **RISC-V** aparece na barra lateral.

4. Confira os caminhos das ferramentas em **Configurações → RISC-V TCC**. Eles estão fora do PATH e são
   repassados aos scripts:

   | Configuração | Para quê | Padrão |
   | :-- | :-- | :-- |
   | `riscv.vivadoBin` | Vivado (`VIVADO_BIN`) | `D:\ProgramFiles\AMDVitis\2025.2\Vivado\bin` |
   | `riscv.gccBin` | `riscv-none-elf-gcc` (`RISCV_GCC_BIN`) | `D:\ProgramFiles\xpack-riscv-none-elf-gcc-15.2.0-1\bin` |
   | `riscv.texliveBin` | TeX Live (`TEXLIVE_BIN`) | `D:\ProgramFiles\texlive\2021\bin\win32` |
   | `riscv.projetoVivado`, `riscv.pastaApps` | Projeto `.xpr` e pasta dos programas, se não forem os do `processador.json` | vazio |
   | `riscv.intervaloPlacaUsb` | Segundos entre as conferências da placa pelo USB (`0` desliga) | 15 |
   | `riscv.limiteSemAtividade` | Minutos sem saída até avisar "sem atividade" (nunca cancela) | 3 |

### Extensão recomendada para usar junto

Para o código Verilog do processador (destaque de sintaxe, navegação e lint), instale a **Verilog-HDL/
SystemVerilog/Bluespec SystemVerilog** (`mshr-h.veriloghdl`). Esta extensão cuida do fluxo, não do editor
de HDL. Para os programas em C, use a **C/C++** da Microsoft e rode o comando **RISC-V: Configurar o
IntelliSense do C/C++ para o gcc RISC-V**.

## Usar

A barra lateral **RISC-V** tem quatro partes:

- **Programas:** o programa ativo, os recentes e "Todos os programas…". Clique num programa para torná-lo
  ativo. Os botões compilam, simulam e abrem o disassembly (`.lst`).
- **Bases:** a base do bitstream em uso, as fixadas, as recentes e "Todas as bases…". A busca mostra as
  bases das sínteses (`build/synth/`) e as implementações da GUI do Vivado. Daqui saem também "Comparar
  bases" e "Nova base", que roda síntese e implementação.
- **Placa:** se a placa está conectada, gravar o programa ativo na base em uso e gravar um `.bit` qualquer.
- **Processador:** o `processador.json`, com a versão do contrato dos scripts.

Na barra de status ficam o modo (**Simulação** ou **Placa**), o botão que simula ou grava o programa ativo
conforme o modo, e o indicador do job em andamento. Clique no indicador para ver a saída ou cancelar.
Cancelar mata a árvore inteira de processos, Vivado incluído. A saída completa de cada job fica em
**Saída → RISC-V**, e "Ver resultado do último job" mostra o resumo.

Os jobs com Vivado rodam um por vez e os outros esperam na fila. Um script rodado no terminal, fora da
extensão, também aparece no indicador e segura a fila.

### Implementações da GUI do Vivado que ainda não rodaram

Em "Todas as bases", as implementações do `.xpr` sem checkpoint roteado aparecem como **precisa rodar**.
Escolher uma manda o **próprio Vivado** rodá-la. A extensão nunca escreve no `.xpr` nem nas runs:

- **GUI do Vivado fechada:** roda num Vivado em lote, sem janela, como um job comum (com etapa,
  cancelar e fila).
- **GUI aberta com a ponte:** pede à GUI que rode, e a run aparece em Design Runs como se você tivesse
  mandado.
- **GUI aberta sem a ponte:** recusa, porque seriam dois Vivados no mesmo projeto, e oferece copiar o
  comando que carrega a ponte.

Quando a run termina, a base entra em Recentes e a notificação oferece **Usar como base**. Se a síntese
estiver desatualizada, a extensão pergunta antes: rodar assim mesmo refaz o `synth_1`, e o Vivado reseta
as outras implementações.

#### A ponte com a GUI

A ponte (`ponte_vivado.tcl`) é um script Tcl pequeno que roda dentro da GUI. A extensão e o Vivado
conversam por arquivos em `build/ponte_vivado/` do processador, sem rede, então o antivírus não
atrapalha. Ela vale enquanto a janela do Vivado estiver aberta. Há duas formas de carregá-la:

- **Sempre, sozinha (recomendado):** rode o comando **RISC-V: Carregar a ponte sempre que o Vivado
  abrir**. Ele põe uma linha no seu `%APPDATA%\Xilinx\Vivado\Vivado_init.tcl`, que todo Vivado lê ao
  abrir. Num Vivado sem janela (os scripts, as sínteses) a ponte sai na hora e não faz nada. Ao abrir a
  GUI aparece `RISCV_PONTE: ponte 1 ativa` no Tcl Console.
- **Uma vez:** cole no Tcl Console da GUI o comando que o aviso de "sem a ponte" copia.

A extensão guarda a ponte numa pasta que não muda entre versões (a pasta global dela no VS Code). Por
isso a linha do `Vivado_init.tcl` continua valendo depois de atualizar a extensão. Se você já tinha uma
linha apontando para outro lugar, o comando troca essa linha.

## Desenvolvimento

- `npm run compile`: compila para `out/`.
- `npm test`: testes dos parsers, do descritor e da ponte com saídas reais dos scripts (`test/fixtures/`),
  sem VS Code.
- `npm run package`: gera o `.vsix`.
- F5 no VS Code: abre a janela de desenvolvimento com a pasta do processador.
- `powershell -ExecutionPolicy Bypass -File .\test\integracao\rodar.ps1`: roteiro de integração num VS
  Code separado (perfil temporário), rodando os scripts reais do processador (~2 min, sem síntese). Com
  `$env:RISCV_PAUSA = '6'` ele pausa entre as etapas para dar tempo de olhar a barra de status.
  `-Etapas f5` roda uma síntese real, e `-Etapas f6` roda implementações da GUI em lote e pela ponte
  (~20 min).
- O plano, com as fases, e os relatórios de teste ficam em `docs/planos/`.
