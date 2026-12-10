// Cliente da ponte com a GUI do Vivado (tcl/ponte_vivado.tcl, FLUXO §7.1): pedidos por arquivos em
// <raiz>/build/ponte_vivado/, a escolha do caminho para rodar uma implementação (pela ponte, em lote ou
// recusar) e o acompanhamento pelos marcadores da pasta da run. Sem vscode aqui (testado em test/).
import * as cp from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { Batimento, etapaVivado, lerBatimento, linhas } from './parse';

/** Batimento mais velho que isto: a ponte não está respondendo (GUI ocupada, sem projeto ou fechada). */
export const BATIMENTO_FRESCO_MS = 3000;

export function pastaPonte(raiz: string): string {
    return path.join(raiz, 'build', 'ponte_vivado');
}

/** Todos os batimentos da pasta (vivos ou não; quem decide é caminhoDaRun, com os processos). */
export function lerBatimentos(raiz: string): Batimento[] {
    const pasta = pastaPonte(raiz);
    let nomes: string[] = [];
    try { nomes = fs.readdirSync(pasta).filter(n => /^ponte-\d+\.txt$/.test(n)); } catch { return []; }
    const r: Batimento[] = [];
    for (const n of nomes) {
        try {
            const b = lerBatimento(fs.readFileSync(path.join(pasta, n), 'utf8'));
            if (b) { r.push(b); }
        } catch { /* sendo reescrito */ }
    }
    return r;
}

let contador = 0;
const esperar = (ms: number) => new Promise(r => setTimeout(r, ms));

export interface ResultadoPedido {
    texto?: string;
    /** ninguem: nenhuma ponte pegou o pedido (ele foi apagado); sem_resposta: pegou e não respondeu a tempo. */
    falha?: 'ninguem' | 'sem_resposta';
}

/**
 * Faz um pedido à ponte e espera a resposta. Sem ninguém pegar o pedido em `espera` ms, apaga-o: se
 * conseguiu, nenhuma GUI o viu; se ele já não existe, uma ponte o reivindicou (rename) e a resposta vem.
 */
export async function pedir(raiz: string, linha: string, opcoes = { espera: 10000, total: 60000, intervalo: 200 }): Promise<ResultadoPedido> {
    const pasta = pastaPonte(raiz);
    fs.mkdirSync(pasta, { recursive: true });
    // A ponte tira o id do nome (tudo depois de "pedido-"): só dígitos e "-".
    const id = `${Date.now()}-${process.pid}-${contador++}`;
    const pedido = path.join(pasta, `pedido-${id}.txt`), resposta = path.join(pasta, `resposta-${id}.txt`);
    const tmp = path.join(pasta, `pedido-${id}.tmp`);
    fs.writeFileSync(tmp, `${linha}\n`);
    fs.renameSync(tmp, pedido);
    const inicio = Date.now();
    let reivindicado = false;
    for (;;) {
        await esperar(opcoes.intervalo);
        try {
            const texto = fs.readFileSync(resposta, 'utf8');
            try { fs.unlinkSync(resposta); } catch { /* fica para trás, inofensivo */ }
            return { texto };
        } catch { /* ainda não respondeu */ }
        const passou = Date.now() - inicio;
        if (!reivindicado && passou >= opcoes.espera) {
            try {
                fs.unlinkSync(pedido);
                return { falha: 'ninguem' };
            } catch (e) {
                // ENOENT: a ponte renomeou (pegou). EPERM/EBUSY: no meio do rename; tenta de novo no próximo passo.
                if ((e as NodeJS.ErrnoException).code === 'ENOENT') { reivindicado = true; }
            }
        }
        if (passou >= opcoes.total) {
            try { fs.unlinkSync(pedido); } catch { /* já pego */ }
            return { falha: 'sem_resposta' };
        }
    }
}

// ---- Processos do Vivado e escolha do caminho ----

export interface Processo {
    pid: number;
    nome: string;
    linha: string;
}

