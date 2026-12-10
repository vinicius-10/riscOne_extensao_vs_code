// Aba "Comparação de bases" (J): todas as execuções do synth.ps1 (última linha de cada tag no
// historico.csv) e as implementações da GUI numa tabela com busca, filtros e ordenação, marcando a base
// selecionada; "Usar" seleciona a base e "Relatório" abre o resumo.txt ou o relatório de timing.
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { Base, chaveBase, ler } from '../descoberta';
import { Estado } from '../estado';
import { areaDoUtil, etapasTcl, lerHistorico, LinhaHistorico, resumoDiretivas } from '../parse';
import { dataIso } from '../textos';
import { pagina } from './comum';

export interface LinhaComparacao {
    /** chaveBase, quando há checkpoint (serve para a troca). */
    chave?: string;
    fonte: 'synth' | 'gui';
    nome: string;
    /** synth (só síntese, timing estimado), route, route-max ou impl (GUI). */
    etapa: string;
    programa?: string;
    wns?: number;
    tns?: number;
    fmax?: number;
    luts?: number;
    ffs?: number;
    bram?: number;
    dsp?: number;
    /** "aaaa-mm-dd hh:mm" */
    data: string;
    diretivas?: string;
    relatorio?: string;
    atualNaGui?: boolean;
}

export function linhasComparacao(raiz: string, bases: Base[]): LinhaComparacao[] {
    const synth = path.join(raiz, 'build', 'synth');
    const porTag = new Map<string, LinhaHistorico>();
    for (const h of lerHistorico(ler(path.join(synth, 'historico.csv')))) { porTag.set(h.tag, h); }
    const linhas: LinhaComparacao[] = [];
    for (const [tag, h] of porTag) {
        const b = bases.find(x => x.fonte === 'synth' && x.nome === tag);
        const pasta = path.join(synth, tag);
        const tcl = ler(path.join(pasta, 'run.tcl'));
        const resumo = path.join(pasta, 'resumo.txt');
        linhas.push({
            chave: b && chaveBase(b), fonte: 'synth', nome: tag, etapa: h.etapa, programa: h.programa,
            wns: h.wns, tns: h.tns, fmax: h.fmax, luts: h.luts, ffs: h.ffs, bram: h.bram, dsp: h.dsp, data: h.data,
            diretivas: b?.diretivas ?? (tcl ? resumoDiretivas(etapasTcl(tcl)) : undefined),
            relatorio: fs.existsSync(resumo) ? resumo : undefined,
        });
    }
    for (const b of bases) {
        if (b.fonte === 'synth' && porTag.has(b.nome)) { continue; }
        const area = b.fonte === 'gui' ? areaDoUtil(ler(path.join(path.dirname(b.dcp), 'top_core_utilization_placed.rpt'), 16 * 1024)) : {};
        linhas.push({
            chave: chaveBase(b), fonte: b.fonte, nome: b.nome, etapa: b.fonte === 'gui' ? 'impl' : 'route', programa: b.app,
            wns: b.timing?.wns, tns: b.timing?.tns, fmax: b.timing?.fmax, ...area, data: dataIso(b.data),
            diretivas: b.estrategia ? `${b.estrategia} (${b.diretivas})` : b.diretivas, relatorio: b.relatorio, atualNaGui: b.atualNaGui,
        });
    }
    return linhas;
}

const CORPO = `
<h1>Comparação de bases</h1>
<div class="sub">Última execução de cada tag do <code>synth.ps1</code> (historico.csv) e as implementações da GUI. Clique no cabeçalho para ordenar.</div>
<div class="barra">
  <input id="filtro" type="search" placeholder="Filtrar (tag, programa, diretiva…)" size="34">
  <select id="fonte"><option value="">Todas as fontes</option><option value="synth">synth.ps1</option><option value="gui">GUI</option></select>
  <label><input id="soBases" type="checkbox"> Só as que servem de base</label>
  <span id="contagem" class="sub"></span>
</div>
<table><thead><tr id="cab"></tr></thead><tbody id="corpo"></tbody></table>`;

