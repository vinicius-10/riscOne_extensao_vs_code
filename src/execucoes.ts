// Jobs rodados fora da extensão (terminal, Claude) pelo registro build/execucoes/<script>-<pid>.json
// (contrato 1.4.0, FLUXO §13): aparecem no indicador de atividade com a etapa do vivado.log e o tempo, e um
// Vivado rodando pelo terminal segura a fila da extensão (Y parte 2). Os jobs da própria extensão também
// gravam registro: são reconhecidos pelo PID e ignorados aqui.
import * as cp from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { JobRunner } from './jobs';
import { etapaVivado, Execucao, lerExecucao, linhas } from './parse';

export interface JobTerminal {
    arquivo: string;
    exec: Execucao;
    etapa?: string;
    ultimaAtividade: number;
    tamanhoLog?: number;
}

export interface FimTerminal {
    script: string;
    /** Sem `fim` no registro e o processo morreu: "interrompido". */
    situacao: 'terminou' | 'interrompido';
    codigo?: number;
    segundos: number;
    fim: number;
    log?: string;
}

/** Registro sem fim mais velho que isto é de um processo que morreu há tempo (o PID pode ter sido reusado). */
const IDADE_MAXIMA_MS = 6 * 3600 * 1000;

const vivo = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

export class Execucoes implements vscode.Disposable {
    private readonly registros = new Map<string, Execucao>();
    /** Rodando fora da extensão agora. */
    rodando: JobTerminal[] = [];
    /** O último que terminou enquanto a janela acompanhava. */
    ultimo?: FimTerminal;
    private readonly mudou = new vscode.EventEmitter<void>();
    readonly onMudou = this.mudou.event;
    private readonly watcher: vscode.FileSystemWatcher;
    private readonly timer: NodeJS.Timeout;

    constructor(raiz: string, private readonly jobs: JobRunner) {
        const pasta = path.join(raiz, 'build', 'execucoes');
        try {
            for (const f of fs.readdirSync(pasta)) { if (f.endsWith('.json')) { this.ler(path.join(pasta, f)); } }
        } catch { /* pasta ainda não existe */ }
        this.watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(raiz, 'build/execucoes/*.json'));
        this.watcher.onDidCreate(u => this.ler(u.fsPath));
        this.watcher.onDidChange(u => this.ler(u.fsPath));
        this.watcher.onDidDelete(u => this.registros.delete(u.fsPath));
        this.timer = setInterval(() => this.atualizar(), 1000);
        this.atualizar();
    }

    dispose() {
        clearInterval(this.timer);
        this.watcher.dispose();
        this.mudou.dispose();
    }

    /** Lido no meio da escrita (vazio ou cortado), fica o que já se sabia; o próximo aviso lê de novo. */
    private ler(arquivo: string) {
        let texto: string;
        try { texto = fs.readFileSync(arquivo, 'utf8'); } catch { return; }
        const e = lerExecucao(texto);
        if (e) { this.registros.set(arquivo, e); }
    }

    /** Um job do Vivado (synth, trocar_programa, programar_placa: os que têm vivado.log) rodando fora. */
    vivadoRodando(): boolean {
        return this.rodando.some(r => r.exec.log);
    }

    private atualizar() {
        const proprios = new Set(this.jobs.ativos.map(j => j.proc?.pid));
        const antes = new Map(this.rodando.map(r => [r.arquivo, r]));
        const agora: JobTerminal[] = [];
        for (const [arquivo, e0] of this.registros) {
            if (e0.fim || proprios.has(e0.pid) || Date.now() - e0.inicio.getTime() > IDADE_MAXIMA_MS || !vivo(e0.pid)) { continue; }
            this.ler(arquivo); // o fim pode ter chegado antes do aviso do watcher
            const e = this.registros.get(arquivo)!;
            if (e.fim) { continue; }
            const r = antes.get(arquivo) ?? { arquivo, exec: e, ultimaAtividade: e.inicio.getTime() };
            r.exec = e;
            this.lerEtapa(r);
            agora.push(r);
        }
        let terminou = false;
        for (const [arquivo, r] of antes) {
            if (agora.some(a => a.arquivo === arquivo)) { continue; }
            this.ler(arquivo); // o script grava o fim e sai: ler antes de concluir "interrompido"
            const e = this.registros.get(arquivo) ?? r.exec;
            const fim = e.fim?.getTime() ?? Date.now();
            this.ultimo = {
                script: e.script, situacao: e.fim ? 'terminou' : 'interrompido', codigo: e.codigo,
                segundos: (fim - e.inicio.getTime()) / 1000, fim, log: e.log,
            };
            terminou = true;
        }
        this.rodando = agora;
        if (terminou && !this.vivadoRodando()) { this.jobs.proximoDaFila(); }
        if (terminou || agora.length) { this.mudou.fire(); }
    }

    /** Etapa: última linha reconhecida nos 64 KB finais do vivado.log, relidos só quando ele cresce. */
    private lerEtapa(r: JobTerminal) {
        if (!r.exec.log) { r.ultimaAtividade = Date.now(); return; }
        let st: fs.Stats;
        try { st = fs.statSync(r.exec.log); } catch { return; }
        if (st.mtimeMs < r.exec.inicio.getTime() - 2000 || st.size === r.tamanhoLog) { return; }
        r.tamanhoLog = st.size;
        r.ultimaAtividade = st.mtimeMs;
        const tam = Math.min(st.size, 64 * 1024);
        const buf = Buffer.alloc(tam);
        try {
            const fd = fs.openSync(r.exec.log, 'r');
            try { fs.readSync(fd, buf, 0, tam, st.size - tam); } finally { fs.closeSync(fd); }
        } catch { return; }
        for (const l of linhas(buf.toString('utf8'))) { r.etapa = etapaVivado(l) ?? r.etapa; }
    }

    /**
     * Cancela um job do terminal: mata os processos que o script abriu (o Vivado), não o próprio PID, que
     * pode ser o terminal do usuário (`.\scripts\x.ps1` roda no processo do terminal). O script segue e
     * termina com erro.
     */
    async cancelar(r: JobTerminal) {
        const { script, pid } = r.exec;
        const ok = await vscode.window.showWarningMessage(`Cancelar ${script}, rodado fora da extensão (PID ${pid})?`, {
            modal: true, detail: 'Os processos que ele abriu (o Vivado, o simulador) são encerrados e o script termina com erro. O terminal continua aberto.',
        }, 'Cancelar o job');
        if (!ok) { return; }
        cp.execFile('powershell.exe', ['-NoProfile', '-Command',
            `Get-CimInstance Win32_Process -Filter 'ParentProcessId=${pid}' | ForEach-Object { $_.ProcessId }`],
            { windowsHide: true }, (_err, stdout) => {
                for (const filho of String(stdout).split(/\s+/).filter(s => /^\d+$/.test(s))) {
                    cp.spawn('taskkill', ['/PID', filho, '/T', '/F'], { windowsHide: true });
                }
            });
    }
}