/** vivado.exe, cmd.exe e cscript.exe com a linha de comando (Get-CimInstance; ~1 s, chamar só ao decidir). */
export function processosVivado(): Promise<Processo[]> {
    return new Promise(resolve => {
        cp.execFile('powershell.exe', ['-NoProfile', '-Command',
            "[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-CimInstance Win32_Process -Filter \"Name='vivado.exe' OR Name='cmd.exe' OR Name='cscript.exe'\" | " +
            'ForEach-Object { "{0}`t{1}`t{2}" -f $_.ProcessId, $_.Name, $_.CommandLine }'],
            { windowsHide: true, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => {
                resolve(err ? [] : lerProcessos(String(stdout)));
            });
    });
}

/** Linhas "pid<TAB>nome<TAB>linha de comando". */
export function lerProcessos(texto: string): Processo[] {
    return linhas(texto).map(l => l.split('\t')).filter(c => c.length >= 3 && /^\d+$/.test(c[0]))
        .map(c => ({ pid: Number(c[0]), nome: c[1].toLowerCase(), linha: c.slice(2).join('\t') }));
}

/** Para comparar caminhos: barras "/", sem repetidas, minúsculas. */
const normalizar = (s: string) => s.replace(/\\/g, '/').replace(/\/{2,}/g, '/').toLowerCase();

/** GUI do Vivado: vivado.exe sem -mode batch nem -mode tcl (a do menu Iniciar vem sem -mode). */
export function ehGui(p: Processo): boolean {
    return p.nome === 'vivado.exe' && !/\s-mode\s+(batch|tcl)\b/i.test(p.linha);
}

/** Pasta da run no projeto (o Dir= do .xpr é sempre o padrão $PRUNDIR/<run> neste projeto). */
export function pastaDaRun(xpr: string, run: string): string {
    return path.join(path.dirname(xpr), `${path.basename(xpr, '.xpr')}.runs`, run);
}

/** Processos que rodam a run: o cmd.exe do runme.bat e o cscript do rundef.js (o taskkill /T neles leva o resto). */
export function processosDaRun(procs: Processo[], xpr: string, run: string): Processo[] {
    const pasta = normalizar(pastaDaRun(xpr, run)) + '/';
    return procs.filter(p => {
        const l = normalizar(p.linha);
        return l.includes(`${pasta}runme.bat`) || l.includes(`${pasta}rundef.js`);
    });
}

export type Caminho =
    | { tipo: 'ponte'; pid: number }
    | { tipo: 'lote' }
    | { tipo: 'recusa'; motivo: 'ja_rodando' | 'duas_guis' | 'gui_sem_ponte' | 'ponte_ocupada'; pids: number[] };

/**
 * Como rodar `run` do projeto `xpr` (FLUXO §7.1): um processo já roda o runme.bat dela → recusa; duas
 * pontes no projeto → recusa; GUI sem ponte (não dá para saber o projeto dela) → recusa; ponte com
 * batimento velho → ocupada; uma ponte viva → ponte; nenhuma GUI → lote. Batimento de pid que não é uma
 * GUI viva é de uma GUI fechada e não conta.
 */
export function caminhoDaRun(procs: Processo[], batimentos: Batimento[], xpr: string, run: string, agora: number): Caminho {
    const rodando = processosDaRun(procs, xpr, run);
    if (rodando.length) { return { tipo: 'recusa', motivo: 'ja_rodando', pids: rodando.map(p => p.pid) }; }
    const projeto = normalizar(xpr);
    const vivas: number[] = [], ocupadas: number[] = [], semPonte: number[] = [];
    for (const g of procs.filter(ehGui)) {
        const b = batimentos.find(x => x.pid === g.pid);
        if (!b) { semPonte.push(g.pid); }
        else if (normalizar(b.projeto) !== projeto) { continue; }   // GUI com a ponte em outro projeto
        else if (agora - b.hora <= BATIMENTO_FRESCO_MS) { vivas.push(g.pid); }
        else { ocupadas.push(g.pid); }
    }
    if (vivas.length + ocupadas.length >= 2) { return { tipo: 'recusa', motivo: 'duas_guis', pids: [...vivas, ...ocupadas] }; }
    if (semPonte.length) { return { tipo: 'recusa', motivo: 'gui_sem_ponte', pids: semPonte }; }
    if (ocupadas.length) { return { tipo: 'recusa', motivo: 'ponte_ocupada', pids: ocupadas }; }
    if (vivas.length) { return { tipo: 'ponte', pid: vivas[0] }; }
    return { tipo: 'lote' };
}

// ---- Acompanhamento pela pasta da run ----

/**
 * Fim da run pelos marcadores do Vivado com data a partir de `desde`: .vivado.end.rst (terminou) ou
 * .vivado.error.rst (falhou). O reset_run apaga os da execução anterior; a data confere mesmo assim.
 */
export function fimDaRun(pastaRun: string, desde: number): 'ok' | 'erro' | undefined {
    const depois = (nome: string) => {
        try { return fs.statSync(path.join(pastaRun, nome)).mtimeMs >= desde - 2000; } catch { return false; }
    };
    return depois('.vivado.error.rst') ? 'erro' : depois('.vivado.end.rst') ? 'ok' : undefined;
}

/** Etapa (último "Command:") e hora da última escrita do runme.log, se ele é desta execução. */
export function etapaDaRun(pastaRun: string, desde: number): { etapa?: string; atividade?: number } {
    const arquivo = path.join(pastaRun, 'runme.log');
    try {
        const st = fs.statSync(arquivo);
        if (st.mtimeMs < desde - 2000) { return {}; }
        const tam = Math.min(st.size, 256 * 1024);
        const buf = Buffer.alloc(tam);
        const fd = fs.openSync(arquivo, 'r');
        try { fs.readSync(fd, buf, 0, tam, st.size - tam); } finally { fs.closeSync(fd); }
        let etapa: string | undefined;
        for (const l of linhas(buf.toString('utf8'))) { etapa = etapaVivado(l) ?? etapa; }
        return { etapa, atividade: st.mtimeMs };
    } catch { return {}; }
}

// ---- Carregar a ponte na GUI ----

/** Comando do Tcl Console que carrega a ponte (caminho com /, entre chaves por causa de espaços). */
export function comandoPonte(arquivo: string): string {
    return `source {${arquivo.replace(/\\/g, '/')}}`;
}

/**
 * Vivado_init.tcl com a linha que carrega a ponte, trocando a de uma ponte antiga (outro caminho, como o
 * da pasta de uma versão anterior da extensão). Undefined se ele já está certo.
 */
export function initComPonte(texto: string, arquivo: string): string | undefined {
    const linha = `catch {${comandoPonte(arquivo)}}`;
    const outras = linhas(texto).filter(l => !/ponte_vivado\.tcl/i.test(l));
    while (outras.length && !outras[outras.length - 1].trim()) { outras.pop(); }
    const novo = [...outras, linha, ''].join('\r\n');
    return novo.replace(/\r/g, '') === texto.replace(/\r/g, '') ? undefined : novo;
}
