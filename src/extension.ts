// Interface para os scripts do processador RISC-V (contrato em docs/FLUXO_PROCESSADOR.md).
// A extensão só descobre, chama os .ps1, mostra a saída e lê os resultados.
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { Acoes } from './acoes';
import { arvoreBases, arvorePlaca, arvoreProcessador, arvoreProgramas, No } from './arvores';
import { buscarApp, buscarBase } from './busca';
import {
    acharRaiz, cfg, configuracaoInicial, configurarIntelliSense, escolherPastaApps, escolherProjeto, oferecerIntelliSense, pastaApps, projetoVivado,
    usarPastasDoDescritor,
} from './config';
import { alteracaoApps, Base, descobrirBases, implsSemCheckpoint, listarApps, pastaRuns } from './descoberta';
import { CONTRATO_SEM_DESCRITOR, diferencaMemorias, lerDescritor, situacaoContrato } from './descritor';
import { Estado } from './estado';
import { Execucoes } from './execucoes';
import { JobRunner } from './jobs';
import { comandoPonte, initComPonte } from './ponte';
import { PainelComparacao } from './painel/comparacao';
import { PainelUltimoJob } from './painel/ultimoJob';
import { BarraDeStatus, EstadoDescritor } from './statusbar';
import { Testbenches } from './testes';

/** O que o roteiro de teste de integração (test/integracao/) usa. */
export interface Api { jobs: JobRunner; estado: Estado; acoes: Acoes; testes: Testbenches; execucoes: Execucoes }

