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
import { decodificarCp850, erroBuildSw, erroPowerShell, linhas, Ocupacao, ocupacaoBuildSw, ResultadoPlaca, resultadoPlaca, resultadoTroca, timingDoResumo } from './parse';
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
