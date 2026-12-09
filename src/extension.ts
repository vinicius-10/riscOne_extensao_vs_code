// Interface para os scripts do processador RISC-V (contrato em docs/FLUXO_PROCESSADOR.md).
// A extensão só descobre, chama os .ps1, mostra a saída e lê os resultados.
import * as cp from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { Arvore, Base, chaveBase, dataCurta, descobrirApps, descobrirBases, icone, No, no, noBase, textoTiming } from './arvores';
import { duracao, JobResult, JobRunner } from './jobs';
import { RE_BITSTREAM, RE_BUILD_SW, RE_TB, RE_TB_LOG, RE_TB_RESUMO, lerTexto, timingDoResumo } from './parse';

const SCRIPT = {
    buildSw: 'software/build_sw.ps1',
    runTb: 'scripts/run_tb.ps1',
    synth: 'scripts/synth.ps1',
    trocar: 'scripts/trocar_programa.ps1',
    placa: 'scripts/programar_placa.ps1',
    tcc: 'scripts/build_tcc.ps1',
};

const PRESETS: Record<string, string[]> = {
    'Padrão': [],
    'Padrão + phys_opt': ['-PhysOpt'],
    'Explore': ['-PlaceDirective', 'Explore', '-RouteDirective', 'Explore', '-PhysOpt'],
    'Esforço máximo': ['-MaxEffort'],
    'Personalizado': [],
};

const DIRETIVAS = {
    synth: ['Default', 'PerformanceOptimized', 'AreaOptimized_high', 'AreaOptimized_medium', 'AlternateRoutability', 'FewerCarryChains', 'RuntimeOptimized'],
    place: ['Default', 'Explore', 'ExtraTimingOpt', 'ExtraPostPlacementOpt', 'ExtraNetDelay_high', 'WLDrivenBlockPlacement', 'AltSpreadLogic_high', 'EarlyBlockPlacement'],
    route: ['Default', 'Explore', 'AggressiveExplore', 'NoTimingRelaxation', 'MoreGlobalIterations', 'HigherDelayCost', 'AlternateCLBRouting'],
};

interface EstadoTb { status: string; log?: string }

let raiz: string | undefined;
let apps: string[] = [];
let bases: Base[] = [];
let tbs: string[] = [];
const estadoTb = new Map<string, EstadoTb>();
const infoApp = new Map<string, string>();
let estadoPlaca = 'não verificada';