export function activate(ctx: vscode.ExtensionContext): Api | undefined {
    const raiz = acharRaiz();
    vscode.commands.executeCommand('setContext', 'riscv.ativo', !!raiz);
    if (!raiz) { return undefined; }

    // ---- Descritor e versão do contrato (V) ----
    const arqDescritor = path.join(raiz, 'processador.json');
    let desc: EstadoDescritor = {};
    const lerEstadoDescritor = (): EstadoDescritor => {
        if (!fs.existsSync(arqDescritor)) {
            return { bloqueio: situacaoContrato(CONTRATO_SEM_DESCRITOR).motivo };
        }
        const { descritor, erro } = lerDescritor(fs.readFileSync(arqDescritor, 'utf8'));
        if (erro) { return { erro, bloqueio: `processador.json não serve: ${erro}` }; }
        return { descritor, bloqueio: situacaoContrato(descritor!.contrato).motivo };
    };
    desc = lerEstadoDescritor();
    usarPastasDoDescritor(desc.descritor);
    const contrato = () => desc.descritor?.contrato ?? CONTRATO_SEM_DESCRITOR;

    const jobs = new JobRunner(raiz, ctx.workspaceState, () => desc.bloqueio);
    const estado = new Estado(ctx.workspaceState);
    // A ponte é copiada para a pasta global da extensão, que não muda entre versões: o Vivado_init.tcl
    // aponta para ela e continua valendo depois de atualizar a extensão.
    const ponteTcl = path.join(ctx.globalStorageUri.fsPath, 'ponte_vivado.tcl');
    try {
        const nova = fs.readFileSync(path.join(ctx.extensionPath, 'tcl', 'ponte_vivado.tcl'));
        if (!fs.existsSync(ponteTcl) || !nova.equals(fs.readFileSync(ponteTcl))) {
            fs.mkdirSync(path.dirname(ponteTcl), { recursive: true });
            fs.writeFileSync(ponteTcl, nova);
        }
    } catch (e) { vscode.window.showWarningMessage(`Não consegui copiar a ponte do Vivado para ${ponteTcl}: ${e}`); }
    const acoes = new Acoes(raiz, jobs, estado, contrato, ctx.extensionPath, ponteTcl);
    const testes = new Testbenches(raiz, jobs, estado, acoes);
    const execucoes = new Execucoes(raiz, jobs);
    // A run pedida à GUI pela ponte roda fora dos jobs, mas ocupa o Vivado como eles (a em lote já é um job).
    jobs.vivadoExterno = () => execucoes.vivadoRodando() || estado.rodandoImpl?.via === 'ponte';
    const barra = new BarraDeStatus(raiz, jobs, () => desc, estado, execucoes);
    const comparacao = new PainelComparacao(raiz, estado);
    const ultimoJob = new PainelUltimoJob(raiz, jobs);
    ctx.subscriptions.push(jobs, estado, testes, execucoes, barra, comparacao, ultimoJob);

    // ---- Árvores ----
    const arvores = {
        processador: arvoreProcessador(raiz, () => desc),
        programas: arvoreProgramas(estado),
        bases: arvoreBases(estado),
        placa: arvorePlaca(raiz, estado),
    };
    for (const [id, a] of Object.entries(arvores)) {
        ctx.subscriptions.push(vscode.window.createTreeView(`riscv.${id}`, { treeDataProvider: a }));
    }
    estado.onMudou(() => { arvores.programas.atualizar(); arvores.bases.atualizar(); arvores.placa.atualizar(); });
    const atualizarProcessador = () => { barra.atualizarProcessador(); arvores.processador.atualizar(); };

    // ---- Descoberta e watchers (só atualizam a tela; nada roda sozinho) ----
    const descobrir = () => {
        estado.apps = listarApps(pastaApps(raiz));
        estado.alteracoes = alteracaoApps(pastaApps(raiz), estado.apps);
        estado.bases = descobrirBases(raiz, projetoVivado(raiz));
        for (const b of estado.bases) { b.naoServe = diferencaMemorias(b.memorias, desc.descritor); }
        estado.implsSemCheckpoint = implsSemCheckpoint(projetoVivado(raiz), estado.bases);
        estado.avisar();
    };
    let adiado: NodeJS.Timeout | undefined;
    const descobrirLogo = () => { clearTimeout(adiado); adiado = setTimeout(descobrir, 500); };
    let vigias: vscode.FileSystemWatcher[] = [];
    const vigiar = () => {
        vigias.forEach(v => v.dispose());
        const padroes = [
            new vscode.RelativePattern(raiz, 'build/synth/*/top_core_routed.dcp'),
            new vscode.RelativePattern(raiz, 'build/{programa,synth}/*/top_core.bit'),
            new vscode.RelativePattern(raiz, 'build/synth/*/resumo.txt'),
        ];
        const apps = pastaApps(raiz);
        if (apps) { padroes.push(new vscode.RelativePattern(apps, '{*,*/*}')); }
        const xpr = projetoVivado(raiz);
        if (xpr) { padroes.push(new vscode.RelativePattern(pastaRuns(xpr), '*/*.dcp')); }
        vigias = padroes.map(p => {
            const w = vscode.workspace.createFileSystemWatcher(p);
            w.onDidCreate(descobrirLogo); w.onDidChange(descobrirLogo); w.onDidDelete(descobrirLogo);
            return w;
        });
    };
    const watcherDescritor = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(raiz, 'processador.json'));
    const recarregarDescritor = () => { desc = lerEstadoDescritor(); usarPastasDoDescritor(desc.descritor); atualizarProcessador(); descobrir(); vigiar(); };
    watcherDescritor.onDidCreate(recarregarDescritor); watcherDescritor.onDidChange(recarregarDescritor); watcherDescritor.onDidDelete(recarregarDescritor);
    ctx.subscriptions.push(watcherDescritor, { dispose: () => { clearTimeout(adiado); vigias.forEach(v => v.dispose()); } },
        vscode.workspace.onDidChangeConfiguration(e => {
            if (e.affectsConfiguration('riscv.projetoVivado') || e.affectsConfiguration('riscv.pastaApps')) { descobrir(); vigiar(); }
            if (e.affectsConfiguration('riscv')) { atualizarProcessador(); }
        }));

    // ---- Comandos ----
    const reg = (id: string, fn: (...a: any[]) => unknown) => ctx.subscriptions.push(vscode.commands.registerCommand(id, fn));
    /** Comandos de programa: o app vem do botão do item (No), de um argumento ou é o ativo. */
    const comApp = (fn: (app: string) => unknown) => async (x?: string | No) => {
        const app = (typeof x === 'string' ? x : x?.app) ?? estado.appAtivo;
        if (!app) { vscode.window.showWarningMessage('Nenhum programa na pasta de programas (ver o ⚙ da barra de status).'); return; }
        await fn(app);
    };
    const baseDe = (x: Base | No): Base => (x as No).base ?? (x as Base);

    reg('riscv.mostrarSaida', () => jobs.saida.show());
    reg('riscv.verUltimoJob', () => ultimoJob.abrir());
    reg('riscv.configurar', async () => {
        if (await escolherProjeto(raiz)) { await escolherPastaApps(raiz); }
    });
    reg('riscv.abrirDescritor', async () => {
        if (!fs.existsSync(arqDescritor)) {
            vscode.window.showInformationMessage('Este processador ainda não tem processador.json (vale o contrato 1.0.0, de 09/12/2026).');
            return;
        }
        await vscode.window.showTextDocument(vscode.Uri.file(arqDescritor));
    });
    reg('riscv.menuProcessador', async () => {
        const item = await vscode.window.showQuickPick([
            { label: '$(file-code) Trocar projeto do Vivado…', id: 'projeto' },
            { label: '$(folder) Trocar pasta dos programas…', id: 'apps' },
            { label: '$(json) Abrir descritor (processador.json)', id: 'descritor' },
            { label: '$(symbol-misc) Configurar o IntelliSense do C/C++ para o gcc RISC-V', id: 'intellisense' },
            { label: '$(gear) Abrir configurações da extensão', id: 'config' },
        ], { placeHolder: 'Processador' });
        if (item?.id === 'projeto') { await escolherProjeto(raiz); }
        else if (item?.id === 'apps') { await escolherPastaApps(raiz); }
        else if (item?.id === 'descritor') { await vscode.commands.executeCommand('riscv.abrirDescritor'); }
        else if (item?.id === 'intellisense') { await configurarIntelliSense(raiz); }
        else if (item?.id === 'config') { await vscode.commands.executeCommand('workbench.action.openSettings', '@ext:vinicius-10.riscv-tcc'); }
    });
    reg('riscv.cancelar', async () => {
        const itens = [
            ...[...jobs.ativos, ...jobs.fila].map(j => ({
                label: `${j.nome} ${j.spec.args.join(' ')}`, description: jobs.fila.includes(j) ? 'na fila' : 'rodando', acao: () => jobs.cancelar(j),
            })),
            ...execucoes.rodando.map(r => ({
                label: `${r.exec.script} ${r.exec.args.join(' ')}`, description: r.orfaos ? `Vivado órfão, PID ${r.orfaos.join(', ')}` : `fora da extensão, PID ${r.exec.pid}`, acao: () => execucoes.cancelar(r),
            })),
        ];
        if (!itens.length) { vscode.window.showInformationMessage('Nenhum job em andamento.'); return; }
        const item = await vscode.window.showQuickPick(itens, { placeHolder: 'Cancelar qual job?' });
        await item?.acao();
    });
    reg('riscv.menuJob', async () => {
        const todos = [...jobs.ativos, ...jobs.fila];
        const term = execucoes.rodando;
        if (!todos.length && !term.length) { jobs.saida.show(); return; }
        const itens: (vscode.QuickPickItem & { acao: () => unknown })[] = [];
        for (const r of term) {
            const log = r.exec.log;
            if (log && fs.existsSync(log)) {
                itens.push({ label: `$(file) Ver o log ao vivo de ${r.exec.script} (fora da extensão)`, description: path.relative(raiz, log), acao: () => vscode.window.showTextDocument(vscode.Uri.file(log)) });
            }
        }
        for (const j of jobs.ativos) {
            const log = j.spec.log && path.resolve(raiz, j.spec.log);
            if (log && fs.existsSync(log)) {
                itens.push({ label: `$(file) Ver o log ao vivo de ${j.nome}`, description: path.relative(raiz, log), acao: () => vscode.window.showTextDocument(vscode.Uri.file(log)) });
            }
        }
        itens.push({ label: '$(output) Ver a saída', acao: () => jobs.saida.show() });
        for (const j of todos) {
            itens.push({ label: `$(stop-circle) Cancelar ${j.nome} ${j.spec.args.join(' ')}`, description: jobs.fila.includes(j) ? 'na fila' : '', acao: () => jobs.cancelar(j) });
        }
        for (const r of term) {
            itens.push({ label: `$(stop-circle) Cancelar ${r.exec.script} ${r.exec.args.join(' ')}…`, description: r.orfaos ? `Vivado órfão, PID ${r.orfaos.join(', ')}` : `fora da extensão, PID ${r.exec.pid}`, acao: () => execucoes.cancelar(r) });
        }
        const item = await vscode.window.showQuickPick(itens, { placeHolder: 'Job em andamento' });
        await item?.acao();
    });

    // Programas (A, C, F, G, I)
    reg('riscv.compilar', comApp(app => acoes.compilar(app, { avisarSucesso: true })));
    reg('riscv.simular', comApp(app => testes.simular(app)));
    reg('riscv.gravarPrograma', comApp(app => acoes.gravarPrograma(app)));
    reg('riscv.executar', () => vscode.commands.executeCommand(estado.modo === 'placa' ? 'riscv.gravarPrograma' : 'riscv.simular'));
    reg('riscv.alternarModo', async () => {
        await estado.alternarModo();
        if (estado.modo === 'placa') { acoes.conferirUsb(); }
    });
    reg('riscv.escolherApp', async () => {
        const app = await buscarApp(estado);
        if (app) { await estado.definirAppAtivo(app); }
    });
    reg('riscv.definirAppAtivo', comApp(app => estado.definirAppAtivo(app)));
    reg('riscv.gerarBitstream', comApp(async app => {
        const bit = await acoes.gerarBitstream(app);
        if (!bit) { return; }
        const b = await vscode.window.showInformationMessage(`Bitstream de ${app} gerado: ${path.relative(raiz, bit)}.`, 'Gravar na placa');
        if (b) { await acoes.gravarBit(bit); }
    }));
    reg('riscv.abrirLst', comApp(async app => {
        const lst = path.join(raiz, 'software', 'build', app, `${app}.lst`);
        if (!fs.existsSync(lst)) {
            const c = await vscode.window.showWarningMessage(`${app} ainda não foi compilado.`, 'Compilar');
            if (!c || !(await acoes.compilar(app))) { return; }
        }
        await vscode.window.showTextDocument(vscode.Uri.file(lst));
    }));
    reg('riscv.instalarMem', comApp(app => acoes.instalar(app)));

    // Bases
    /** Sem projeto do Vivado, as implementações da GUI (impl_N) não entram nas bases: avisa e oferece escolher. */
    const avisarSemProjeto = async () => {
        if (projetoVivado(raiz)) { return; }
        const b = await vscode.window.showWarningMessage(
            'Projeto do Vivado não configurado: as implementações da GUI (impl_N) não aparecem nas bases.', 'Escolher projeto…');
        if (b) { await escolherProjeto(raiz); }
    };
    reg('riscv.escolherBase', async () => {
        avisarSemProjeto();
        const b = await buscarBase(estado);
        if (b) { await estado.selecionarBase(b); }
    });
    reg('riscv.rodarImplGui', (run: string) => acoes.rodarImplGui(run));
    reg('riscv.usarBase', (x: Base | No) => estado.selecionarBase(baseDe(x)));
    reg('riscv.fixarBase', (x: Base | No) => estado.alternarFixa(baseDe(x)));
    reg('riscv.desafixarBase', (x: Base | No) => estado.alternarFixa(baseDe(x)));
    reg('riscv.compararBases', () => comparacao.abrir());
    reg('riscv.novaBase', comApp(app => acoes.novaBase(app)));
    reg('riscv.gravarBase', (x: Base | No) => acoes.gravarBase(baseDe(x)));
    reg('riscv.abrirRelatorioBase', (x: Base | No) => vscode.window.showTextDocument(vscode.Uri.file(baseDe(x).relatorio)));

    // Placa (U): pelo JTAG ao clicar; pelo USB de tempos em tempos no modo Placa, com a janela em foco
    reg('riscv.detectarPlaca', () => acoes.detectarPlaca());
    let timerUsb: NodeJS.Timeout | undefined;
    const programarUsb = () => {
        clearInterval(timerUsb);
        const seg = cfg().get<number>('intervaloPlacaUsb') ?? 15;
        if (seg <= 0) { return; }
        timerUsb = setInterval(() => {
            if (estado.modo === 'placa' && vscode.window.state.focused && !jobs.ativos.some(j => j.nome === 'programar_placa')) {
                acoes.conferirUsb();
            }
        }, seg * 1000);
    };
    programarUsb();
    ctx.subscriptions.push({ dispose: () => clearInterval(timerUsb) }, vscode.workspace.onDidChangeConfiguration(e => {
        if (e.affectsConfiguration('riscv.intervaloPlacaUsb')) { programarUsb(); }
    }));
    if (estado.modo === 'placa') { acoes.conferirUsb(); }
    reg('riscv.gravarBit', async (x?: string | No) => {
        let bit = typeof x === 'string' ? x : x?.bit;
        if (!bit) {
            const r = await vscode.window.showOpenDialog({
                defaultUri: vscode.Uri.file(path.join(raiz, 'build')), filters: { Bitstream: ['bit'] }, openLabel: 'Gravar na placa',
            });
            bit = r?.[0]?.fsPath;
        }
        if (bit) { await acoes.gravarBit(bit); }
    });
    reg('riscv.configurarIntelliSense', () => configurarIntelliSense(raiz));
    reg('riscv.instalarPonte', () => instalarPonte(ponteTcl));
    ctx.subscriptions.push(vscode.window.onDidChangeActiveTextEditor(e => { if (e) { oferecerIntelliSense(raiz, e.document, ctx.workspaceState); } }));
    if (vscode.window.activeTextEditor) { oferecerIntelliSense(raiz, vscode.window.activeTextEditor.document, ctx.workspaceState); }
    reg('riscv.atualizar', async () => {
        descobrir();
        await testes.descobrir();
        const xpr = projetoVivado(raiz);
        if (!xpr) { await avisarSemProjeto(); return; }
        const synth = estado.bases.filter(b => b.fonte === 'synth').length, gui = estado.bases.length - synth;
        const falta = estado.implsSemCheckpoint.length;
        const texto = `${estado.apps.length} programas; bases: ${synth} do synth.ps1, ${gui} implementações da GUI` +
            (falta ? ` (mais ${falta} sem checkpoint, que precisam rodar)` : '');
        jobs.saida.appendLine(`[atualizar] ${texto}`);
        if (gui === 0 && falta) {
            // Refazer o synth_1 na GUI reseta as implementações (as pastas ficam sem checkpoint).
            vscode.window.showWarningMessage(`Atualizado: ${texto}. Nenhuma implementação da GUI tem checkpoint roteado: ` +
                'estão vazias ou não terminaram (o Vivado as reseta quando o synth_1 é refeito). Elas aparecem em "Todas as bases" como "precisa rodar".',
                'Ver as bases').then(b => { if (b) { vscode.commands.executeCommand('riscv.escolherBase'); } });
        } else {
            vscode.window.showInformationMessage(`Atualizado: ${texto}.`);
        }
    });

    descobrir();
    vigiar();
    configuracaoInicial(raiz, desc.descritor).then(
        () => { atualizarProcessador(); descobrir(); vigiar(); },
        e => vscode.window.showErrorMessage(`RISC-V: não consegui gravar a configuração inicial: ${(e as Error).message}`));
    return { jobs, estado, acoes, testes, execucoes };
}

