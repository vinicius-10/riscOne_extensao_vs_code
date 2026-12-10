// Árvores do painel lateral: Processador (recolhida), Programas (app ativo + 4 últimos), Bases (em uso,
// fixadas, recentes) e Placa. As listas completas ficam nas buscas (busca.ts), abertas pelo item "Todos…".
import * as path from 'path';
import * as vscode from 'vscode';
import { pastaApps, projetoVivado } from './config';
import { Base, chaveBase, ultimoBit } from './descoberta';
import { Estado } from './estado';
import { EstadoDescritor } from './statusbar';
import { dataCurta, textoOcupacao, textoOcupacaoLongo, textoTiming } from './textos';
import { CONTRATO_SEM_DESCRITOR, temRecurso } from './descritor';

/** Item de árvore com os filhos já montados e o que os comandos do item precisam. */
export type No = vscode.TreeItem & { filhos?: No[]; app?: string; base?: Base; bit?: string };

export class Arvore implements vscode.TreeDataProvider<No> {
    private readonly ev = new vscode.EventEmitter<void>();
    readonly onDidChangeTreeData = this.ev.event;
    constructor(private readonly raizes: () => No[]) { }
    atualizar() { this.ev.fire(); }
    getTreeItem(n: No) { return n; }
    getChildren(n?: No) { return n ? n.filhos ?? [] : this.raizes(); }
}

function no(label: string, campos: Partial<No> = {}): No {
    return Object.assign(new vscode.TreeItem(label, campos.filhos ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.None), campos);
}

const cmd = (command: string, title: string, ...args: unknown[]): vscode.Command => ({ command, title, arguments: args });

/** Caminhos fixos dos scripts até o contrato 1.1.0 (antes da mudança 3 do plano). */
export const PADRAO_SCRIPTS = { projetoVivado: 'vivado/processador_riscV.xpr', apps: 'software/apps' };

/**
 * Avisos (T parte 1) quando a configuração difere dos caminhos fixos dos scripts. Desde o contrato 1.2.0
 * os scripts recebem os caminhos configurados (RISCV_PROJETO_VIVADO, RISCV_PASTA_APPS) e não há aviso.
 */
export function avisosDeCaminho(raiz: string, contrato: string): string[] {
    if (temRecurso(contrato, '1.2.0')) { return []; }
    const rel = (p?: string) => p && path.relative(raiz, p).replace(/\\/g, '/');
    const avisos: string[] = [];
    const xpr = rel(projetoVivado(raiz));
    const apps = rel(pastaApps(raiz));
    if (xpr && xpr !== PADRAO_SCRIPTS.projetoVivado) {
        avisos.push(`os scripts ainda usam ${PADRAO_SCRIPTS.projetoVivado} (a extensão lê ${xpr})`);
    }
    if (apps && apps !== PADRAO_SCRIPTS.apps) {
        avisos.push(`os scripts ainda usam ${PADRAO_SCRIPTS.apps} (a extensão lê ${apps})`);
    }
    return avisos;
}

export function arvoreProcessador(raiz: string, desc: () => EstadoDescritor): Arvore {
    return new Arvore(() => {
        const { descritor, erro, bloqueio } = desc();
        const rel = (p?: string) => (p ? path.relative(raiz, p).replace(/\\/g, '/') || '.' : '(não escolhido)');
        const itens: No[] = [];
        if (bloqueio) { itens.push(no(bloqueio, { iconPath: new vscode.ThemeIcon('error'), tooltip: bloqueio })); }
        for (const a of avisosDeCaminho(raiz, descritor?.contrato ?? CONTRATO_SEM_DESCRITOR)) { itens.push(no(a, { iconPath: new vscode.ThemeIcon('warning'), tooltip: a })); }
        itens.push(no(descritor?.nome ?? path.basename(raiz), { description: descritor?.descricao, iconPath: new vscode.ThemeIcon('circuit-board') }));
        itens.push(no('Contrato dos scripts', {
            description: descritor?.contrato ?? `${CONTRATO_SEM_DESCRITOR} (sem processador.json${erro ? `: ${erro}` : ''})`,
            iconPath: new vscode.ThemeIcon('versions'),
        }));
        if (descritor?.top) { itens.push(no('Módulo top', { description: descritor.top, iconPath: new vscode.ThemeIcon('symbol-module') })); }
        for (const [m, d] of Object.entries(descritor?.memorias ?? {})) {
            const tam = d.palavras ? `${d.palavras} palavras (${d.palavras * 4} B)` : '';
            const pilha = d.pilhaMinima !== undefined ? `pilha mínima ${d.pilhaMinima} B` : '';
            itens.push(no(m.toUpperCase(), { description: [tam, pilha, d.arquivo].filter(x => x).join(' · '), iconPath: new vscode.ThemeIcon('database') }));
        }
        itens.push(no('Projeto do Vivado', { description: rel(projetoVivado(raiz)), iconPath: new vscode.ThemeIcon('file-code'), command: cmd('riscv.menuProcessador', 'Trocar') }));
        itens.push(no('Programas', { description: rel(pastaApps(raiz)), iconPath: new vscode.ThemeIcon('folder'), command: cmd('riscv.menuProcessador', 'Trocar') }));
        itens.push(no('Abrir descritor (processador.json)', { iconPath: new vscode.ThemeIcon('json'), command: cmd('riscv.abrirDescritor', 'Abrir') }));
        return itens;
    });
}

