// Roteiro de integração da F1, rodado dentro do VS Code (Extension Development Host) pelo
// --extensionTestsPath, com a pasta do processador aberta. Roda scripts de verdade (segundos a ~1 min;
// nenhuma síntese) e confere o estado do executor de jobs. Relatório em $RISCV_RELATORIO.
// Uso: test/integracao/rodar.ps1
import { strict as assert } from 'assert';
import * as cp from 'child_process';
import * as fs from 'fs';
import * as vscode from 'vscode';
import type { JobRunner, JobSpec } from '../../src/jobs';
import { erroBuildSw, ocupacaoBuildSw, resultadoRunTb } from '../../src/parse';

const relatorio: string[] = [];
const anotar = (s: string) => { relatorio.push(s); console.log(s); };
const esperar = (ms: number) => new Promise(r => setTimeout(r, ms));
/** RISCV_PAUSA=<s>: pausa entre as etapas e no fim, para olhar a barra de status e a saída. */
const pausa = () => esperar(Number(process.env.RISCV_PAUSA ?? 0) * 1000);

async function etapa(nome: string, fn: () => Promise<void>) {
    const t0 = Date.now();
    try {
        await fn();
        anotar(`OK    ${nome} (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
        await pausa();
    } catch (e) {
        anotar(`FALHA ${nome}: ${(e as Error).message}`);
        throw e;
    }
}

/** PIDs descendentes de um processo (para conferir o cancelamento). */
function descendentes(pid: number): number[] {
    const saida = cp.execFileSync('powershell.exe', ['-NoProfile', '-Command',
        'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) $($_.Name)" }'],
        { encoding: 'utf8', windowsHide: true });
    const filhos = new Map<number, number[]>();
    for (const l of saida.split(/\r?\n/)) {
        const [p, pai] = l.trim().split(' ').map(Number);
        if (p && pai !== undefined) { filhos.set(pai, [...(filhos.get(pai) ?? []), p]); }
    }
    const todos: number[] = [];
    const pilha = [pid];
    while (pilha.length) {
        const p = pilha.pop()!;
        for (const f of filhos.get(p) ?? []) { todos.push(f); pilha.push(f); }
    }
    return todos;
}

const vivo = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

export async function run(): Promise<void> {
    try {
        const ext = vscode.extensions.getExtension('vinicius-10.riscv-tcc')!;
        const api = (await ext.activate()) as { jobs: JobRunner } | undefined;
        const jobs = api!.jobs;
        const detect: JobSpec = {
            script: 'scripts/programar_placa.ps1', args: ['-Detect'], vivado: true, ferramentas: ['vivado'], log: 'build/placa/vivado.log',
        };

        await etapa('ativa com a pasta do processador', async () => {
            assert.ok(api, 'activate não devolveu o executor (raiz não encontrada?)');
        });

        await etapa('build_sw leds: código 0 e ocupação', async () => {
            const r = await jobs.run({ script: 'software/build_sw.ps1', args: ['leds'], vivado: false, ferramentas: ['gcc'], problemas: 'gcc' });
            assert.equal(r.codigo, 0);
            const o = r.linhas.map(ocupacaoBuildSw).find(x => x);
            assert.equal(o?.app, 'leds');
            assert.equal(jobs.ultimo?.nome, 'build_sw');
            anotar(`      ocupação: código ${o!.codigo}/${o!.imem} B, dados até 0x${o!.fimDados.toString(16)} de ${o!.dmem} B`);
        });

        await etapa('build_sw de programa inexistente: erro claro', async () => {
            const r = await jobs.run({ script: 'software/build_sw.ps1', args: ['nao_existe'], vivado: false, ferramentas: ['gcc'] });
            assert.equal(r.codigo, 1);
            assert.equal(erroBuildSw(r.linhas.join('\n'))?.tipo, 'app');
        });

        await etapa('ferramenta ausente: job não inicia', async () => {
            const c = vscode.workspace.getConfiguration('riscv');
            await c.update('gccBin', 'D:\\nao\\existe', vscode.ConfigurationTarget.Global);
            try {
                const r = await jobs.run({ script: 'software/build_sw.ps1', args: ['leds'], vivado: false, ferramentas: ['gcc'] });
                assert.equal(r.naoIniciado, true);
            } finally {
                await c.update('gccBin', undefined, vscode.ConfigurationTarget.Global);
            }
        });

        await etapa('run_tb tb_alu tb_decoder: etapa = testbench atual (linha incompleta)', async () => {
            const vistas = new Set<string>();
            const p = jobs.run({ script: 'scripts/run_tb.ps1', args: ['tb_alu', 'tb_decoder'], vivado: false, ferramentas: ['xsim'], problemas: 'xvlog' });
            const espiar = setInterval(() => { const e = jobs.ativos[0]?.etapa; if (e) { vistas.add(e); } }, 200);
            const r = await p;
            clearInterval(espiar);
            anotar(`      etapas vistas: ${[...vistas].join(', ') || '(nenhuma)'}`);
            assert.equal(r.codigo, 0);
            assert.deepEqual(resultadoRunTb(r.linhas.join('\n')).resumo, { passaram: 2, total: 2 });
        });

        await etapa('fila do Vivado: segundo job espera, sai da fila ao cancelar; etapa pelo vivado.log', async () => {
            const etapas = new Set<string>();
            const a = jobs.run(detect);
            const b = jobs.run(detect);
            await esperar(500);
            assert.equal(jobs.ativos.length, 1, 'um job do Vivado rodando');
            assert.equal(jobs.fila.length, 1, 'o segundo na fila');
            jobs.cancelar(jobs.fila[0]);
            const rb = await b;
            assert.equal(rb.cancelado, true);
            assert.equal(jobs.fila.length, 0);
            const espiar = setInterval(() => { const e = jobs.ativos[0]?.etapa; if (e) { etapas.add(e); } }, 300);
            const ra = await a;
            clearInterval(espiar);
            anotar(`      etapas vistas: ${[...etapas].join(', ') || '(nenhuma)'}; código ${ra.codigo}`);
            assert.ok(ra.codigo === 0 || ra.codigo === 3, `código ${ra.codigo}`);
            assert.ok(etapas.has('open_hw_manager') || etapas.has('connect_hw_server'), 'etapa lida do vivado.log');
        });

        await etapa('cancelar job do Vivado mata a árvore de processos', async () => {
            const p = jobs.run(detect);
            await esperar(8000);
            const job = jobs.ativos[0];
            assert.ok(job?.proc?.pid);
            const arvore = descendentes(job.proc!.pid!);
            anotar(`      árvore antes de cancelar: ${arvore.length} processos`);
            assert.ok(arvore.length > 0);
            jobs.cancelar(job);
            const r = await p;
            assert.equal(r.cancelado, true);
            await esperar(2000);
            const restantes = arvore.filter(vivo);
            assert.deepEqual(restantes, [], `processos vivos depois do cancelamento: ${restantes.join(', ')}`);
        });

        await etapa('estimativa de duração guardada por script', async () => {
            assert.ok(jobs.estimativa('build_sw') !== undefined);
            assert.ok(jobs.estimativa('programar_placa') !== undefined);
        });
    } finally {
        if (process.env.RISCV_RELATORIO) { fs.writeFileSync(process.env.RISCV_RELATORIO, relatorio.join('\n') + '\n'); }
    }
}
