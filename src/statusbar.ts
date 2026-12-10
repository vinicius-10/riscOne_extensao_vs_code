// Itens da barra de status, da esquerda para a direita: ⚙ do processador, app ativo (A, F, G), modo (C),
// ▷, 🔨, base selecionada, placa (U: USB e JTAG) e o indicador de atividade dos jobs, da extensão e os
// rodados fora dela pelo registro de execução (X, Y).
import * as path from 'path';
import * as vscode from 'vscode';
import { avisosDeCaminho } from './arvores';
import { cfg, pastaApps, projetoVivado } from './config';
import { CONTRATO_SEM_DESCRITOR, Descritor } from './descritor';
import { Estado } from './estado';
import { Execucoes, JobTerminal } from './execucoes';
import { duracao, estimativaCurta, Job, JobRunner } from './jobs';
import { textoOcupacaoLongo, textoTiming } from './textos';

export interface EstadoDescritor {
    descritor?: Descritor;
    /** processador.json existe mas não serve. */
    erro?: string;
    /** Contrato incompatível: nada roda. */
    bloqueio?: string;
}

function item(id: string, prioridade: number, nome: string, comando: string): vscode.StatusBarItem {
    const it = vscode.window.createStatusBarItem(id, vscode.StatusBarAlignment.Left, prioridade);
    it.name = nome;
    it.command = comando;
    return it;
}

export class BarraDeStatus implements vscode.Disposable {
    private readonly processador = vscode.window.createStatusBarItem('riscv.processador', vscode.StatusBarAlignment.Left, 100);
    private readonly app = item('riscv.app', 99, 'RISC-V: programa ativo', 'riscv.escolherApp');
    private readonly modo = item('riscv.modo', 98, 'RISC-V: modo', 'riscv.alternarModo');
    private readonly executar = item('riscv.executar', 97, 'RISC-V: simular ou gravar', 'riscv.executar');
    private readonly compilar = item('riscv.compilar', 96, 'RISC-V: compilar', 'riscv.compilar');
    private readonly base = item('riscv.base', 95, 'RISC-V: base selecionada', 'riscv.escolherBase');
    private readonly placa = item('riscv.placa', 94, 'RISC-V: placa', 'riscv.detectarPlaca');
    private readonly atividade = vscode.window.createStatusBarItem('riscv.atividade', vscode.StatusBarAlignment.Left, 90);
    private readonly timer: NodeJS.Timeout;

    constructor(
        private readonly raiz: string,
        private readonly jobs: JobRunner,
        private readonly estado: () => EstadoDescritor,
        private readonly uso: Estado,
        private readonly terminal: Execucoes,
    ) {
        this.processador.name = 'RISC-V: processador';
        this.processador.command = 'riscv.menuProcessador';
        this.compilar.text = '$(tools)';
        this.compilar.tooltip = 'Compilar o programa ativo (build_sw)';
        uso.onMudou(() => this.atualizarUso());
        this.atividade.name = 'RISC-V: atividade';
        this.atividade.command = 'riscv.menuJob';
        jobs.onMudou(() => this.atualizarAtividade());
        this.timer = setInterval(() => this.atualizarAtividade(), 1000);
        this.atualizarProcessador();
        this.atualizarUso();
        this.atualizarAtividade();
    }

    dispose() {
        clearInterval(this.timer);
        for (const it of [this.processador, this.app, this.modo, this.executar, this.compilar, this.base, this.placa, this.atividade]) {
            it.dispose();
        }
    }