export function arvoreProgramas(estado: Estado): Arvore {
    const item = (app: string, ativo: boolean, alterado?: Date): No => {
        const b = estado.builds.get(app);
        const t = new vscode.MarkdownString(`**${app}**${ativo ? ' (ativo)' : ''}\n\n`);
        t.appendMarkdown(!b ? 'Não compilado nesta sessão' : b.ok ? (b.ocupacao ? textoOcupacaoLongo(b.ocupacao) : 'Compilou') : `Não compilou: ${b.erro ?? 'ver a saída'}`);
        if (!ativo) { t.appendMarkdown('\n\nClique para tornar ativo'); }
        return no(app, {
            app,
            id: `app:${app}`,
            contextValue: 'app',
            description: [ativo ? 'ativo' : '', b?.ocupacao ? textoOcupacao(b.ocupacao) : b && !b.ok ? 'não compilou' : '',
                alterado ? `alterado ${dataCurta(alterado)}` : ''].filter(x => x).join(' · '),
            iconPath: !b ? new vscode.ThemeIcon(ativo ? 'star-full' : 'circle-outline')
                : b.ok ? new vscode.ThemeIcon('pass-filled', new vscode.ThemeColor('testing.iconPassed'))
                    : new vscode.ThemeIcon('error', new vscode.ThemeColor('testing.iconFailed')),
            tooltip: t,
            command: ativo ? undefined : cmd('riscv.definirAppAtivo', 'Tornar ativo', app),
        });
    };
    return new Arvore(() => {
        const ativo = estado.appAtivo;
        if (!ativo) { return [no('Nenhum programa na pasta de programas', { iconPath: new vscode.ThemeIcon('info') })]; }
        return [
            item(ativo, true),
            ...estado.appsRecentes.map(a => item(a, false)),
            ...estado.appsAlterados.map(a => item(a, false, estado.alteracoes.get(a))),
            no(`Todos os programas (${estado.apps.length})…`, { iconPath: new vscode.ThemeIcon('search'), command: cmd('riscv.escolherApp', 'Buscar') }),
        ];
    });
}

export function arvoreBases(estado: Estado): Arvore {
    const item = (b: Base, grupo: string): No => {
        const t = new vscode.MarkdownString(`**${b.nome}** (${b.fonte === 'synth' ? 'synth.ps1, -Base' : 'implementação da GUI, -Run'})\n\n`);
        t.appendMarkdown(`- ${textoTiming(b.timing)}\n- ${b.estrategia ? `estratégia ${b.estrategia}; ` : ''}${b.diretivas}\n`);
        t.appendMarkdown(`- programa nas memórias: ${b.app ?? '?'}\n- checkpoint de ${dataCurta(b.data)}`);
        if (b.bit) { t.appendMarkdown(`\n- .bit pronto (com ${b.app ?? '?'}): grava direto pelo menu`); }
        if (b.atualNaGui) { t.appendMarkdown('\n- implementação ativa na GUI'); }
        if (b.fonte === 'synth') {
            t.appendMarkdown(b.memorias ? `\n- memórias: IMEM ${b.memorias.imem}, DMEM ${b.memorias.dmem} palavras` : '\n- tamanho das memórias desconhecido (base de antes do contrato 1.8.0)');
        }
        if (b.naoServe) { t.appendMarkdown(`\n\n**Não serve para troca:** ${b.naoServe}. Refaça a base com o synth.ps1.`); }
        return no(b.nome, {
            base: b,
            id: `${grupo}:${chaveBase(b)}`,
            contextValue: (estado.fixada(b) ? 'baseFixada' : 'base') + (b.bit ? '.bit' : ''),
            description: `${b.naoServe ? 'não serve para troca · ' : ''}${textoTiming(b.timing)} · ${dataCurta(b.data)}`,
            iconPath: b.naoServe ? new vscode.ThemeIcon('warning', new vscode.ThemeColor('problemsWarningIcon.foreground'))
                : new vscode.ThemeIcon(b.fonte === 'synth' ? 'package' : 'layers', b.timing && b.timing.wns < 0 ? new vscode.ThemeColor('testing.iconFailed') : undefined),
            tooltip: t,
            command: cmd('riscv.usarBase', 'Usar esta base', b),
        });
    };
    return new Arvore(() => {
        const sel = estado.baseSelecionada;
        const grupo = (nome: string, id: string, bases: Base[]): No[] => bases.length
            ? [no(nome, { id, filhos: bases.map(b => item(b, id)) })] : [];
        const criando = estado.criandoBase;
        return [
            ...(criando ? [no(`Criando ${criando.tag}…`, {
                description: `${criando.app} · síntese e implementação`,
                iconPath: new vscode.ThemeIcon('sync~spin'),
                tooltip: 'synth.ps1 rodando: a base aparece em "Em uso" quando terminar. Clique para ver o job.',
                command: cmd('riscv.menuJob', 'Ver o job'),
            })] : []),
            ...(estado.rodandoImpl ? [no(`Rodando ${estado.rodandoImpl.run}…`, {
                description: [estado.rodandoImpl.etapa, estado.rodandoImpl.via === 'ponte' ? 'na GUI do Vivado' : 'Vivado em lote'].filter(x => x).join(' · '),
                iconPath: new vscode.ThemeIcon('sync~spin'),
                tooltip: 'Implementação da GUI rodando a pedido da extensão: vira base quando terminar (o checkpoint roteado aparece).',
            })] : []),
            ...grupo('Em uso', 'emUso', sel ? [sel] : []),
            ...grupo('Fixadas', 'fixadas', estado.basesFixadas),
            ...grupo('Recentes', 'recentes', estado.basesRecentes.filter(b => !sel || chaveBase(b) !== chaveBase(sel))),
            no(`Todas as bases (${estado.bases.length})…`, {
                description: estado.implsSemCheckpoint.length ? `+${estado.implsSemCheckpoint.length} da GUI precisam rodar` : undefined,
                iconPath: new vscode.ThemeIcon('search'), command: cmd('riscv.escolherBase', 'Buscar'),
            }),
        ];
    });
}

