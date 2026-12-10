// Descritor do processador (processador.json na raiz; mudança 5 do plano): nome, versão do contrato com
// os scripts, módulo top, memórias e pastas padrão. A extensão só lê. Sem vscode aqui (testado em test/).

export interface Memoria {
    palavras?: number;
    arquivo?: string;
    pilhaMinima?: number;
}

export interface Descritor {
    nome?: string;
    descricao?: string;
    /** Versão do contrato (SemVer), ver docs/FLUXO_PROCESSADOR.md. */
    contrato: string;
    top?: string;
    memorias?: Record<string, Memoria>;
    pastas?: { projetoVivado?: string; apps?: string };
}

/** Versão do contrato que esta extensão entende. */
export const CONTRATO_EXTENSAO = '1.8.0';
/** Scripts de antes do descritor (09/12/2026) seguem o contrato 1.0.0. */
export const CONTRATO_SEM_DESCRITOR = '1.0.0';

type Versao = [number, number, number];

export function versao(s: string): Versao | undefined {
    const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(s.trim());
    return m ? [+m[1], +m[2], +m[3]] : undefined;
}

/** Texto do processador.json → descritor, ou o motivo de não servir. */
export function lerDescritor(texto: string): { descritor?: Descritor; erro?: string } {
    let d: unknown;
    try {
        d = JSON.parse(texto.charCodeAt(0) === 0xfeff ? texto.slice(1) : texto);
    } catch (e) {
        return { erro: `JSON inválido (${(e as Error).message})` };
    }
    if (typeof d !== 'object' || d === null || Array.isArray(d)) { return { erro: 'o conteúdo não é um objeto JSON' }; }
    const o = d as Record<string, unknown>;
    if (typeof o.contrato !== 'string') { return { erro: 'falta o campo "contrato" (versão do contrato, ex.: "1.0.0")' }; }
    if (!versao(o.contrato)) { return { erro: `"contrato" não é uma versão MAIOR.MENOR.CORREÇÃO: "${o.contrato}"` }; }
    return { descritor: o as unknown as Descritor };
}

/**
 * MAIOR diferente do da extensão bloqueia tudo (os scripts mudaram de um jeito incompatível). MENOR
 * maior que o da extensão é compatível (só acrescenta); MENOR menor desativa os recursos que dependem
 * dele (ver `temRecurso`).
 */
export function situacaoContrato(contrato: string): { bloqueado: boolean; motivo?: string } {
    const s = versao(contrato), e = versao(CONTRATO_EXTENSAO)!;
    if (!s) { return { bloqueado: true, motivo: `versão do contrato inválida: "${contrato}"` }; }
    if (s[0] !== e[0]) {
        return {
            bloqueado: true,
            motivo: `os scripts do processador seguem o contrato ${contrato} e esta extensão entende o ${e[0]}.x ` +
                `(${s[0] > e[0] ? 'atualize a extensão' : 'os scripts são mais antigos que a extensão'})`,
        };
    }
    return { bloqueado: false };
}

/** O recurso que precisa do contrato `minimo` existe nos scripts com o contrato `contrato`? */
export function temRecurso(contrato: string, minimo: string): boolean {
    const s = versao(contrato), m = versao(minimo);
    if (!s || !m || s[0] !== m[0]) { return false; }
    return s[1] > m[1] || (s[1] === m[1] && s[2] >= m[2]);
}

/**
 * Base sintetizada com memórias de outro tamanho que o do processador.json (contrato 1.8.0): o motivo de
 * não servir para trocar o programa. Sem o tamanho da base (bases de antes da 1.8.0, implementações da
 * GUI) ou sem o do descritor, nada a dizer.
 */
export function diferencaMemorias(base: { imem: number; dmem: number } | undefined, descritor: Descritor | undefined): string | undefined {
    if (!base) { return undefined; }
    const dif = (['imem', 'dmem'] as const)
        .filter(m => typeof descritor?.memorias?.[m]?.palavras === 'number' && descritor.memorias[m].palavras !== base[m])
        .map(m => `${m.toUpperCase()} ${base[m]} palavras na base, ${descritor!.memorias![m].palavras} no processador.json`);
    return dif.length ? dif.join('; ') : undefined;
}
