// Testbenches do RTL na aba Testing do VS Code (E): a lista vem do run_tb -List e cada execução é um
// job do run_tb com os testbenches escolhidos. tb_program e tb_netlist_program rodam o app ativo
// (-App), compilado antes pelo build_sw; tb_autoteste usa sempre autoteste_perifericos (regra do script).
import * as cp from 'child_process';
import * as path from 'path';
import * as vscode from 'vscode';
import { Acoes } from './acoes';
import { ambiente } from './config';
import { Estado } from './estado';
import { Job, JobRunner, JobSpec } from './jobs';
import { decodificarCp850, erroPowerShell, linhaRunTb, linhas, StatusTb } from './parse';

const COM_PROGRAMA = ['tb_program', 'tb_netlist_program'];

/** Resultado de cada testbench de uma execução (usado pelo roteiro de integração). */
export type Resultados = Record<string, 'passou' | 'falhou' | 'erro' | 'pulado'>;

export class Testbenches implements vscode.Disposable {
    readonly ctrl = vscode.tests.createTestController('riscv.testbenches', 'Testbenches do RTL');

    constructor(
        private readonly raiz: string,
        private readonly jobs: JobRunner,
        private readonly estado: Estado,
        private readonly acoes: Acoes,
    ) {
        this.ctrl.refreshHandler = () => this.descobrir();
        this.ctrl.resolveHandler = async item => { if (!item) { await this.descobrir(); } };
        this.ctrl.createRunProfile('Rodar', vscode.TestRunProfileKind.Run, async (req, token) => { await this.rodar(req, token); }, true);
        estado.onMudou(() => this.descreverApp());
    }

    dispose() { this.ctrl.dispose(); }

