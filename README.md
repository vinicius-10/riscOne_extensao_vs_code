# RiscOne para VS Code: extensão do fluxo do processador RISC-V

![Linguagem](https://img.shields.io/badge/Linguagem-TypeScript-blue)
![VS Code](https://img.shields.io/badge/VS%20Code-%E2%89%A51.100-007ACC)
![Ferramenta](https://img.shields.io/badge/Vivado-2025.2-lightgrey)
![FPGA](https://img.shields.io/badge/FPGA-Nexys%20A7--100T-red)
![Contrato](https://img.shields.io/badge/Contrato%20dos%20scripts-1.8.0-informational)
![Status do Projeto](https://img.shields.io/badge/Status-Em%20uso-green)
![Tipo](https://img.shields.io/badge/Tipo-Acadêmico-blue)
![Licença](https://img.shields.io/badge/Licença-MIT-green)

Extensão do VS Code desenvolvida especialmente para o **[RiscOne](https://github.com/vinicius-10/RiscOne)**,
o processador RISC-V RV32I monociclo feito como Trabalho de Conclusão de Curso. O processador, os scripts
e a documentação ficam no repositório dele: <https://github.com/vinicius-10/RiscOne>.

A extensão pode ser reutilizada, editada e distribuída livremente, sob a [licença MIT](LICENSE).

Ela tem painel, botões e barra de status, e cobre
estes passos sem digitar comandos:

- compilar um programa;
- simular;
- gerar o bitstream a partir de uma base roteada;
- gravar a placa Nexys A7-100T.

Destaques:

- **Não refaz o fluxo:** a extensão chama os scripts do processador (`scripts/*.ps1`), mostra a saída e lê
  os resultados. A lógica fica toda nos scripts.
- **Troca só o programa:** o `.bit` novo reaproveita uma base já roteada. O Vivado não refaz síntese nem
  implementação, e o bitstream sai em 1 a 2 min.
- **Conversa com a GUI do Vivado:** uma ponte em Tcl deixa a extensão pedir à GUI aberta que rode uma
  implementação. Assim, nunca há dois Vivados mexendo no mesmo projeto.

## Sumário

**Neste README**

- [Organização do repositório](#organização-do-repositório)
- [Como funciona](#como-funciona)
- [Pré-requisitos](#pré-requisitos)
- [Instalar](#instalar)
- [Usar](#usar)
- [Implementações da GUI e a ponte](#implementações-da-gui-e-a-ponte)
- [Desenvolvimento](#desenvolvimento)
- [Limitações conhecidas](#limitações-conhecidas)
- [Licença](#licença)

**Documentos em [`docs/`](docs/)**

- [FLUXO_PROCESSADOR.md](docs/FLUXO_PROCESSADOR.md): o contrato com os scripts do processador. Ele traz
  comandos, parâmetros, saídas, arquivos de resultado, códigos de saída, as regex dos parsers e o escopo da
  extensão. É o melhor ponto de partida para entender a extensão.
- [planos/](docs/planos/): plano das fases, relatórios de teste (ponte, teste final) e a lista de ajustes de
  usabilidade.

## Organização do repositório

```text
riscv-vscode
├── src/                      código da extensão (TypeScript)
│   ├── extension.ts          ativação, comandos e descoberta do processador
│   ├── jobs.ts               fila de jobs, execução dos scripts e cancelamento (taskkill /T /F)
│   ├── parse.ts              parsers das saídas e dos arquivos de resultado dos scripts
│   ├── descritor.ts          leitura do processador.json e conferência do contrato
│   ├── descoberta.ts         programas, bases (sínteses e implementações da GUI) e testbenches
│   ├── acoes.ts              compilar, simular, gerar bitstream, gravar, nova base
│   ├── ponte.ts              conversa com a GUI do Vivado pela ponte
│   ├── arvores.ts, busca.ts  barra lateral (Programas, Bases, Placa, Processador) e buscas
│   ├── statusbar.ts          modo, botão de executar e indicador do job
│   ├── testes.ts             testbenches na aba Testing do VS Code
│   └── painel/               painéis de comparação de bases e do último job
├── tcl/                      Tcl que roda no Vivado
│   ├── ponte_vivado.tcl      ponte carregada na GUI
│   └── rodar_run.tcl/.ps1    roda uma implementação num Vivado em lote (GUI fechada)
├── test/                     testes sem VS Code (node --test) e roteiro de integração
│   ├── fixtures/             saídas reais dos scripts usadas nos testes
│   └── integracao/           roteiro num VS Code separado com os scripts reais
├── media/                    ícones
├── docs/                     contrato com os scripts e planos
└── package.json              manifesto da extensão (comandos, menus, configurações)
```

## Como funciona

```text
VS Code (extensão)
├── lê ── processador.json, build/**/resumo.txt, .xpr e runs/ (só leitura)
├── chama ── powershell -File <script>.ps1  (cwd = raiz do processador)
│            ├── software/build_sw.ps1          compila o programa (.mem, .elf, .lst)
│            ├── scripts/run_tb.ps1             simula (xsim)
│            ├── scripts/synth.ps1              síntese e implementação em lote: nova base
│            ├── scripts/trocar_programa.ps1    troca o programa no .bit de uma base
│            └── scripts/programar_placa.ps1    grava a placa por JTAG
└── conversa ── build/ponte_vivado/  ⇄  ponte_vivado.tcl na GUI do Vivado
```

| Parte | Papel |
|---|---|
| Descritor (`processador.json`) | Diz onde ficam o projeto, os programas e as memórias (com tamanho e pilha mínima), e a versão do contrato. Com scripts de outra versão maior, a extensão avisa e bloqueia o que não sabe fazer. |
| Jobs | Os jobs com Vivado rodam um por vez, e os outros esperam na fila. Um script rodado no terminal, fora da extensão, também aparece no indicador e segura a fila. Cancelar mata a árvore inteira de processos, Vivado incluído. |
| Bases | São as sínteses em `build/synth/` e as implementações do `.xpr`. Uma base com memórias de tamanho diferente do `processador.json` aparece como **não serve para troca**, e a extensão não a usa. |
| Ponte | Arquivos de pedido e resposta em `build/ponte_vivado/`, sem rede, então o antivírus não atrapalha. Quem mexe no projeto é sempre o próprio Vivado. |

## Pré-requisitos

- **VS Code 1.100** ou mais novo, no Windows (os scripts são `.ps1`, no Windows PowerShell 5.1).
- O **repositório do processador** ([RiscOne](https://github.com/vinicius-10/RiscOne)) clonado, com contrato
  dos scripts 1.8.x.
- **Vivado 2025.2**, para simular, sintetizar, gerar bitstream e gravar.
- **xPack `riscv-none-elf-gcc` 15.2.0**, para compilar os programas.
- **Node.js e npm**, só para gerar o `.vsix` a partir do código.

## Instalar

1. Gere o pacote, ou use um `.vsix` já gerado:

   ```powershell
   npm install; npm run package
   ```

2. Instale no VS Code. Pelo menu, vá em **Extensões → ⋯ → Instalar do VSIX…**. Pelo terminal:

   ```powershell
   code --install-extension .\riscv-tcc-0.1.0.vsix
   ```

3. Abra a **pasta do processador** no VS Code. A extensão ativa sozinha quando a pasta tem um `.xpr` ou um
   `scripts/run_tb.ps1`, e o ícone **RISC-V** aparece na barra lateral.

4. Confira os caminhos das ferramentas em **Configurações → RISC-V TCC**. As ferramentas ficam fora do PATH;
   a extensão repassa esses caminhos aos scripts:

   | Configuração | Para quê | Padrão |
   | :-- | :-- | :-- |
   | `riscv.vivadoBin` | Vivado (`VIVADO_BIN`) | `D:\ProgramFiles\AMDVitis\2025.2\Vivado\bin` |
   | `riscv.gccBin` | `riscv-none-elf-gcc` (`RISCV_GCC_BIN`) | `D:\ProgramFiles\xpack-riscv-none-elf-gcc-15.2.0-1\bin` |
   | `riscv.projetoVivado`, `riscv.pastaApps` | Projeto `.xpr` e pasta dos programas, se não forem os do `processador.json` | vazio |
   | `riscv.intervaloPlacaUsb` | Segundos entre as conferências da placa pelo USB (`0` desliga) | 15 |
   | `riscv.limiteSemAtividade` | Minutos sem saída até avisar "sem atividade" (nunca cancela) | 3 |

5. Se for usar a GUI do Vivado, rode uma vez o comando **RISC-V: Carregar a ponte sempre que o Vivado
   abrir**. Os detalhes estão em [A ponte](#a-ponte).

**Extensões recomendadas para usar junto:**

- Para o Verilog do processador (sintaxe, navegação e lint): a **Verilog-HDL/SystemVerilog/Bluespec
  SystemVerilog** (`mshr-h.veriloghdl`). Esta extensão cuida do fluxo, não do editor de HDL.
- Para os programas em C: a **C/C++** da Microsoft. Depois de instalá-la, rode **RISC-V: Configurar o
  IntelliSense do C/C++ para o gcc RISC-V**.

## Usar

A barra lateral **RISC-V** tem quatro seções:

| Seção | O que tem |
|---|---|
| **Programas** | O programa ativo, os recentes e "Todos os programas…". Clique num programa para torná-lo ativo. Os botões compilam, simulam e abrem o disassembly (`.lst`). |
| **Bases** | A base do bitstream em uso, as fixadas, as recentes e "Todas as bases…". O tooltip mostra o timing e o tamanho das memórias. Daqui saem "Comparar bases" e "Nova base" (síntese e implementação). |
| **Placa** | Se a placa está conectada. Daqui você grava o programa ativo na base em uso ou um `.bit` qualquer. |
| **Processador** | O `processador.json`: contrato dos scripts, memórias e pilha mínima. |

Na **barra de status** ficam três itens:

- o modo, **Simulação** ou **Placa**;
- o botão ▶, que simula ou grava o programa ativo conforme o modo;
- o indicador do job em andamento. Clique nele para ver a saída ou cancelar.

A saída completa de cada job fica em **Saída → RISC-V**. O comando "Ver resultado do último job" mostra
o resumo. Os testbenches também aparecem na aba **Testing** do VS Code.

Fluxo típico na placa:

1. Escolha o programa ativo.
2. Escolha a base.
3. Ponha o modo em **Placa**.
4. Clique em ▶. A extensão compila, gera o `.bit` trocando o programa na base e grava.

## Implementações da GUI e a ponte

Em "Todas as bases", as implementações do `.xpr` sem checkpoint roteado aparecem como **precisa rodar**.
Escolher uma manda o **próprio Vivado** rodá-la, e a extensão nunca escreve no `.xpr` nem nas runs. O que
acontece depende da GUI:

| GUI do Vivado | O que a extensão faz |
|---|---|
| Fechada | Roda a implementação num Vivado em lote, sem janela, como um job comum (com etapa, cancelar e fila). |
| Aberta com a ponte | Pede à GUI que rode, e a run aparece em Design Runs como se você tivesse mandado. |
| Aberta sem a ponte | Recusa, porque seriam dois Vivados no mesmo projeto, e oferece copiar o comando que carrega a ponte. |

Quando a run termina, a base entra em Recentes, e a notificação oferece **Usar como base**. Se a síntese
estiver desatualizada, a extensão pergunta antes de rodar: rodar assim mesmo refaz o `synth_1`, e o
Vivado reseta as outras implementações.

### A ponte

A ponte (`ponte_vivado.tcl`) é um script Tcl pequeno que roda dentro da GUI e só vale enquanto a janela
estiver aberta. Há duas formas de carregá-la:

- **Sempre, sozinha (recomendado):** rode o comando **RISC-V: Carregar a ponte sempre que o Vivado
  abrir**.
  - Ele põe uma linha no `%APPDATA%\Xilinx\Vivado\Vivado_init.tcl`, que todo Vivado lê ao abrir.
  - Num Vivado sem janela, como os dos scripts e das sínteses, a ponte sai na hora e não faz nada.
  - Ao abrir a GUI, aparece `RISCV_PONTE: ponte 1 ativa` no Tcl Console.
- **Uma vez:** cole no Tcl Console da GUI o comando que o aviso de "sem a ponte" copia.

A extensão guarda a ponte na pasta global dela no VS Code, que não muda entre versões. Por isso a linha do
`Vivado_init.tcl` continua valendo depois de atualizar a extensão. Se o arquivo já tinha uma linha
apontando para outro lugar, o comando a troca.

## Desenvolvimento

```powershell
npm run compile      # compila para out/
npm test             # testes dos parsers, do descritor e da ponte, com saídas reais (test/fixtures/), sem VS Code
npm run package      # gera o .vsix
```

- **F5 no VS Code:** abre a janela de desenvolvimento (Extension Development Host). Abra nela a pasta do
  processador.
- **Roteiro de integração:** roda os scripts reais do processador num VS Code separado, com perfil
  temporário. Leva uns 2 min, sem síntese.

  ```powershell
  powershell -ExecutionPolicy Bypass -File .\test\integracao\rodar.ps1
  ```

  - Para pausar entre as etapas e dar tempo de olhar a barra de status, defina antes
    `$env:RISCV_PAUSA = '6'`.
  - `-Etapas f5` roda uma síntese real.
  - `-Etapas f6` roda implementações da GUI em lote e pela ponte (uns 20 min).
- Se faltar algo nos scripts, a mudança é feita no repositório do processador. O
  [FLUXO_PROCESSADOR.md](docs/FLUXO_PROCESSADOR.md) é atualizado junto com o parser.

## Limitações conhecidas

- Só no Windows: os scripts do processador são PowerShell, e o cancelamento usa `taskkill`.
- Depende do repositório do processador na versão de contrato 1.8.x.
  - Bases de antes da 1.8.0 não registram o tamanho das memórias. Elas aparecem como "tamanho desconhecido"
    e continuam sendo usadas.
  - Sem `processador.json`, os scripts recusam rodar.
- Alguns resultados e erros só aparecem no canal de saída. O principal é o da simulação. Esses e outros
  ajustes estão em [planos/2026-12-10-usabilidade.md](docs/planos/2026-12-10-usabilidade.md).

## Licença

[MIT](LICENSE): a extensão pode ser usada, copiada, modificada e distribuída livremente, desde que o aviso de
copyright e a licença acompanhem as cópias. Ela foi feita para o [RiscOne](https://github.com/vinicius-10/RiscOne),
mas pode ser adaptada para outros processadores que sigam o mesmo contrato de scripts
([FLUXO_PROCESSADOR.md](docs/FLUXO_PROCESSADOR.md)).