    /** App ativo, modo, ▷, 🔨, base e placa. */
    atualizarUso() {
        const u = this.uso;
        const app = u.appAtivo;
        const b = app ? u.builds.get(app) : undefined;
        this.app.text = `$(file-code) ${app ?? '(nenhum programa)'}${!b ? '' : b.ok ? ' $(check)' : ' $(error)'}`;
        this.app.tooltip = !app ? 'Nenhum programa na pasta de programas'
            : `Programa ativo: ${app}\n${!b ? 'Não compilado nesta sessão' : b.ok ? (b.ocupacao ? textoOcupacaoLongo(b.ocupacao) : 'Compilou') : `Não compilou: ${b.erro ?? 'ver a saída'}`}\nClique para trocar`;
        const placa = u.modo === 'placa';
        this.modo.text = placa ? '$(circuit-board) Placa' : '$(beaker) Simulação';
        this.modo.tooltip = `Modo ${placa ? 'Placa' : 'Simulação'}: o ▷ ${placa ? 'grava o programa ativo na placa' : 'simula o programa ativo'}. Clique para alternar`;
        const base = u.baseSelecionada;
        this.executar.text = '$(play)';
        this.executar.tooltip = placa
            ? `Programa → placa: compilar ${app ?? '?'}, gerar o bitstream com ${base?.nome ?? '(escolher a base)'} e gravar`
            : `Simular ${app ?? '?'} (run_tb tb_program -App ${app ?? '?'})`;
        this.base.text = `$(${base?.naoServe ? 'warning' : 'layers'}) ${base ? `${base.nome} · ${base.timing ? `${base.timing.wns >= 0 ? '+' : ''}${base.timing.wns.toFixed(3).replace('.', ',')} ns` : '?'}` : '(sem base)'}`;
        this.base.tooltip = base
            ? `Base selecionada: ${base.nome} (${base.fonte === 'synth' ? 'synth.ps1' : 'GUI'})\n${textoTiming(base.timing)}${base.naoServe ? `\nNão serve para troca: ${base.naoServe}` : ''}\nClique para trocar`
            : 'Nenhuma base selecionada: clique para escolher a base do bitstream';
        const p = u.placa;
        const placaTxt = {
            'nao-verificada': ['$(circle-outline)', 'Placa ?'],
            'verificando': ['$(sync~spin)', 'Placa…'],
            'conectada': ['$(plug)', 'Placa (USB)'],
            'ok': ['$(pass)', 'Placa'],
            'nao-encontrada': ['$(debug-disconnect)', 'Sem placa'],
            'erro': ['$(error)', 'Placa'],
        }[p.situacao];
        this.placa.text = placaTxt.join(' ');
        this.placa.tooltip = `${{ 'nao-verificada': 'Placa não verificada', 'verificando': 'Procurando a placa pelo JTAG…', 'conectada': 'Cabo da placa conectado (USB); o FPGA só é conferido pelo JTAG', 'ok': 'Placa encontrada pelo JTAG', 'nao-encontrada': 'Placa não encontrada', 'erro': 'Erro ao verificar a placa' }[p.situacao]}` +
            `${p.detalhe ? `: ${p.detalhe}` : ''}${p.quando ? ` (às ${p.quando.toLocaleTimeString('pt-BR')})` : ''}\nClique para procurar pelo JTAG (abre o Vivado: 15–40 s)`;
        // O modo decide o que aparece: base e placa só interessam para gravar.
        for (const it of [this.app, this.modo, this.executar, this.compilar]) { it.show(); }
        for (const it of [this.base, this.placa]) { if (placa) { it.show(); } else { it.hide(); } }
    }

