// Ações do dia a dia sobre um programa: compilar (F, G), gerar o bitstream com a base selecionada,
// a ação composta "Programa → placa" e gravar um .bit (com os avisos de I), a placa pelo -Detect (U parte 1)
// e pelo USB (-Detect -Rapido, U parte 2), e a "Nova base" pelo synth.ps1, com ou sem o .bit (F5).
// Quem compila por dentro (trocar_programa, tb_program) é precedido de um build_sw: dá a mensagem clara
// quando o programa não cabe, manda os erros do gcc para Problemas e atualiza a ocupação (1–2 s a mais).
import * as cp from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { buscarBase } from './busca';
import { Base, descobrirBases, maisRecente, memDe, pastaMemInstalados } from './descoberta';
import { Estado } from './estado';
import { ambiente, projetoVivado } from './config';
import { temRecurso } from './descritor';
import { duracao, JobResult, JobRunner } from './jobs';
import {
    decodificarCp850, erroBuildSw, erroPowerShell, linhas, Ocupacao, ocupacaoBuildSw, RespostaPonte, respostaPonte, ResultadoPlaca, resultadoLote, resultadoPlaca,
    resultadoTroca, timingDoResumo,
} from './parse';
import { caminhoDaRun, comandoPonte, etapaDaRun, fimDaRun, lerBatimentos, pastaDaRun, pedir, processosDaRun, processosVivado } from './ponte';
import { dataCurta, textoOcupacao, textoTiming } from './textos';

/** Presets de diretivas da "Nova base" (parâmetros do synth.ps1, FLUXO §5). */
const PRESETS = [
    { id: 'padrao', nome: 'Padrão', detalhe: 'diretivas padrão do Vivado (o mais rápido)', args: [] },
    { id: 'explore', nome: 'Explore', detalhe: 'place e route com -directive Explore', args: ['-PlaceDirective', 'Explore', '-RouteDirective', 'Explore'] },
    { id: 'explore_physopt', nome: 'Explore + phys_opt', detalhe: 'Explore e phys_opt_design depois do place (replica sinais de fanout alto)', args: ['-PlaceDirective', 'Explore', '-RouteDirective', 'Explore', '-PhysOpt'] },
    { id: 'max', nome: 'Esforço máximo', detalhe: '-MaxEffort: opt ExploreWithRemap, place/phys_opt/route Explore e phys_opt depois do route (o mais lento)', args: ['-MaxEffort'] },
];

export class Acoes {
    private usbRodando = false;
    /** Atualiza a notificação de progresso da ação em andamento (comProgresso). */
    private passoAtual?: (texto: string) => void;

    constructor(
        private readonly raiz: string,
        private readonly jobs: JobRunner,
        private readonly estado: Estado,
        /** Versão do contrato dos scripts (processador.json). */
        private readonly contrato: () => string,
        /** Pasta da extensão (o Tcl do lote fica em tcl/). */
        private readonly extensao: string,
        /** Cópia da ponte num caminho que não muda entre versões (é o que vai no Vivado_init.tcl). */
        private readonly ponteTcl: string,
    ) { }

