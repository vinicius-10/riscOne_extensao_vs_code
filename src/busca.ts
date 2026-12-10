// Buscas (QuickPick) de programas e de bases, usadas pela barra de status, pelas árvores e pelas ações.
import * as vscode from 'vscode';
import { Base, chaveBase } from './descoberta';
import { Estado } from './estado';
import { dataCurta, textoOcupacao, textoTiming } from './textos';

/** Ícone do último build nesta sessão (F): ✔ compilou, ✗ falhou, nada = não compilado. */
export function iconeBuild(estado: Estado, app: string): string {
    const b = estado.builds.get(app);
    return !b ? '' : b.ok ? '$(pass-filled)' : '$(error)';
}

/** Escolhe um programa; o ativo vem primeiro, com o resultado e a ocupação do último build. */
export async function buscarApp(estado: Estado, placeHolder = 'Programa ativo'): Promise<string | undefined> {
    const ativo = estado.appAtivo;
    const ordem = ativo ? [ativo, ...estado.apps.filter(a => a !== ativo)] : estado.apps;
    if (!ordem.length) {
        vscode.window.showWarningMessage('Nenhum programa na pasta de programas (ver o ⚙ da barra de status).');
        return undefined;
    }
    const item = await vscode.window.showQuickPick(ordem.map(app => {
        const b = estado.builds.get(app);
        return {
            label: `${iconeBuild(estado, app)} ${app}`.trim(),
            description: [app === ativo ? 'ativo' : '', b?.ocupacao ? textoOcupacao(b.ocupacao) : b && !b.ok ? 'não compilou' : '']
                .filter(x => x).join(' · '),
            app,
        };
    }), { placeHolder, matchOnDescription: true });
    return item?.app;
}

type ItemBase = vscode.QuickPickItem & { base?: Base };

const BOTAO_FIXAR: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon('pin'), tooltip: 'Fixar na árvore Bases' };
const BOTAO_DESAFIXAR: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon('pinned'), tooltip: 'Desafixar' };

/**
 * Busca de bases: separadas por fonte, com WNS, Fmax, data e diretivas/estratégia (o filtro também
 * procura nelas). Ordena por data ou por WNS pelo botão do título; fixa/desafixa pelo botão de cada item.
 */
export function buscarBase(estado: Estado, placeHolder = 'Base para gerar o bitstream'): Promise<Base | undefined> {
    return new Promise(resolve => {
        const qp = vscode.window.createQuickPick<ItemBase>();
        let porWns = false;
        const botaoOrdem = () => ({
            iconPath: new vscode.ThemeIcon(porWns ? 'calendar' : 'graph'),
            tooltip: porWns ? 'Ordenar por data' : 'Ordenar por WNS',
        });
        const montar = () => {
            const sel = estado.baseSelecionada;
            const ordenar = (bs: Base[]) => [...bs].sort(porWns
                ? (a, b) => (b.timing?.wns ?? -Infinity) - (a.timing?.wns ?? -Infinity)
                : (a, b) => b.data.getTime() - a.data.getTime());
            const itens: ItemBase[] = [];
            for (const [fonte, titulo] of [['synth', 'synth.ps1 (build/synth)'], ['gui', 'Implementações da GUI']] as const) {
                const bs = ordenar(estado.bases.filter(b => b.fonte === fonte));
                if (!bs.length) { continue; }
                itens.push({ label: titulo, kind: vscode.QuickPickItemKind.Separator });
                for (const b of bs) {
                    itens.push({
                        label: `${sel && chaveBase(sel) === chaveBase(b) ? '$(star-full) ' : ''}${b.nome}`,
                        description: `${textoTiming(b.timing)} · ${dataCurta(b.data)}`,
                        detail: `${b.estrategia ?? b.diretivas}${b.atualNaGui ? ' (ativa na GUI)' : ''} · programa ${b.app ?? '?'}`,
                        buttons: [estado.fixada(b) ? BOTAO_DESAFIXAR : BOTAO_FIXAR],
                        base: b,
                    });
                }
            }
            qp.items = itens;
            qp.buttons = [botaoOrdem()];
        };
        qp.placeholder = placeHolder;
        qp.matchOnDescription = true;
        qp.matchOnDetail = true;
        montar();
        if (!estado.bases.length) {
            qp.placeholder = 'Nenhuma base: rode synth.ps1 -SaveDcp ou implemente na GUI do Vivado';
        }
        qp.onDidTriggerButton(() => { porWns = !porWns; montar(); });
        qp.onDidTriggerItemButton(async e => { if (e.item.base) { await estado.alternarFixa(e.item.base); montar(); } });
        let escolhida: Base | undefined;
        qp.onDidAccept(() => { escolhida = qp.selectedItems[0]?.base; qp.hide(); });
        qp.onDidHide(() => { qp.dispose(); resolve(escolhida); });
        qp.show();
    });
}
