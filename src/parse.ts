// Leitura das saídas e dos arquivos de resultado dos scripts do processador.
// Funções puras (sem vscode), testadas com saídas reais em test/fixtures/. Contrato: docs/FLUXO_PROCESSADOR.md.

// ---- Texto ----

/** Número com vírgula ou ponto decimal (o PowerShell em pt-BR escreve -5,409; o Vivado, -5.409). */
export function parseNum(s: string): number {
    return parseFloat(s.trim().replace(',', '.'));
}

/** Tira o BOM do começo (o historico.csv é UTF-8 com BOM). */
export function semBom(texto: string): string {
    return texto.charCodeAt(0) === 0xfeff ? texto.slice(1) : texto;
}

/** Bytes 0x80–0xFF da página de código 850 (OEM do Windows em pt-BR). */
const CP850_ALTO =
    'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐' +
    '└┴┬├─┼ãÃ╚╔╩╦╠═╬¤ðÐÊËÈıÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµþÞÚÛÙýÝ¯´­±‗¾¶§÷¸°¨·¹³²■ ';

/**
 * Saída de um powershell.exe filho: com stdout redirecionado, o PowerShell 5.1 escreve na página OEM
 * (CP850 em pt-BR), não em UTF-8. Um byte por caractere, então dá para decodificar pedaço por pedaço.
 */
export function decodificarCp850(buf: Uint8Array): string {
    let s = '';
    for (const b of buf) { s += b < 0x80 ? String.fromCharCode(b) : CP850_ALTO[b - 0x80]; }
    return s;
}

/** Linhas de uma saída com CRLF, LF ou os dois misturados (o PowerShell mistura). */
export function linhas(texto: string): string[] {
    return texto.split(/\r?\n/);
}

/**
 * Mensagem de um erro do PowerShell (Write-Error ou NativeCommandError) na saída de um script.
 * O PowerShell quebra a mensagem em até 120 colunas (num espaço, num hífen ou no meio da palavra) sem
 * acrescentar nada, então juntar as linhas sem separador devolve o texto original. A mensagem vai da
 * linha "<origem> : <mensagem>" até a linha de posição ("No <script>:<linha> caractere:<col>" em
 * pt-BR, "At ... char:" em inglês). Num NativeCommandError a origem é o powershell.exe filho e a
 * mensagem começa com o "<script>.ps1 : " dele, que também é tirado.
 */
export function erroPowerShell(texto: string): string | undefined {
    const ls = linhas(texto);
    const pos = ls.findIndex(l => /^(No|At) .+:\d+ (caractere|char):\d+/.test(l));
    if (pos < 0) { return undefined; }
    let ini = pos - 1;
    while (ini >= 0 && !ls[ini].includes(' : ')) { ini--; }
    if (ini < 0) { return undefined; }
    const junto = ls.slice(ini, pos).join('');
    return junto.slice(junto.indexOf(' : ') + 3).replace(/^\S+\.ps1 : /, '').trim();
}

// ---- build_sw.ps1 (§3) ----

export interface Ocupacao {
    app: string;
    /** Bytes de código e tamanho da IMEM. */
    codigo: number;
    imem: number;
    /** Bytes de .rodata + .data. */
    dados: number;
    /** Fim de dados+bss (a pilha desce do fim da DMEM até aqui). */
    fimDados: number;
    /** Tamanho da DMEM ("pilha a partir de 0x400"). */
    dmem: number;
}

const RE_OCUPACAO = /^(\S+): codigo (\d+) B \/ (\d+) B, dados (\d+) B, dados\+bss ate 0x([0-9A-Fa-f]+) \(pilha a partir de 0x([0-9A-Fa-f]+)\)/;

