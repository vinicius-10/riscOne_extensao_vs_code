// Roteiro de integração, rodado dentro do VS Code (Extension Development Host) pelo
// --extensionTestsPath, com a pasta do processador aberta. Roda scripts de verdade (segundos a ~2 min;
// nada é gravado na placa) e confere o executor de jobs (F1) e o estado do uso diário (F2), os painéis
// (F3) e a integração com os scripts novos (F4). Relatório em $RISCV_RELATORIO; RISCV_ETAPAS=f1, f2, f3
// ou f4 roda só uma parte. A f5 (Nova base: uma síntese real de ~6 min) e a f6 (implementações da GUI
// rodadas pela extensão, em lote e pela ponte numa GUI aberta aqui: ~20 min) só rodam quando pedidas.
// Uso: test/integracao/rodar.ps1 [-Etapas f2]
import { strict as assert } from 'assert';
import * as cp from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { avisosDeCaminho } from '../../src/arvores';
import { lerDescritor, temRecurso } from '../../src/descritor';
import type { Api } from '../../src/extension';
import type { JobSpec } from '../../src/jobs';
import { linhasComparacao } from '../../src/painel/comparacao';
import { ambiente, projetoVivado } from '../../src/config';
import { erroBuildSw, ocupacaoBuildSw, respostaPonte, resultadoLote, resultadoRunTb } from '../../src/parse';
import { BATIMENTO_FRESCO_MS, caminhoDaRun, ehGui, lerBatimentos, pastaPonte, pedir, processosDaRun, processosVivado } from '../../src/ponte';

const relatorio: string[] = [];
const anotar = (s: string) => { relatorio.push(s); console.log(s); };
const esperar = (ms: number) => new Promise(r => setTimeout(r, ms));
/** Espera a condição (de 200 em 200 ms) ou falha com a mensagem. */
async function ate(cond: () => boolean, ms: number, msg: string) {
    const t0 = Date.now();
    while (!cond()) {
        if (Date.now() - t0 > ms) { throw new Error(msg); }
        await esperar(200);
    }
}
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

const detect: JobSpec = {
    script: 'scripts/programar_placa.ps1', args: ['-Detect'], vivado: true, ferramentas: ['vivado'], log: 'build/placa/vivado.log',
};

