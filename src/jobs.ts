// Execução dos scripts do processador: fila (um job do Vivado por vez), saída ao vivo com o comando entre
// separadores (K), painel Problemas, cancelamento pela árvore de processos e, para o indicador de
// atividade, a etapa lida do vivado.log, a hora da última atividade e a estimativa de duração (X, Y parte 1).
import * as cp from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { ambiente, Ferramenta, ferramentaAusente } from './config';
import { decodificarCp850, etapaVivado, linhas, RE_GCC, RE_XVLOG } from './parse';

export type FonteProblemas = 'gcc' | 'xvlog';

export interface JobSpec {
    /** Script relativo à raiz do processador, ex.: software/build_sw.ps1, ou absoluto (os da extensão, em tcl/). */
    script: string;
    args: string[];
    /** Abre o Vivado em lote: entra na fila, um por vez. */
    vivado: boolean;
    /** Ferramentas conferidas antes de rodar (H). */
    ferramentas: Ferramenta[];
    /** Erros que este job manda para o painel Problemas (os anteriores da mesma fonte são limpos). */
    problemas?: FonteProblemas;
    /** vivado.log que o script escreve (relativo à raiz ou absoluto), para a etapa do indicador. */
    log?: string;
    onLine?: (linha: string) => void;
}

export interface JobResult {
    codigo: number;
    cancelado: boolean;
    /** Não chegou a rodar (ferramenta ausente, contrato bloqueado). */
    naoIniciado?: boolean;
    linhas: string[];
    segundos: number;
}

export class Job {
    /** Nome curto do script, ex.: synth, build_sw. */
    readonly nome: string;
    proc?: cp.ChildProcess;
    inicio?: number;
    ultimaAtividade = Date.now();
    etapa?: string;
    cancelado = false;
    /** Leitura do vivado.log: posição já lida e o resto de linha incompleta. */
    posLog = 0;
    restoLog = '';

    constructor(readonly spec: JobSpec, readonly resolve: (r: JobResult) => void) {
        this.nome = path.basename(spec.script, '.ps1');
    }
}

export interface UltimoJob {
    nome: string;
    spec: JobSpec;
    codigo: number;
    cancelado: boolean;
    segundos: number;
    inicio: number;
    fim: number;
    /** Saída do job (para o painel "Último job"). */
    linhas: string[];
}

const CHAVE_DURACOES = 'riscv.duracoes';

export class JobRunner implements vscode.Disposable {
    readonly saida = vscode.window.createOutputChannel('RISC-V');
    readonly ativos: Job[] = [];
    readonly fila: Job[] = [];
    ultimo?: UltimoJob;
    /** Um Vivado rodando fora da extensão (registro de execução, Y parte 2) também segura a fila. */
    vivadoExterno: () => boolean = () => false;
    private readonly problemas: Record<FonteProblemas, vscode.DiagnosticCollection> = {
        gcc: vscode.languages.createDiagnosticCollection('riscv-gcc'),
        xvlog: vscode.languages.createDiagnosticCollection('riscv-xvlog'),
    };
    private readonly mudou = new vscode.EventEmitter<void>();
    readonly onMudou = this.mudou.event;
    private readonly timer: NodeJS.Timeout;

    /** `bloqueio` devolve o motivo para não rodar nada (contrato incompatível), se houver. */
    constructor(
        private readonly raiz: string,
        private readonly memento: vscode.Memento,
        private readonly bloqueio: () => string | undefined,
    ) {
        this.timer = setInterval(() => this.acompanharLogs(), 1000);
    }

    dispose() {
        clearInterval(this.timer);
        for (const j of [...this.fila]) { this.cancelar(j); }
        // Janela fechando: mata a árvore já, e esperando. Um taskkill assíncrono é filho do host de extensões e
        // morre junto com ele (Job Object do Node); o Windows mataria só o PowerShell, e o Vivado seguiria sozinho.
        for (const j of this.ativos) {
            j.cancelado = true;
            if (j.proc?.pid) { cp.spawnSync('taskkill', ['/PID', String(j.proc.pid), '/T', '/F'], { windowsHide: true, timeout: 10000 }); }
        }
        this.saida.dispose();
        this.problemas.gcc.dispose();
        this.problemas.xvlog.dispose();
        this.mudou.dispose();
    }