    /** run_tb -List; o .sv de mesmo nome (se houver) vira o "ir para o teste". */
    async descobrir() {
        const nomes = await new Promise<string[]>(resolve => cp.execFile('powershell.exe',
            ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(this.raiz, 'scripts', 'run_tb.ps1'), '-List'],
            { cwd: this.raiz, env: ambiente(this.raiz), windowsHide: true, timeout: 30000, encoding: 'buffer' },
            (err, stdout) => resolve(err ? [] : linhas(decodificarCp850(stdout)).map(s => s.trim()).filter(s => /^tb_\w+$/.test(s)))));
        const fontes = new Map<string, vscode.Uri>();
        for (const u of await vscode.workspace.findFiles(new vscode.RelativePattern(this.raiz, '**/tb_*.sv'), '{**/.*/**,**/build/**,**/node_modules/**}')) {
            fontes.set(path.basename(u.fsPath, '.sv'), u);
        }
        this.ctrl.items.replace(nomes.map(n => this.ctrl.createTestItem(n, n, fontes.get(n))));
        this.descreverApp();
    }

    private descreverApp() {
        this.ctrl.items.forEach(i => {
            if (COM_PROGRAMA.includes(i.id)) { i.description = `app ativo: ${this.estado.appAtivo ?? '(nenhum)'}`; }
            else if (i.id === 'tb_autoteste') { i.description = 'app autoteste_perifericos'; }
        });
    }

    /** Simula um programa: tb_program com -App <app> (o ▷ no modo Simulação e o botão de cada app). */
    async simular(app: string): Promise<Resultados> {
        if (!this.ctrl.items.get('tb_program')) { await this.descobrir(); }
        const item = this.ctrl.items.get('tb_program');
        if (!item) {
            vscode.window.showErrorMessage('Simular: o run_tb -List não tem o tb_program.');
            return {};
        }
        return this.rodar(new vscode.TestRunRequest([item]), new vscode.CancellationTokenSource().token, app);
    }

    async rodar(req: vscode.TestRunRequest, token: vscode.CancellationToken, app = this.estado.appAtivo): Promise<Resultados> {
        const todos: vscode.TestItem[] = [];
        this.ctrl.items.forEach(i => todos.push(i));
        const itens = (req.include ?? todos).filter(i => !req.exclude?.includes(i));
        const run = this.ctrl.createTestRun(req);
        const res: Resultados = {};
        const errou = (i: vscode.TestItem, m: vscode.TestMessage) => { run.errored(i, m); res[i.id] = 'erro'; };
        const escrever = (l: string) => run.appendOutput(`${l}\r\n`);

        // Os que rodam o programa: compila antes (mensagem clara e Problemas); se não compilar, só eles param.
        let nomes = itens.map(i => i.id);
        if (nomes.some(n => COM_PROGRAMA.includes(n))) {
            const ok = app ? await this.acoes.compilar(app) : false;
            if (!ok) {
                const msg = new vscode.TestMessage(app ? `${app} não compilou: ${this.estado.builds.get(app)?.erro ?? 'ver a saída RISC-V'}` : 'nenhum app ativo');
                itens.filter(i => COM_PROGRAMA.includes(i.id)).forEach(i => errou(i, msg));
                nomes = nomes.filter(n => !COM_PROGRAMA.includes(n));
            }
        }
        const fila = itens.filter(i => nomes.includes(i.id));
        if (!fila.length || token.isCancellationRequested) { run.end(); return res; }
        fila.forEach(i => run.enqueued(i));
        run.started(fila[0]);

        // O run_tb roda na ordem dos argumentos e imprime o status depois de cada um, seguido dos
        // detalhes (4 espaços) e do log; o resultado de um sai quando chega o próximo status ou o resumo.
        let atual: { item: vscode.TestItem; status: StatusTb; detalhes: string[]; log?: string } | undefined;
        const terminados = new Set<string>();
        const fechar = () => {
            if (!atual) { return; }
            const { item, status, detalhes, log } = atual;
            terminados.add(item.id);
            atual = undefined;
            if (status === 'PASS') { run.passed(item); res[item.id] = 'passou'; }
            else {
                const titulo = status === 'FAIL' ? 'falhou'
                    : status === 'BUILD' ? 'o programa não compilou (build_sw)' : `parou na etapa ${status}`;
                const msg = new vscode.TestMessage([titulo, ...detalhes].join('\n'));
                if (log) { msg.location = new vscode.Location(vscode.Uri.file(path.resolve(this.raiz, log)), new vscode.Position(0, 0)); }
                if (status === 'FAIL') { run.failed(item, msg); res[item.id] = 'falhou'; } else { errou(item, msg); }
            }
            const prox = fila.find(i => !terminados.has(i.id));
            if (prox) { run.started(prox); }
        };
        const comPrograma = nomes.some(n => COM_PROGRAMA.includes(n));
        const usaGcc = comPrograma || nomes.includes('tb_autoteste');
        const spec: JobSpec = {
            script: 'scripts/run_tb.ps1',
            args: [...(fila.length === todos.length ? [] : nomes), ...(comPrograma && app ? ['-App', app] : [])],
            vivado: false, ferramentas: usaGcc ? ['xsim', 'gcc'] : ['xsim'], problemas: 'xvlog',
            onLine: l => {
                escrever(l);
                const r = linhaRunTb(l);
                if (r?.tipo === 'status') {
                    fechar();
                    const item = fila.find(i => i.id === r.nome);
                    if (item) { atual = { item, status: r.status, detalhes: [] }; }
                } else if (r?.tipo === 'detalhe' && atual) { atual.detalhes.push(r.texto); }
                else if (r?.tipo === 'log' && atual) { atual.log = r.caminho; }
                else if (r?.tipo === 'resumo') { fechar(); }
            },
        };
        const cancelar = token.onCancellationRequested(() => {
            const job = [...this.jobs.ativos, ...this.jobs.fila].find((j: Job) => j.spec === spec);
            if (job) { this.jobs.cancelar(job); }
        });
        const r = await this.jobs.run(spec);
        cancelar.dispose();
        fechar();
        // Sem status de algum: cancelado, ou o run_tb parou no meio (mudança 8 do plano: build_sw abortando o pai).
        const motivo = r.cancelado ? undefined
            : erroPowerShell(r.linhas.join('\n')) ?? (r.naoIniciado ? 'não iniciou (ver a notificação)' : `o run_tb parou (código ${r.codigo})`);
        for (const i of fila.filter(x => !terminados.has(x.id))) {
            if (motivo) { errou(i, new vscode.TestMessage(motivo)); } else { run.skipped(i); res[i.id] = 'pulado'; }
        }
        run.end();
        return res;
    }
}
