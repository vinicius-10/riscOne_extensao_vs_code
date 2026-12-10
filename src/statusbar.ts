// Itens da barra de status (da esquerda para a direita no plano): ⚙ do processador e o indicador de
// atividade dos jobs (X, Y parte 1). Os outros itens (app ativo, modo, ▷, 🔨, base, placa) entram na F2.
import * as path from 'path';
import * as vscode from 'vscode';
import { cfg, pastaApps, projetoVivado } from './config';
import { CONTRATO_SEM_DESCRITOR, Descritor } from './descritor';
import { duracao, estimativaCurta, Job, JobRunner } from './jobs';

export interface EstadoDescritor {
    descritor?: Descritor;
    /** processador.json existe mas não serve. */
    erro?: string;
    /** Contrato incompatível: nada roda. */
    bloqueio?: string;
}

export class BarraDeStatus implements vscode.Disposable {
    private readonly processador = vscode.window.createStatusBarItem('riscv.processador', vscode.StatusBarAlignment.Left, 100);
    private readonly atividade = vscode.window.createStatusBarItem('riscv.atividade', vscode.StatusBarAlignment.Left, 90);
    private readonly timer: NodeJS.Timeout;

    constructor(private readonly raiz: string, private readonly jobs: JobRunner, private readonly estado: () => EstadoDescritor) {
        this.processador.name = 'RISC-V: processador';
        this.processador.command = 'riscv.menuProcessador';
        this.atividade.name = 'RISC-V: atividade';
        this.atividade.command = 'riscv.menuJob';
        jobs.onMudou(() => this.atualizarAtividade());
        this.timer = setInterval(() => this.atualizarAtividade(), 1000);
        this.atualizarProcessador();
        this.atualizarAtividade();
    }

    dispose() {
        clearInterval(this.timer);
        this.processador.dispose();
        this.atividade.dispose();
    }

    atualizarProcessador() {
        const { descritor, erro, bloqueio } = this.estado();
        const xpr = projetoVivado(this.raiz);
        const apps = pastaApps(this.raiz);
        const rel = (p?: string) => (p ? path.relative(this.raiz, p) || '.' : '(não escolhido)');
        const nome = descritor?.nome ?? (xpr ? path.basename(xpr, '.xpr') : path.basename(this.raiz));
        const t = new vscode.MarkdownString('', true);
        t.appendMarkdown(`**${nome}**${descritor?.descricao ? ` · ${descritor.descricao}` : ''}\n\n`);
        if (bloqueio) { t.appendMarkdown(`$(error) ${bloqueio}\n\n`); }
        t.appendMarkdown(`- Projeto do Vivado: \`${rel(xpr)}\`\n`);
        t.appendMarkdown(`- Programas: \`${rel(apps)}\`\n`);
        if (descritor) {
            t.appendMarkdown(`- Contrato dos scripts: ${descritor.contrato}\n`);
            if (descritor.top) { t.appendMarkdown(`- Módulo top: \`${descritor.top}\`\n`); }
            for (const [m, d] of Object.entries(descritor.memorias ?? {})) {
                const tam = d.palavras ? `${d.palavras} palavras (${d.palavras * 4} B)` : '';
                t.appendMarkdown(`- ${m.toUpperCase()}: ${[tam, d.arquivo && `\`${d.arquivo}\``].filter(x => x).join(', ')}\n`);
            }
        } else {
            t.appendMarkdown(`- Contrato dos scripts: ${CONTRATO_SEM_DESCRITOR} (sem processador.json${erro ? `: ${erro}` : ''})\n`);
        }
        t.appendMarkdown('\nClique para trocar o projeto ou a pasta dos programas');
        this.processador.text = `${bloqueio || erro ? '$(error)' : '$(circuit-board)'} ${nome}`;
        this.processador.tooltip = t;
        this.processador.backgroundColor = bloqueio ? new vscode.ThemeColor('statusBarItem.errorBackground') : undefined;
        this.processador.show();
    }

    /**
     * Rodando: "synth · route_design · 4:12 / ~7 min" (ou "2 jobs"), "⚠ sem atividade há 3:40" depois do
     * limite. Parado: resultado do último job até o próximo.
     */
    private atualizarAtividade() {
        const it = this.atividade;
        const n = this.jobs.ativos.length + this.jobs.fila.length;
        it.backgroundColor = undefined;
        if (n === 0) {
            const u = this.jobs.ultimo;
            if (!u) { it.hide(); return; }
            const icone = u.cancelado ? '$(circle-slash)' : u.codigo === 0 ? '$(check)' : '$(error)';
            const estado = u.cancelado ? 'cancelado' : u.codigo === 0 ? duracao(u.segundos) : `código ${u.codigo}`;
            it.text = `${icone} ${u.nome} · ${estado}`;
            it.tooltip = `Último job: ${u.nome}, ${u.cancelado ? 'cancelado' : `código ${u.codigo}`}, ` +
                `${duracao(u.segundos)}, terminou às ${new Date(u.fim).toLocaleTimeString('pt-BR')}\nClique para ver a saída`;
            it.show();
            return;
        }
        const linhasTooltip = [
            ...this.jobs.ativos.map(j => `rodando: ${this.descricao(j)}`),
            ...this.jobs.fila.map(j => `na fila: ${j.nome} ${j.spec.args.join(' ')}`),
            '', 'Clique para ver o log, a saída ou cancelar',
        ];
        it.tooltip = linhasTooltip.join('\n');
        if (n > 1) {
            it.text = `$(sync~spin) ${n} jobs`;
        } else {
            const j = this.jobs.ativos[0] ?? this.jobs.fila[0];
            const parado = j.inicio ? (Date.now() - j.ultimaAtividade) / 1000 : 0;
            if (parado >= (cfg().get<number>('limiteSemAtividade') ?? 3) * 60) {
                it.text = `$(warning) ${j.nome} · sem atividade há ${duracao(parado)}`;
                it.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
            } else {
                it.text = `$(sync~spin) ${this.descricao(j)}`;
            }
        }
        it.show();
    }

    /** "synth · route_design · 4:12 / ~7 min" */
    private descricao(j: Job): string {
        if (!j.inicio) { return `${j.nome} · na fila`; }
        const est = this.jobs.estimativa(j.nome);
        const tempo = duracao((Date.now() - j.inicio) / 1000) + (est ? ` / ${estimativaCurta(est)}` : '');
        return [j.nome, j.etapa, tempo].filter(x => x).join(' · ');
    }
}