/** Linha de sucesso do build_sw: "<app>: codigo 124 B / 4096 B, dados 4 B, dados+bss ate 0x0 (pilha a partir de 0x400)". */
export function ocupacaoBuildSw(linha: string): Ocupacao | undefined {
    const m = RE_OCUPACAO.exec(linha);
    if (!m) { return undefined; }
    return {
        app: m[1], codigo: +m[2], imem: +m[3], dados: +m[4],
        fimDados: parseInt(m[5], 16), dmem: parseInt(m[6], 16),
    };
}

export type TipoErroBuild = 'imem' | 'dmem' | 'pilha' | 'app' | 'compilacao' | 'outro';

/** Motivo da falha do build_sw, para uma mensagem clara (a do PowerShell vem quebrada e cheia de ruído). */
export function erroBuildSw(texto: string): { tipo: TipoErroBuild; mensagem: string } | undefined {
    // O ligador recusa antes da conferência do script quando a seção passa do link.ld.
    const ld = /will not fit in region `(IMEM|DMEM)'/.exec(texto);
    if (ld) {
        return ld[1] === 'IMEM'
            ? { tipo: 'imem', mensagem: 'o código não cabe na IMEM (o ligador recusou a seção .text)' }
            : { tipo: 'dmem', mensagem: 'os dados não cabem na DMEM (o ligador recusou a seção)' };
    }
    const ps = erroPowerShell(texto);
    let m: RegExpExecArray | null;
    if (ps && (m = /codigo \((\d+) B\) nao cabe na IMEM \((\d+) B\)/.exec(ps))) {
        return { tipo: 'imem', mensagem: `o código (${m[1]} B) não cabe na IMEM (${m[2]} B)` };
    }
    if (ps && (m = /dados\+bss ate 0x([0-9A-Fa-f]+) deixam menos de (\d+) B para a pilha \(DMEM = (\d+) B\)/.exec(ps))) {
        return { tipo: 'pilha', mensagem: `dados+bss vão até 0x${m[1]} e deixam menos de ${m[2]} B para a pilha (DMEM de ${m[3]} B)` };
    }
    if (ps && (m = /Programa nao encontrado: (.+?) \(use -List\)/.exec(ps))) {
        return { tipo: 'app', mensagem: `programa não encontrado: ${m[1]}` };
    }
    if (linhas(texto).some(l => RE_GCC.exec(l)?.[4] === 'error')) {
        return { tipo: 'compilacao', mensagem: 'erro de compilação (ver o painel Problemas)' };
    }
    return ps ? { tipo: 'outro', mensagem: ps } : undefined;
}

// ---- run_tb.ps1 (§4) ----

export type StatusTb = 'PASS' | 'FAIL' | 'BUILD' | 'COMPILE' | 'ELAB' | 'SIM';

export type LinhaRunTb =
    | { tipo: 'status'; nome: string; status: StatusTb }
    | { tipo: 'detalhe'; texto: string }
    | { tipo: 'log'; caminho: string }
    | { tipo: 'resumo'; passaram: number; total: number };

/** Uma linha do console do run_tb.ps1. */
export function linhaRunTb(linha: string): LinhaRunTb | undefined {
    let m: RegExpExecArray | null;
    if ((m = /^(tb_\w+)\s+(PASS|FAIL|BUILD|COMPILE|ELAB|SIM)\s*$/.exec(linha))) {
        return { tipo: 'status', nome: m[1], status: m[2] as StatusTb };
    }
    if ((m = /^ {4}log: (.+)$/.exec(linha))) { return { tipo: 'log', caminho: m[1].trim() }; }
    if ((m = /^ {4}(\S.*)$/.exec(linha))) { return { tipo: 'detalhe', texto: m[1].trimEnd() }; }
    if ((m = /^(\d+)\/(\d+) testbenches passaram\s*$/.exec(linha))) {
        return { tipo: 'resumo', passaram: +m[1], total: +m[2] };
    }
    return undefined;
}

export interface ResultadoTb {
    nome: string;
    status: StatusTb;
    detalhes: string[];
    log?: string;
}

/**
 * Console inteiro do run_tb.ps1. Sem resumo = o script parou no meio (até o contrato 1.0.0, o build_sw
 * falhando dentro de um tb_program abortava o script com NativeCommandError, sem o status BUILD; desde
 * o 1.1.0 sai BUILD com o erro nos detalhes).
 */
export function resultadoRunTb(texto: string): { tbs: ResultadoTb[]; resumo?: { passaram: number; total: number } } {
    const tbs: ResultadoTb[] = [];
    let resumo: { passaram: number; total: number } | undefined;
    for (const l of linhas(texto)) {
        const r = linhaRunTb(l);
        const atual = tbs[tbs.length - 1];
        if (r?.tipo === 'status') { tbs.push({ nome: r.nome, status: r.status, detalhes: [] }); }
        else if (r?.tipo === 'detalhe' && atual) { atual.detalhes.push(r.texto); }
        else if (r?.tipo === 'log' && atual) { atual.log = r.caminho; }
        else if (r?.tipo === 'resumo') { resumo = { passaram: r.passaram, total: r.total }; }
    }
    return { tbs, resumo };
}

// ---- trocar_programa.ps1 (§6) ----

export interface ResultadoTroca {
    base?: string;
    bitstream?: string;
    /** Tempo do Vivado (troca + write_bitstream), em segundos. */
    segundosVivado?: number;
}

export function resultadoTroca(texto: string): ResultadoTroca {
    const r: ResultadoTroca = {};
    for (const l of linhas(texto)) {
        let m: RegExpExecArray | null;
        if ((m = /^base: (.+\.dcp)\s*$/.exec(l))) { r.base = m[1]; }
        else if ((m = /^bitstream: (.+\.bit)\s*$/.exec(l))) { r.bitstream = m[1]; }
        else if ((m = /^Vivado \(troca[^)]*\): ([\d.,]+) s\s*$/.exec(l))) { r.segundosVivado = parseNum(m[1]); }
    }
    return r;
}

// ---- programar_placa.ps1 (§8) ----

export interface ResultadoPlaca {
    /** Linha "SEM_PLACA ..." (código 3). */
    semPlaca?: string;
    alvo?: string;
    dispositivo?: string;
    /** -Detect -Rapido (contrato 1.3.0): "adaptador USB\VID_0403&PID_6010\<série> (Digilent USB Device)". */
    adaptador?: string;
    bitstream?: string;
    /** "placa encontrada (15,8 s)" ou "placa gravada (... s)". */
    concluido?: 'encontrada' | 'gravada';
    segundos?: number;
}

export function resultadoPlaca(texto: string): ResultadoPlaca {
    const r: ResultadoPlaca = {};
    for (const l of linhas(texto)) {
        let m: RegExpExecArray | null;
        if ((m = /^SEM_PLACA (.+?)\s*$/.exec(l))) { r.semPlaca = m[1]; }
        else if ((m = /^alvo (.+?)\s*$/.exec(l))) { r.alvo = m[1]; }
        else if ((m = /^dispositivo (.+?)\s*$/.exec(l))) { r.dispositivo = m[1]; }
        else if ((m = /^adaptador (.+?)\s*$/.exec(l))) { r.adaptador = m[1]; }
        else if ((m = /^bitstream: (.+\.bit) \(/.exec(l))) { r.bitstream = m[1]; }
        else if ((m = /^placa (encontrada|gravada) \(([\d.,]+) s\)/.exec(l))) {
            r.concluido = m[1] as 'encontrada' | 'gravada';
            r.segundos = parseNum(m[2]);
        }
    }
    return r;
}

// ---- Registro de execução build/execucoes/<script>-<pid>.json (§13, contrato 1.4.0) ----

export interface Execucao {
    script: string;
    args: string[];
    pid: number;
    inicio: Date;
    /** vivado.log que o script escreve (etapa do indicador), se houver. */
    log?: string;
    /** Só quando o script terminou. */
    fim?: Date;
    codigo?: number;
}

/**
 * Texto de um registro → execução. O script escreve o arquivo inteiro no começo e no fim: lido no meio
 * da escrita ele pode vir vazio ou cortado, e aí devolve undefined (ler de novo no próximo aviso).
 */
export function lerExecucao(texto: string): Execucao | undefined {
    let o: Record<string, unknown>;
    try { o = JSON.parse(semBom(texto)); } catch { return undefined; }
    if (!o || typeof o.script !== 'string' || typeof o.pid !== 'number' || typeof o.inicio !== 'string') { return undefined; }
    const inicio = new Date(o.inicio);
    if (isNaN(inicio.getTime())) { return undefined; }
    const e: Execucao = { script: o.script, args: Array.isArray(o.args) ? o.args.map(String) : [], pid: o.pid, inicio };
    if (typeof o.log === 'string' && o.log) { e.log = o.log; }
    if (typeof o.fim === 'string' && !isNaN(new Date(o.fim).getTime())) { e.fim = new Date(o.fim); }
    if (typeof o.codigo === 'number') { e.codigo = o.codigo; }
    return e;
}

// ---- synth.ps1 (§5) e implementações da GUI (§7) ----

export interface Timing {
    periodo: number;
    wns: number;
    tns: number;
    fmax: number;
}

/** Linha "Timing:" do resumo.txt do synth.ps1. */
export function timingDoResumo(texto: string): Timing | undefined {
    const m = /^Timing: periodo ([\d.,]+) ns \| WNS (-?[\d.,]+) ns \| TNS (-?[\d.,]+) ns .*Fmax estimada ([\d.,]+) MHz/m.exec(texto);
    if (!m) { return undefined; }
    return { periodo: parseNum(m[1]), wns: parseNum(m[2]), tns: parseNum(m[3]), fmax: parseNum(m[4]) };
}

/** Linha "memorias imem=<palavras> dmem=<palavras>" do resumo.txt (contrato 1.8.0): o tamanho com que a base foi sintetizada. */
export function memoriasDoResumo(texto: string): { imem: number; dmem: number } | undefined {
    const m = /^memorias imem=(\d+) dmem=(\d+)\s*$/m.exec(texto);
    return m ? { imem: +m[1], dmem: +m[2] } : undefined;
}

/**
 * top_core_timing_summary_routed.rpt da GUI: primeira linha numérica depois de "Design Timing Summary"
 * (WNS, TNS) e o período do relógio em "Clock Summary". Fmax com a mesma conta do synth.ps1.
 */
export function timingDoRpt(texto: string): Timing | undefined {
    const i = texto.indexOf('Design Timing Summary');
    if (i < 0) { return undefined; }
    const num = /^\s*(-?[\d.]+)\s+(-?[\d.]+)\s+\d+/m.exec(texto.slice(i));
    if (!num) { return undefined; }
    const wns = parseNum(num[1]);
    const tns = parseNum(num[2]);
    const j = texto.indexOf('Clock Summary');
    const clk = j < 0 ? null : /\{[\d.]+ [\d.]+\}\s+([\d.]+)/.exec(texto.slice(j));
    if (!clk) { return undefined; }
    const periodo = parseNum(clk[1]);
    return { periodo, wns, tns, fmax: 1000 / (periodo - wns) };
}

export interface Area {
    luts?: number;
    ffs?: number;
    bram?: number;
    dsp?: number;
}

/** Área de uma impl_N: top_core_utilization_placed.rpt (primeira linha de cada recurso na tabela). */
export function areaDoUtil(texto: string): Area {
    const v = (nome: string) => {
        const m = new RegExp(`^\\|\\s*${nome}\\s*\\|\\s*([\\d.]+)\\s*\\|`, 'm').exec(texto);
        return m ? parseNum(m[1]) : undefined;
    };
    return { luts: v('Slice LUTs'), ffs: v('Slice Registers'), bram: v('Block RAM Tile'), dsp: v('DSPs') };
}

/** Comandos das etapas no Tcl (run.tcl do synth.ps1 ou top_core.tcl da GUI), sem os argumentos de arquivo. */
export function etapasTcl(texto: string): string[] {
    return linhas(texto)
        .map(l => l.trim())
        .filter(l => /^(synth_design|opt_design|place_design|phys_opt_design|route_design)\b/.test(l));
}

/** Resumo curto das diretivas: "opt Explore, place Explore, phys_opt Explore, route Explore". */
export function resumoDiretivas(etapas: string[]): string {
    const partes: string[] = [];
    for (const l of etapas) {
        const etapa = l.split(/\s/)[0].replace('_design', '');
        const d = /-directive\s+(\S+)/.exec(l);
        if (d) { partes.push(`${etapa} ${d[1]}`); }
        else if (etapa === 'phys_opt') { partes.push('phys_opt'); }
    }
    return partes.length ? [...new Set(partes)].join(', ') : 'diretivas padrão';
}

/** Estratégia e estado de um run no .xpr (só leitura). State="current" = implementação ativa na GUI. */
export interface ImplXpr {
    nome: string;
    estrategia?: string;
    /** Descrição da estratégia no .xpr (em inglês, do Vivado). */
    descricao?: string;
    atual: boolean;
}

/** Implementações declaradas no .xpr (`<Run ... Type="Ft2:EntireDesign">`), com ou sem checkpoint, na ordem do arquivo. */
export function implsDoXpr(xpr: string): ImplXpr[] {
    const r: ImplXpr[] = [];
    for (const m of xpr.matchAll(/<Run Id="([^"]+)" Type="Ft2:EntireDesign"[^>]*>/g)) {
        const d = /\sDescription="([^"]*)"/.exec(m[0])?.[1]
            ?.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
        r.push({ nome: m[1], ...runDoXpr(xpr, m[1]), descricao: d || undefined });
    }
    return r;
}

export function runDoXpr(xpr: string, nome: string): { estrategia?: string; atual: boolean } {
    const i = xpr.indexOf(`<Run Id="${nome}"`);
    if (i < 0) { return { atual: false }; }
    const tag = xpr.slice(i, xpr.indexOf('>', i));
    const fim = xpr.indexOf('</Run>', i);
    const corpo = xpr.slice(i, fim < 0 ? undefined : fim);
    const s = /<StratHandle Name="([^"]+)"/.exec(corpo);
    return { estrategia: s?.[1], atual: /\sState="current"/.test(tag) };
}

export interface LinhaHistorico {
    data: string;
    tag: string;
    programa: string;
    /** synth | route | route-max */
    etapa: string;
    wns?: number;
    tns?: number;
    fmax?: number;
    luts?: number;
    ffs?: number;
    bram?: number;
    dsp?: number;
    latches?: number;
}

/** build/synth/historico.csv: UTF-8 com BOM, campos entre aspas, vírgula decimal. */
export function lerHistorico(texto: string): LinhaHistorico[] {
    const [cab, ...resto] = linhas(semBom(texto)).filter(l => l.trim());
    if (!cab) { return []; }
    const col = camposCsv(cab);
    return resto.map(l => {
        const v = camposCsv(l);
        const c = (nome: string) => v[col.indexOf(nome)] ?? '';
        const n = (nome: string) => { const x = parseNum(c(nome)); return isNaN(x) ? undefined : x; };
        return {
            data: c('Data'), tag: c('Tag'), programa: c('Programa'), etapa: c('Etapa'),
            wns: n('WNS'), tns: n('TNS'), fmax: n('Fmax_MHz'),
            luts: n('LUTs'), ffs: n('FFs'), bram: n('BRAM'), dsp: n('DSP'), latches: n('Latches'),
        };
    });
}

/** Campos de uma linha CSV com aspas (vírgula dentro das aspas faz parte do valor). */
function camposCsv(linha: string): string[] {
    const campos: string[] = [];
    let atual = '', aspas = false;
    for (let i = 0; i < linha.length; i++) {
        const ch = linha[i];
        if (aspas) {
            if (ch === '"' && linha[i + 1] === '"') { atual += '"'; i++; }
            else if (ch === '"') { aspas = false; }
            else { atual += ch; }
        } else if (ch === '"') { aspas = true; }
        else if (ch === ',') { campos.push(atual); atual = ''; }
        else { atual += ch; }
    }
    campos.push(atual);
    return campos;
}

// ---- vivado.log (indicador de atividade) ----

/**
 * Etapa do Vivado numa linha do vivado.log enquanto ele cresce: "Command: <comando>" (impresso quando o
 * comando roda de fato) e os comandos do Hardware Manager ecoados no nível de cima do Tcl ("# open_hw_manager").
 * As linhas "#     comando" (com recuo) são eco de um bloco if que pode nem rodar, e ficam de fora.
 */
export function etapaVivado(linha: string): string | undefined {
    const m = /^Command: (\w+)/.exec(linha) ?? /^# (open_hw_manager|connect_hw_server|open_hw_target)\b/.exec(linha);
    return m?.[1];
}

// ---- Painel Problemas (§3 e §4) ----

/** gcc: "arquivo:linha:coluna: error|warning|note: mensagem" (caminho do Windows, com o "D:" no começo). */
export const RE_GCC = /^\s*(.*?):(\d+):(\d+):\s+(warning|error|note):\s+(.*)$/;
/** xvlog: "ERROR: [VRFC 10-2989] mensagem [D:/.../arquivo.sv:linha]". */
export const RE_XVLOG = /^\s*ERROR: \[(VRFC [\d-]+)\] (.*?)\s*\[(.*):(\d+)\]\s*$/;

// ---- Ponte com a GUI do Vivado (FLUXO §7.1) ----

/** ponte-<pid>.txt: "pid N", "projeto <dir>/<nome>.xpr", "hora <ms>". */
export interface Batimento {
    pid: number;
    projeto: string;
    hora: number;
}

export function lerBatimento(texto: string): Batimento | undefined {
    const campo = (nome: string) => new RegExp(`^${nome} (.+)$`, 'm').exec(texto)?.[1].trim();
    const pid = Number(campo('pid')), hora = Number(campo('hora')), projeto = campo('projeto');
    return pid && hora && projeto ? { pid, projeto, hora } : undefined;
}

/** run_info da ponte e do rodar_run.tcl: `<run> status {<STATUS>} progress <N>% needs_refresh <0|1>`. */
export interface RunInfo {
    run: string;
    status: string;
    progresso: number;
    desatualizada: boolean;
}

export function runsDaResposta(texto: string): RunInfo[] {
    return [...texto.matchAll(/(\S+) status \{([^}]*)\} progress (\d+)%? needs_refresh (\S+)/g)]
        .map(m => ({ run: m[1], status: m[2], progresso: Number(m[3]), desatualizada: m[4] !== '0' }));
}

/** Resposta da ponte (`ok ...` / `erro <codigo> ...`) ou a linha `RESULTADO ...` do rodar_run.tcl. */
export interface RespostaPonte {
    ok: boolean;
    /** Código do erro: ja_rodando, synth_desatualizado, run_invalido, run_inexistente, comando_desconhecido, tcl, falhou. */
    codigo?: string;
    texto: string;
    runs: RunInfo[];
}

export function respostaPonte(texto: string): RespostaPonte {
    const t = texto.trim();
    const erro = /^erro (\S+)/.exec(t);
    return { ok: /^ok\b/.test(t), codigo: erro?.[1], texto: t, runs: runsDaResposta(t) };
}

/** Última linha `RESULTADO ...` da saída do rodar_run.tcl. */
export function resultadoLote(linhasSaida: string[]): RespostaPonte | undefined {
    const l = [...linhasSaida].reverse().find(x => /^RESULTADO /.test(x));
    return l ? respostaPonte(l.slice('RESULTADO '.length)) : undefined;
}
