// Interface para os scripts do processador RISC-V (contrato em docs/FLUXO_PROCESSADOR.md).
// A extensão só descobre, chama os .ps1, mostra a saída e lê os resultados.
import * as vscode from 'vscode';

export function activate(ctx: vscode.ExtensionContext) {
    const saida = vscode.window.createOutputChannel('RISC-V');
    ctx.subscriptions.push(
        saida,
        vscode.commands.registerCommand('riscv.mostrarSaida', () => saida.show()),
    );
}

export function deactivate() { /* nada a liberar além das subscriptions */ }