    atualizarProcessador() {
        const { descritor, erro, bloqueio } = this.estado();
        const xpr = projetoVivado(this.raiz);
        const apps = pastaApps(this.raiz);
        const rel = (p?: string) => (p ? path.relative(this.raiz, p).replace(/\\/g, '/') || '.' : '(não escolhido)');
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
                const pilha = d.pilhaMinima !== undefined ? `pilha mínima ${d.pilhaMinima} B` : '';
                t.appendMarkdown(`- ${m.toUpperCase()}: ${[tam, pilha, d.arquivo && `\`${d.arquivo}\``].filter(x => x).join(', ')}\n`);
            }
        } else {
            t.appendMarkdown(`- Contrato dos scripts: ${CONTRATO_SEM_DESCRITOR} (sem processador.json${erro ? `: ${erro}` : ''})\n`);
        }
        const avisos = avisosDeCaminho(this.raiz, descritor?.contrato ?? CONTRATO_SEM_DESCRITOR);
        for (const a of avisos) { t.appendMarkdown(`\n$(warning) ${a}\n`); }
        t.appendMarkdown('\nClique para trocar o projeto ou a pasta dos programas');
        this.processador.text = `${bloqueio || erro ? '$(error)' : avisos.length ? '$(warning)' : '$(chip)'} ${nome}`;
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
        const term = this.terminal.rodando;
        const n = this.jobs.ativos.length + this.jobs.fila.length + term.length;
        const limite = (cfg().get<number>('limiteSemAtividade') ?? 3) * 60;
        it.backgroundColor = undefined;
        if (n === 0) {
            const u = this.jobs.ultimo, t = this.terminal.ultimo;
            if (t && (!u || t.fim > u.fim)) {
                const interrompido = t.situacao !== 'terminou';
                it.text = `${interrompido ? '$(warning)' : t.codigo === 0 ? '$(check)' : '$(error)'} ${t.script} · terminal · ` +
                    `${t.situacao === 'orfao' ? 'Vivado terminou sem o script' : interrompido ? 'interrompido' : t.codigo === 0 ? duracao(t.segundos) : `código ${t.codigo}`}`;
                it.tooltip = `Último job rodado fora da extensão: ${t.script}, ` +
                    `${t.situacao === 'orfao' ? 'o VS Code fechou no meio e o Vivado terminou sozinho (sem o resumo do script)'
                        : interrompido ? 'interrompido (o processo acabou sem fechar o registro)' : `código ${t.codigo}`}, ` +
                    `${duracao(t.segundos)}, às ${new Date(t.fim).toLocaleTimeString('pt-BR')}${t.log ? '\nClique para abrir o vivado.log' : ''}`;
                it.command = t.log ? { title: 'Abrir o log', command: 'vscode.open', arguments: [vscode.Uri.file(t.log)] } : undefined;
                it.show();
                return;
            }
            if (!u) { it.hide(); return; }
            const icone = u.cancelado ? '$(circle-slash)' : u.codigo === 0 ? '$(check)' : '$(error)';
            const estado = u.cancelado ? 'cancelado' : u.codigo === 0 ? duracao(u.segundos) : `código ${u.codigo}`;
            it.text = `${icone} ${u.nome} · ${estado}`;
            it.tooltip = `Último job: ${u.nome}, ${u.cancelado ? 'cancelado' : `código ${u.codigo}`}, ` +
                `${duracao(u.segundos)}, terminou às ${new Date(u.fim).toLocaleTimeString('pt-BR')}\nClique para ver o resultado`;
            it.command = 'riscv.verUltimoJob';
            it.show();
            return;
        }
        const linhasTooltip = [
            ...this.jobs.ativos.map(j => `rodando: ${this.descricao(j)}`),
            ...term.map(r => r.orfaos
                ? `Vivado órfão (o VS Code fechou no meio do job e ele seguiu sozinho): ${this.descricaoTerminal(r)} (PID ${r.orfaos.join(', ')}, ${r.exec.args.join(' ')})`
                : `rodando fora da extensão: ${this.descricaoTerminal(r)} (PID ${r.exec.pid}, ${r.exec.args.join(' ')})`),
            ...this.jobs.fila.map(j => `na fila: ${j.nome} ${j.spec.args.join(' ')}`),
            '', 'Clique para ver o log, a saída ou cancelar',
        ];
        it.tooltip = linhasTooltip.join('\n');
        it.command = 'riscv.menuJob';
        if (n > 1) {
            it.text = `$(sync~spin) ${n} jobs`;
        } else if (term.length) {
            const r = term[0];
            const parado = (Date.now() - r.ultimaAtividade) / 1000;
            if (r.exec.log && parado >= limite) {
                it.text = `$(warning) ${r.exec.script} · terminal · sem atividade há ${duracao(parado)}`;
                it.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
            } else {
                it.text = `$(sync~spin) ${this.descricaoTerminal(r)}`;
            }
        } else {
            const j = this.jobs.ativos[0] ?? this.jobs.fila[0];
            const parado = j.inicio ? (Date.now() - j.ultimaAtividade) / 1000 : 0;
            if (parado >= limite) {
                it.text = `$(warning) ${j.nome} · sem atividade há ${duracao(parado)}`;
                it.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
            } else {
                it.text = `$(sync~spin) ${this.descricao(j)}`;
            }
        }
        it.show();
    }

    /** "synth · route_design · 4:12 / ~7 min · terminal" */
    private descricaoTerminal(r: JobTerminal): string {
        const est = this.jobs.estimativa(r.exec.script);
        const tempo = duracao((Date.now() - r.exec.inicio.getTime()) / 1000) + (est ? ` / ${estimativaCurta(est)}` : '');
        return [r.exec.script, r.etapa, tempo, r.orfaos ? 'Vivado órfão' : 'terminal'].filter(x => x).join(' · ');
    }

    /** "synth · route_design · 4:12 / ~7 min" */
    private descricao(j: Job): string {
        if (!j.inicio) { return `${j.nome} · na fila`; }
        const est = this.jobs.estimativa(j.nome);
        const tempo = duracao((Date.now() - j.inicio) / 1000) + (est ? ` / ${estimativaCurta(est)}` : '');
        return [j.nome, j.etapa, tempo].filter(x => x).join(' · ');
    }
}
