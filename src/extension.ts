// Interface para os scripts do processador RISC-V (contrato em docs/FLUXO_PROCESSADOR.md).
// A extensão só descobre, chama os .ps1, mostra a saída e lê os resultados.
import * as cp from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { acharRaiz, ambiente, configuracaoInicial, escolherPastaApps, escolherProjeto, pastaApps } from './config';
import { CONTRATO_SEM_DESCRITOR, lerDescritor, situacaoContrato } from './descritor';
import { JobResult, JobRunner } from './jobs';
import {
    decodificarCp850, erroBuildSw, erroPowerShell, linhas, Ocupacao, ocupacaoBuildSw, resultadoPlaca, resultadoRunTb,
} from './parse';
import { BarraDeStatus, EstadoDescritor } from './statusbar';

/** Devolve o executor de jobs para o roteiro de teste de integração (test/integracao/). */
export function activate(ctx: vscode.ExtensionContext): { jobs: JobRunner } | undefined {
    const raiz = acharRaiz();
    vscode.commands.executeCommand('setContext', 'riscv.ativo', !!raiz);
    if (!raiz) { return undefined; }

    // ---- Descritor e versão do contrato (V) ----
    const arqDescritor = path.join(raiz, 'processador.json');
    let estado: EstadoDescritor = {};
    const lerEstado = (): EstadoDescritor => {
        if (!fs.existsSync(arqDescritor)) {
            return { bloqueio: situacaoContrato(CONTRATO_SEM_DESCRITOR).motivo };
        }
        const { descritor, erro } = lerDescritor(fs.readFileSync(arqDescritor, 'utf8'));
        if (erro) { return { erro, bloqueio: `processador.json não serve: ${erro}` }; }
        return { descritor, bloqueio: situacaoContrato(descritor!.contrato).motivo };
    };
    estado = lerEstado();

    const jobs = new JobRunner(raiz, ctx.workspaceState, () => estado.bloqueio);
    const barra = new BarraDeStatus(raiz, jobs, () => estado);
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(raiz, 'processador.json'));
    const recarregar = () => { estado = lerEstado(); barra.atualizarProcessador(); };
    watcher.onDidCreate(recarregar); watcher.onDidChange(recarregar); watcher.onDidDelete(recarregar);
    ctx.subscriptions.push(jobs, barra, watcher,
        vscode.workspace.onDidChangeConfiguration(e => { if (e.affectsConfiguration('riscv')) { barra.atualizarProcessador(); } }));

    // ---- Ajudantes ----
    const falhou = async (titulo: string, r: JobResult, detalhe?: string) => {
        if (r.naoIniciado) { return; }
        if (r.cancelado) { vscode.window.showWarningMessage(`${titulo}: cancelado.`); return; }
        const esc = await vscode.window.showErrorMessage(
            `${titulo}: ${detalhe ?? `falhou (código ${r.codigo})`}.`, 'Mostrar saída');
        if (esc) { jobs.saida.show(); }
    };
    const listarApps = (): string[] => {
        const dir = pastaApps(raiz);
        try {
            return fs.readdirSync(dir ?? '', { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name)
                .sort((a, b) => a.localeCompare(b, 'pt-BR'));
        } catch { return []; }
    };
    const pct = (a: number, b: number) => `${Math.round((100 * a) / b)}%`;
    const textoOcupacao = (o: Ocupacao) =>
        `IMEM ${pct(o.codigo, o.imem)} (${o.codigo}/${o.imem} B) · DMEM ${pct(o.fimDados, o.dmem)} (dados+bss até 0x${o.fimDados.toString(16).toUpperCase()} de ${o.dmem} B)`;

    // ---- Comandos ----
    const reg = (id: string, fn: (...a: any[]) => unknown) => ctx.subscriptions.push(vscode.commands.registerCommand(id, fn));

    reg('riscv.mostrarSaida', () => jobs.saida.show());
    reg('riscv.configurar', async () => {
        if (await escolherProjeto(raiz)) { await escolherPastaApps(raiz); }
    });
    reg('riscv.abrirDescritor', async () => {
        if (!fs.existsSync(arqDescritor)) {
            vscode.window.showInformationMessage('Este processador ainda não tem processador.json (vale o contrato 1.0.0, de 09/12/2026).');
            return;
        }
        await vscode.window.showTextDocument(vscode.Uri.file(arqDescritor));
    });
    reg('riscv.menuProcessador', async () => {
        const item = await vscode.window.showQuickPick([
            { label: '$(file-code) Trocar projeto do Vivado…', id: 'projeto' },
            { label: '$(folder) Trocar pasta dos programas…', id: 'apps' },
            { label: '$(json) Abrir descritor (processador.json)', id: 'descritor' },
            { label: '$(gear) Abrir configurações da extensão', id: 'config' },
        ], { placeHolder: 'Processador' });
        if (item?.id === 'projeto') { await escolherProjeto(raiz); }
        else if (item?.id === 'apps') { await escolherPastaApps(raiz); }
        else if (item?.id === 'descritor') { await vscode.commands.executeCommand('riscv.abrirDescritor'); }
        else if (item?.id === 'config') { await vscode.commands.executeCommand('workbench.action.openSettings', '@ext:vinicius-10.riscv-tcc'); }
    });
    reg('riscv.cancelar', async () => {
        const todos = [...jobs.ativos, ...jobs.fila];
        if (!todos.length) { vscode.window.showInformationMessage('Nenhum job em andamento.'); return; }
        const item = await vscode.window.showQuickPick(
            todos.map(j => ({ label: `${j.nome} ${j.spec.args.join(' ')}`, description: jobs.fila.includes(j) ? 'na fila' : 'rodando', job: j })),
            { placeHolder: 'Cancelar qual job?' });
        if (item) { jobs.cancelar(item.job); }
    });
    reg('riscv.menuJob', async () => {
        const todos = [...jobs.ativos, ...jobs.fila];
        if (!todos.length) { jobs.saida.show(); return; }
        const itens: (vscode.QuickPickItem & { acao: () => unknown })[] = [];
        for (const j of jobs.ativos) {
            const log = j.spec.log && path.join(raiz, j.spec.log);
            if (log && fs.existsSync(log)) {
                itens.push({ label: `$(file) Ver o log ao vivo de ${j.nome}`, description: j.spec.log, acao: () => vscode.window.showTextDocument(vscode.Uri.file(log)) });
            }
        }
        itens.push({ label: '$(output) Ver a saída', acao: () => jobs.saida.show() });
        for (const j of todos) {
            itens.push({ label: `$(stop-circle) Cancelar ${j.nome} ${j.spec.args.join(' ')}`, description: jobs.fila.includes(j) ? 'na fila' : '', acao: () => jobs.cancelar(j) });
        }
        const item = await vscode.window.showQuickPick(itens, { placeHolder: 'Job em andamento' });
        await item?.acao();
    });

    // Ações mínimas para exercitar a fila e o indicador; a interface do dia a dia (app ativo, modo, ▷) é a F2.
    reg('riscv.compilar', async (app?: string) => {
        app ??= await vscode.window.showQuickPick(listarApps(), { placeHolder: 'Compilar qual programa?' });
        if (!app) { return; }
        let ocupacao: Ocupacao | undefined;
        const r = await jobs.run({
            script: 'software/build_sw.ps1', args: [app], vivado: false, ferramentas: ['gcc'], problemas: 'gcc',
            onLine: l => { ocupacao = ocupacaoBuildSw(l) ?? ocupacao; },
        });
        if (r.codigo === 0) {
            vscode.window.showInformationMessage(`${app} compilado: ${ocupacao ? textoOcupacao(ocupacao) : 'ok'}.`);
        } else {
            await falhou(`Compilar ${app}`, r, erroBuildSw(r.linhas.join('\n'))?.mensagem);
        }
    });
    reg('riscv.rodarTestbenches', async () => {
        const tbs = await listarTestbenches(raiz);
        const escolha = await vscode.window.showQuickPick(tbs, { canPickMany: true, placeHolder: 'Quais testbenches? (nenhum = todos)' });
        if (!escolha) { return; }
        const r = await jobs.run({
            script: 'scripts/run_tb.ps1', args: escolha, vivado: false, ferramentas: ['xsim', 'gcc'], problemas: 'xvlog',
        });
        const res = resultadoRunTb(r.linhas.join('\n'));
        if (r.codigo === 0 && res.resumo) {
            vscode.window.showInformationMessage(`Testbenches: ${res.resumo.passaram}/${res.resumo.total} passaram.`);
        } else if (res.resumo) {
            const falhos = res.tbs.filter(t => t.status !== 'PASS').map(t => `${t.nome} ${t.status}`).join(', ');
            await falhou('Testbenches', r, `${res.resumo.passaram}/${res.resumo.total} passaram (${falhos})`);
        } else {
            await falhou('Testbenches', r, `o run_tb parou no meio${erroPowerShell(r.linhas.join('\n')) ? `: ${erroPowerShell(r.linhas.join('\n'))}` : ''}`);
        }
    });
    reg('riscv.detectarPlaca', async () => {
        const r = await jobs.run({
            script: 'scripts/programar_placa.ps1', args: ['-Detect'], vivado: true, ferramentas: ['vivado'], log: 'build/placa/vivado.log',
        });
        const p = resultadoPlaca(r.linhas.join('\n'));
        if (r.codigo === 0) { vscode.window.showInformationMessage(`Placa encontrada${p.dispositivo ? `: ${p.dispositivo}` : ''}.`); }
        else if (r.codigo === 3) { vscode.window.showWarningMessage(`Placa não encontrada: ${p.semPlaca ?? 'nenhum alvo JTAG'}.`); }
        else { await falhou('Detectar placa', r); }
    });

    configuracaoInicial(raiz, estado.descritor).then(
        () => barra.atualizarProcessador(),
        e => vscode.window.showErrorMessage(`RISC-V: não consegui gravar a configuração inicial: ${(e as Error).message}`));
    return { jobs };
}

export function deactivate() { /* os jobs são cancelados no dispose do JobRunner */ }

/** Testbenches registrados: run_tb.ps1 -List (FLUXO §4). */
function listarTestbenches(raiz: string): Promise<string[]> {
    return new Promise(resolve => {
        cp.execFile('powershell.exe',
            ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(raiz, 'scripts', 'run_tb.ps1'), '-List'],
            { cwd: raiz, env: ambiente(), windowsHide: true, timeout: 30000, encoding: 'buffer' },
            (err, stdout) => resolve(err ? [] : linhas(decodificarCp850(stdout)).map(s => s.trim()).filter(s => /^tb_\w+$/.test(s))));
    });
}