export function activate(ctx: vscode.ExtensionContext) {
    const jobs = new JobRunner(() => raiz);
    const statusBase = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 49);
    statusBase.command = 'riscv.selecionarBase';
    ctx.subscriptions.push(jobs, statusBase);

    // ---- Base selecionada (lembrada por workspace) ----
    const baseSelecionada = (): Base | undefined => {
        const chave = ctx.workspaceState.get<string>('riscv.base');
        if (chave) { return bases.find(b => chaveBase(b) === chave); }
        const padrao = vscode.workspace.getConfiguration('riscv').get<string>('basePadrao');
        return padrao ? bases.find(b => b.tipo === 'tag' && b.nome === padrao) ?? bases.find(b => b.nome === padrao) : undefined;
    };

    // ---- Árvores ----
    const arvProgramas = new Arvore(() => apps.map(app => {
        const lst = path.join(raiz!, 'software', 'build', app, `${app}.lst`);
        const compilado = fs.existsSync(lst) ? `compilado ${dataCurta(fs.statSync(lst).mtime)}` : 'não compilado';
        return no(app, {
            description: infoApp.get(app) ?? compilado,
            tooltip: `software/apps/${app}\n${infoApp.get(app) ?? compilado}`,
            iconPath: icone('file-code'),
            contextValue: 'app',
            dado: app,
        });
    }));
    const arvBases = new Arvore(() => {
        const sel = baseSelecionada();
        const grupo = (rotulo: string, tipo: Base['tipo'], vazio: string) => {
            const filhos = bases.filter(b => b.tipo === tipo).map(b => noBase(b, b === sel));
            return no(rotulo, {
                filhos: filhos.length ? filhos : [no(vazio, { iconPath: icone('info') })],
                iconPath: icone(tipo === 'tag' ? 'folder' : 'vm'),
            });
        };
        return [
            grupo('Bases do synth.ps1 (build/synth)', 'tag', 'nenhuma tag com top_core_routed.dcp'),
            grupo('Implementações da GUI (só leitura)', 'run', 'nenhuma implementação roteada'),
        ];
    });
    const arvTbs = new Arvore(() => tbs.map(tb => {
        const e = estadoTb.get(tb);
        const st = e?.status;
        const ic = !st ? icone('circle-outline')
            : st === 'rodando' ? icone('sync~spin')
            : st === 'PASS' ? icone('pass', 'testing.iconPassed') : icone('error', 'testing.iconFailed');
        return no(tb, { description: st ?? '', iconPath: ic, contextValue: 'tb', dado: tb, tooltip: e?.log });
    }));
    const arvPlaca = new Arvore(() => {
        const ultimo = ultimoBit();
        return [
            no('Detectar placa', {
                description: estadoPlaca, iconPath: icone('search'),
                command: { command: 'riscv.detectarPlaca', title: 'Detectar placa' },
            }),
            no('Gravar o último .bit', {
                description: ultimo ? `${path.basename(path.dirname(ultimo.arquivo))} · ${dataCurta(ultimo.data)}` : 'nenhum em build/programa',
                tooltip: ultimo?.arquivo, iconPath: icone('zap'),
                command: { command: 'riscv.gravarUltimoBit', title: 'Gravar' },
            }),
            no('Gravar um arquivo .bit…', {
                iconPath: icone('file-binary'),
                command: { command: 'riscv.gravarBit', title: 'Gravar' },
            }),
        ];
    });
    ctx.subscriptions.push(
        vscode.window.registerTreeDataProvider('riscv.programas', arvProgramas),
        vscode.window.registerTreeDataProvider('riscv.bases', arvBases),
        vscode.window.registerTreeDataProvider('riscv.testbenches', arvTbs),
        vscode.window.registerTreeDataProvider('riscv.placa', arvPlaca),
    );

    const atualizarStatusBase = () => {
        const b = baseSelecionada();
        if (!raiz) { statusBase.hide(); return; }
        statusBase.text = b ? `$(circuit-board) ${b.nome}: ${textoTiming(b.timing)}` : '$(circuit-board) sem base';
        statusBase.tooltip = b ? `Base selecionada (${b.tipo === 'tag' ? 'synth.ps1' : 'GUI'}): ${b.estrategia ?? b.diretivas}\nClique para trocar` : 'Clique para escolher a base';
        statusBase.show();
    };

    const atualizarTudo = async () => {
        raiz = acharRaiz();
        await vscode.commands.executeCommand('setContext', 'riscv.ativo', !!raiz);
        if (raiz) {
            apps = descobrirApps(raiz);
            bases = descobrirBases(raiz);
            tbs = await listarTbs(raiz);
        } else {
            apps = []; bases = []; tbs = [];
        }
        arvProgramas.atualizar(); arvBases.atualizar(); arvTbs.atualizar(); arvPlaca.atualizar();
        atualizarStatusBase();
    };

    // Atualiza as árvores quando aparecem bases, bitstreams ou apps novos.
    let espera: NodeJS.Timeout | undefined;
    const agendar = () => { clearTimeout(espera); espera = setTimeout(() => {
        if (!raiz) { return; }
        apps = descobrirApps(raiz); bases = descobrirBases(raiz);
        arvProgramas.atualizar(); arvBases.atualizar(); arvPlaca.atualizar(); atualizarStatusBase();
    }, 1500); };
    for (const pasta of vscode.workspace.workspaceFolders ?? []) {
        const w = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(pasta,
            '{build/synth/*/*.dcp,build/synth/*/resumo.txt,build/programa/*/*.bit,software/apps/*,vivado/processador_riscV.runs/*/*.dcp}'));
        w.onDidCreate(agendar); w.onDidChange(agendar); w.onDidDelete(agendar);
        ctx.subscriptions.push(w);
    }
    ctx.subscriptions.push(vscode.workspace.onDidChangeConfiguration(e => { if (e.affectsConfiguration('riscv')) { atualizarTudo(); } }));

    // ---- Ajudantes de interação ----
    const falhou = async (titulo: string, r: JobResult, extra: string[] = []) => {
        if (r.cancelado) { vscode.window.showWarningMessage(`${titulo}: cancelado.`); return; }
        const botoes = ['Mostrar saída', ...extra];
        const esc = await vscode.window.showErrorMessage(`${titulo}: falhou (código ${r.codigo}).`, ...botoes);
        if (esc === 'Mostrar saída') { jobs.saida.show(); }
        return esc;
    };
    const escolherApp = async (arg: unknown, placeHolder = 'Qual programa?'): Promise<string | undefined> => {
        if (arg instanceof No && typeof arg.dado === 'string') { return arg.dado; }
        if (typeof arg === 'string') { return arg; }
        return vscode.window.showQuickPick(apps, { placeHolder });
    };
    const escolherBase = async (placeHolder = 'Qual base (checkpoint roteado)?'): Promise<Base | undefined> => {
        const sel = baseSelecionada();
        const ordem = sel ? [sel, ...bases.filter(b => b !== sel)] : bases;
        if (!ordem.length) {
            vscode.window.showWarningMessage('Nenhuma base encontrada. Crie uma com "Nova base" (synth.ps1 -SaveDcp) ou implemente na GUI.');
            return undefined;
        }
        const item = await vscode.window.showQuickPick(ordem.map(b => ({
            label: `${b === sel ? '$(star-full) ' : ''}${b.nome}`,
            description: `${b.tipo === 'tag' ? 'synth.ps1' : 'GUI'} · ${textoTiming(b.timing)}`,
            detail: `${b.estrategia ?? b.diretivas} · programa ${b.app ?? '?'} · ${dataCurta(b.data)}`,
            base: b,
        })), { placeHolder, matchOnDescription: true, matchOnDetail: true });
        if (item) { await lembrarBase(item.base); }
        return item?.base;
    };
    const lembrarBase = async (b: Base) => {
        await ctx.workspaceState.update('riscv.base', chaveBase(b));
        arvBases.atualizar(); atualizarStatusBase();
    };
    const abrir = async (arquivo: string) => {
        if (!fs.existsSync(arquivo)) { vscode.window.showWarningMessage(`Arquivo não encontrado: ${arquivo}`); return; }
        await vscode.window.showTextDocument(vscode.Uri.file(arquivo), { preview: true });
    };
    const semRaiz = () => {
        if (raiz) { return false; }
        vscode.window.showErrorMessage('Pasta do processador não encontrada (abra-a no workspace ou defina riscv.raizProcessador).');
        return true;
    };

    // ---- Ações (retornam se deram certo, para a ação composta) ----
    const compilar = async (app: string, instalar = false): Promise<boolean> => {
        const r = await jobs.run({
            titulo: `Compilar ${app}`, script: SCRIPT.buildSw, args: instalar ? [app, '-Install'] : [app], vivado: false,
            onLine: l => {
                const m = RE_BUILD_SW.exec(l);
                if (m) { infoApp.set(app, `código ${m[2]}/${m[3]} B · dados ${m[4]} B · até 0x${m[5]}`); }
            },
        });
        arvProgramas.atualizar();
        if (r.codigo === 0) {
            vscode.window.showInformationMessage(`${app}: ${infoApp.get(app) ?? 'compilado'}${instalar ? ' (.mem instalados)' : ''}`);
            return true;
        }
        const esc = await falhou(`Compilar ${app}`, r, ['Ver Problemas']);
        if (esc === 'Ver Problemas') { vscode.commands.executeCommand('workbench.actions.view.problems'); }
        return false;
    };

    const rodarTbs = async (nomes: string[], app?: string) => {
        const alvo = nomes.length ? nomes : tbs;
        for (const tb of alvo) { estadoTb.set(tb, { status: 'rodando' }); }
        arvTbs.atualizar();
        let atual: string | undefined;
        let resumo = '';
        const titulo = nomes.length === 1 ? `Simular ${nomes[0]}${app ? ` (${app})` : ''}` : nomes.length ? `Simular ${nomes.length} testbenches` : 'Simular todos';
        const r = await jobs.run({
            titulo, script: SCRIPT.runTb, args: [...nomes, ...(app ? ['-App', app] : [])], vivado: false,
            onLine: l => {
                const m = RE_TB.exec(l);
                if (m) { atual = m[1]; estadoTb.set(atual, { status: m[2] }); arvTbs.atualizar(); return; }
                const lg = RE_TB_LOG.exec(l);
                if (lg && atual) { estadoTb.set(atual, { ...estadoTb.get(atual)!, log: lg[1].trim() }); return; }
                const s = RE_TB_RESUMO.exec(l);
                if (s) { resumo = `${s[1]}/${s[2]} testbenches passaram`; }
            },
        });
        for (const tb of alvo) { if (estadoTb.get(tb)?.status === 'rodando') { estadoTb.delete(tb); } }
        arvTbs.atualizar();
        if (r.codigo === 0) {
            vscode.window.showInformationMessage(`${titulo}: PASS${resumo ? ` (${resumo})` : ''}`);
            return true;
        }
        const falhos = alvo.filter(tb => (estadoTb.get(tb)?.status ?? 'PASS') !== 'PASS');
        const esc = await falhou(`${titulo}${resumo ? ` (${resumo})` : ''}`, r, falhos.length ? ['Abrir log'] : []);
        if (esc === 'Abrir log') { abrir(caminhoLogTb(falhos[0])); }
        return false;
    };

    const caminhoLogTb = (tb: string) => estadoTb.get(tb)?.log ?? path.join(raiz!, 'build', 'sim', tb, 'simulate.txt');

    const gerarBitstream = async (app: string, base: Base, sim = false): Promise<string | undefined> => {
        let bit: string | undefined;
        const r = await jobs.run({
            titulo: `Bitstream ${app} @ ${base.nome}`, script: SCRIPT.trocar, vivado: true,
            args: [app, base.tipo === 'tag' ? '-Base' : '-Run', base.nome, ...(sim ? ['-Sim'] : [])],
            onLine: l => { const m = RE_BITSTREAM.exec(l); if (m) { bit = m[1].trim(); } },
        });
        arvPlaca.atualizar();
        if (r.codigo === 0 && bit) {
            vscode.window.showInformationMessage(`Bitstream de ${app} gerado em ${duracao(r.segundos)} (base ${base.nome}).`, 'Mostrar no Explorer')
                .then(e => { if (e) { vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(bit!)); } });
            return bit;
        }
        const msg = r.codigo === 1 ? 'simulação do netlist falhou' : 'Vivado falhou';
        const esc = await falhou(`Bitstream ${app} (${msg})`, r, ['Abrir vivado.log']);
        if (esc === 'Abrir vivado.log') { abrir(path.join(raiz!, 'build', 'programa', app, 'vivado.log')); }
        return undefined;
    };

    const gravar = async (titulo: string, args: string[]): Promise<boolean> => {
        const r = await jobs.run({ titulo, script: SCRIPT.placa, args, vivado: true });
        if (r.codigo === 0) {
            estadoPlaca = `gravada ${new Date().toLocaleTimeString('pt-BR')}`;
            arvPlaca.atualizar();
            vscode.window.showInformationMessage(`${titulo}: placa gravada (${duracao(r.segundos)}).`);
            return true;
        }
        if (r.codigo === 3) {
            estadoPlaca = 'não encontrada';
            arvPlaca.atualizar();
            vscode.window.showErrorMessage('Placa não encontrada: confira o cabo USB (porta PROG/UART) e se a Nexys A7 está ligada.');
            return false;
        }
        const esc = await falhou(titulo, r, ['Abrir vivado.log']);
        if (esc === 'Abrir vivado.log') { abrir(path.join(raiz!, 'build', 'placa', 'vivado.log')); }
        return false;
    };

    const ultimoBit = (): { arquivo: string; data: Date } | undefined => {
        if (!raiz) { return undefined; }
        const dir = path.join(raiz, 'build', 'programa');
        let melhor: { arquivo: string; data: Date } | undefined;
        for (const app of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
            const f = path.join(dir, app, 'top_core.bit');
            if (!fs.existsSync(f)) { continue; }
            const data = fs.statSync(f).mtime;
            if (!melhor || data > melhor.data) { melhor = { arquivo: f, data }; }
        }
        return melhor;
    };

    const novaBase = async () => {
        const tag = await vscode.window.showInputBox({
            prompt: 'Tag da base (pasta build/synth/<tag>)', placeHolder: 'ex.: base_explore',
            validateInput: v => /^[\w.-]+$/.test(v) ? undefined : 'Use letras, números, _ . -',
        });
        if (!tag) { return; }
        if (fs.existsSync(path.join(raiz!, 'build', 'synth', tag))) {
            const ok = await vscode.window.showWarningMessage(`build/synth/${tag} já existe e o synth.ps1 apaga o conteúdo anterior.`, { modal: true }, 'Sobrescrever');
            if (!ok) { return; }
        }
        const app = await vscode.window.showQuickPick(
            [...apps.map(a => ({ label: a })), { label: 'placa', description: '.mem instalados na GUI' }],
            { placeHolder: 'Programa carregado nas memórias na síntese' });
        if (!app) { return; }
        const padrao = vscode.workspace.getConfiguration('riscv').get<string>('presetPadrao') ?? 'Padrão';
        const nomes = [padrao, ...Object.keys(PRESETS).filter(p => p !== padrao)];
        const preset = await vscode.window.showQuickPick(nomes.map(p => ({ label: p, description: PRESETS[p].join(' ') })),
            { placeHolder: 'Rota de implementação' });
        if (!preset) { return; }
        let extras = PRESETS[preset.label];
        if (preset.label === 'Personalizado') {
            extras = [];
            for (const [etapa, param] of [['synth', '-SynthDirective'], ['place', '-PlaceDirective'], ['route', '-RouteDirective']] as const) {
                const d = await vscode.window.showQuickPick(DIRETIVAS[etapa], { placeHolder: `Diretiva de ${etapa}_design` });
                if (!d) { return; }
                if (d !== 'Default') { extras.push(param, d); }
            }
            const po = await vscode.window.showQuickPick(['Sem phys_opt', 'Com phys_opt (-PhysOpt)'], { placeHolder: 'phys_opt_design entre place e route?' });
            if (!po) { return; }
            if (po.startsWith('Com')) { extras.push('-PhysOpt'); }
        }
        const r = await jobs.run({
            titulo: `Nova base ${tag}`, script: SCRIPT.synth, vivado: true,
            args: ['-Tag', tag, '-App', app.label, '-SaveDcp', ...extras],
        });
        bases = descobrirBases(raiz!);
        arvBases.atualizar();
        const resumo = path.join(raiz!, 'build', 'synth', tag, 'resumo.txt');
        if (r.codigo === 0 || r.codigo === 1) {
            const t = timingDoResumo(lerTexto(resumo) ?? '');
            const texto = `Base ${tag} pronta em ${duracao(r.segundos)}: ${textoTiming(t)}${r.codigo === 1 ? ' (timing viola)' : ''}.`;
            const esc = await vscode.window.showInformationMessage(texto, 'Usar como base', 'Abrir resumo');
            const b = bases.find(x => x.tipo === 'tag' && x.nome === tag);
            if (esc === 'Usar como base' && b) { lembrarBase(b); }
            if (esc === 'Abrir resumo') { abrir(resumo); }
        } else {
            const esc = await falhou(`Nova base ${tag}`, r, ['Abrir vivado.log']);
            if (esc === 'Abrir vivado.log') { abrir(path.join(raiz!, 'build', 'synth', tag, 'vivado.log')); }
        }
    };

    // ---- Comandos ----
    const reg = (id: string, fn: (...a: any[]) => unknown) =>
        ctx.subscriptions.push(vscode.commands.registerCommand(id, async (...a: any[]) => {
            if (id !== 'riscv.atualizar' && id !== 'riscv.mostrarSaida' && semRaiz()) { return; }
            return fn(...a);
        }));

    reg('riscv.atualizar', atualizarTudo);
    reg('riscv.mostrarSaida', () => jobs.saida.show());
    reg('riscv.cancelar', () => jobs.escolherECancelar());

    reg('riscv.compilar', async (arg?: unknown) => {
        const app = await escolherApp(arg); if (app) { await compilar(app); }
    });
    reg('riscv.instalarMem', async (arg?: unknown) => {
        const app = await escolherApp(arg); if (!app) { return; }
        const ok = await vscode.window.showWarningMessage(
            `Instalar os .mem de ${app} em vivado/.../imports/new? Isso sobrescreve o que a GUI usa (com backup) e invalida a conferência das bases -Run impl_N.`,
            { modal: true }, 'Instalar');
        if (ok) { await compilar(app, true); }
    });
    reg('riscv.simularPrograma', async (arg?: unknown) => {
        const app = await escolherApp(arg); if (app) { await rodarTbs(['tb_program'], app); }
    });
    const cmdBitstream = (sim: boolean) => async (arg?: unknown) => {
        let app: string | undefined, base: Base | undefined;
        if (arg instanceof No && typeof arg.dado === 'object') {
            base = arg.dado as Base;
            app = await vscode.window.showQuickPick([...apps, 'placa'], { placeHolder: `Programa para a base ${base.nome}` });
        } else {
            app = await escolherApp(arg);
            if (app) { base = await escolherBase(); }
        }
        if (app && base) { await gerarBitstream(app, base, sim); }
    };
    reg('riscv.gerarBitstream', cmdBitstream(false));
    reg('riscv.gerarBitstreamSim', cmdBitstream(true));
    reg('riscv.gravarApp', async (arg?: unknown) => {
        const app = await escolherApp(arg); if (!app) { return; }
        if (!fs.existsSync(path.join(raiz!, 'build', 'programa', app, 'top_core.bit'))) {
            const esc = await vscode.window.showWarningMessage(`Não há bitstream de ${app} em build/programa. Gerar agora?`, 'Gerar e gravar');
            if (esc) { await vscode.commands.executeCommand('riscv.fluxoCompleto', app); }
            return;
        }
        await gravar(`Gravar ${app}`, [app]);
    });
    reg('riscv.fluxoCompleto', async (arg?: unknown) => {
        const app = await escolherApp(arg); if (!app) { return; }
        const base = await escolherBase(`Base para ${app} (Compilar → Bitstream → Gravar)`); if (!base) { return; }
        if (!await compilar(app)) { return; }
        if (!await gerarBitstream(app, base)) { return; }
        await gravar(`Gravar ${app}`, [app]);
    });
    reg('riscv.abrirLst', async (arg?: unknown) => {
        const app = await escolherApp(arg);
        if (app) { await abrir(path.join(raiz!, 'software', 'build', app, `${app}.lst`)); }
    });

    reg('riscv.selecionarBase', async (arg?: unknown) => {
        if (arg instanceof No && typeof arg.dado === 'object') { await lembrarBase(arg.dado as Base); }
        else { await escolherBase('Selecionar a base usada para gerar bitstreams'); }
    });
    reg('riscv.abrirResumo', async (arg?: unknown) => {
        const b = arg instanceof No ? arg.dado as Base : baseSelecionada();
        if (b) { await abrir(b.relatorio); }
    });
    reg('riscv.novaBase', novaBase);
    reg('riscv.compararBases', () => jobs.run({ titulo: 'Comparar bases', script: SCRIPT.synth, args: ['-Compare'], vivado: false }));

    reg('riscv.rodarTb', async (arg?: unknown) => {
        const tb = arg instanceof No ? arg.dado as string : await vscode.window.showQuickPick(tbs, { placeHolder: 'Qual testbench?' });
        if (!tb) { return; }
        let app: string | undefined;
        if (tb === 'tb_program' || tb === 'tb_netlist_program') {
            app = await vscode.window.showQuickPick(['selftest', ...apps.filter(a => a !== 'selftest')], { placeHolder: `Programa para ${tb}` });
            if (!app) { return; }
        }
        await rodarTbs([tb], app);
    });
    reg('riscv.rodarTodosTb', () => rodarTbs([]));
    reg('riscv.abrirLogTb', async (arg?: unknown) => {
        const tb = arg instanceof No ? arg.dado as string : await vscode.window.showQuickPick(tbs);
        if (tb) { await abrir(caminhoLogTb(tb)); }
    });

    reg('riscv.detectarPlaca', async () => {
        estadoPlaca = 'detectando…'; arvPlaca.atualizar();
        let alvo = '';
        const r = await jobs.run({
            titulo: 'Detectar placa', script: SCRIPT.placa, args: ['-Detect'], vivado: true,
            onLine: l => { const m = /^(alvo .+|dispositivo .+)$/.exec(l.trim()); if (m) { alvo += (alvo ? ' · ' : '') + m[1]; } },
        });
        estadoPlaca = r.cancelado ? 'não verificada' : r.codigo === 0 ? 'conectada' : r.codigo === 3 ? 'não encontrada' : `erro (código ${r.codigo})`;
        arvPlaca.atualizar();
        if (r.codigo === 0) { vscode.window.showInformationMessage(`Placa encontrada${alvo ? `: ${alvo}` : ''}.`); }
        else if (r.codigo === 3) { vscode.window.showWarningMessage('Placa não encontrada (nenhum alvo JTAG).'); }
        else if (!r.cancelado) { falhou('Detectar placa', r); }
    });
    reg('riscv.gravarUltimoBit', async () => {
        const u = ultimoBit();
        if (!u) { vscode.window.showWarningMessage('Nenhum bitstream em build/programa. Gere um pelo painel Programas.'); return; }
        const app = path.basename(path.dirname(u.arquivo));
        const ok = await vscode.window.showInformationMessage(`Gravar ${app} (${dataCurta(u.data)}) na placa?`, 'Gravar');
        if (ok) { await gravar(`Gravar ${app}`, ['-Bit', u.arquivo]); }
    });
    reg('riscv.gravarBit', async () => {
        const arq = await vscode.window.showOpenDialog({
            canSelectMany: false, filters: { Bitstream: ['bit'] }, defaultUri: vscode.Uri.file(path.join(raiz!, 'build', 'programa')),
            openLabel: 'Gravar na placa',
        });
        if (arq?.[0]) { await gravar(`Gravar ${path.basename(arq[0].fsPath)}`, ['-Bit', arq[0].fsPath]); }
    });

    reg('riscv.compilarTcc', async () => {
        const r = await jobs.run({ titulo: 'Compilar TCC', script: SCRIPT.tcc, args: [], vivado: false });
        if (r.codigo === 0) {
            const esc = await vscode.window.showInformationMessage('TCC compilado.', 'Abrir PDF');
            if (esc) { vscode.commands.executeCommand('riscv.abrirPdfTcc'); }
        } else { falhou('Compilar TCC', r); }
    });
    reg('riscv.abrirPdfTcc', () => {
        const pdf = path.join(raiz!, 'build', 'tcc', 'main.pdf');
        if (!fs.existsSync(pdf)) { vscode.window.showWarningMessage('build/tcc/main.pdf não existe. Compile o TCC primeiro.'); return; }
        vscode.env.openExternal(vscode.Uri.file(pdf));
    });

    atualizarTudo();
}

export function deactivate() { /* os jobs são cancelados no dispose do JobRunner */ }

/** Pasta do processador: configuração ou a pasta do workspace com os scripts (§1). */
function acharRaiz(): string | undefined {
    const ehProcessador = (p: string) =>
        fs.existsSync(path.join(p, 'scripts', 'run_tb.ps1')) && fs.existsSync(path.join(p, 'software', 'build_sw.ps1'));
    const cfg = vscode.workspace.getConfiguration('riscv').get<string>('raizProcessador');
    if (cfg) { return ehProcessador(cfg) ? cfg : undefined; }
    return vscode.workspace.workspaceFolders?.map(f => f.uri.fsPath).find(ehProcessador);
}

/** Testbenches registrados: run_tb.ps1 -List (§4). */
function listarTbs(raiz: string): Promise<string[]> {
    return new Promise(resolve => {
        cp.execFile('powershell.exe',
            ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(raiz, SCRIPT.runTb), '-List'],
            { cwd: raiz, windowsHide: true, timeout: 30000 },
            (err, stdout) => resolve(err ? [] : stdout.split(/\r?\n/).map(s => s.trim()).filter(s => /^tb_\w+$/.test(s))));
    });
}