    /**
     * Notificação de progresso das ações com vários jobs (Nova base, Programa → placa, gravar): o passo
     * atual, a etapa e o tempo do job em andamento ou "na fila" quando ele espera o Vivado; cancelar
     * cancela os jobs da ação. Dentro de outra ação, só segue a notificação que já está aberta.
     */
    private comProgresso<T>(titulo: string, fn: () => Promise<T>): Promise<T> {
        if (this.passoAtual) { return fn(); }
        return Promise.resolve(vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: titulo, cancellable: true }, async (prog, token) => {
            const inicio = Date.now();
            let passo = '';
            const doFluxo = () => this.jobs.ativos.filter(j => (j.inicio ?? 0) >= inicio);
            const mostrar = () => {
                const j = doFluxo().at(-1);
                const detalhe = j ? [j.etapa, duracao((Date.now() - j.inicio!) / 1000)].filter(x => x).join(' · ')
                    : this.jobs.fila.length ? 'na fila, esperando o Vivado' : '';
                prog.report({ message: [passo, detalhe].filter(x => x).join(' · ') });
            };
            const timer = setInterval(mostrar, 1000);
            token.onCancellationRequested(() => { for (const j of [...this.jobs.fila, ...doFluxo()]) { this.jobs.cancelar(j); } });
            this.passoAtual = t => { passo = t; mostrar(); };
            try { return await fn(); } finally { clearInterval(timer); this.passoAtual = undefined; }
        }));
    }

    /**
     * Notificação de falha com o motivo e o botão para a saída (nada quando o job nem começou). Não espera
     * a notificação fechar: quem chamou (ex.: os testbenches depois do build) continua na hora.
     */
    private falhou(titulo: string, r: JobResult, detalhe?: string, ...extras: string[]) {
        if (r.naoIniciado) { return; }
        if (r.cancelado) { vscode.window.showWarningMessage(`${titulo}: cancelado.`); return; }
        vscode.window.showErrorMessage(`${titulo}: ${detalhe ?? `falhou (código ${r.codigo})`}.`, ...extras, 'Ver resultado', 'Mostrar saída').then(esc => {
            if (esc === 'Mostrar saída') { this.jobs.saida.show(); }
            else if (esc === 'Ver resultado') { vscode.commands.executeCommand('riscv.verUltimoJob'); }
            else if (esc === 'Ver problemas') { vscode.commands.executeCommand('workbench.actions.view.problems'); }
        });
    }

    /**
     * build_sw <app> [-Install]. Registra o resultado e a ocupação do app; sem `avisarSucesso`, o sucesso
     * só aparece na barra de status (é o primeiro passo de outra ação).
     */
    async compilar(app: string, opcoes: { instalar?: boolean; avisarSucesso?: boolean } = {}): Promise<boolean> {
        await this.estado.usouApp(app);
        let ocupacao: Ocupacao | undefined;
        const r = await this.jobs.run({
            script: 'software/build_sw.ps1', args: [app, ...(opcoes.instalar ? ['-Install'] : [])],
            vivado: false, ferramentas: ['gcc'], problemas: 'gcc',
            onLine: l => { ocupacao = ocupacaoBuildSw(l) ?? ocupacao; },
        });
        if (r.naoIniciado || r.cancelado) { this.falhou(`Compilar ${app}`, r); return false; }
        if (r.codigo === 0) {
            this.estado.registrarBuild(app, { ok: true, ocupacao });
            const texto = `${app} compilado${ocupacao ? `: ${textoOcupacao(ocupacao)}` : ''}${opcoes.instalar ? ' e .mem instalados' : ''}`;
            if (opcoes.avisarSucesso) { vscode.window.showInformationMessage(`${texto}.`); }
            else { vscode.window.setStatusBarMessage(`$(check) ${texto}`, 5000); }
            return true;
        }
        const erro = erroBuildSw(r.linhas.join('\n'));
        this.estado.registrarBuild(app, { ok: false, erro: erro?.mensagem });
        this.falhou(`Compilar ${app}`, r, erro?.mensagem, ...(erro?.tipo === 'compilacao' ? ['Ver problemas'] : []));
        return false;
    }

    /** Instala os .mem do app (os da GUI e das implementações impl_N), com confirmação. */
    async instalar(app: string) {
        const ok = await vscode.window.showWarningMessage(
            `Instalar os .mem de ${app} no projeto do Vivado?`,
            {
                modal: true,
                detail: 'O build_sw -Install copia program_bytes.mem e data.mem para os fontes do projeto (com backup em ' +
                    'software/build/_backup). As implementações da GUI feitas antes disso deixam de servir para a troca por ' +
                    '-Run (a conferência do trocar_programa falha) até serem refeitas.',
            },
            'Instalar');
        if (ok) { await this.compilar(app, { instalar: true, avisarSucesso: true }); }
    }

    /** Base para a troca: a selecionada ou, sem nenhuma, a escolhida agora (que passa a ser a selecionada). */
    private async baseParaTroca(): Promise<Base | undefined> {
        const sel = this.estado.baseSelecionada;
        if (sel) { return sel; }
        const b = await buscarBase(this.estado, 'Nenhuma base selecionada: escolha a base para gerar o bitstream');
        if (b) { await this.estado.selecionarBase(b); }
        return b;
    }

    /**
     * Aviso (I) da troca por -Run: se os .mem instalados mudaram depois da implementação, a conferência do
     * trocar_programa falha e nada é gerado. Devolve false se o usuário desistir.
     */
    private async conferirBaseGui(base: Base): Promise<boolean> {
        const xpr = projetoVivado(this.raiz);
        if (base.fonte !== 'gui' || !xpr) { return true; }
        const mem = maisRecente(memDe(pastaMemInstalados(xpr)));
        if (!mem || mem <= base.data) { return true; }
        const r = await vscode.window.showWarningMessage(
            `Os .mem instalados mudaram depois da implementação ${base.nome}.`,
            {
                modal: true,
                detail: `.mem instalados em ${dataCurta(mem)}, ${base.nome} em ${dataCurta(base.data)}. O trocar_programa confere a ` +
                    'base contra os .mem instalados e vai recusar. Refaça a implementação na GUI ou use uma base do synth.ps1.',
            },
            'Tentar mesmo assim');
        return r === 'Tentar mesmo assim';
    }

    /** build_sw e depois trocar_programa <app> -Base|-Run <base>. Devolve o .bit gerado. */
    async gerarBitstream(app: string, base?: Base): Promise<string | undefined> {
        base ??= await this.baseParaTroca();
        if (base?.naoServe) {
            vscode.window.showErrorMessage(`A base ${base.nome} não serve para trocar o programa: ${base.naoServe}.`,
                { modal: true, detail: 'O trocar_programa recusaria (conferir_cobertura). Refaça a base com o synth.ps1 ou escolha outra.' });
            return undefined;
        }
        if (!base || !(await this.conferirBaseGui(base))) { return undefined; }
        await this.estado.usouBase(base);
        const b = base;
        return this.comProgresso(`Bitstream de ${app}`, async () => {
            this.passoAtual?.(`compilando ${app}`);
            if (!(await this.compilar(app))) { return undefined; }
            this.passoAtual?.(`trocando o programa na base ${b.nome}`);
            return this.trocar(app, b);
        });
    }

    private async trocar(app: string, base: Base): Promise<string | undefined> {
        const r = await this.jobs.run({
            script: 'scripts/trocar_programa.ps1', args: [app, base.fonte === 'synth' ? '-Base' : '-Run', base.nome],
            vivado: true, ferramentas: ['vivado', 'gcc'], log: `build/programa/${app}/vivado.log`,
        });
        const texto = r.linhas.join('\n');
        const troca = resultadoTroca(texto);
        if (r.codigo === 0 && troca.bitstream) { return troca.bitstream; }
        const motivo = erroPowerShell(texto)
            ?? linhas(texto).find(l => /base nao bate|ERROR|CRITICAL/.test(l))?.trim()
            ?? (r.codigo === 2 ? 'o Vivado falhou (ver a saída)' : undefined);
        this.falhou(`Gerar bitstream de ${app} com ${base.nome}`, r, motivo);
        return undefined;
    }

    /** Ação composta "Programa → placa": compila, troca o programa na base selecionada e grava. */
    async gravarPrograma(app: string) {
        await this.comProgresso(`${app} → placa`, async () => {
            const bit = await this.gerarBitstream(app);
            if (bit) { await this.gravar(['-Bit', bit], `Gravar ${app}`); }
        });
    }

    /**
     * Grava um .bit existente. Aviso (I): um .bit de build/programa/<app>/ mais velho que o último build
     * do app grava a versão anterior do programa.
     */
    async gravarBit(arquivo: string) {
        const pasta = path.dirname(arquivo);
        const app = path.basename(pasta);
        if (path.dirname(pasta) === path.join(this.raiz, 'build', 'programa')) {
            const mem = maisRecente(memDe(path.join(this.raiz, 'software', 'build', app)));
            const bit = maisRecente([arquivo]);
            if (mem && bit && mem > bit) {
                const r = await vscode.window.showWarningMessage(
                    `O .bit de ${app} é mais velho que o último build de ${app}.`,
                    { modal: true, detail: `.bit de ${dataCurta(bit)}, build de ${dataCurta(mem)}: a placa vai rodar a versão anterior do programa.` },
                    'Gravar mesmo assim', 'Gerar de novo e gravar');
                if (r === 'Gerar de novo e gravar') { await this.gravarPrograma(app); return; }
                if (r !== 'Gravar mesmo assim') { return; }
            }
        }
        await this.gravar(['-Bit', arquivo], `Gravar ${path.relative(this.raiz, arquivo)}`);
    }

    /** "Nova base" (F5): escolhe o preset, o nome e se gera o .bit; roda a síntese e oferece os próximos passos. */
    async novaBase(app: string) {
        const titulo = `Nova base com ${app} (synth.ps1)`;
        const preset = await vscode.window.showQuickPick(
            PRESETS.map(p => ({ label: p.nome, description: p.args.join(' ') || 'sem diretivas', detail: p.detalhe, p })),
            { title: titulo, placeHolder: 'Diretivas do Vivado' });
        if (!preset) { return; }
        const synth = path.join(this.raiz, 'build', 'synth');
        const tag = await vscode.window.showInputBox({
            title: titulo, prompt: 'Nome da base (tag): vira a pasta build/synth/<tag>', value: `${app}_${preset.p.id}`,
            validateInput: t => !/^[A-Za-z0-9_.-]+$/.test(t) ? 'Use só letras, números, "_", "." e "-".'
                : fs.existsSync(path.join(synth, t)) ? { message: `build/synth/${t} já existe: a pasta será apagada e refeita.`, severity: vscode.InputBoxValidationSeverity.Warning }
                : undefined,
        });
        if (!tag) { return; }
        let bitstream = false;
        if (temRecurso(this.contrato(), '1.5.0')) {
            const q = await vscode.window.showQuickPick([
                { label: 'Base e .bit', description: '-Bitstream', detail: `também grava top_core.bit com ${app}, pronto para a placa (alguns segundos a mais)`, bit: true },
                { label: 'Só a base', description: '-SaveDcp', detail: 'só o checkpoint, para trocar o programa depois', bit: false },
            ], { title: titulo, placeHolder: 'Gerar também o .bit?' });
            if (!q) { return; }
            bitstream = q.bit;
        }
        const base = await this.criarBase(app, tag, preset.p.args, bitstream);
        if (!base) { return; }
        const botoes = [...(base.bit ? ['Gravar na placa'] : []), 'Comparar bases'];
        const esc = base.timing && base.timing.wns < 0
            ? await vscode.window.showWarningMessage(`Base ${tag} criada e selecionada, mas o timing não fecha (${textoTiming(base.timing)}): ` +
                'a placa pode não funcionar no clock do projeto.', ...botoes)
            : await vscode.window.showInformationMessage(`Base ${tag} criada e selecionada (${textoTiming(base.timing)})` +
                `${base.bit ? `, com o .bit de ${app}` : ''}.`, ...botoes);
        if (esc === 'Gravar na placa') { await this.gravarBase(base); }
        else if (esc === 'Comparar bases') { await vscode.commands.executeCommand('riscv.compararBases'); }
    }

    /**
     * build_sw e depois synth.ps1 -Tag <tag> -App <app> -SaveDcp|-Bitstream [diretivas]. O timing violado
     * (código 1) ainda dá base (e .bit). Devolve a base nova, já selecionada, ou undefined se não saiu
     * checkpoint novo.
     */
    async criarBase(app: string, tag: string, diretivas: string[], bitstream: boolean): Promise<Base | undefined> {
        this.estado.criandoBase = { tag, app };
        this.estado.avisar();
        try {
            return await this.comProgresso(`Nova base ${tag}`, () => this.sintetizar(app, tag, diretivas, bitstream));
        } finally {
            this.estado.criandoBase = undefined;
            this.estado.avisar();
        }
    }

    private async sintetizar(app: string, tag: string, diretivas: string[], bitstream: boolean): Promise<Base | undefined> {
        this.passoAtual?.(`compilando ${app}`);
        if (!(await this.compilar(app))) { return undefined; }
        this.passoAtual?.(bitstream ? 'síntese, implementação e .bit' : 'síntese e implementação');
        const inicio = Date.now();
        const r = await this.jobs.run({
            script: 'scripts/synth.ps1', args: ['-Tag', tag, '-App', app, bitstream ? '-Bitstream' : '-SaveDcp', ...diretivas],
            vivado: true, ferramentas: ['vivado', 'gcc'], log: `build/synth/${tag}/vivado.log`,
        });
        const texto = r.linhas.join('\n');
        const erro = erroPowerShell(texto);
        const base = descobrirBases(this.raiz, undefined).find(b => b.nome === tag);
        if (r.codigo < 0 || r.codigo > 1 || erro || !base || base.data.getTime() < inicio - 2000 || (bitstream && !base.bit)) {
            this.falhou(`Nova base ${tag}`, r, erro ?? linhas(texto).find(l => /nao gerou|ERROR:/.test(l))?.trim()
                ?? (r.codigo === 2 ? 'o Vivado falhou (ver a saída)' : undefined));
            return undefined;
        }
        base.timing ??= timingDoResumo(texto); // o resumo.txt recém-escrito pode estar preso (antivírus)
        await this.estado.selecionarBase(base);
        return base;
    }

    // ---- Implementação da GUI sem checkpoint (FLUXO §7.1) ----

    /**
     * Roda uma implementação da GUI que ainda não tem checkpoint roteado: quem roda é sempre o Vivado, pela
     * ponte na GUI aberta ou num Vivado em lote com a GUI fechada; recusa quando seriam dois Vivados no
     * projeto. Acompanha pela pasta da run e, no fim, oferece usar a base nova (que devolve).
     */
    async rodarImplGui(run: string): Promise<Base | undefined> {
        const xpr = projetoVivado(this.raiz);
        if (!xpr || !/^[A-Za-z0-9_]+$/.test(run)) {
            vscode.window.showWarningMessage(xpr ? `Nome de implementação inválido: ${run}.` : 'Projeto do Vivado não configurado.');
            return;
        }
        if (this.estado.rodandoImpl) {
            vscode.window.showWarningMessage(`${this.estado.rodandoImpl.run} ainda está rodando: espere ela terminar para rodar outra.`);
            return;
        }
        // A ponte escreve em <pasta acima da do .xpr>/build/ponte_vivado (a raiz do processador, em geral).
        const raizPonte = path.dirname(path.dirname(xpr));
        const caminho = await vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: `Conferindo o Vivado para rodar ${run}` },
            async () => caminhoDaRun(await processosVivado(), lerBatimentos(raizPonte), xpr, run, Date.now()));
        if (caminho.tipo === 'recusa') {
            const pids = caminho.pids.join(', ');
            if (caminho.motivo === 'ja_rodando') {
                vscode.window.showInformationMessage(`${run} já está rodando (PID ${pids}): ela vira base quando terminar.`);
            } else if (caminho.motivo === 'duas_guis') {
                vscode.window.showErrorMessage(`Duas GUIs do Vivado estão com o projeto aberto (PID ${pids}): feche uma e tente de novo.`);
            } else if (caminho.motivo === 'ponte_ocupada') {
                vscode.window.showWarningMessage(`A GUI do Vivado (PID ${pids}) está ocupada e não respondeu: tente de novo quando ela estiver livre.`);
            } else {
                const comando = comandoPonte(this.ponteTcl);
                const b = await vscode.window.showWarningMessage(
                    `A GUI do Vivado está aberta (PID ${pids}) sem a ponte da extensão. Rodar ${run} em lote agora seriam dois Vivados no ` +
                    'mesmo projeto: carregue a ponte na GUI (com o projeto aberto) e escolha a implementação de novo.', 'Copiar o comando');
                if (b) {
                    await vscode.env.clipboard.writeText(comando);
                    vscode.window.showInformationMessage(`Copiado: ${comando}. Cole no Tcl Console da GUI do Vivado. Para carregar sempre, ` +
                        'use o comando "Carregar a ponte sempre que o Vivado abrir".');
                }
            }
            return;
        }
        // Em lote, a decisão vale para agora: na fila atrás de outro job, a GUI pode abrir no meio-tempo.
        const outro = [...this.jobs.ativos, ...this.jobs.fila].find(j => j.spec.vivado);
        if (caminho.tipo === 'lote' && (outro || this.jobs.vivadoExterno())) {
            vscode.window.showWarningMessage(`O Vivado está ocupado${outro ? ` (${outro.nome})` : ''}: rode ${run} quando ele terminar.`);
            return;
        }
        const inicio = Date.now();
        this.estado.rodandoImpl = { run, via: caminho.tipo, inicio };
        this.estado.avisar();
        const pastaRun = pastaDaRun(xpr, run);
        const timer = setInterval(() => {
            const etapa = etapaDaRun(pastaRun, inicio).etapa;
            if (this.estado.rodandoImpl && etapa !== this.estado.rodandoImpl.etapa) { this.estado.rodandoImpl.etapa = etapa; this.estado.avisar(); }
        }, 2000);
        try {
            const fim = caminho.tipo === 'ponte' ? await this.rodarPelaPonte(raizPonte, xpr, run) : await this.rodarEmLote(xpr, run);
            if (fim !== 'ok') { return; }
            const segundos = (Date.now() - inicio) / 1000;
            let base: Base | undefined;
            for (let i = 0; i < 10 && !base; i++) {   // o checkpoint e o relatório já estão escritos; o antivírus pode segurar
                base = descobrirBases(this.raiz, xpr).find(b => b.fonte === 'gui' && b.nome === run && b.data.getTime() >= inicio - 2000);
                if (!base) { await new Promise(r => setTimeout(r, 1000)); }
            }
            if (!base) {
                vscode.window.showWarningMessage(`${run} terminou em ${duracao(segundos)}, mas o checkpoint roteado não apareceu na pasta da run.`);
                return;
            }
            // Sem esperar a notificação: o "Rodando…" da árvore sai agora, não quando ela for fechada.
            const b = base;
            await this.estado.usouBase(b);   // entra em "Recentes" já, mesmo sem "Usar como base"
            vscode.window.showInformationMessage(`${run} rodou em ${duracao(segundos)}: ${textoTiming(b.timing)}.`, 'Usar como base')
                .then(esc => { if (esc) { this.estado.selecionarBase(b); } });
            return b;
        } finally {
            clearInterval(timer);
            this.estado.rodandoImpl = undefined;
            this.estado.avisar();
            this.jobs.proximoDaFila();   // a run pela ponte segurava os jobs com Vivado
        }
    }

    /** Pedido à ponte; mostra o erro e devolve undefined se ela não respondeu. */
    private async pedirPonte(raizPonte: string, linha: string): Promise<RespostaPonte | undefined> {
        const r = await pedir(raizPonte, linha);
        if (r.texto !== undefined) { return respostaPonte(r.texto); }
        vscode.window.showErrorMessage(r.falha === 'ninguem'
            ? 'A GUI do Vivado não pegou o pedido em 10 s (a ponte parou ou o projeto foi fechado). Tente de novo.'
            : 'A GUI do Vivado pegou o pedido e não respondeu em 1 min. Confira a GUI (Design Runs) antes de tentar de novo.');
        return undefined;
    }

    /** Recusa synth_desatualizado: pergunta se roda assim mesmo. */
    private async confirmarSynth(r: RespostaPonte): Promise<boolean> {
        const s = r.runs.find(x => x.run === 'synth_1');
        const esc = await vscode.window.showWarningMessage(
            `A síntese da GUI (synth_1) está ${s && s.progresso < 100 ? 'incompleta' : 'desatualizada'}.`,
            {
                modal: true,
                detail: 'Rodando a implementação assim mesmo, o Vivado pode refazer o synth_1 antes, e refazer a síntese reseta as outras ' +
                    'implementações da GUI (elas perdem o checkpoint). Para evitar, rode o synth_1 na GUI antes.',
            }, 'Rodar assim mesmo');
        return esc === 'Rodar assim mesmo';
    }

    /** Pela ponte: confere o estado da run, pede o rodar e acompanha até o fim. */
    private async rodarPelaPonte(raizPonte: string, xpr: string, run: string): Promise<'ok' | undefined> {
        const est = await this.pedirPonte(raizPonte, `estado ${run}`);
        if (!est) { return undefined; }
        const info = est.runs.find(x => x.run === run);
        if (!est.ok || !info) { vscode.window.showErrorMessage(`A GUI do Vivado recusou ${run}: ${est.texto}`); return undefined; }
        const inicio = Date.now();
        // Na fila da GUI: só acompanha. "Running" sem processo nenhum (já conferido): fantasma de um Vivado morto.
        if (!/Queued/i.test(info.status)) {
            let opcoes = /Running/i.test(info.status) ? ' reiniciar' : '';
            for (;;) {
                const r = await this.pedirPonte(raizPonte, `rodar ${run}${opcoes}`);
                if (!r) { return undefined; }
                if (r.ok) { break; }
                if (r.codigo === 'synth_desatualizado' && !opcoes.includes('forcar') && await this.confirmarSynth(r)) { opcoes += ' forcar'; continue; }
                if (r.codigo !== 'synth_desatualizado') { vscode.window.showErrorMessage(`A GUI do Vivado não rodou ${run}: ${r.texto}`); }
                return undefined;
            }
        }
        const fim = await this.acompanharRun(raizPonte, xpr, run, inicio);
        const log = path.join(pastaDaRun(xpr, run), 'runme.log');
        const abrirLog = (b?: string) => { if (b) { vscode.window.showTextDocument(vscode.Uri.file(log)); } };
        if (fim === 'erro') { vscode.window.showErrorMessage(`${run} falhou na GUI do Vivado.`, 'Abrir runme.log').then(abrirLog); }
        else if (fim === 'parou') { vscode.window.showErrorMessage(`${run} parou sem terminar: nenhum processo roda mais a implementação.`, 'Abrir runme.log').then(abrirLog); }
        else if (fim === 'cancelado') {
            vscode.window.showWarningMessage(`${run}: cancelado. A GUI pode mostrar a run como "Running" até ela ser rodada de novo (pela extensão, ` +
                'que reinicia sozinha, ou com Reset Runs na GUI).');
        }
        return fim === 'ok' ? 'ok' : undefined;
    }

    /**
     * Acompanha uma run lançada pela ponte pela pasta dela (marcadores e runme.log), com a notificação de
     * progresso. Log parado por 1 min: confere se algum processo ainda roda a run (silêncio não é travamento)
     * e, sem nenhum, se ela não está na fila da GUI. Cancelar mata a árvore do runme.bat.
     */
    private acompanharRun(raizPonte: string, xpr: string, run: string, inicio: number): Promise<'ok' | 'erro' | 'parou' | 'cancelado'> {
        const pastaRun = pastaDaRun(xpr, run);
        return Promise.resolve(vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `${run} na GUI do Vivado`, cancellable: true },
            (prog, token) => new Promise<'ok' | 'erro' | 'parou' | 'cancelado'>(resolve => {
                let conferido = inicio, conferindo = false;
                const acabar = (x: 'ok' | 'erro' | 'parou' | 'cancelado') => { clearInterval(timer); resolve(x); };
                const timer = setInterval(async () => {
                    const fim = fimDaRun(pastaRun, inicio);
                    if (fim) { acabar(fim); return; }
                    const { etapa, atividade } = etapaDaRun(pastaRun, inicio);
                    prog.report({ message: [etapa ?? 'começando', duracao((Date.now() - inicio) / 1000)].join(' · ') });
                    if (conferindo || Date.now() - Math.max(atividade ?? 0, conferido) < 60000) { return; }
                    conferindo = true;
                    try {
                        if (processosDaRun(await processosVivado(), xpr, run).length || fimDaRun(pastaRun, inicio)) { return; }
                        // Sem resposta (GUI ocupada ou fechada) não diz nada: continua esperando.
                        const r = await pedir(raizPonte, `estado ${run}`, { espera: 5000, total: 15000, intervalo: 200 });
                        if (r.texto === undefined) { return; }
                        const status = respostaPonte(r.texto).runs.find(x => x.run === run)?.status ?? '';
                        if (/Queued/i.test(status) || fimDaRun(pastaRun, inicio)) { return; }
                        // "Running" sem processo é o fantasma de uma run morta; confere de novo (pode ter acabado de sair da fila).
                        if (/Running/i.test(status) && processosDaRun(await processosVivado(), xpr, run).length) { return; }
                        acabar('parou');
                    } finally { conferido = Date.now(); conferindo = false; }
                }, 2000);
                token.onCancellationRequested(async () => {
                    for (const p of processosDaRun(await processosVivado(), xpr, run)) {
                        cp.execFile('taskkill', ['/T', '/F', '/PID', String(p.pid)], { windowsHide: true }, () => undefined);
                    }
                    acabar('cancelado');
                });
            })));
    }

    /** Com a GUI fechada: tcl/rodar_run.ps1 (Vivado em lote) como job, que já mostra a etapa do runme.log. */
    private async rodarEmLote(xpr: string, run: string, forcar = false): Promise<'ok' | undefined> {
        const titulo = `${run} (Vivado em lote)`;
        const r = await this.comProgresso(titulo, () => this.jobs.run({
            script: path.join(this.extensao, 'tcl', 'rodar_run.ps1'), args: ['-Projeto', xpr, '-Run', run, ...(forcar ? ['-Forcar'] : [])],
            vivado: true, ferramentas: ['vivado'], log: path.join(pastaDaRun(xpr, run), 'runme.log'),
        }));
        const res = resultadoLote(r.linhas);
        if (res?.ok && !r.cancelado) { return 'ok'; }
        if (res?.codigo === 'synth_desatualizado' && !forcar) {
            return await this.confirmarSynth(res) ? this.rodarEmLote(xpr, run, true) : undefined;
        }
        this.falhou(titulo, r, res ? res.texto : erroPowerShell(r.linhas.join('\n')) ?? 'o Vivado não deu resultado (ver a saída)');
        return undefined;
    }

    /** Grava o .bit de uma base do synth.ps1 -Bitstream (programar_placa -Base, contrato 1.6.0). */
    async gravarBase(base: Base) {
        if (!base.bit) {
            vscode.window.showWarningMessage(`A base ${base.nome} não tem .bit: crie a base de novo com "Base e .bit" ou use "Programa → placa".`);
            return;
        }
        await this.gravar(temRecurso(this.contrato(), '1.6.0') ? ['-Base', base.nome] : ['-Bit', base.bit], `Gravar ${base.nome} (${base.app ?? '?'})`);
    }

    /** programar_placa e o estado da placa (0 gravada, 3 sem placa). Antes, a placa no USB (I, U parte 2). */
    private async gravar(args: string[], titulo: string) {
        const usb = await this.placaNoUsb();
        if (usb?.codigo === 3) {
            this.estado.definirPlaca('nao-encontrada', usb.placa.semPlaca);
            const r = await vscode.window.showWarningMessage('A placa não aparece no USB.', {
                modal: true, detail: `${usb.placa.semPlaca ?? 'nenhum adaptador USB-JTAG'}. Confira o cabo USB da placa antes de gravar.`,
            }, 'Gravar mesmo assim');
            if (r !== 'Gravar mesmo assim') { return; }
        }
        const r = await this.comProgresso(titulo, () => {
            this.passoAtual?.('gravando na placa');
            return this.jobs.run({
                script: 'scripts/programar_placa.ps1', args, vivado: true, ferramentas: ['vivado'], log: 'build/placa/vivado.log',
            });
        });
        const p = resultadoPlaca(r.linhas.join('\n'));
        if (r.codigo === 0) {
            this.estado.definirPlaca('ok', p.dispositivo);
            vscode.window.showInformationMessage(`${titulo}: placa gravada${p.dispositivo ? ` (${p.dispositivo})` : ''}.`);
        } else if (r.codigo === 3) {
            this.estado.definirPlaca('nao-encontrada', p.semPlaca);
            vscode.window.showWarningMessage(`${titulo}: placa não encontrada (${p.semPlaca ?? 'nenhum alvo JTAG'}). Ligue a placa e grave de novo pela árvore Placa.`);
        } else {
            this.falhou(titulo, r, erroPowerShell(r.linhas.join('\n')));
        }
    }

    /** programar_placa -Detect (abre o Vivado: 15–40 s). */
    async detectarPlaca() {
        const antes = this.estado.placa;
        this.estado.definirPlaca('verificando');
        const r = await this.jobs.run({
            script: 'scripts/programar_placa.ps1', args: ['-Detect'], vivado: true, ferramentas: ['vivado'], log: 'build/placa/vivado.log',
        });
        const p = resultadoPlaca(r.linhas.join('\n'));
        if (r.naoIniciado || r.cancelado) { this.estado.placa = antes; this.estado.avisar(); }
        else if (r.codigo === 0) { this.estado.definirPlaca('ok', p.dispositivo); }
        else if (r.codigo === 3) { this.estado.definirPlaca('nao-encontrada', p.semPlaca); }
        else { this.estado.definirPlaca('erro', erroPowerShell(r.linhas.join('\n')) ?? `código ${r.codigo}`); }
        if (r.codigo === 3) { vscode.window.showWarningMessage(`Placa não encontrada: ${p.semPlaca ?? 'nenhum alvo JTAG'}.`); }
        else if (r.codigo !== 0) { this.falhou('Detectar placa', r); }
    }

    /**
     * programar_placa -Detect -Rapido (contrato 1.3.0): o adaptador USB-JTAG da placa nos dispositivos do
     * Windows, sem abrir o Vivado (~1,5 s). Vê o cabo, não o FPGA (com a chave POWER em OFF ainda acha).
     * Fora da fila e da saída: é uma consulta. Sem o recurso nos scripts: undefined.
     */
    placaNoUsb(): Promise<{ codigo: number; placa: ResultadoPlaca } | undefined> {
        if (!temRecurso(this.contrato(), '1.3.0')) { return Promise.resolve(undefined); }
        return new Promise(resolve => cp.execFile('powershell.exe',
            ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(this.raiz, 'scripts', 'programar_placa.ps1'), '-Detect', '-Rapido'],
            { cwd: this.raiz, env: ambiente(this.raiz), windowsHide: true, timeout: 20000, encoding: 'buffer' },
            (err, stdout) => {
                const codigo = !err ? 0 : typeof (err as { code?: unknown }).code === 'number' ? (err as { code: number }).code : -1;
                resolve({ codigo, placa: resultadoPlaca(decodificarCp850(stdout)) });
            }));
    }

    /**
     * Conferência periódica pelo USB (no modo Placa): cabo ligado → "conectada" (ou continua "ok", se o
     * JTAG já achou); cabo tirado → "não encontrada". Só mexe no estado quando a situação muda.
     */
    async conferirUsb() {
        // Função, e não a propriedade, para o TypeScript não fixar a situação de antes do await.
        const situacao = () => this.estado.placa.situacao;
        if (this.usbRodando || situacao() === 'verificando') { return; }
        this.usbRodando = true;
        try {
            const u = await this.placaNoUsb();
            const atual = situacao();
            if (!u || atual === 'verificando') { return; }
            if (u.codigo === 0 && (atual === 'nao-verificada' || atual === 'nao-encontrada')) {
                this.estado.definirPlaca('conectada', u.placa.adaptador);
            } else if (u.codigo === 3 && atual !== 'nao-encontrada') {
                this.estado.definirPlaca('nao-encontrada', u.placa.semPlaca);
            }
        } finally {
            this.usbRodando = false;
        }
    }
}
