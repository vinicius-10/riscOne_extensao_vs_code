// Descoberta (apps, bases, implementações) e as árvores do painel lateral.
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { etapasTcl, fmt, lerTexto, resumoDiretivas, runDoXpr, Timing, timingDoResumo, timingDoRpt } from './parse';

export interface Base {
    tipo: 'tag' | 'run';
    nome: string;
    dcp: string;
    /** resumo.txt (tag) ou relatório de timing (run). */
    relatorio: string;
    timing?: Timing;
    app?: string;
    diretivas: string;
    etapas: string[];
    estrategia?: string;
    atualNaGui?: boolean;
    data: Date;
}

export function chaveBase(b: Base): string {
    return `${b.tipo}:${b.nome}`;
}

export function textoTiming(t?: Timing): string {
    if (!t) { return 'timing desconhecido'; }
    return `WNS ${fmt(t.wns, 3, true)} ns ${t.wns >= 0 ? '✓' : '✗'} · ${fmt(t.fmax, 1)} MHz`;
}

function subpastas(dir: string): string[] {
    try {
        return fs.readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name).sort(compararNomes);
    } catch {
        return [];
    }
}

/** impl_2 antes de impl_10. */
function compararNomes(a: string, b: string): number {
    return a.localeCompare(b, 'pt-BR', { numeric: true });
}

export function descobrirApps(raiz: string): string[] {
    return subpastas(path.join(raiz, 'software', 'apps'));
}

export function descobrirBases(raiz: string): Base[] {
    const bases: Base[] = [];
    const synth = path.join(raiz, 'build', 'synth');
    for (const nome of subpastas(synth)) {
        const pasta = path.join(synth, nome);
        const dcp = path.join(pasta, 'top_core_routed.dcp');
        if (!fs.existsSync(dcp)) { continue; }
        const relatorio = path.join(pasta, 'resumo.txt');
        const etapas = etapasTcl(lerTexto(path.join(pasta, 'run.tcl')) ?? '');
        bases.push({
            tipo: 'tag', nome, dcp, relatorio, etapas,
            timing: timingDoResumo(lerTexto(relatorio) ?? ''),
            app: lerTexto(path.join(pasta, 'app.txt'))?.trim(),
            diretivas: resumoDiretivas(etapas),
            data: fs.statSync(dcp).mtime,
        });
    }

    const runs = path.join(raiz, 'vivado', 'processador_riscV.runs');
    const xpr = lerTexto(path.join(raiz, 'vivado', 'processador_riscV.xpr')) ?? '';
    for (const nome of subpastas(runs)) {
        const pasta = path.join(runs, nome);
        const dcp = ['top_core_postroute_physopt.dcp', 'top_core_routed.dcp']
            .map(f => path.join(pasta, f)).find(f => fs.existsSync(f));
        if (!dcp) { continue; }
        const relatorio = path.join(pasta, 'top_core_timing_summary_routed.rpt');
        const etapas = etapasTcl(lerTexto(path.join(pasta, 'top_core.tcl')) ?? '');
        const run = runDoXpr(xpr, nome);
        bases.push({
            tipo: 'run', nome, dcp, relatorio, etapas,
            timing: timingDoRpt(lerTexto(relatorio) ?? ''),
            app: 'placa',
            diretivas: resumoDiretivas(etapas),
            estrategia: run.estrategia,
            atualNaGui: run.atual,
            data: fs.statSync(dcp).mtime,
        });
    }
    return bases;
}

// ---- Árvores ----

export class No extends vscode.TreeItem {
    filhos?: No[];
    /** Nome do app, nome do testbench ou a Base. */
    dado?: unknown;
}

export class Arvore implements vscode.TreeDataProvider<No> {
    private readonly ev = new vscode.EventEmitter<void>();
    readonly onDidChangeTreeData = this.ev.event;
    constructor(private readonly raizes: () => No[]) { }
    atualizar() { this.ev.fire(); }
    getTreeItem(n: No) { return n; }
    getChildren(n?: No) { return n ? n.filhos ?? [] : this.raizes(); }
}

export function no(label: string, opts: Partial<No> = {}): No {
    const n = new No(label, opts.filhos ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.None);
    Object.assign(n, opts);
    return n;
}

export function icone(nome: string, cor?: string): vscode.ThemeIcon {
    return new vscode.ThemeIcon(nome, cor ? new vscode.ThemeColor(cor) : undefined);
}

export function dataCurta(d: Date): string {
    return d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

export function noBase(b: Base, selecionada: boolean): No {
    const cor = !b.timing ? undefined : b.timing.wns >= 0 ? 'testing.iconPassed' : 'testing.iconFailed';
    const linhas = [
        `**${b.nome}** ${b.tipo === 'tag' ? '(synth.ps1)' : '(implementação da GUI)'}${selecionada ? ' — base selecionada' : ''}`,
        '',
        `- Timing: ${textoTiming(b.timing)}${b.timing ? ` (TNS ${fmt(b.timing.tns)} ns)` : ''}`,
        `- Programa: ${b.app ?? '?'}`,
    ];
    if (b.estrategia) { linhas.push(`- Estratégia: ${b.estrategia}${b.atualNaGui ? ' (ativa na GUI)' : ''}`); }
    linhas.push(`- Diretivas: ${b.diretivas}`, `- Checkpoint: ${dataCurta(b.data)} (\`${path.basename(b.dcp)}\`)`);
    if (b.etapas.length) { linhas.push('', '```tcl', ...b.etapas, '```'); }
    const tooltip = new vscode.MarkdownString(linhas.join('\n'));
    return no(b.nome, {
        description: `${textoTiming(b.timing)} · ${b.estrategia ?? b.diretivas} · ${dataCurta(b.data)}`,
        tooltip,
        iconPath: selecionada ? icone('star-full', cor) : icone('circle-filled', cor),
        contextValue: selecionada ? 'baseSelecionada' : 'base',
        dado: b,
    });
}
