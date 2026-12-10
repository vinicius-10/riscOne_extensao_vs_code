Mudança 7 do plano da extensão do VS Code (`D:\valuc\tcc\riscv-vscode`, arquivo
`docs/planos/2026-12-09-plano-extensao.md`): **o tamanho das memórias passa a estar escrito num lugar
só, o `processador.json`.** Faça neste repositório, seguindo o `CLAUDE.md` daqui, e responda no fim com
o resumo pedido na última seção. A sessão da extensão confere esse resumo e faz a parte dela.

## Problema

Hoje a IMEM tem 1024 palavras (4 KiB) e a DMEM 256 palavras (1 KiB), e esses números estão repetidos
em cinco lugares:

| Arquivo | Valor |
| :-- | :-- |
| `vivado/processador_riscV.srcs/sources_1/new/core.sv` | `INSTR_MEM_DEPTH = 1024`, `DATA_MEM_DEPTH = 256` |
| `vivado/processador_riscV.srcs/sim_1/new/tb_core.sv` | `.INSTR_MEM_DEPTH(1024)`, `.DATA_MEM_DEPTH(256)` |
| `software/common/link.ld` | `LENGTH = 4K` (IMEM) e `LENGTH = 1K` (DMEM) |
| `software/build_sw.ps1` | `$ImemBytes = 4096`, `$DmemBytes = 1024` (e `$StackMargin = 256`) |
| `scripts/trocar_programa.tcl` | `IMEM_WORDS 1024`, `DMEM_WORDS 256` |

Mudar o tamanho exige lembrar dos cinco. Se esquecer um, o programa é compilado para uma memória e o
hardware tem outra, e o erro só aparece na simulação ou na placa.

## O que fazer

1. **Descritor.** Pôr os tamanhos em `memorias` do `processador.json`, ao lado do `arquivo` que já
   existe: `palavras` em cada memória e a margem da pilha na DMEM. Proposta:

   ```json
   "memorias": {
     "imem": { "arquivo": "program_bytes.mem", "palavras": 1024 },
     "dmem": { "arquivo": "data.mem", "palavras": 256, "pilhaMinima": 256 }
   }
   ```

   O `pilhaMinima` em bytes corresponde ao `$StackMargin` de hoje. Se preferir outro nome ou outra
   unidade, tudo bem, desde que fique documentado no `docs/CONTRATO_SCRIPTS.md`.
2. **Scripts leem do descritor.** O `build_sw.ps1` e o `trocar_programa.tcl` leem os tamanhos do
   `processador.json`, sem valores fixos. Se o descritor não tiver o campo, eles param com erro claro;
   nada de cair em silêncio num valor padrão.
3. **`link.ld`.** Passa a receber os tamanhos do `build_sw`, por exemplo com `--defsym` ou gerando um
   trecho incluído pelo `link.ld`. Como fazer é decisão daqui.
4. **RTL coerente com o descritor.** O `core.sv` e o `tb_core.sv` continuam com os parâmetros, mas
   alguma coisa garante que batem com o descritor. Pode ser um script que confere e falha quando não
   batem (chamado pelo `synth.ps1` e pelo `run_tb.ps1`), ou o descritor gerando os parâmetros. Escolha
   aqui o mais simples.
5. **A base registra o tamanho.** O `synth.ps1` grava no `resumo.txt` de cada base os tamanhos com que
   ela foi sintetizada. Use uma linha própria, fácil de parsear, por exemplo
   `memorias imem=1024 dmem=256`. A extensão vai usar essa linha para marcar como "não serve para
   troca" uma base com tamanho diferente do atual (trocar o programa nela daria errado). As bases antigas
   não têm a linha, e a extensão as trata como "tamanho desconhecido".
6. **Contrato.** Subir para **1.8.0** no `processador.json` e no histórico do
   `docs/CONTRATO_SCRIPTS.md`, descrevendo os campos novos do descritor e a linha nova do `resumo.txt`.
   A saída de console dos scripts não deve mudar. Se mudar, descreva exatamente como no resumo.

## Como conferir

- Com os tamanhos atuais, tudo continua igual: `build_sw` de um app, `run_tb.ps1` e um
  `trocar_programa` numa base existente dão o mesmo resultado de antes.
- Mudar `palavras` só no descritor, sem mudar o RTL, faz a conferência do passo 4 falhar com mensagem
  clara. Desfaça depois.
- Não precisa rodar uma síntese longa para testar o passo 5, se der para testar a escrita do
  `resumo.txt` de outro jeito. Se precisar, avise antes.

## Resposta para a sessão da extensão

No fim, responda com:

- os nomes finais dos campos do descritor e da linha do `resumo.txt`, com um exemplo de cada;
- qualquer mudança na saída de console dos scripts, mesmo pequena;
- o que acontece quando o descritor não tem os tamanhos;
- os commits feitos.
