// Leitura das saídas e arquivos de resultado dos scripts do processador (contrato em docs/FLUXO_PROCESSADOR.md).
import * as fs from 'fs';

/** Número com vírgula ou ponto decimal (o PowerShell em pt-BR escreve -5,409). */
export function parseNum(s: string): number {
    return parseFloat(s.trim().replace(',', '.'));
}

/** Formata no padrão pt-BR, com sinal explícito quando pedido. */
export function fmt(n: number, casas = 3, sinal = false): string {
    const t = n.toFixed(casas).replace('.', ',');
    return sinal && n >= 0 ? '+' + t : t;
}

export function lerTexto(arquivo: string): string | undefined {
    try {
        return fs.readFileSync(arquivo, 'utf8').replace(/^﻿/, '');
    } catch {
        return undefined;
    }
}

export interface Timing {
    periodo: number;
    wns: number;
    tns: number;
    fmax: number;
}

/** Linha "Timing:" do resumo.txt do synth.ps1 (§5). */
export function timingDoResumo(texto: string): Timing | undefined {
    const m = /^Timing: periodo ([\d.,]+) ns \| WNS (-?[\d.,]+) ns \| TNS (-?[\d.,]+) ns .*Fmax estimada ([\d.,]+) MHz/m.exec(texto);
    if (!m) { return undefined; }
    return { periodo: parseNum(m[1]), wns: parseNum(m[2]), tns: parseNum(m[3]), fmax: parseNum(m[4]) };
}

/** top_core_timing_summary_routed.rpt da GUI (§7): bloco "Design Timing Summary" e "Clock Summary". */
export function timingDoRpt(texto: string): Timing | undefined {
    const i = texto.indexOf('Design Timing Summary');
    if (i < 0) { return undefined; }
    const num = /^\s*(-?[\d.,]+)\s+(-?[\d.,]+)\s+\d+/m.exec(texto.slice(i));
    if (!num) { return undefined; }
    const wns = parseNum(num[1]);
    const tns = parseNum(num[2]);
    const clk = /\{[\d.,]+ [\d.,]+\}\s+([\d.,]+)/.exec(texto.slice(texto.indexOf('Clock Summary')));
    const periodo = clk ? parseNum(clk[1]) : 10;
    return { periodo, wns, tns, fmax: 1000 / (periodo - wns) }; // mesma conta do synth.ps1

}

/** Linhas de comando Tcl das etapas (run.tcl do synth.ps1 ou top_core.tcl da GUI). */
export function etapasTcl(texto: string): string[] {
    return texto.split(/\r?\n/)
        .map(l => l.trim())
        .filter(l => /^(synth_design|opt_design|place_design|phys_opt_design|route_design)\b/.test(l));
}

/** Resumo curto das diretivas: "place Explore, route Explore, phys_opt". */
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

/** Estratégia e estado de um run no .xpr (só leitura). */
export function runDoXpr(xpr: string, nome: string): { estrategia?: string; atual: boolean } {
    const i = xpr.indexOf(`<Run Id="${nome}"`);
    if (i < 0) { return { atual: false }; }
    const tag = xpr.slice(i, xpr.indexOf('>', i));
    const fim = xpr.indexOf('</Run>', i);
    const corpo = xpr.slice(i, fim < 0 ? undefined : fim);
    const s = /<StratHandle Name="([^"]+)"/.exec(corpo);
    return { estrategia: s?.[1], atual: /State="current"/.test(tag) };
}

// ---- Linhas de console ----

/** build_sw.ps1: "<app>: codigo 1234 B / 4096 B, dados 56 B, dados+bss ate 0x1A0" (§3). */
export const RE_BUILD_SW = /^(\S+): codigo (\d+) B \/ (\d+) B, dados (\d+) B, dados\+bss ate 0x([0-9A-Fa-f]+)/;
/** run_tb.ps1: linha de status por testbench (§4). */
export const RE_TB = /^(tb_\w+)\s+(PASS|FAIL|BUILD|COMPILE|ELAB|SIM)\s*$/;
export const RE_TB_LOG = /^\s{4}log: (.+)$/;
export const RE_TB_RESUMO = /^(\d+)\/(\d+) testbenches passaram/;
/** trocar_programa.ps1 (§6). */
export const RE_BITSTREAM = /^bitstream: (.+\.bit)\b/;
/** Erros para o painel Problemas (§3 e §4). */
export const RE_GCC = /^(.*?):(\d+):(\d+):\s+(warning|error|note):\s+(.*)$/;
export const RE_XVLOG = /^\s*ERROR: \[(VRFC [\d-]+)\] (.*?)\s*\[(.*):(\d+)\]\s*$/;
