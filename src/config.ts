// Configuração: raiz do processador, projeto do Vivado e pasta dos apps (escolhidos na primeira abertura e
// guardados no .vscode/settings.json do processador, T parte 1), caminhos das ferramentas e conferência
// da ferramenta de cada job (H).
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { Descritor } from './descritor';

export function cfg(): vscode.WorkspaceConfiguration {
    return vscode.workspace.getConfiguration('riscv');
}

/** Pasta do processador: a pasta do workspace com processador.json ou scripts/run_tb.ps1. */
export function acharRaiz(): string | undefined {
    return vscode.workspace.workspaceFolders?.map(f => f.uri.fsPath).find(p =>
        fs.existsSync(path.join(p, 'processador.json')) || fs.existsSync(path.join(p, 'scripts', 'run_tb.ps1')));
}

/** Caminho da configuração (relativo à raiz ou absoluto) → absoluto; vazio → undefined. */
function resolver(raiz: string, p: string | undefined): string | undefined {
    if (!p) { return undefined; }
    return path.isAbsolute(p) ? p : path.join(raiz, p);
}

/** Relativo à raiz, com "/", quando fica dentro dela (o settings.json continua valendo se a pasta mudar de lugar). */
function relativo(raiz: string, p: string): string {
    const r = path.relative(raiz, p);
    return r.startsWith('..') || path.isAbsolute(r) ? p : r.split(path.sep).join('/');
}

/** `pastas` do processador.json: valem enquanto a configuração do workspace estiver vazia. */
let pastasDoDescritor: Descritor['pastas'];
export function usarPastasDoDescritor(d?: Descritor) { pastasDoDescritor = d?.pastas; }

export function projetoVivado(raiz: string): string | undefined {
    return resolver(raiz, cfg().get<string>('projetoVivado') || pastasDoDescritor?.projetoVivado);
}

export function pastaApps(raiz: string): string | undefined {
    return resolver(raiz, cfg().get<string>('pastaApps') || pastasDoDescritor?.apps);
}

// ---- Primeira abertura e edição (T parte 1) ----

/** Projetos .xpr do workspace, fora das pastas de saída e das ocultas (.claude/worktrees tem cópias do projeto). */
async function acharXprs(raiz: string): Promise<string[]> {
    const uris = await vscode.workspace.findFiles(
        new vscode.RelativePattern(raiz, '**/*.xpr'), '{**/.*/**,**/build/**,**/node_modules/**}', 20);
    return uris.map(u => u.fsPath).sort();
}

/**
 * Se o workspace ainda não tem projeto e pasta dos apps, sugere os do descritor (ou o único .xpr e
 * software/apps) e grava no .vscode/settings.json do processador.
 */
export async function configuracaoInicial(raiz: string, descritor?: Descritor): Promise<void> {
    const c = cfg();
    if (c.inspect('projetoVivado')?.workspaceValue !== undefined && c.inspect('pastaApps')?.workspaceValue !== undefined) {
        return;
    }
    const xprs = await acharXprs(raiz);
    const xpr = resolver(raiz, descritor?.pastas?.projetoVivado) ?? (xprs.length === 1 ? xprs[0] : undefined);
    const appsPadrao = resolver(raiz, descritor?.pastas?.apps) ?? path.join(raiz, 'software', 'apps');
    const apps = fs.existsSync(appsPadrao) ? appsPadrao : undefined;
    if (xpr && apps) {
        const esc = await vscode.window.showInformationMessage(
            `RISC-V: usar o projeto ${relativo(raiz, xpr)} e os programas de ${relativo(raiz, apps)}? ` +
            'Fica no .vscode/settings.json do processador e dá para trocar pelo ⚙ da barra de status.',
            'Usar', 'Escolher…');
        if (esc === 'Usar') {
            await salvar(raiz, 'projetoVivado', xpr);
            await salvar(raiz, 'pastaApps', apps);
        } else if (esc === 'Escolher…') {
            if (await escolherProjeto(raiz, xpr)) { await escolherPastaApps(raiz, apps); }
        }
        return;
    }
    const esc = await vscode.window.showWarningMessage(
        'RISC-V: escolha o projeto do Vivado (.xpr) e a pasta dos programas deste processador.', 'Escolher…');
    if (esc && await escolherProjeto(raiz, xpr)) { await escolherPastaApps(raiz, apps); }
}

async function salvar(raiz: string, chave: 'projetoVivado' | 'pastaApps', valor: string) {
    await cfg().update(chave, relativo(raiz, valor), vscode.ConfigurationTarget.Workspace);
}

/** Escolhe o .xpr numa lista (ou no explorador de arquivos). Devolve se gravou. */
export async function escolherProjeto(raiz: string, sugestao?: string): Promise<boolean> {
    const atual = projetoVivado(raiz) ?? sugestao;
    const xprs = await acharXprs(raiz);
    const procurar = '$(folder-opened) Procurar…';
    const itens = [
        ...xprs.map(x => ({ label: relativo(raiz, x), description: x === atual ? 'atual' : undefined, caminho: x })),
        { label: procurar, caminho: '' },
    ];
    const item = await vscode.window.showQuickPick(itens, { placeHolder: 'Projeto do Vivado (.xpr) deste processador' });
    if (!item) { return false; }
    let caminho = item.caminho;
    if (!caminho) {
        const sel = await vscode.window.showOpenDialog({
            canSelectMany: false, filters: { 'Projeto do Vivado': ['xpr'] }, defaultUri: vscode.Uri.file(raiz),
            openLabel: 'Usar este projeto',
        });
        if (!sel?.[0]) { return false; }
        caminho = sel[0].fsPath;
    }
    await salvar(raiz, 'projetoVivado', caminho);
    return true;
}

