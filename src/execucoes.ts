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
    /**
     * O script morreu (o VS Code fechou ou caiu no meio do job) e os processos que ele abriu seguem
     * sozinhos: o Node põe o PowerShell num Job Object do Windows que mata só ele, e o Vivado (neto) fica.
     */
    orfaos?: number[];
}

export interface FimTerminal {
    script: string;
    /** Sem `fim` no registro e o processo morreu: "interrompido"; o Vivado órfão acabou: "orfao". */
    situacao: 'terminou' | 'interrompido' | 'orfao';
    codigo?: number;
    segundos: number;
    fim: number;
    log?: string;
}

/** Registro sem fim mais velho que isto é de um processo que morreu há tempo (o PID pode ter sido reusado). */
const IDADE_MAXIMA_MS = 6 * 3600 * 1000;
/** Sem nenhum processo filho por este tempo, o script parou (ex.: Ctrl+C num terminal que continua aberto). */
const SEM_FILHOS_MS = 20 * 1000;

interface Conferencia {
    /** O processo do PID é o do registro (criado antes do início) e ainda trabalha, ou deixou órfãos vivos. */
    ok: boolean;
    semFilhosDesde?: number;
    orfaos?: number[];
    /** O script morreu e não deixou nada rodando: não precisa conferir de novo. */
    encerrado?: boolean;
}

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
    /** Conferência de cada registro sem fim pelo Windows (PID reusado, script parado). */
    private readonly conferidos = new Map<string, Conferencia>();
    private conferindo = false;
    private ultimaConferencia = 0;

    constructor(raiz: string, private readonly jobs: JobRunner) {
        const pasta = path.join(raiz, 'build', 'execucoes');
        try {
            for (const f of fs.readdirSync(pasta)) { if (f.endsWith('.json')) { this.ler(path.join(pasta, f)); } }
        } catch { /* pasta ainda não existe */ }
        this.watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(raiz, 'build/execucoes/*.json'));
        this.watcher.onDidCreate(u => this.ler(u.fsPath));
        this.watcher.onDidChange(u => this.ler(u.fsPath));
        this.watcher.onDidDelete(u => { this.registros.delete(u.fsPath); this.conferidos.delete(u.fsPath); });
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
        const candidatos: [string, Execucao][] = [];
        for (const [arquivo, e0] of this.registros) {
            if (e0.fim || proprios.has(e0.pid) || Date.now() - e0.inicio.getTime() > IDADE_MAXIMA_MS || this.conferidos.get(arquivo)?.encerrado) { continue; }
            this.ler(arquivo); // o fim pode ter chegado antes do aviso do watcher
            const e = this.registros.get(arquivo)!;
            if (e.fim) { continue; }
            candidatos.push([arquivo, e]);
            // Só aparece (e segura a fila) depois que o Windows confirma que o PID ainda é o do script, ou
            // que o script morto deixou o Vivado rodando.
            const c = this.conferidos.get(arquivo);
            if (!c?.ok) { continue; }
            const r = antes.get(arquivo) ?? { arquivo, exec: e, ultimaAtividade: e.inicio.getTime() };
            r.exec = e;
            r.orfaos = c.orfaos;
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
                script: e.script, situacao: e.fim ? 'terminou' : r.orfaos ? 'orfao' : 'interrompido', codigo: e.codigo,
                segundos: (fim - e.inicio.getTime()) / 1000, fim, log: e.log,
            };
            if (!e.fim && r.orfaos) { this.avisarOrfao(e); }
            terminou = true;
        }
        this.rodando = agora;
        if (terminou && !this.vivadoRodando()) { this.jobs.proximoDaFila(); }
        if (terminou || agora.length) { this.mudou.fire(); }
        const novo = candidatos.some(([a]) => !this.conferidos.has(a));
        if (candidatos.length && (novo || Date.now() - this.ultimaConferencia > 5000)) { this.conferir(candidatos); }
    }

    /**
     * Confere os registros sem fim pelo Windows (um powershell só para todos, a cada 5 s enquanto houver
     * algum): o PID pode ter sido reusado por outro processo depois que o script morreu (criado depois
     * do início do registro), ou ser o terminal do usuário, vivo depois de um Ctrl+C (sem filhos por
     * SEM_FILHOS_MS). Nos dois casos o registro deixa de contar como rodando. Script morto: os filhos que
     * ele abriu e que seguem vivos (o Windows guarda o PID do pai) são órfãos e contam como rodando; o
     * pai de um PID reusado não conta (filhos criados antes do início ou depois do processo novo).
     */
    private conferir(candidatos: [string, Execucao][]) {
        if (this.conferindo) { return; }
        this.conferindo = true;
        this.ultimaConferencia = Date.now();
        const pids = [...new Set(candidatos.map(([, e]) => e.pid))];
        const filtro = pids.map(p => `ProcessId=${p} or ParentProcessId=${p}`).join(' or ');
        cp.execFile('powershell.exe', ['-NoProfile', '-Command',
            `Get-CimInstance Win32_Process -Filter '${filtro}' | ForEach-Object { '{0} {1} {2}' -f $_.ProcessId, $_.ParentProcessId, ` +
            `[long]($_.CreationDate.ToUniversalTime() - [datetime]'1970-01-01').TotalMilliseconds }`],
            { windowsHide: true }, (err, stdout) => {
                this.conferindo = false;
                if (err) { return; }
                const procs = String(stdout).split(/\r?\n/).map(l => l.trim().split(/\s+/).map(Number)).filter(v => v.length === 3 && !v.some(isNaN));
                const agora = Date.now();
                for (const [arquivo, e] of candidatos) {
                    const proc = procs.find(([pid]) => pid === e.pid);
                    const c = this.conferidos.get(arquivo) ?? { ok: false };
                    const reusado = proc && proc[2] > e.inicio.getTime() + 5000 ? proc[2] : undefined;
                    if (!proc || reusado) {
                        const orfaos = procs.filter(([pid, pai, criado]) => pai === e.pid && pid !== e.pid &&
                            criado >= e.inicio.getTime() - 1000 && (!reusado || criado < reusado)).map(([pid]) => pid);
                        c.ok = orfaos.length > 0;
                        c.orfaos = c.ok ? orfaos : undefined;
                        c.encerrado = !c.ok;
                    } else if (procs.some(([pid, pai]) => pai === e.pid && pid !== e.pid)) {
                        c.ok = true; c.semFilhosDesde = undefined;
                    } else {
                        c.semFilhosDesde ??= agora;
                        c.ok = agora - c.semFilhosDesde < SEM_FILHOS_MS;
                    }
                    this.conferidos.set(arquivo, c);
                }
                this.atualizar();
            });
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
        if (r.orfaos) {
            const ok = await vscode.window.showWarningMessage(`Encerrar o Vivado órfão de ${script}?`, {
                modal: true, detail: `O VS Code fechou no meio do job e o Vivado seguiu sozinho (PID ${r.orfaos.join(', ')}). O resultado dele fica incompleto.`,
            }, 'Encerrar');
            if (ok) { r.orfaos.forEach(o => cp.spawn('taskkill', ['/PID', String(o), '/T', '/F'], { windowsHide: true })); }
            return;
        }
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

    /** O Vivado órfão acabou. De um synth com checkpoint novo: a base saiu sem o resumo do script. */
    private async avisarOrfao(e: Execucao) {
        const pasta = e.script === 'synth' && e.log ? path.dirname(e.log) : undefined;
        const dcp = pasta && path.join(pasta, 'top_core_routed.dcp');
        const base = !!dcp && fs.existsSync(dcp) && fs.statSync(dcp).mtimeMs >= e.inicio.getTime();
        const b = await vscode.window.showWarningMessage(
            `${e.script} ${e.args.join(' ')}: o VS Code fechou no meio e o Vivado terminou sozinho, sem o script.` +
            (base ? ' A base saiu, mas sem o resumo (timing, área e histórico).' : ''),
            ...(base ? ['Refazer o resumo'] : []));
        if (b) { await this.refazerResumo(path.basename(pasta!)); }
    }

    /** synth.ps1 -Tag <tag> -ParseOnly: relê os relatórios da pasta da tag e escreve o resumo.txt e o histórico. */
    refazerResumo(tag: string) {
        return this.jobs.run({ script: 'scripts/synth.ps1', args: ['-Tag', tag, '-ParseOnly'], vivado: false, ferramentas: [] });
    }
}
