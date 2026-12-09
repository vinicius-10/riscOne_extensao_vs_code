// Execução dos scripts do processador: saída ao vivo, fila do Vivado, cancelamento e painel Problemas.
import * as cp from 'child_process';
import * as path from 'path';
import * as vscode from 'vscode';
import { RE_GCC, RE_XVLOG } from './parse';

export interface JobSpec {
    titulo: string;
    /** Caminho relativo à raiz do processador, ex.: software/build_sw.ps1 */
    script: string;
    args: string[];
    /** Abre o Vivado: entra na fila (um por vez). */
    vivado: boolean;
    onLine?: (linha: string) => void;
}

export interface JobResult {
    codigo: number;
    cancelado: boolean;
    linhas: string[];
    segundos: number;
}

interface Job {
    spec: JobSpec;
    proc?: cp.ChildProcess;
    inicio?: number;
    cancelado: boolean;
    resolve: (r: JobResult) => void;
}

export class JobRunner implements vscode.Disposable {
    readonly saida = vscode.window.createOutputChannel('RISC-V');
    private readonly problemas = vscode.languages.createDiagnosticCollection('riscv');
    private readonly status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
    private readonly ativos: Job[] = [];
    private readonly fila: Job[] = [];
    private readonly timer: NodeJS.Timeout;
    private diags = new Map<string, vscode.Diagnostic[]>();

    constructor(private readonly raiz: () => string | undefined) {
        this.status.command = 'riscv.cancelar';
        this.timer = setInterval(() => this.atualizarStatus(), 1000);
    }

    dispose() {
        clearInterval(this.timer);
        for (const j of [...this.ativos, ...this.fila]) { this.cancelar(j); }
        this.saida.dispose();
        this.problemas.dispose();
        this.status.dispose();
    }

    /** Roda o script. Jobs do Vivado esperam na fila se outro estiver rodando. */
    run(spec: JobSpec): Promise<JobResult> {
        return new Promise(resolve => {
            const job: Job = { spec, cancelado: false, resolve };
            if (spec.vivado && this.vivadoOcupado()) {
                this.fila.push(job);
                this.saida.appendLine(`[fila] ${spec.titulo}: aguardando o job do Vivado em andamento`);
                vscode.window.showInformationMessage(`${spec.titulo}: na fila (outro job do Vivado está rodando).`);
                this.atualizarStatus();
            } else {
                this.iniciar(job);
            }
        });
    }

    private vivadoOcupado(): boolean {
        return this.ativos.some(j => j.spec.vivado);
    }

    private iniciar(job: Job) {
        const raiz = this.raiz();
        const spec = job.spec;
        if (!raiz) {
            job.resolve({ codigo: -1, cancelado: false, linhas: [], segundos: 0 });
            return;
        }
        const cfg = vscode.workspace.getConfiguration('riscv');
        const env = {
            ...process.env,
            VIVADO_BIN: cfg.get<string>('vivadoBin') ?? '',
            RISCV_GCC_BIN: cfg.get<string>('gccBin') ?? '',
            TEXLIVE_BIN: cfg.get<string>('texliveBin') ?? '',
        };
        const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(raiz, spec.script), ...spec.args];
        this.limparProblemas();
        this.saida.appendLine('');
        this.saida.appendLine(`▶ ${hora()} ${spec.titulo}`);
        this.saida.appendLine(`  powershell ${args.map(a => (/\s/.test(a) ? `"${a}"` : a)).join(' ')}`);
        this.saida.show(true);

        job.inicio = Date.now();
        const proc = cp.spawn('powershell.exe', args, { cwd: raiz, env, windowsHide: true });
        job.proc = proc;
        this.ativos.push(job);
        this.atualizarStatus();

        const linhas: string[] = [];
        const tratar = (linha: string) => {
            linhas.push(linha);
            this.saida.appendLine(this.ativos.length > 1 ? `[${spec.titulo}] ${linha}` : linha);
            this.lerProblema(linha);
            try { spec.onLine?.(linha); } catch { /* parser não derruba o job */ }
        };
        leitorDeLinhas(proc.stdout, tratar);
        leitorDeLinhas(proc.stderr, tratar);