/** Escolhe a pasta onde cada subpasta é um programa. Devolve se gravou. */
export async function escolherPastaApps(raiz: string, sugestao?: string): Promise<boolean> {
    const sel = await vscode.window.showOpenDialog({
        canSelectFiles: false, canSelectFolders: true, canSelectMany: false,
        defaultUri: vscode.Uri.file(pastaApps(raiz) ?? sugestao ?? raiz),
        openLabel: 'Usar esta pasta', title: 'Pasta dos programas (uma subpasta por programa)',
    });
    if (!sel?.[0]) { return false; }
    await salvar(raiz, 'pastaApps', sel[0].fsPath);
    return true;
}

// ---- IntelliSense do C/C++ ----

/**
 * Configura a extensão C/C++ (IntelliSense) do workspace para o gcc RISC-V, com as opções do build_sw
 * (FLUXO §3): sem isso ela usa o compilador do PC e marca stdint.h, uint32_t etc. como erro. Fica no
 * .vscode/settings.json do processador.
 */
export async function configurarIntelliSense(raiz: string): Promise<boolean> {
    const gcc = path.join(cfg().get<string>('gccBin') ?? '', 'riscv-none-elf-gcc.exe');
    if (!fs.existsSync(gcc)) {
        vscode.window.showWarningMessage(`Não achei o gcc RISC-V em "${gcc}". Confira a configuração riscv.gccBin.`);
        return false;
    }
    const apps = pastaApps(raiz);
    const comum = apps && path.join(path.dirname(apps), 'common');
    const c = vscode.workspace.getConfiguration('C_Cpp.default');
    const alvo = vscode.ConfigurationTarget.Workspace;
    await c.update('compilerPath', gcc, alvo);
    await c.update('compilerArgs', ['-march=rv32i', '-mabi=ilp32', '-ffreestanding'], alvo);
    await c.update('includePath', ['${workspaceFolder}/**', ...(comum && fs.existsSync(comum) ? [relativo(raiz, comum)] : [])], alvo);
    await c.update('cStandard', 'gnu11', alvo);
    vscode.window.showInformationMessage('IntelliSense do C/C++ configurado para o gcc RISC-V (no .vscode/settings.json do processador).');
    return true;
}

/** Ao abrir um .c/.h dos programas pela primeira vez, oferece configurar o IntelliSense (uma vez por workspace). */
export async function oferecerIntelliSense(raiz: string, doc: vscode.TextDocument, ws: vscode.Memento) {
    const apps = pastaApps(raiz);
    if (!apps || !['c', 'cpp'].includes(doc.languageId) || !doc.uri.fsPath.toLowerCase().startsWith(apps.toLowerCase())) { return; }
    if (!vscode.extensions.getExtension('ms-vscode.cpptools') || ws.get('riscv.intelliSenseOferecido')) { return; }
    if (vscode.workspace.getConfiguration('C_Cpp.default').get<string>('compilerPath')) { return; }
    await ws.update('riscv.intelliSenseOferecido', true);
    const b = await vscode.window.showInformationMessage(
        'Configurar o IntelliSense do C/C++ para o gcc RISC-V? Sem isso ele usa o compilador do PC e marca stdint.h, ' +
        'uint32_t etc. como erro (o build_sw compila normalmente).', 'Configurar', 'Agora não');
    if (b === 'Configurar') { await configurarIntelliSense(raiz); }
}

// ---- Ferramentas (H) e ambiente dos scripts ----

export type Ferramenta = 'gcc' | 'xsim' | 'vivado';

const FERRAMENTAS: Record<Ferramenta, { config: string; arquivos: string[]; nome: string }> = {
    gcc: { config: 'gccBin', arquivos: ['riscv-none-elf-gcc.exe'], nome: 'o riscv-none-elf-gcc' },
    xsim: { config: 'vivadoBin', arquivos: ['xvlog.bat', 'xelab.bat', 'xsim.bat'], nome: 'o simulador do Vivado' },
    vivado: { config: 'vivadoBin', arquivos: ['vivado.bat'], nome: 'o Vivado' },
};

/** Primeira ferramenta que falta para um job, com a configuração que aponta para ela. */
export function ferramentaAusente(usadas: Ferramenta[]): { mensagem: string; config: string } | undefined {
    for (const f of usadas) {
        const { config, arquivos, nome } = FERRAMENTAS[f];
        const pasta = cfg().get<string>(config) ?? '';
        const falta = arquivos.find(a => !fs.existsSync(path.join(pasta, a)));
        if (falta) {
            return { mensagem: `Não achei ${nome} (${falta}) em "${pasta}". Confira a configuração riscv.${config}.`, config: `riscv.${config}` };
        }
    }
    return undefined;
}

/**
 * Variáveis de ambiente dos scripts (FLUXO §1): os caminhos das ferramentas e, desde o contrato 1.2.0,
 * o projeto do Vivado e a pasta dos programas configurados (têm prioridade sobre o processador.json;
 * scripts mais antigos ignoram as duas).
 */
export function ambiente(raiz: string): NodeJS.ProcessEnv {
    const c = cfg();
    const env: NodeJS.ProcessEnv = {
        ...process.env,
        VIVADO_BIN: c.get<string>('vivadoBin') ?? '',
        RISCV_GCC_BIN: c.get<string>('gccBin') ?? '',
        TEXLIVE_BIN: c.get<string>('texliveBin') ?? '',
    };
    const xpr = projetoVivado(raiz), apps = pastaApps(raiz);
    if (xpr) { env.RISCV_PROJETO_VIVADO = xpr; }
    if (apps) { env.RISCV_PASTA_APPS = apps; }
    return env;
}
