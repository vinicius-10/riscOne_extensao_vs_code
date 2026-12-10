// Ações do dia a dia sobre um programa: compilar (F, G), gerar o bitstream com a base selecionada,
// a ação composta "Programa → placa" e gravar um .bit (com os avisos de I), e a placa pelo -Detect (U parte 1)
// e pelo USB (-Detect -Rapido, U parte 2).
// Quem compila por dentro (trocar_programa, tb_program) é precedido de um build_sw: dá a mensagem clara
// quando o programa não cabe, manda os erros do gcc para Problemas e atualiza a ocupação (1–2 s a mais).
import * as cp from 'child_process';
import * as path from 'path';
import * as vscode from 'vscode';
import { buscarBase } from './busca';
import { Base, maisRecente, memDe, pastaMemInstalados } from './descoberta';
import { Estado } from './estado';
import { ambiente, projetoVivado } from './config';
import { temRecurso } from './descritor';
import { JobResult, JobRunner } from './jobs';
import { decodificarCp850, erroBuildSw, erroPowerShell, linhas, Ocupacao, ocupacaoBuildSw, ResultadoPlaca, resultadoPlaca, resultadoTroca } from './parse';
import { dataCurta, textoOcupacao } from './textos';

export class Acoes {
    private usbRodando = false;

    constructor(
        private readonly raiz: string,
        private readonly jobs: JobRunner,
        private readonly estado: Estado,
        /** Versão do contrato dos scripts (processador.json). */
        private readonly contrato: () => string,
    ) { }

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
        if (!(await this.compilar(app))) { return undefined; }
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
        const bit = await this.gerarBitstream(app);
        if (bit) { await this.gravar(['-Bit', bit], `Gravar ${app}`); }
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
        const r = await this.jobs.run({
            script: 'scripts/programar_placa.ps1', args, vivado: true, ferramentas: ['vivado'], log: 'build/placa/vivado.log',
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