export function arvorePlaca(raiz: string, estado: Estado): Arvore {
    return new Arvore(() => {
        const p = estado.placa;
        const textos = {
            'nao-verificada': ['Placa não verificada', 'circle-outline'],
            'verificando': ['Verificando a placa…', 'sync~spin'],
            'conectada': ['Placa conectada (USB)', 'plug'],
            'ok': ['Placa encontrada (JTAG)', 'pass-filled'],
            'nao-encontrada': ['Placa não encontrada', 'debug-disconnect'],
            'erro': ['Erro ao verificar a placa', 'error'],
        } as const;
        const [label, icone] = textos[p.situacao];
        const itens: No[] = [no(label, {
            description: [p.detalhe, p.quando && p.situacao !== 'verificando' ? `às ${p.quando.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : '']
                .filter(x => x).join(' · '),
            iconPath: new vscode.ThemeIcon(icone),
            tooltip: 'Clique para procurar a placa pelo JTAG (programar_placa -Detect, abre o Vivado: 15–40 s)',
            command: cmd('riscv.detectarPlaca', 'Detectar'),
        })];
        // Os caminhos para a placa: o programa ativo na base selecionada (troca + gravação) e o .bit da base.
        const app = estado.appAtivo, sel = estado.baseSelecionada;
        if (app) {
            itens.push(no(`Gravar ${app} na placa`, {
                description: sel ? `base ${sel.nome}` : 'escolher a base',
                iconPath: new vscode.ThemeIcon('rocket'),
                tooltip: `Compila ${app}, troca o programa na base ${sel?.nome ?? '(escolhida na hora)'} e grava (trocar_programa + programar_placa)`,
                command: cmd('riscv.gravarPrograma', 'Gravar', app),
            }));
        }
        if (sel?.bit) {
            itens.push(no(`Gravar o .bit da base ${sel.nome}`, {
                description: `programa ${sel.app ?? '?'}`,
                iconPath: new vscode.ThemeIcon('zap'),
                tooltip: `${path.relative(raiz, sel.bit)} (synth.ps1 -Bitstream), sem trocar o programa`,
                command: cmd('riscv.gravarBase', 'Gravar', sel),
            }));
        }
        const u = ultimoBit(raiz);
        if (u) {
            itens.push(no(`Gravar o último .bit (${u.app})`, {
                bit: u.arquivo,
                description: dataCurta(u.data),
                iconPath: new vscode.ThemeIcon('zap'),
                tooltip: path.relative(raiz, u.arquivo),
                command: cmd('riscv.gravarBit', 'Gravar', u.arquivo),
            }));
        }
        itens.push(no('Gravar um .bit…', { iconPath: new vscode.ThemeIcon('file-binary'), command: cmd('riscv.gravarBit', 'Gravar') }));
        return itens;
    });
}
