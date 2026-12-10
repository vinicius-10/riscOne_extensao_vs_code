// Descoberta do que existe no processador (só leitura): programas da pasta de apps, bases do synth.ps1
// (build/synth/<tag> com checkpoint roteado) e implementações da GUI (<nome>.runs/ ao lado do .xpr).
import * as fs from 'fs';
import * as path from 'path';
import { etapasTcl, ImplXpr, implsDoXpr, memoriasDoResumo, resumoDiretivas, runDoXpr, Timing, timingDoResumo, timingDoRpt } from './parse';

export interface Base {
    /** synth = build/synth/<tag> do synth.ps1 (-Base); gui = implementação do projeto (-Run). */
    fonte: 'synth' | 'gui';
    nome: string;
    dcp: string;
    /** resumo.txt (synth) ou relatório de timing roteado (gui). */
    relatorio: string;
    /** top_core.bit da base (synth.ps1 -Bitstream, contrato 1.5.0), com o programa `app`. */
    bit?: string;
    timing?: Timing;
    /** Programa nas memórias da base (app.txt; "placa" = .mem instalados). */
    app?: string;
    diretivas: string;
    etapas: string[];
    estrategia?: string;
    /** Tamanho das memórias (palavras) com que a base foi sintetizada (linha "memorias" do resumo.txt, contrato 1.8.0). */
    memorias?: { imem: number; dmem: number };
    /** Motivo de a base não servir para a troca (memórias de outro tamanho que o do processador.json). */
    naoServe?: string;
    /** Implementação ativa na GUI (State="current" no .xpr). */
    atualNaGui?: boolean;
    data: Date;
}

export function chaveBase(b: Base): string {
    return `${b.fonte}:${b.nome}`;
}

function subpastas(dir: string | undefined): string[] {
    if (!dir) { return []; }
    try {
        return fs.readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name)
            .sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true }));
    } catch {
        return [];
    }
}

/** Texto do arquivo (UTF-8), só os primeiros `limite` bytes se dado; vazio se não existe. */
export function ler(arquivo: string, limite?: number): string {
    try {
        if (!limite) { return fs.readFileSync(arquivo, 'utf8'); }
        const fd = fs.openSync(arquivo, 'r');
        try {
            const buf = Buffer.alloc(limite);
            return buf.subarray(0, fs.readSync(fd, buf, 0, limite, 0)).toString('utf8');
        } finally { fs.closeSync(fd); }
    } catch {
        return '';
    }
}

export function listarApps(pastaApps: string | undefined): string[] {
    return subpastas(pastaApps);
}

/** Última alteração de cada programa: a pasta ou um arquivo direto dela (main.c, Makefile...). */
export function alteracaoApps(pastaApps: string | undefined, apps: string[]): Map<string, Date> {
    const m = new Map<string, Date>();
    for (const app of apps) {
        const pasta = path.join(pastaApps!, app);
        try {
            let t = fs.statSync(pasta).mtimeMs;
            for (const f of fs.readdirSync(pasta)) {
                try { t = Math.max(t, fs.statSync(path.join(pasta, f)).mtimeMs); } catch { /* sumiu */ }
            }
            m.set(app, new Date(t));
        } catch { /* sumiu */ }
    }
    return m;
}

/** Pasta das implementações da GUI: <pasta do .xpr>/<nome>.runs. */
export function pastaRuns(xpr: string): string {
    return path.join(path.dirname(xpr), `${path.basename(xpr, '.xpr')}.runs`);
}

/** Pasta dos .mem que a GUI e o -Run usam (os instalados pelo build_sw -Install). */
export function pastaMemInstalados(xpr: string): string {
    return path.join(path.dirname(xpr), `${path.basename(xpr, '.xpr')}.srcs`, 'sources_1', 'imports', 'new');
}

