# Teste final da extensão instalada (2026-12-10)

O teste da F5 (janela de desenvolvimento) já passou. Este roteiro confere o que mudou depois dele:

- a extensão **instalada pelo `.vsix`**, no VS Code normal;
- a ponte no caminho fixo;
- a Mudança 7 (contrato 1.8.0);
- a configuração do TeX Live, que saiu.

Tempo total: uns 20 min, mais a simulação completa se você quiser rodá-la. Nenhuma síntese longa.

Anote o que der diferente do esperado. Basta o número do passo e o que apareceu.

## 0. Preparação

1. Feche o Vivado e qualquer janela de desenvolvimento (F5) da extensão.
2. Instale o `.vsix`:
   ```powershell
   code --install-extension D:\valuc\tcc\riscv-vscode\riscv-tcc-0.1.0.vsix
   ```
3. Feche e abra o VS Code. Abra a pasta `D:\valuc\tcc\processador_riscV`.

**Esperado:**
- aparece o ícone RISC-V na barra da esquerda;
- a barra de status mostra o programa ativo, a base e a placa;
- na aba Extensões, "riscv-tcc" está instalada.

## 1. Processador e configurações

1. Abra o painel RISC-V e veja a seção **Processador**.

   **Esperado:**
   - Contrato dos scripts **1.8.0**, sem aviso de bloqueio;
   - IMEM `1024 palavras (4096 B) · program_bytes.mem`;
   - DMEM `256 palavras (1024 B) · pilha mínima 256 B · data.mem`.
2. Passe o mouse no ⚙ da barra de status.

   **Esperado:** as mesmas memórias, com a pilha mínima.
3. Abra Ctrl+, e procure `riscv`.

   **Esperado:** só Vivado, gcc, projeto, pasta dos programas e os dois intervalos. **Nenhum TeX Live.**

## 2. Ponte no caminho fixo

1. Rode Ctrl+Shift+P → **"Carregar a ponte sempre que o Vivado abrir (Vivado_init.tcl)"** e confirme em
   "Gravar".
2. Abra `%APPDATA%\Xilinx\Vivado\Vivado_init.tcl`.

   **Esperado:**
   - uma linha só com `ponte_vivado.tcl`;
   - ela é `catch {source {C:/Users/valuc/AppData/Roaming/Code/User/globalStorage/vinicius-10.riscv-tcc/ponte_vivado.tcl}}`
     (não mais `D:/valuc/tcc/riscv-vscode/tcl/...`);
   - as outras linhas que você tinha continuam lá.
3. Rode o comando de novo.

   **Esperado:** aviso de que já está certo, sem gravar outra vez.
4. Abra o Vivado (GUI) com o projeto do processador e espere carregar.

   **Esperado:**
   - no Tcl Console do Vivado, a mensagem de que a ponte foi carregada;
   - a extensão reconhece a GUI com a ponte, por exemplo em uma implementação "precisa rodar".

   Depois, feche o Vivado.

## 3. Programa (scripts 1.8.0 pela extensão)

1. Escolha o programa ativo `asm_exemplo` e clique em **Compilar**.

   **Esperado:** "asm_exemplo compilado: …" com a ocupação. No tooltip, o total da DMEM de 1024 B (pilha a
   partir de 0x400).
2. No modo Simulação, clique em ▶ (tb_program).

   **Esperado:** PASS.
3. Opcional, de 5 a 10 min: na aba Testing, rode todos os testbenches.

   **Esperado:** 12/12 PASS.

## 4. Bases antigas continuam servindo

1. Na árvore **Bases**, passe o mouse em `teste_bitstream`.

   **Esperado:**
   - a linha "tamanho das memórias desconhecido (base de antes do contrato 1.8.0)";
   - **sem** "não serve para troca".
2. Selecione `teste_bitstream` e rode **Gerar bitstream do programa (sem gravar)** com `asm_exemplo`.

   **Esperado:** `.bit` gerado em `build/programa/asm_exemplo/`, em 1 a 2 min.
3. Com a placa ligada, rode **Gravar** (ou Programa → placa).

   **Esperado:** gravada.

## 5. Base com o tamanho registrado (Mudança 7)

Para não rodar uma síntese, refaça só o resumo da `teste_bitstream`. Num terminal, na pasta do processador:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\synth.ps1 -Tag teste_bitstream -ParseOnly
```

Ele sai com código 1 por causa do timing da base (WNS −0,224). Isso é normal. Ele também acrescenta uma
linha no `build/synth/historico.csv`.

1. Abra `build/synth/teste_bitstream/resumo.txt`.

   **Esperado:** a última linha é `memorias imem=1024 dmem=256`.
2. Passe o mouse em `teste_bitstream` na árvore.

   **Esperado:** "memórias: IMEM 1024, DMEM 256 palavras", sem aviso.

## 6. Base que não serve para troca (Mudança 7)

1. No `processador.json` do processador, troque **só** a IMEM para `"palavras": 2048` e salve.

   **Esperado, em poucos segundos:**
   - `teste_bitstream` aparece com ícone de aviso e "não serve para troca" na árvore e na busca de bases;
   - o tooltip diz "IMEM 1024 palavras na base, 2048 no processador.json";
   - se ela for a base selecionada, a barra de status mostra o ícone de aviso;
   - as bases antigas, sem a linha, continuam normais.
2. Com `teste_bitstream` selecionada, tente **Gerar bitstream**.

   **Esperado:** a janela "A base teste_bitstream não serve para trocar o programa…", **sem abrir o
   Vivado**.
3. Rode a simulação (▶ ou um testbench).

   **Esperado:** erro com "Tamanho das memorias no RTL diferente do processador.json (imem 2048, …)".
   Não simula.
4. **Desfaça a mudança.** Na pasta do processador:
   ```powershell
   git checkout -- processador.json
   ```

   **Esperado:** o aviso some da `teste_bitstream`, e a simulação volta a passar.

Se quiser, depois desse teste, mantenha ou descarte a linha que o `-ParseOnly` acrescentou no
`historico.csv`.

## 7. Encerramento

- Se todos os passos deram o esperado, a extensão está pronta para uso.
- Passe os itens que deram diferente para a sessão da extensão.