// Monta a tabela no navegador: filtro, fonte, "só bases" e ordenação ficam no estado do painel.
const SCRIPT = `
const COLS = [
  ['nome', 'Nome'], ['fonte', 'Fonte'], ['etapa', 'Etapa'], ['programa', 'Programa'],
  ['wns', 'WNS (ns)', 1], ['tns', 'TNS (ns)', 1], ['fmax', 'Fmax (MHz)', 1], ['luts', 'LUTs', 1], ['ffs', 'FFs', 1],
  ['bram', 'BRAM', 1], ['dsp', 'DSP', 1], ['data', 'Data'], ['diretivas', 'Diretivas / estratégia'], ['', ''],
];
let dados = { linhas: [], selecionada: undefined };
let st = vscode.getState() || { filtro: '', fonte: '', soBases: false, ordem: 'data', desc: true };
const $ = id => document.getElementById(id);
$('filtro').value = st.filtro; $('fonte').value = st.fonte; $('soBases').checked = st.soBases;
const fmt = (v, casas) => v === undefined || v === null ? '' : casas === undefined ? String(v) : v.toFixed(casas).replace('.', ',');
function salvar() { vscode.setState(st); }
function desenhar() {
  const cab = $('cab'); cab.textContent = '';
  for (const [k, t, num] of COLS) {
    const th = document.createElement('th');
    th.textContent = t + (k && st.ordem === k ? (st.desc ? ' ▼' : ' ▲') : '');
    if (num) th.className = 'num';
    if (k) th.onclick = () => { st.desc = st.ordem === k ? !st.desc : k === 'data' || k === 'wns' || k === 'fmax'; st.ordem = k; salvar(); desenhar(); };
    cab.appendChild(th);
  }
  const f = st.filtro.toLowerCase();
  const ls = dados.linhas.filter(l => (!st.fonte || l.fonte === st.fonte) && (!st.soBases || l.chave)
    && (!f || [l.nome, l.programa, l.etapa, l.diretivas].some(x => (x || '').toLowerCase().includes(f))));
  const k = st.ordem;
  ls.sort((a, b) => {
    const x = a[k], y = b[k];
    if (x === undefined && y === undefined) return 0;
    if (x === undefined) return 1;
    if (y === undefined) return -1;
    const c = typeof x === 'number' ? x - y : String(x).localeCompare(String(y), 'pt-BR', { numeric: true });
    return st.desc ? -c : c;
  });
  $('contagem').textContent = ls.length + ' de ' + dados.linhas.length;
  const corpo = $('corpo'); corpo.textContent = '';
  for (const l of ls) {
    const tr = document.createElement('tr');
    if (l.chave && l.chave === dados.selecionada) tr.className = 'sel';
    const td = (txt, cls) => { const c = document.createElement('td'); c.textContent = txt; if (cls) c.className = cls; tr.appendChild(c); return c; };
    td((l.chave && l.chave === dados.selecionada ? '★ ' : '') + l.nome + (l.atualNaGui ? ' (ativa na GUI)' : ''));
    td(l.fonte === 'gui' ? 'GUI' : 'synth.ps1');
    td(l.etapa + (l.etapa === 'synth' ? ' (estimado)' : ''));
    td(l.programa || '');
    td(fmt(l.wns, 3), 'num ' + (l.wns === undefined ? '' : l.wns >= 0 ? 'ok' : 'erro'));
    td(fmt(l.tns, 3), 'num');
    td(fmt(l.fmax, 1), 'num');
    td(fmt(l.luts), 'num'); td(fmt(l.ffs), 'num'); td(fmt(l.bram), 'num'); td(fmt(l.dsp), 'num');
    td(l.data);
    td(l.diretivas || '', 'quebra');
    const acoes = td('');
    if (l.chave) {
      const b = document.createElement('button'); b.textContent = 'Usar';
      b.title = 'Usar como base do bitstream';
      b.dataset.msg = JSON.stringify({ tipo: 'usar', chave: l.chave }); acoes.appendChild(b);
    }
    if (l.relatorio) {
      const b = document.createElement('button'); b.textContent = 'Relatório'; b.className = 'sec'; b.style.marginLeft = '4px';
      b.dataset.msg = JSON.stringify({ tipo: 'abrir', arquivo: l.relatorio }); acoes.appendChild(b);
    }
    corpo.appendChild(tr);
  }
}
$('filtro').oninput = e => { st.filtro = e.target.value; salvar(); desenhar(); };
$('fonte').onchange = e => { st.fonte = e.target.value; salvar(); desenhar(); };
$('soBases').onchange = e => { st.soBases = e.target.checked; salvar(); desenhar(); };
window.addEventListener('message', e => { dados = e.data; desenhar(); });
vscode.postMessage({ tipo: 'pronto' });
`;

export class PainelComparacao implements vscode.Disposable {
    private painel?: vscode.WebviewPanel;
    private readonly ouvinte: vscode.Disposable;

    constructor(private readonly raiz: string, private readonly estado: Estado) {
        this.ouvinte = estado.onMudou(() => this.enviar());
    }

    dispose() { this.ouvinte.dispose(); this.painel?.dispose(); }

    /** Abre a aba ou traz a que já está aberta. */
    abrir() {
        if (this.painel) { this.painel.reveal(); return; }
        const p = vscode.window.createWebviewPanel('riscv.comparacao', 'Comparação de bases', vscode.ViewColumn.Active, { enableScripts: true });
        p.webview.html = pagina(p.webview, 'Comparação de bases', CORPO, SCRIPT);
        p.webview.onDidReceiveMessage(async (m: { tipo: string; chave?: string; arquivo?: string }) => {
            if (m.tipo === 'pronto') { this.enviar(); }
            else if (m.tipo === 'usar') {
                const b = this.estado.bases.find(x => chaveBase(x) === m.chave);
                if (b) { await this.estado.selecionarBase(b); }
            } else if (m.tipo === 'abrir' && m.arquivo) {
                await vscode.window.showTextDocument(vscode.Uri.file(m.arquivo), { viewColumn: vscode.ViewColumn.Beside });
            }
        });
        p.onDidDispose(() => { this.painel = undefined; });
        this.painel = p;
    }

    private enviar() {
        if (!this.painel) { return; }
        const sel = this.estado.baseSelecionada;
        this.painel.webview.postMessage({ linhas: linhasComparacao(this.raiz, this.estado.bases), selecionada: sel && chaveBase(sel) });
    }
}