/** Implementações do .xpr que não estão entre as bases (sem checkpoint roteado na pasta de runs). */
export function implsSemCheckpoint(xpr: string | undefined, bases: Base[]): ImplXpr[] {
    if (!xpr) { return []; }
    const com = new Set(bases.filter(b => b.fonte === 'gui').map(b => b.nome));
    return implsDoXpr(ler(xpr)).filter(i => !com.has(i.nome));
}

export function descobrirBases(raiz: string, xpr: string | undefined): Base[] {
    const bases: Base[] = [];
    const synth = path.join(raiz, 'build', 'synth');
    for (const nome of subpastas(synth)) {
        const pasta = path.join(synth, nome);
        const dcp = path.join(pasta, 'top_core_routed.dcp');
        if (!fs.existsSync(dcp)) { continue; }
        const relatorio = path.join(pasta, 'resumo.txt');
        const etapas = etapasTcl(ler(path.join(pasta, 'run.tcl')));
        const bit = path.join(pasta, 'top_core.bit');
        const resumo = ler(relatorio);
        bases.push({
            fonte: 'synth', nome, dcp, relatorio, etapas,
            bit: fs.existsSync(bit) ? bit : undefined,
            // Sem resumo.txt (o Vivado terminou sem o script, ou o arquivo está preso): o timing.rpt da mesma pasta.
            timing: timingDoResumo(resumo) ?? timingDoRpt(ler(path.join(pasta, 'timing.rpt'))),
            memorias: memoriasDoResumo(resumo),
            app: ler(path.join(pasta, 'app.txt')).trim() || undefined,
            diretivas: resumoDiretivas(etapas),
            data: fs.statSync(dcp).mtime,
        });
    }
    if (!xpr) { return bases; }
    const runs = pastaRuns(xpr);
    const textoXpr = ler(xpr);
    for (const nome of subpastas(runs)) {
        const pasta = path.join(runs, nome);
        const dcp = ['top_core_postroute_physopt.dcp', 'top_core_routed.dcp']
            .map(f => path.join(pasta, f)).find(f => fs.existsSync(f));
        if (!dcp) { continue; }
        const relatorio = path.join(pasta, 'top_core_timing_summary_routed.rpt');
        const etapas = etapasTcl(ler(path.join(pasta, 'top_core.tcl')));
        const run = runDoXpr(textoXpr, nome);
        bases.push({
            fonte: 'gui', nome, dcp, relatorio, etapas,
            // O bloco de resumo fica no começo do relatório (que passa de 200 KB).
            timing: timingDoRpt(ler(relatorio, 64 * 1024)),
            app: 'placa',
            diretivas: resumoDiretivas(etapas),
            estrategia: run.estrategia,
            atualNaGui: run.atual,
            data: fs.statSync(dcp).mtime,
        });
    }
    return bases;
}

/** Bitstream mais recente de build/programa/<app>/top_core.bit. */
export function ultimoBit(raiz: string): { arquivo: string; app: string; data: Date } | undefined {
    const dir = path.join(raiz, 'build', 'programa');
    let melhor: { arquivo: string; app: string; data: Date } | undefined;
    for (const app of subpastas(dir)) {
        const arquivo = path.join(dir, app, 'top_core.bit');
        if (!fs.existsSync(arquivo)) { continue; }
        const data = fs.statSync(arquivo).mtime;
        if (!melhor || data > melhor.data) { melhor = { arquivo, app, data }; }
    }
    return melhor;
}

/** Data de modificação mais recente entre os arquivos (undefined se nenhum existe). */
export function maisRecente(arquivos: string[]): Date | undefined {
    let d: Date | undefined;
    for (const a of arquivos) {
        try {
            const m = fs.statSync(a).mtime;
            if (!d || m > d) { d = m; }
        } catch { /* não existe */ }
    }
    return d;
}

export function memDe(pasta: string): string[] {
    try {
        return fs.readdirSync(pasta).filter(f => f.endsWith('.mem')).map(f => path.join(pasta, f));
    } catch {
        return [];
    }
}
