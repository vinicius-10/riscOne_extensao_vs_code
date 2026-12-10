# riscv-vscode

Extensão do VS Code para o processador RISC-V RV32I do TCC (`processador_riscV`): compilar programas,
simular, gerar o bitstream a partir de uma base roteada (rota de implementação escolhida) e gravar a
Nexys A7 sem digitar comandos.

Em desenvolvimento. O contrato com os scripts do processador está em
[docs/FLUXO_PROCESSADOR.md](docs/FLUXO_PROCESSADOR.md) e o plano, com as fases, em
[docs/planos/2026-12-09-plano-extensao.md](docs/planos/2026-12-09-plano-extensao.md).

## Desenvolvimento

- `npm run compile`: compila para `out/`.
- `npm test`: testes dos parsers e do descritor com saídas reais dos scripts (`test/fixtures/`), sem VS Code.
- F5 no VS Code: abre a janela de desenvolvimento com a pasta do processador.
- `powershell -ExecutionPolicy Bypass -File .\test\integracao\rodar.ps1`: roteiro de integração num VS Code
  separado (perfil temporário), rodando os scripts reais do processador (~2 min, sem síntese). Com
  `$env:RISCV_PAUSA = '6'` ele pausa entre as etapas para dar tempo de olhar a barra de status.