    /** Roda o script. Um job do Vivado espera na fila se outro estiver rodando. */
    run(spec: JobSpec): Promise<JobResult> {
        const naoIniciado = (motivo: string, config?: string): Promise<JobResult> => {
            const botoes = config ? ['Abrir configuração'] : [];
            vscode.window.showErrorMessage(motivo, ...botoes).then(b => {
                if (b) { vscode.commands.executeCommand('workbench.action.openSettings', config); }
            });
            return Promise.resolve({ codigo: -1, cancelado: false, naoIniciado: true, linhas: [], segundos: 0 });
        };
        const bloq = this.bloqueio();
        if (bloq) { return naoIniciado(`RISC-V: ${bloq}.`); }
        const falta = ferramentaAusente(spec.ferramentas);
        if (falta) { return naoIniciado(falta.mensagem, falta.config); }

        return new Promise(resolve => {
            const job = new Job(spec, resolve);
            if (spec.vivado && this.vivadoOcupado()) {
                this.fila.push(job);
                const fora = !this.ativos.some(j => j.spec.vivado);
                this.saida.appendLine(`[fila] ${job.nome} ${spec.args.join(' ')}: espera o job do Vivado em andamento${fora ? ' (rodado fora da extensão)' : ''}`);
                if (fora) {
                    vscode.window.showInformationMessage(`${job.nome} espera na fila: um job do Vivado rodado fora da extensão (terminal) está em andamento.`, 'Ver o job')
                        .then(b => { if (b) { vscode.commands.executeCommand('riscv.menuJob'); } });
                }
                this.mudou.fire();
            } else {
                this.iniciar(job);
            }
        });
    }

    private vivadoOcupado(): boolean {
        return this.ativos.some(j => j.spec.vivado) || this.vivadoExterno();
    }

    private iniciar(job: Job) {
        const spec = job.spec;
        const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.resolve(this.raiz, spec.script), ...spec.args];
        if (spec.problemas) { this.problemas[spec.problemas].clear(); }
        // Comando completo entre separadores (K).
        this.saida.appendLine('');
        this.saida.appendLine('-----');
        this.saida.appendLine(`> powershell ${args.map(a => (/\s/.test(a) ? `"${a}"` : a)).join(' ')}`);
        this.saida.appendLine('-----');
        this.saida.appendLine('');
        this.saida.show(true);

        job.inicio = job.ultimaAtividade = Date.now();
        const proc = cp.spawn('powershell.exe', args, {
            cwd: this.raiz, env: ambiente(this.raiz), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
        });
        job.proc = proc;
        this.ativos.push(job);
        this.mudou.fire();

        const linhasJob: string[] = [];
        const tratar = (linha: string) => {
            linhasJob.push(linha);
            this.saida.appendLine(this.ativos.length > 1 ? `[${job.nome}] ${linha}` : linha);
            if (spec.problemas) { this.lerProblema(spec.problemas, linha); }
            try { spec.onLine?.(linha); } catch { /* um parser não derruba o job */ }
        };
        // Linha incompleta (ex.: "tb_alu   " do Write-Host -NoNewline do run_tb) vira a etapa quando não há log.
        const parcial = (resto: string) => {
            job.ultimaAtividade = Date.now();
            const t = resto.trim();
            if (!spec.log && t && t.length < 40) { job.etapa = t; }
        };
        leitorDeLinhas(proc.stdout, tratar, parcial);
        leitorDeLinhas(proc.stderr, tratar, parcial);

