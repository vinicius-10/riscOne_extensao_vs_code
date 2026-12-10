// Formatação usada na barra de status, nas árvores, nas buscas e nas notificações (padrão pt-BR).
import { Ocupacao, Timing } from './parse';

/** -0.2244 → "-0,224"; com sinal, 0.05 → "+0,050". */
export function fmt(n: number, casas = 3, sinal = false): string {
    const t = n.toFixed(casas).replace('.', ',');
    return sinal && n >= 0 ? '+' + t : t;
}

/** "WNS +0,047 ns ✓ · 100,5 MHz" */
export function textoTiming(t?: Timing): string {
    if (!t) { return 'timing desconhecido'; }
    return `WNS ${fmt(t.wns, 3, true)} ns ${t.wns >= 0 ? '✓' : '✗'} · ${fmt(t.fmax, 1)} MHz`;
}

export function dataCurta(d: Date): string {
    return d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

/** Porcentagens de IMEM e DMEM; a DMEM conta dados+bss (a pilha desce do fim até eles). */
export function porcentagens(o: Ocupacao): { imem: number; dmem: number } {
    return { imem: Math.round((100 * o.codigo) / o.imem), dmem: Math.round((100 * o.fimDados) / o.dmem) };
}

/** "IMEM 3% · DMEM 0%", com ⚠ a partir de 90%. */
export function textoOcupacao(o: Ocupacao): string {
    const p = porcentagens(o);
    const m = (nome: string, v: number) => `${v >= 90 ? '⚠ ' : ''}${nome} ${v}%`;
    return `${m('IMEM', p.imem)} · ${m('DMEM', p.dmem)}`;
}

/** Detalhe da ocupação para tooltips. */
export function textoOcupacaoLongo(o: Ocupacao): string {
    return `código ${o.codigo} de ${o.imem} B na IMEM; dados+bss até 0x${o.fimDados.toString(16).toUpperCase()} ` +
        `de ${o.dmem} B na DMEM (a pilha desce do fim)`;
}

/** "2026-12-09 21:48", o formato do historico.csv (ordena como texto). */
export function dataIso(d: Date): string {
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
