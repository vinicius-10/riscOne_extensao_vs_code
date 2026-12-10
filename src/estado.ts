// Estado do uso diário: o que foi descoberto, o app ativo e os últimos usados (A), o modo (C), a base
// selecionada com as fixadas e recentes, o último build de cada app (F, G) e a placa (U parte 1).
// O que é escolha do usuário fica no workspaceState; o resultado dos builds vale só nesta sessão.
import * as vscode from 'vscode';
import { Base, chaveBase } from './descoberta';
import { ImplXpr, Ocupacao } from './parse';

export type Modo = 'simulacao' | 'placa';

export interface Build {
    ok: boolean;
    ocupacao?: Ocupacao;
    erro?: string;
}

/** 'conectada' = o cabo da placa aparece no USB (-Detect -Rapido), sem conferir o FPGA; 'ok' = achada pelo JTAG. */
export type SituacaoPlaca = 'nao-verificada' | 'verificando' | 'conectada' | 'ok' | 'nao-encontrada' | 'erro';

const K = {
    appAtivo: 'riscv.appAtivo',
    appsRecentes: 'riscv.appsRecentes',
    modo: 'riscv.modo',
    base: 'riscv.base',
    basesFixadas: 'riscv.basesFixadas',
    basesRecentes: 'riscv.basesRecentes',
};

export class Estado implements vscode.Disposable {
    private readonly ev = new vscode.EventEmitter<void>();
    readonly onMudou = this.ev.event;
    apps: string[] = [];
    /** Última alteração de cada programa (pasta ou arquivo direto dela). */
    alteracoes = new Map<string, Date>();
    bases: Base[] = [];
    /** Implementações do .xpr sem checkpoint roteado (resetadas ou nunca rodadas): "precisa rodar". */
    implsSemCheckpoint: ImplXpr[] = [];
    /** Base que a "Nova base" está criando agora (aparece na árvore com o ícone girando). */
    criandoBase?: { tag: string; app: string };
    /** Implementação da GUI rodando a pedido da extensão (pela ponte ou em lote), com a etapa do runme.log. */
    rodandoImpl?: { run: string; via: 'ponte' | 'lote'; inicio: number; etapa?: string };
    readonly builds = new Map<string, Build>();
    placa: { situacao: SituacaoPlaca; quando?: Date; detalhe?: string } = { situacao: 'nao-verificada' };

    constructor(private readonly ws: vscode.Memento) { }

    dispose() { this.ev.dispose(); }

    avisar() { this.ev.fire(); }

    // ---- Programas ----

    /** App ativo salvo, se ainda existe; senão o primeiro da lista. */
    get appAtivo(): string | undefined {
        const a = this.ws.get<string>(K.appAtivo);
        return a && this.apps.includes(a) ? a : this.apps[0];
    }

    async definirAppAtivo(app: string) {
        await this.ws.update(K.appAtivo, app);
        await this.usouApp(app);
    }

    /** Os 4 últimos usados (sem o ativo), para a árvore Programas. */
    get appsRecentes(): string[] {
        return (this.ws.get<string[]>(K.appsRecentes) ?? [])
            .filter(a => a !== this.appAtivo && this.apps.includes(a)).slice(0, 4);
    }

    /** Até 2 programas alterados nos últimos 7 dias que não estão entre o ativo e os recentes. */
    get appsAlterados(): string[] {
        const mostrados = new Set([this.appAtivo, ...this.appsRecentes]);
        return [...this.alteracoes].filter(([a, d]) => !mostrados.has(a) && Date.now() - d.getTime() < 7 * 86400e3)
            .sort((x, y) => y[1].getTime() - x[1].getTime()).slice(0, 2).map(([a]) => a);
    }

    async usouApp(app: string) {
        const r = [app, ...(this.ws.get<string[]>(K.appsRecentes) ?? []).filter(a => a !== app)].slice(0, 8);
        await this.ws.update(K.appsRecentes, r);
        this.avisar();
    }

    registrarBuild(app: string, b: Build) {
        this.builds.set(app, b);
        this.avisar();
    }

    // ---- Modo ----

    get modo(): Modo {
        return this.ws.get<Modo>(K.modo) ?? 'simulacao';
    }

    async alternarModo() {
        await this.ws.update(K.modo, this.modo === 'simulacao' ? 'placa' : 'simulacao');
        this.avisar();
    }

    // ---- Bases ----

    get baseSelecionada(): Base | undefined {
        const c = this.ws.get<string>(K.base);
        return c ? this.bases.find(b => chaveBase(b) === c) : undefined;
    }

    async selecionarBase(b: Base) {
        await this.ws.update(K.base, chaveBase(b));
        await this.usouBase(b);
    }

    async usouBase(b: Base) {
        const c = chaveBase(b);
        await this.ws.update(K.basesRecentes, [c, ...(this.ws.get<string[]>(K.basesRecentes) ?? []).filter(x => x !== c)].slice(0, 5));
        this.avisar();
    }

    private basesDe(chave: string): Base[] {
        return (this.ws.get<string[]>(chave) ?? []).map(c => this.bases.find(b => chaveBase(b) === c)).filter((b): b is Base => !!b);
    }

    get basesFixadas(): Base[] { return this.basesDe(K.basesFixadas); }
    get basesRecentes(): Base[] { return this.basesDe(K.basesRecentes); }

    fixada(b: Base): boolean {
        return (this.ws.get<string[]>(K.basesFixadas) ?? []).includes(chaveBase(b));
    }

    async alternarFixa(b: Base) {
        const c = chaveBase(b);
        const f = this.ws.get<string[]>(K.basesFixadas) ?? [];
        await this.ws.update(K.basesFixadas, f.includes(c) ? f.filter(x => x !== c) : [...f, c]);
        this.avisar();
    }

    // ---- Placa ----

    definirPlaca(situacao: SituacaoPlaca, detalhe?: string) {
        this.placa = { situacao, detalhe, quando: situacao === 'verificando' ? this.placa.quando : new Date() };
        this.avisar();
    }
}