export function deactivate() { /* os jobs são cancelados no dispose do JobRunner */ }

/**
 * Põe no Vivado_init.tcl do usuário (lido por todo Vivado ao abrir) a linha que carrega a ponte, trocando a
 * de uma ponte antiga. Em lote a ponte sai sem fazer nada, então só a GUI é afetada.
 */
async function instalarPonte(ponteTcl: string) {
    const init = path.join(process.env.APPDATA ?? '', 'Xilinx', 'Vivado', 'Vivado_init.tcl');
    const atual = fs.existsSync(init) ? fs.readFileSync(init, 'utf8') : '';
    const novo = initComPonte(atual, ponteTcl);
    if (novo === undefined) {
        vscode.window.showInformationMessage(`O ${init} já carrega a ponte: ela fica ativa em toda GUI do Vivado que abrir.`);
        return;
    }
    const ok = await vscode.window.showInformationMessage(`Carregar a ponte sempre que o Vivado abrir?`, {
        modal: true,
        detail: `Vai ${atual ? 'mudar' : 'criar'} o ${init}${/ponte_vivado\.tcl/i.test(atual) ? ', trocando a linha da ponte antiga,' : ''} com:\n\n` +
            `catch {${comandoPonte(ponteTcl)}}\n\nVale para as GUIs abertas daqui em diante (numa já aberta, use o Tcl Console).`,
    }, 'Gravar');
    if (!ok) { return; }
    try {
        fs.mkdirSync(path.dirname(init), { recursive: true });
        fs.writeFileSync(init, novo);
        vscode.window.showInformationMessage(`Pronto: a ponte carrega sozinha nas próximas GUIs do Vivado (${init}).`);
    } catch (e) { vscode.window.showErrorMessage(`Não consegui gravar ${init}: ${e}`); }
}