export async function run(): Promise<void> {
    let api: Api | undefined;
    try {
        const ext = vscode.extensions.getExtension('vinicius-10.riscv-tcc')!;
        api = (await ext.activate()) as Api | undefined;
        const pedidas = process.env.RISCV_ETAPAS?.split(',').filter(p => p) ?? [];
        const parte = (p: string) => pedidas.includes(p) || (!pedidas.length && !['f5', 'f6'].includes(p));

        await etapa('ativa com a pasta do processador', async () => {
            assert.ok(api, 'activate não devolveu o executor (raiz não encontrada?)');
        });

        if (parte('f1')) { await f1(); }
        if (parte('f2')) { await f2(); }
        if (parte('f3')) { await f3(); }
        if (parte('f4')) { await f4(); }
        if (parte('f5')) { await f5(); }
        if (parte('f6')) { await f6(); }
    } finally {
        if (process.env.RISCV_RELATORIO) { fs.writeFileSync(process.env.RISCV_RELATORIO, relatorio.join('\n') + '\n'); }
    }

    async function f1() {
        const jobs = api!.jobs;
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

        await etapa('run_tb com o build_sw falhando: BUILD, segue e imprime o resumo (contrato 1.1.0)', async () => {
            const json = path.join(vscode.workspace.workspaceFolders![0].uri.fsPath, 'processador.json');
            const contrato = fs.existsSync(json) ? lerDescritor(fs.readFileSync(json, 'utf8')).descritor?.contrato : undefined;
            if (!contrato || !temRecurso(contrato, '1.1.0')) { anotar(`      pulada: contrato ${contrato ?? '1.0.0 (sem descritor)'}`); return; }
            const r = await jobs.run({ script: 'scripts/run_tb.ps1', args: ['tb_program', 'tb_alu', '-App', 'nao_existe'], vivado: false, ferramentas: ['xsim', 'gcc'], problemas: 'xvlog' });
            const res = resultadoRunTb(r.linhas.join('\n'));
            assert.equal(r.codigo, 1);
            assert.deepEqual(res.tbs.map(t => [t.nome, t.status]), [['tb_program', 'BUILD'], ['tb_alu', 'PASS']]);
            assert.match(res.tbs[0].detalhes[0], /^Programa nao encontrado: /);
            assert.deepEqual(res.resumo, { passaram: 1, total: 2 });
            anotar(`      contrato ${contrato}; detalhe: ${res.tbs[0].detalhes[0]}`);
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
    }

    async function f2() {
        const { jobs, estado, acoes, testes } = api!;
        const raiz = vscode.workspace.workspaceFolders![0].uri.fsPath;

        await etapa('descoberta: programas e bases das duas fontes', async () => {
            assert.ok(estado.apps.includes('leds') && estado.apps.includes('selftest'), `apps: ${estado.apps.join(', ')}`);
            const synth = estado.bases.filter(b => b.fonte === 'synth'), gui = estado.bases.filter(b => b.fonte === 'gui');
            anotar(`      ${estado.apps.length} programas; bases: ${synth.length} do synth.ps1, ${gui.length} da GUI (ativa: ${gui.find(b => b.atualNaGui)?.nome ?? '?'})`);
            assert.ok(synth.length > 0 && gui.length > 0);
            assert.ok(estado.bases.some(b => b.timing), 'timing lido de alguma base');
        });

        await etapa('compilar leds pela ação: build registrado com a ocupação', async () => {
            assert.equal(await acoes.compilar('leds'), true);
            const b = estado.builds.get('leds');
            assert.ok(b?.ok && b.ocupacao, 'build ok com ocupação');
        });

        await etapa('compilar programa inexistente: build registrado com a mensagem clara', async () => {
            assert.equal(await acoes.compilar('nao_existe'), false);
            const b = estado.builds.get('nao_existe');
            anotar(`      mensagem: ${b?.erro}`);
            assert.match(b?.erro ?? '', /programa não encontrado/);
        });

        await etapa('simular selftest: tb_program passa (compilado antes)', async () => {
            const r = await testes.simular('selftest');
            assert.deepEqual(r, { tb_program: 'passou' });
            assert.ok(estado.builds.get('selftest')?.ok, 'build do selftest registrado');
        });

        await etapa('simular programa inexistente: tb_program com erro, sem rodar o run_tb', async () => {
            const r = await testes.simular('nao_existe');
            assert.deepEqual(r, { tb_program: 'erro' });
            assert.equal(jobs.ultimo?.nome, 'build_sw');
        });

        await etapa('aba Testing: lista do run_tb -List; tb_alu e tb_decoder passam', async () => {
            await testes.descobrir();
            const itens: vscode.TestItem[] = [];
            testes.ctrl.items.forEach(i => itens.push(i));
            anotar(`      ${itens.length} testbenches; tb_program: "${testes.ctrl.items.get('tb_program')?.description}"`);
            assert.ok(itens.length >= 10);
            const alvo = itens.filter(i => i.id === 'tb_alu' || i.id === 'tb_decoder');
            const r = await testes.rodar(new vscode.TestRunRequest(alvo), new vscode.CancellationTokenSource().token);
            assert.deepEqual(r, { tb_alu: 'passou', tb_decoder: 'passou' });
        });

        await etapa('modo, app ativo e base selecionada', async () => {
            const modo = estado.modo;
            await estado.alternarModo();
            assert.notEqual(estado.modo, modo);
            await estado.alternarModo();
            await estado.definirAppAtivo('leds');
            assert.equal(estado.appAtivo, 'leds');
            const base = estado.bases.find(b => b.fonte === 'synth' && b.nome === 'sem_atrib_base');
            assert.ok(base, 'base sem_atrib_base (a usada na F0)');
            await estado.selecionarBase(base!);
            assert.equal(estado.baseSelecionada?.nome, 'sem_atrib_base');
        });

        await etapa('gerar bitstream de leds com a base selecionada (compila antes; sem gravar)', async () => {
            const inicio = Date.now();
            const bit = await acoes.gerarBitstream('leds');
            assert.ok(bit, 'trocar_programa devolveu o bitstream');
            assert.equal(path.resolve(bit!).toLowerCase(), path.join(raiz, 'build', 'programa', 'leds', 'top_core.bit').toLowerCase());
            assert.ok(fs.statSync(bit!).mtimeMs >= inicio - 2000, '.bit novo');
        });

        await etapa('placa: -Detect atualiza o estado', async () => {
            await acoes.detectarPlaca();
            anotar(`      placa: ${estado.placa.situacao}${estado.placa.detalhe ? ` (${estado.placa.detalhe})` : ''}`);
            assert.ok(['ok', 'nao-encontrada'].includes(estado.placa.situacao));
        });
    }

    async function f3() {
        const { jobs, estado, acoes } = api!;
        const raiz = vscode.workspace.workspaceFolders![0].uri.fsPath;
        const abas = () => vscode.window.tabGroups.all.flatMap(g => g.tabs.map(t => t.label));

        await etapa('comparação: historico.csv + implementações da GUI, com área', async () => {
            const ls = linhasComparacao(raiz, estado.bases);
            const synth = ls.filter(l => l.fonte === 'synth'), gui = ls.filter(l => l.fonte === 'gui');
            anotar(`      ${ls.length} linhas: ${synth.length} tags do synth.ps1 (${synth.filter(l => l.chave).length} com checkpoint), ${gui.length} da GUI`);
            assert.ok(synth.length >= 10 && gui.length > 0);
            const impl6 = gui.find(l => l.nome === 'impl_6');
            assert.ok(impl6?.luts && impl6.wns !== undefined && impl6.atualNaGui, 'impl_6 com área, timing e ativa');
            assert.ok(synth.some(l => l.etapa === 'synth') || synth.some(l => l.etapa.startsWith('route')));
        });

        await etapa('abas "Comparação de bases" e "Último job"', async () => {
            await vscode.commands.executeCommand('riscv.compararBases');
            await esperar(500);
            assert.ok(abas().includes('Comparação de bases'), `abas: ${abas().join(', ')}`);
            assert.equal(await acoes.compilar('leds'), true);
            await vscode.commands.executeCommand('riscv.verUltimoJob');
            await esperar(500);
            assert.ok(abas().includes('Último job'), `abas: ${abas().join(', ')}`);
            assert.equal(jobs.ultimo?.nome, 'build_sw');
            assert.ok(jobs.ultimo?.linhas.length, 'linhas do último job guardadas');
        });
    }

    async function f4() {
        const { jobs, estado, acoes, execucoes } = api!;
        const raiz = vscode.workspace.workspaceFolders![0].uri.fsPath;
        const contrato = lerDescritor(fs.readFileSync(path.join(raiz, 'processador.json'), 'utf8')).descritor!.contrato;
        assert.ok(temRecurso(contrato, '1.4.0'), `a F4 precisa do contrato 1.4.0 (processador em ${contrato})`);
        const powershell = (args: string[]) => cp.spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ...args],
            { cwd: raiz, windowsHide: true, stdio: 'ignore' });

        await etapa('caminhos: os scripts usam a pasta dos programas configurada (RISCV_PASTA_APPS)', async () => {
            const copia = path.join(os.tmpdir(), 'riscv-apps-f4');
            fs.rmSync(copia, { recursive: true, force: true });
            fs.cpSync(path.join(raiz, 'software', 'apps', 'leds'), path.join(copia, 'so_na_copia_f4'), { recursive: true });
            const c = vscode.workspace.getConfiguration('riscv');
            // No workspace: o .vscode/settings.json do processador (se existir) vence a configuração global.
            const antes = c.inspect<string>('pastaApps')?.workspaceValue;
            try {
                await c.update('pastaApps', copia, vscode.ConfigurationTarget.Workspace);
                assert.deepEqual(avisosDeCaminho(raiz, contrato), []);
                const lista = await jobs.run({ script: 'software/build_sw.ps1', args: ['-List'], vivado: false, ferramentas: ['gcc'] });
                assert.deepEqual(lista.linhas.map(l => l.trim()).filter(l => l), ['so_na_copia_f4']);
                const r = await jobs.run({ script: 'software/build_sw.ps1', args: ['so_na_copia_f4'], vivado: false, ferramentas: ['gcc'] });
                assert.equal(r.codigo, 0);
                await ate(() => estado.apps.includes('so_na_copia_f4'), 3000, 'a lista de programas não acompanhou a configuração');
            } finally {
                await c.update('pastaApps', antes, vscode.ConfigurationTarget.Workspace);
                fs.rmSync(copia, { recursive: true, force: true });
                fs.rmSync(path.join(raiz, 'software', 'build', 'so_na_copia_f4'), { recursive: true, force: true });
            }
        });

        await etapa('placa pelo USB: -Detect -Rapido fora da fila, em poucos segundos', async () => {
            const ultimo = jobs.ultimo;
            const t0 = Date.now();
            const u = await acoes.placaNoUsb();
            const seg = (Date.now() - t0) / 1000;
            anotar(`      código ${u?.codigo} em ${seg.toFixed(1)} s: ${u?.placa.adaptador ?? u?.placa.semPlaca}`);
            assert.ok(u && [0, 3].includes(u.codigo));
            assert.ok(seg < 10);
            assert.equal(jobs.ultimo, ultimo, 'a consulta não passa pela fila nem pela saída');
            estado.definirPlaca('nao-verificada');
            await acoes.conferirUsb();
            assert.equal(estado.placa.situacao, u!.codigo === 0 ? 'conectada' : 'nao-encontrada');
        });

        await etapa('job rodado fora da extensão: run_tb tb_alu aparece no indicador e o fim chega', async () => {
            const p = powershell([path.join(raiz, 'scripts', 'run_tb.ps1'), 'tb_alu']);
            await ate(() => execucoes.rodando.some(r => r.exec.pid === p.pid), 15000, 'o run_tb do terminal não apareceu');
            const r = execucoes.rodando.find(x => x.exec.pid === p.pid)!;
            assert.equal(r.exec.script, 'run_tb');
            assert.equal(execucoes.vivadoRodando(), false);
            await ate(() => execucoes.ultimo?.script === 'run_tb' && !execucoes.rodando.length, 60000, 'o fim do run_tb não chegou');
            assert.deepEqual([execucoes.ultimo!.situacao, execucoes.ultimo!.codigo], ['terminou', 0]);
        });

        await etapa('Vivado rodando fora da extensão segura a fila; morto, vira "interrompido"', async () => {
            const p = powershell([path.join(raiz, 'scripts', 'programar_placa.ps1'), '-Detect']);
            await ate(() => execucoes.vivadoRodando(), 15000, 'o -Detect do terminal não apareceu');
            const nosso = jobs.run(detect);
            await esperar(500);
            assert.equal(jobs.fila.length, 1, 'o job da extensão espera o Vivado de fora');
            cp.execFileSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { windowsHide: true });
            await ate(() => execucoes.ultimo?.script === 'programar_placa', 10000, 'a morte do -Detect de fora não foi notada');
            assert.equal(execucoes.ultimo!.situacao, 'interrompido');
            await ate(() => jobs.fila.length === 0, 5000, 'a fila não andou depois do job de fora');
            const r = await nosso;
            anotar(`      job da extensão depois do de fora: código ${r.codigo}`);
            assert.ok([0, 3].includes(r.codigo));
        });
    }

    async function f5() {
        const { jobs, estado, acoes } = api!;
        const raiz = vscode.workspace.workspaceFolders![0].uri.fsPath;
        const contrato = lerDescritor(fs.readFileSync(path.join(raiz, 'processador.json'), 'utf8')).descritor!.contrato;
        assert.ok(temRecurso(contrato, '1.6.0'), `a F5 precisa do contrato 1.6.0 (processador em ${contrato})`);
        const tag = 'integracao_f5';
        const pasta = path.join(raiz, 'build', 'synth', tag);
        const antes = estado.baseSelecionada;

        try {
            await etapa('nova base: synth.ps1 -Bitstream com leds (síntese real) e selecionada', async () => {
                const inicio = Date.now();
                const base = await acoes.criarBase('leds', tag, [], true);
                assert.ok(base, `a base não saiu (último job: código ${jobs.ultimo?.codigo})`);
                anotar(`      ${jobs.ultimo?.spec.args.join(' ')}: código ${jobs.ultimo?.codigo} em ${Math.round(jobs.ultimo!.segundos)} s; ` +
                    `WNS ${base!.timing?.wns} ns`);
                assert.deepEqual([base!.app, path.dirname(base!.bit!).toLowerCase()], ['leds', pasta.toLowerCase()]);
                assert.ok(fs.statSync(base!.bit!).mtimeMs >= inicio && fs.existsSync(path.join(pasta, 'top_core_routed.dcp')));
                assert.ok(base!.timing, 'timing lido do resumo.txt');
                await ate(() => estado.baseSelecionada?.nome === tag && !!estado.baseSelecionada.bit, 5000, 'a base nova não ficou selecionada');
            });

            await etapa('comparação: a base nova com checkpoint entre as do synth.ps1', async () => {
                const ls = linhasComparacao(raiz, estado.bases).filter(l => l.fonte === 'synth');
                anotar(`      ${ls.filter(l => l.chave).length} tags do synth.ps1 com checkpoint`);
                assert.ok(ls.find(l => l.nome === tag)?.chave, 'a tag nova aparece com checkpoint');
            });

            await etapa('gravar uma base sem .bit no disco: erro do programar_placa -Base, sem gravar', async () => {
                const falsa = { ...estado.baseSelecionada!, nome: 'nao_existe_f5', bit: path.join(raiz, 'build', 'synth', 'nao_existe_f5', 'top_core.bit') };
                const usb = await acoes.placaNoUsb();
                if (usb?.codigo !== 0) { anotar('      pulada: a placa não está no USB (o aviso modal pararia o roteiro)'); return; }
                await acoes.gravarBase(falsa);
                assert.deepEqual(jobs.ultimo?.spec.args, ['-Base', 'nao_existe_f5']);
                assert.equal(jobs.ultimo?.codigo, 1);
                assert.ok(jobs.ultimo?.linhas.join(' ').includes('rode synth.ps1 -Tag nao_existe_f5 -Bitstream'));
            });
        } finally {
            if (antes) { await estado.selecionarBase(antes); }
            fs.rmSync(pasta, { recursive: true, force: true });
        }
    }
    /**
     * Implementações da GUI rodadas pela extensão (rodarImplGui), com o Vivado de verdade. Com a GUI
     * fechada: lote com o Vivado ocupado (recusa), lote até o fim, lote cancelado no meio (sem órfãos) e
     * rodado de novo. Depois abre uma GUI com a ponte (processo deste roteiro, fechado no fim): sem ponte
     * ainda (recusa), run pela ponte até o fim e run morta por fora no meio. Runs rápidas por padrão
     * (RISCV_IMPL_LOTE, RISCV_IMPL_CANCELAR, RISCV_IMPL_PONTE). Nunca força o synth_1 desatualizado.
     */
    async function f6() {
        const { jobs, estado, acoes } = api!;
        const raiz = vscode.workspace.workspaceFolders![0].uri.fsPath;
        const xpr = projetoVivado(raiz)!;
        const raizPonte = path.dirname(path.dirname(xpr));
        const runLote = process.env.RISCV_IMPL_LOTE ?? 'impl_33';
        const runCancelar = process.env.RISCV_IMPL_CANCELAR ?? 'impl_9';
        const runPonte = process.env.RISCV_IMPL_PONTE ?? 'impl_20';
        const t0 = Date.now();
        // Synth desatualizado: não força (rodaria o synth_1 de novo e resetaria as outras implementações).
        let synthDesatualizado = false;
        (acoes as unknown as { confirmarSynth: () => Promise<boolean> }).confirmarSynth = async () => { synthDesatualizado = true; return false; };
        // Mensagens da extensão: anotadas e respondidas sem botão (nada fica esperando um clique).
        const msgs: string[] = [];
        const w = vscode.window as unknown as Record<string, unknown>;
        const nomes = ['showInformationMessage', 'showWarningMessage', 'showErrorMessage'];
        const originais = nomes.map(n => w[n]);
        try {
            for (const n of nomes) { w[n] = (texto: string) => { msgs.push(`${n.slice(4, -7)}: ${texto}`); return Promise.resolve(undefined); }; }
        } catch { /* objeto congelado: segue sem anotar */ }
        anotar(`      mensagens ${w.showWarningMessage === originais[1] ? 'NÃO ' : ''}capturadas`);
        const novas = (desde: number) => msgs.slice(desde).join(' | ') || '(nenhuma)';

        /**
         * Processos do Vivado abertos por esta f6: criados depois do início, com o projeto, o rodar_run ou
         * a ponte na linha de comando, ou filhos de um deles (o vrs.exe da GUI). Os PIDs ficam guardados
         * para achar os filhos depois que o pai morre. Os de outra sessão (worktrees) ficam de fora.
         */
        const nossos = new Set<number>();
        const meus = () => {
            const saida = cp.execFileSync('powershell.exe', ['-NoProfile', '-Command',
                '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-CimInstance Win32_Process | ' +
                'ForEach-Object { "$($_.ProcessId)`t$($_.ParentProcessId)`t$($_.CreationDate.ToString(\'o\'))`t$($_.Name)`t$($_.CommandLine)" }'],
                { encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
            const procs = saida.split(/\r?\n/).filter(l => l.trim()).map(l => {
                const [pid, pai, criado, nome, ...linha] = l.split('\t');
                return { pid: Number(pid), pai: Number(pai), criado: Date.parse(criado), nome, linha: linha.join('\t') };
            }).filter(p => p.criado >= t0 && !/worktrees/i.test(p.linha));
            const marca = /processador_riscV\.(xpr|runs)|rodar_run|ponte_vivado/i;
            for (let mudou = true; mudou;) {
                mudou = false;
                for (const p of procs) {
                    if (!nossos.has(p.pid) && (nossos.has(p.pai) || (/^(vivado|vrs|cmd|cscript)\.exe$/i.test(p.nome) && marca.test(p.linha)))) { nossos.add(p.pid); mudou = true; }
                }
            }
            return procs.filter(p => nossos.has(p.pid) && /^(vivado|vrs|cmd|cscript|loader)\.exe$/i.test(p.nome));
        };
        const daRun = async (run: string) => processosDaRun(await processosVivado(), xpr, run);
        /** rodarImplGui com espião: caminho e etapas vistos, e um limite de tempo. */
        async function rodar(run: string, minutos: number) {
            const vistos = new Set<string>();
            const espiar = setInterval(() => {
                const r = estado.rodandoImpl;
                if (r) { vistos.add(`${r.via}${r.etapa ? ':' + r.etapa : ''}`); }
            }, 500);
            let limite: NodeJS.Timeout | undefined;
            try {
                const base = await Promise.race([acoes.rodarImplGui(run),
                    new Promise<never>((_, falhar) => { limite = setTimeout(() => falhar(new Error(`${run} não terminou em ${minutos} min`)), minutos * 60000); })]);
                return { base, vistos: [...vistos] };
            } finally { clearInterval(espiar); clearTimeout(limite); }
        }
        const conferirBase = (run: string, base: Awaited<ReturnType<typeof acoes.rodarImplGui>>, inicio: number) => {
            assert.ok(base, `${run} não virou base${synthDesatualizado ? ' (synth_1 desatualizado: não forçado)' : ''}; mensagens: ${novas(0)}`);
            assert.deepEqual([base!.fonte, base!.nome], ['gui', run]);
            assert.ok(base!.data.getTime() >= inicio - 2000, 'checkpoint de antes da execução');
            assert.equal(estado.rodandoImpl, undefined, 'o "Rodando" ficou na árvore');
            anotar(`      ${run}: WNS ${base!.timing?.wns} ns`);
        };

        let gui: cp.ChildProcess | undefined;
        try {
            await etapa('f6: GUI fechada e nenhuma run de teste rodando (pré-condição)', async () => {
                const procs = await processosVivado();
                assert.deepEqual(procs.filter(ehGui).map(p => p.pid), [], 'feche a GUI do Vivado antes da f6');
                for (const r of [runLote, runCancelar, runPonte]) { assert.deepEqual(processosDaRun(procs, xpr, r), [], `${r} já está rodando`); }
                assert.equal(caminhoDaRun(procs, lerBatimentos(raizPonte), xpr, runLote, Date.now()).tipo, 'lote');
            });

            await etapa('lote com um job do Vivado rodando: recusa, sem entrar na fila', async () => {
                const m = msgs.length;
                const detectar = jobs.run(detect);
                await ate(() => jobs.ativos.some(j => j.spec.vivado), 10000, 'o -Detect não começou');
                const base = await acoes.rodarImplGui(runLote);
                assert.equal(base, undefined);
                assert.equal(estado.rodandoImpl, undefined);
                assert.ok(!jobs.fila.length && jobs.ativos.length === 1, 'entrou na fila');
                anotar(`      ${novas(m)}`);
                assert.ok(msgs.slice(m).some(x => x.includes('ocupado')), 'sem o aviso de ocupado');
                await detectar;
            });

            await etapa(`lote: ${runLote} roda num Vivado em lote e vira base`, async () => {
                const m = msgs.length, inicio = Date.now();
                const { base, vistos } = await rodar(runLote, 20);
                anotar(`      vistos: ${vistos.join(', ')}; ${novas(m)}`);
                conferirBase(runLote, base, inicio);
                const u = jobs.ultimo!;
                assert.ok(path.isAbsolute(u.spec.script) && u.spec.script.endsWith(path.join('tcl', 'rodar_run.ps1')));
                assert.equal(resultadoLote(u.linhas)?.ok, true, `sem RESULTADO ok na saída (código ${u.codigo})`);
                anotar(`      job: código ${u.codigo} em ${Math.round(u.segundos)} s; ${u.linhas.filter(l => l.startsWith('RESULTADO')).join(' ')}`);
                assert.ok(vistos.some(v => v.startsWith('lote:')), 'a etapa da run não apareceu');
                assert.deepEqual(await daRun(runLote), []);
            });

            await etapa(`lote cancelado no meio (${runCancelar}): sem Vivado nem runme órfão`, async () => {
                const m = msgs.length;
                const p = acoes.rodarImplGui(runCancelar);
                await ate(() => estado.rodandoImpl?.etapa?.startsWith('place') === true || (estado.rodandoImpl?.etapa ?? '').startsWith('phys'), 10 * 60000,
                    'a run não chegou ao place');
                const antes = await daRun(runCancelar);
                anotar(`      no place: runme ${antes.map(x => `${x.pid} ${x.nome}`).join(', ')}; meus: ${meus().map(x => `${x.pid} ${x.nome}`).join(', ')}`);
                jobs.cancelar(jobs.ativos.find(j => j.spec.vivado)!);
                assert.equal(await p, undefined);
                await esperar(10000);
                const sobra = await daRun(runCancelar);
                const outros = meus().filter(x => !sobra.some(s => s.pid === x.pid));
                anotar(`      ${novas(m)}; depois de 10 s: runme ${sobra.map(x => x.pid).join(', ') || 'nenhum'}; ` +
                    `meus: ${outros.map(x => `${x.pid} ${x.nome}`).join(', ') || 'nenhum'}`);
                for (const x of [...sobra, ...outros]) { cp.spawnSync('taskkill', ['/T', '/F', '/PID', String(x.pid)], { windowsHide: true }); }
                assert.deepEqual(sobra.map(x => x.pid), [], 'o runme da run sobrou depois do cancelar');
                assert.deepEqual(outros.map(x => `${x.pid} ${x.nome}`), [], 'Vivado do lote sobrou depois do cancelar');
                assert.ok(msgs.slice(m).some(x => x.includes('cancelado')), 'sem o aviso de cancelado');
            });

            await etapa(`lote de novo depois do cancelar (${runCancelar}): reseta e roda até o fim`, async () => {
                const m = msgs.length, inicio = Date.now();
                const { base, vistos } = await rodar(runCancelar, 20);
                anotar(`      vistos: ${vistos.slice(0, 3).join(', ')}…; ${novas(m)}`);
                conferirBase(runCancelar, base, inicio);
            });

            const pasta = path.join(raiz, 'build', 'ponte_vivado', 'gui');
            fs.mkdirSync(pasta, { recursive: true });
            const bin = ambiente(raiz).VIVADO_BIN!;
            const ponteTcl = path.join(__dirname, '..', '..', '..', 'tcl', 'ponte_vivado.tcl').replace(/\\/g, '/');

            await etapa('GUI abrindo, ainda sem a ponte: recusa (gui_sem_ponte), não roda em lote', async () => {
                gui = cp.spawn('cmd.exe', ['/c', path.join(bin, 'vivado.bat'), '-mode', 'gui', '-nojournal', '-nolog', '-source', ponteTcl, xpr.replace(/\\/g, '/')],
                    { cwd: pasta, detached: true, stdio: 'ignore', windowsHide: false });
                anotar(`      GUI aberta pelo roteiro: cmd ${gui.pid}`);
                nossos.add(gui.pid!);
                let c: ReturnType<typeof caminhoDaRun> | undefined;
                const t = Date.now();
                while (Date.now() - t < 120000) {
                    const procs = await processosVivado();
                    if (procs.some(ehGui)) { c = caminhoDaRun(procs, lerBatimentos(raizPonte), xpr, runPonte, Date.now()); break; }
                    await esperar(500);
                }
                anotar(`      caminho com a GUI abrindo: ${JSON.stringify(c)}`);
                assert.equal(c?.tipo === 'recusa' && c.motivo, 'gui_sem_ponte');
            });

            await etapa('GUI com a ponte: batimento fresco do projeto, caminho = ponte', async () => {
                await ate(() => lerBatimentos(raizPonte).some(b => Date.now() - b.hora <= BATIMENTO_FRESCO_MS), 5 * 60000, 'a ponte não deu batimento');
                const c = caminhoDaRun(await processosVivado(), lerBatimentos(raizPonte), xpr, runPonte, Date.now());
                assert.equal(c.tipo, 'ponte', JSON.stringify(c));
                const r = await pedir(raizPonte, `estado ${runPonte}`);
                anotar(`      ${r.texto?.trim().replace(/\r?\n/g, ' | ')}`);
            });

            await etapa(`ponte: ${runPonte} roda na GUI e vira base`, async () => {
                const m = msgs.length, inicio = Date.now();
                const { base, vistos } = await rodar(runPonte, 30);
                anotar(`      vistos: ${vistos.slice(0, 4).join(', ')}…; ${novas(m)}`);
                conferirBase(runPonte, base, inicio);
                assert.ok(vistos.every(v => v.startsWith('ponte')), 'não foi pela ponte');
            });

            await etapa(`ponte: run morta por fora no meio (${runLote}): a extensão percebe e solta`, async () => {
                const m = msgs.length;
                const p = rodar(runLote, 8);
                await ate(() => estado.rodandoImpl?.via === 'ponte', 30000, 'não foi pela ponte');
                let pids: number[] = [];
                const t = Date.now();
                while (!pids.length && Date.now() - t < 3 * 60000) { pids = (await daRun(runLote)).map(x => x.pid); await esperar(1000); }
                assert.ok(pids.length, 'o runme não apareceu');
                await esperar(30000);
                anotar(`      meus antes de matar: ${meus().map(x => `${x.pid} ${x.nome}`).join(', ')}`);
                const arvore = (await daRun(runLote)).map(x => x.pid);
                for (const pid of arvore) { cp.spawnSync('taskkill', ['/T', '/F', '/PID', String(pid)], { windowsHide: true }); }
                const morte = Date.now();
                const { base } = await p;
                anotar(`      matei ${arvore.join(', ')}; a extensão soltou em ${Math.round((Date.now() - morte) / 1000)} s; ${novas(m)}`);
                assert.equal(base, undefined);
                assert.equal(estado.rodandoImpl, undefined);
                assert.ok(msgs.slice(m).some(x => /parou|falhou/.test(x)), 'sem aviso de que a run parou');
                const r = await pedir(raizPonte, `estado ${runLote}`);
                anotar(`      a GUI depois: ${r.texto?.trim().replace(/\r?\n/g, ' | ')}`);
                const status = respostaPonte(r.texto ?? '').runs.find(x => x.run === runLote)?.status;
                anotar(`      status na GUI: ${status}`);
            });
        } finally {
            for (let i = 0; i < nomes.length; i++) { try { w[nomes[i]] = originais[i]; } catch { /* */ } }
            if (gui?.pid) { cp.spawnSync('taskkill', ['/T', '/F', '/PID', String(gui.pid)], { windowsHide: true }); }
            await esperar(3000);
            const sobra = meus();
            anotar(`      no fim, meus processos vivos: ${sobra.map(x => `${x.pid} ${x.nome}`).join(', ') || 'nenhum'}`);
            for (const x of sobra) { cp.spawnSync('taskkill', ['/T', '/F', '/PID', String(x.pid)], { windowsHide: true }); }
        }
    }
}