        let terminou = false;
        const fim = (codigo: number) => {
            if (terminou) { return; }
            terminou = true;
            const segundos = (Date.now() - (job.inicio ?? Date.now())) / 1000;
            this.ativos.splice(this.ativos.indexOf(job), 1);
            const estado = job.cancelado ? 'cancelado' : `código ${codigo}`;
            this.saida.appendLine(`[fim] ${job.nome}: ${estado} (${duracao(segundos)})`);
            if (!job.cancelado) { this.guardarDuracao(job.nome, segundos); }
            this.ultimo = { nome: job.nome, spec, codigo, cancelado: job.cancelado, segundos, inicio: job.inicio ?? Date.now(), fim: Date.now(), linhas: linhasJob };
            job.resolve({ codigo, cancelado: job.cancelado, linhas: linhasJob, segundos });
            this.proximoDaFila();
            this.mudou.fire();
        };
        proc.on('error', err => { tratar(`erro ao iniciar o PowerShell: ${err.message}`); fim(-1); });
        proc.on('close', codigo => fim(codigo ?? -1));
    }

    /** Inicia o próximo da fila se o Vivado ficou livre (também chamado quando um job do terminal termina). */
    proximoDaFila() {
        if (this.vivadoOcupado()) { return; }
        const job = this.fila.shift();
        if (job) { this.iniciar(job); }
    }

    /** Cancela: tira da fila ou mata a árvore de processos (senão o Vivado continua rodando). */
    cancelar(job: Job) {
        job.cancelado = true;
        const i = this.fila.indexOf(job);
        if (i >= 0) {
            this.fila.splice(i, 1);
            this.saida.appendLine(`[fila] ${job.nome}: removido da fila`);
            job.resolve({ codigo: -1, cancelado: true, linhas: [], segundos: 0 });
            this.mudou.fire();
            return;
        }
        if (job.proc?.pid) {
            cp.spawn('taskkill', ['/PID', String(job.proc.pid), '/T', '/F'], { windowsHide: true });
        }
    }

    // ---- Etapa e atividade pelo vivado.log (Y parte 1) ----

    /**
     * Lê o que o vivado.log de cada job cresceu desde a última vez. O script apaga a pasta de saída ao
     * começar, então um log com data anterior ao início do job é o da execução passada e é ignorado.
     */
    private acompanharLogs() {
        for (const job of this.ativos) {
            if (!job.spec.log || !job.inicio) { continue; }
            const arquivo = path.resolve(this.raiz, job.spec.log);
            let st: fs.Stats;
            try { st = fs.statSync(arquivo); } catch { continue; }
            if (st.mtimeMs < job.inicio - 2000) { continue; }
            if (st.size < job.posLog) { job.posLog = 0; job.restoLog = ''; }
            if (st.size === job.posLog) { continue; }
            const buf = Buffer.alloc(Math.min(st.size - job.posLog, 4 * 1024 * 1024));
            let lidos = 0;
            try {
                const fd = fs.openSync(arquivo, 'r');
                try { lidos = fs.readSync(fd, buf, 0, buf.length, job.posLog); } finally { fs.closeSync(fd); }
            } catch { continue; }
            job.posLog += lidos;
            job.ultimaAtividade = Date.now();
            const partes = linhas(job.restoLog + buf.subarray(0, lidos).toString('utf8'));
            job.restoLog = partes.pop() ?? '';
            for (const l of partes) { job.etapa = etapaVivado(l) ?? job.etapa; }
        }
        if (this.ativos.length) { this.mudou.fire(); }
    }

    // ---- Duração para a estimativa (X) ----

    private guardarDuracao(nome: string, segundos: number) {
        const d = this.memento.get<Record<string, number[]>>(CHAVE_DURACOES, {});
        d[nome] = [...(d[nome] ?? []), Math.round(segundos)].slice(-5);
        this.memento.update(CHAVE_DURACOES, d);
    }

    /** Mediana das últimas execuções do script, em segundos. */
    estimativa(nome: string): number | undefined {
        const v = [...(this.memento.get<Record<string, number[]>>(CHAVE_DURACOES, {})[nome] ?? [])].sort((a, b) => a - b);
        return v.length ? v[Math.floor(v.length / 2)] : undefined;
    }

    // ---- Painel Problemas (gcc e xvlog) ----

    private lerProblema(fonte: FonteProblemas, linha: string) {
        let arquivo: string, d: vscode.Diagnostic;
        if (fonte === 'gcc') {
            const g = RE_GCC.exec(linha);
            if (!g) { return; }
            arquivo = g[1];
            const lin = Math.max(0, +g[2] - 1), col = Math.max(0, +g[3] - 1);
            const sev = g[4] === 'error' ? vscode.DiagnosticSeverity.Error
                : g[4] === 'warning' ? vscode.DiagnosticSeverity.Warning : vscode.DiagnosticSeverity.Information;
            d = new vscode.Diagnostic(new vscode.Range(lin, col, lin, col + 1), g[5], sev);
            d.source = 'gcc';
        } else {
            const x = RE_XVLOG.exec(linha);
            if (!x) { return; }
            arquivo = x[3];
            const lin = Math.max(0, +x[4] - 1);
            d = new vscode.Diagnostic(new vscode.Range(lin, 0, lin, 1000), x[2], vscode.DiagnosticSeverity.Error);
            d.source = 'xvlog';
            d.code = x[1];
        }
        if (!path.isAbsolute(arquivo)) { return; }
        const uri = vscode.Uri.file(arquivo);
        const col = this.problemas[fonte];
        const lista = [...(col.get(uri) ?? [])];
        if (lista.some(o => o.message === d.message && o.range.isEqual(d.range))) { return; }
        col.set(uri, [...lista, d]);
    }
}

/** Entrega cada linha completa (CP850 → texto) e avisa a linha incompleta que ficou esperando. */
function leitorDeLinhas(stream: NodeJS.ReadableStream | null, cb: (l: string) => void, parcial: (resto: string) => void) {
    if (!stream) { return; }
    let resto = '';
    stream.on('data', (chunk: Buffer) => {
        const partes = linhas(resto + decodificarCp850(chunk));
        resto = partes.pop() ?? '';
        partes.forEach(cb);
        parcial(resto);
    });
    stream.on('end', () => { if (resto) { cb(resto); } });
}

/** 252 s → "4:12". */
export function duracao(seg: number): string {
    const m = Math.floor(seg / 60), s = Math.floor(seg % 60);
    return `${m}:${String(s).padStart(2, '0')}`;
}

/** Estimativa curta: "~40 s", "~7 min". */
export function estimativaCurta(seg: number): string {
    return seg < 60 ? `~${Math.max(1, Math.round(seg))} s` : `~${Math.round(seg / 60)} min`;
}