        let terminou = false;
        const fim = (codigo: number) => {
            if (terminou) { return; }
            terminou = true;
            const segundos = (Date.now() - (job.inicio ?? Date.now())) / 1000;
            this.ativos.splice(this.ativos.indexOf(job), 1);
            const estado = job.cancelado ? 'cancelado' : `código ${codigo}`;
            this.saida.appendLine(`■ ${hora()} ${spec.titulo}: ${estado} (${duracao(segundos)})`);
            job.resolve({ codigo, cancelado: job.cancelado, linhas, segundos });
            this.proximoDaFila();
            this.atualizarStatus();
        };
        proc.on('error', err => { tratar(`erro ao iniciar o PowerShell: ${err.message}`); fim(-1); });
        proc.on('close', codigo => fim(codigo ?? -1));
    }

    private proximoDaFila() {
        if (this.vivadoOcupado()) { return; }
        const job = this.fila.shift();
        if (job) { this.iniciar(job); }
    }

    /** Cancela: mata a árvore de processos (senão o Vivado continua rodando). */
    private cancelar(job: Job) {
        job.cancelado = true;
        const i = this.fila.indexOf(job);
        if (i >= 0) {
            this.fila.splice(i, 1);
            this.saida.appendLine(`■ ${job.spec.titulo}: removido da fila`);
            job.resolve({ codigo: -1, cancelado: true, linhas: [], segundos: 0 });
            this.atualizarStatus();
            return;
        }
        if (job.proc?.pid) {
            cp.spawn('taskkill', ['/PID', String(job.proc.pid), '/T', '/F'], { windowsHide: true });
        }
    }

    async escolherECancelar() {
        const todos = [...this.ativos, ...this.fila];
        if (todos.length === 0) {
            vscode.window.showInformationMessage('Nenhum job em andamento.');
            return;
        }
        let alvo: Job | undefined = todos[0];
        if (todos.length > 1) {
            const item = await vscode.window.showQuickPick(
                todos.map(j => ({ label: j.spec.titulo, description: this.fila.includes(j) ? 'na fila' : 'rodando', job: j })),
                { placeHolder: 'Qual job cancelar?' });
            alvo = item?.job;
        } else {
            const ok = await vscode.window.showWarningMessage(`Cancelar "${alvo.spec.titulo}"?`, 'Cancelar job');
            if (!ok) { alvo = undefined; }
        }
        if (alvo) { this.cancelar(alvo); }
    }

    private atualizarStatus() {
        const n = this.ativos.length + this.fila.length;
        vscode.commands.executeCommand('setContext', 'riscv.jobAtivo', n > 0);
        if (n === 0) { this.status.hide(); return; }
        const j = this.ativos[0] ?? this.fila[0];
        const t = j.inicio ? ' ' + duracao((Date.now() - j.inicio) / 1000) : '';
        const extra = n > 1 ? ` (+${n - 1})` : '';
        this.status.text = `$(sync~spin) ${j.spec.titulo}${t}${extra}`;
        this.status.tooltip = [
            ...this.ativos.map(a => `rodando: ${a.spec.titulo}`),
            ...this.fila.map(f => `na fila: ${f.spec.titulo}`),
            '', 'Clique para cancelar',
        ].join('\n');
        this.status.show();
    }

    // ---- Painel Problemas (gcc e xvlog) ----

    private limparProblemas() {
        this.diags.clear();
        this.problemas.clear();
    }

    private lerProblema(linha: string) {
        let arquivo: string, d: vscode.Diagnostic;
        const g = RE_GCC.exec(linha);
        const x = g ? null : RE_XVLOG.exec(linha);
        if (g) {
            arquivo = g[1];
            const lin = Math.max(0, +g[2] - 1), col = Math.max(0, +g[3] - 1);
            const sev = g[4] === 'error' ? vscode.DiagnosticSeverity.Error
                : g[4] === 'warning' ? vscode.DiagnosticSeverity.Warning : vscode.DiagnosticSeverity.Information;
            d = new vscode.Diagnostic(new vscode.Range(lin, col, lin, col + 1), g[5], sev);
            d.source = 'gcc';
        } else if (x) {
            arquivo = x[3];
            const lin = Math.max(0, +x[4] - 1);
            d = new vscode.Diagnostic(new vscode.Range(lin, 0, lin, 1000), x[2], vscode.DiagnosticSeverity.Error);
            d.source = 'xvlog';
            d.code = x[1];
        } else {
            return;
        }
        if (!path.isAbsolute(arquivo)) { return; }
        const uri = vscode.Uri.file(arquivo);
        const lista = this.diags.get(uri.toString()) ?? [];
        if (lista.some(o => o.message === d.message && o.range.isEqual(d.range))) { return; }
        lista.push(d);
        this.diags.set(uri.toString(), lista);
        this.problemas.set(uri, lista);
    }
}

function leitorDeLinhas(stream: NodeJS.ReadableStream | null, cb: (l: string) => void) {
    if (!stream) { return; }
    let resto = '';
    stream.setEncoding('utf8');
    stream.on('data', (chunk: string) => {
        const partes = (resto + chunk).split(/\r?\n/);
        resto = partes.pop() ?? '';
        partes.forEach(cb);
    });
    stream.on('end', () => { if (resto) { cb(resto); } });
}

function hora(): string {
    return new Date().toLocaleTimeString('pt-BR');
}

export function duracao(seg: number): string {
    const m = Math.floor(seg / 60), s = Math.floor(seg % 60);
    return `${m}:${String(s).padStart(2, '0')}`;
}
