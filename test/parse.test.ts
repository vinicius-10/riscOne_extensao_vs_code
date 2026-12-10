// Testes dos parsers com saídas reais dos scripts (test/fixtures/, capturadas em 09/12/2026).
import { strict as assert } from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { test } from 'node:test';
import {
    areaDoUtil, erroBuildSw, erroPowerShell, etapasTcl, etapaVivado, lerHistorico, linhas, ocupacaoBuildSw, parseNum,
    RE_GCC, RE_XVLOG, resultadoPlaca, resultadoRunTb, resultadoTroca, resumoDiretivas, runDoXpr,
    timingDoResumo, timingDoRpt,
} from '../src/parse';

/** Compilado em out/test/: as fixtures ficam em test/fixtures/ na raiz do projeto. */
const fixture = (nome: string) => fs.readFileSync(path.join(__dirname, '..', '..', 'test', 'fixtures', nome), 'utf8');

test('parseNum aceita vírgula e ponto', () => {
    assert.equal(parseNum('-5,409'), -5.409);
    assert.equal(parseNum(' 0.047 '), 0.047);
    assert.equal(parseNum('96'), 96);
});

test('build_sw: ocupação na linha de sucesso', () => {
    const o = linhas(fixture('build_sw/ok.txt')).map(ocupacaoBuildSw).find(x => x);
    assert.deepEqual(o, { app: 'leds', codigo: 124, imem: 4096, dados: 4, fimDados: 0, dmem: 1024 });
    assert.equal(erroBuildSw(fixture('build_sw/ok.txt')), undefined);
});

test('build_sw: código maior que a IMEM (recusado pelo ligador)', () => {
    assert.equal(erroBuildSw(fixture('build_sw/imem_cheia.txt'))?.tipo, 'imem');
});

test('build_sw: dados+bss sem espaço para a pilha (mensagem quebrada em duas linhas)', () => {
    const e = erroBuildSw(fixture('build_sw/pilha_curta.txt'));
    assert.equal(e?.tipo, 'pilha');
    assert.match(e!.mensagem, /0x320 .* 256 B .* 1024 B/);
});

test('build_sw: programa inexistente', () => {
    const e = erroBuildSw(fixture('build_sw/inexistente.txt'));
    assert.equal(e?.tipo, 'app');
    assert.match(e!.mensagem, /software\\apps\\nao_existe$/);
});

test('build_sw: erro de compilação vira diagnóstico do gcc', () => {
    const texto = fixture('build_sw/erro_gcc.txt');
    assert.equal(erroBuildSw(texto)?.tipo, 'compilacao');
    const diags = linhas(texto).map(l => RE_GCC.exec(l)).filter(m => m);
    assert.deepEqual(diags.map(m => [path.basename(m![1]), +m![2], +m![3], m![4]]), [
        ['main.c', 2, 13, 'error'], ['main.c', 2, 13, 'note'], ['main.c', 3, 13, 'error'],
    ]);
    // A mensagem do Write-Error junta as linhas quebradas no meio da palavra ("--no-" + "check-sections").
    assert.match(erroPowerShell(texto)!, /^falhou: riscv-none-elf-gcc\.exe .*--no-check-sections.* -lgcc$/);
});

test('build_sw -List: um app por linha', () => {
    const apps = linhas(fixture('build_sw/list.txt')).map(l => l.trim()).filter(l => l);
    assert.deepEqual(apps, ['asm_exemplo', 'autoteste_perifericos', 'autoteste_placa', 'calculadora', 'leds', 'selftest']);
});

test('run_tb: todos passaram', () => {
    const r = resultadoRunTb(fixture('run_tb/pass.txt'));
    assert.deepEqual(r.tbs.map(t => [t.nome, t.status]), [['tb_alu', 'PASS'], ['tb_decoder', 'PASS']]);
    assert.deepEqual(r.resumo, { passaram: 2, total: 2 });
});

test('run_tb: FAIL com detalhes e log', () => {
    const r = resultadoRunTb(fixture('run_tb/fail.txt'));
    assert.equal(r.tbs.length, 1);
    assert.equal(r.tbs[0].status, 'FAIL');
    assert.equal(r.tbs[0].detalhes.length, 2);
    assert.match(r.tbs[0].detalhes[0], /^\[FAIL\] timeout/);
    assert.match(r.tbs[0].log!, /build\\sim\\tb_program\\simulate\.txt$/);
    assert.deepEqual(r.resumo, { passaram: 0, total: 1 });
});

test('run_tb: build_sw falhando dentro do tb_program aborta o script (sem BUILD nem resumo)', () => {
    const texto = fixture('run_tb/build_falhou.txt');
    const r = resultadoRunTb(texto);
    assert.equal(r.tbs.length, 0);
    assert.equal(r.resumo, undefined);
    assert.equal(erroPowerShell(texto), 'Programa nao encontrado:');
});

test('run_tb: testbench desconhecido', () => {
    assert.equal(erroPowerShell(fixture('run_tb/desconhecido.txt')), 'Testbench desconhecido: tb_xyz (use -List)');
});

test('run_tb -List', () => {
    const tbs = linhas(fixture('run_tb/list.txt')).map(l => l.trim()).filter(l => /^tb_\w+$/.test(l));
    assert.equal(tbs.length, 12);
    assert.equal(tbs[0], 'tb_alu');
    assert.equal(tbs[11], 'tb_netlist_program');
});

test('xvlog: erros com arquivo e linha numa linha só', () => {
    const m = linhas(fixture('run_tb/xvlog_compile.txt')).map(l => RE_XVLOG.exec(l)).filter(x => x);
    assert.equal(m.length, 4);
    assert.equal(m[2]![1], 'VRFC 10-2989');
    assert.equal(m[2]![2], "'b' is not declared");
    assert.match(m[2]![3], /^C:\/.*\/quebrado\.sv$/);
    assert.equal(m[2]![4], '2');
    // No console do run_tb as linhas de detalhe têm 4 espaços na frente.
    assert.ok(RE_XVLOG.exec('    ' + linhas(fixture('run_tb/xvlog_compile.txt'))[4]));
});

test('trocar_programa: sucesso', () => {
    const r = resultadoTroca(fixture('trocar/ok.txt'));
    assert.match(r.base!, /build\\synth\\sem_atrib_base\\top_core_routed\.dcp$/);
    assert.match(r.bitstream!, /build\\programa\\leds\\top_core\.bit$/);
    assert.equal(r.segundosVivado, 81.8);
});

test('trocar_programa: base inexistente e app inexistente', () => {
    assert.equal(resultadoTroca(fixture('trocar/base_inexistente.txt')).bitstream, undefined);
    assert.match(erroPowerShell(fixture('trocar/base_inexistente.txt'))!,
        /^Checkpoint base nao encontrado: .*nao_existe\\top_core_routed\.dcp \(rode synth\.ps1 -Tag nao_existe -SaveDcp\)$/);
    assert.equal(erroPowerShell(fixture('trocar/app_inexistente.txt')), 'Programa nao encontrado:');
});

test('programar_placa -Detect sem placa', () => {
    const r = resultadoPlaca(fixture('placa/detect_sem_placa.txt'));
    assert.match(r.semPlaca!, /^nenhum alvo JTAG/);
    assert.equal(r.concluido, undefined);
});

test('synth: timing do resumo.txt', () => {
    assert.deepEqual(timingDoResumo(fixture('synth/resumo.txt')), { periodo: 10, wns: -0.224, tns: -1.594, fmax: 97.8 });
    assert.equal(timingDoResumo(fixture('synth/resumo_perifericos.txt'))?.fmax, 96);
});

test('synth: diretivas do run.tcl (padrão) e do top_core.tcl da GUI', () => {
    assert.equal(resumoDiretivas(etapasTcl(fixture('synth/run.tcl'))), 'diretivas padrão');
    assert.equal(resumoDiretivas(etapasTcl(fixture('impl/top_core.tcl'))),
        'opt Explore, place Explore, phys_opt Explore, route Explore');
});

test('synth: historico.csv com BOM, aspas e vírgula decimal', () => {
    const h = lerHistorico(fixture('synth/historico.csv'));
    assert.ok(h.length > 40);
    assert.deepEqual(h[0], {
        data: '2026-10-31 12:35', tag: 'base_placa', programa: 'placa', etapa: 'route',
        wns: -5.409, tns: -84861.445, fmax: 64.9, luts: 13914, ffs: 32839, bram: 0, dsp: 0, latches: 0,
    });
    assert.equal(h[h.length - 1].tag, 'sem_atrib_base');
});

test('GUI: timing do relatório roteado', () => {
    const t = timingDoRpt(fixture('impl/timing_summary_routed.rpt'))!;
    assert.equal(t.periodo, 10);
    assert.equal(t.wns, 0.047);
    assert.equal(t.tns, 0);
    assert.equal(Math.round(t.fmax * 10) / 10, 100.5);
});

test('GUI: área do relatório de utilização', () => {
    assert.deepEqual(areaDoUtil(fixture('impl/top_core_utilization_placed.rpt')), { luts: 1874, ffs: 99, bram: 0, dsp: 0 });
    assert.deepEqual(areaDoUtil(''), { luts: undefined, ffs: undefined, bram: undefined, dsp: undefined });
});

test('GUI: estratégia e implementação ativa no .xpr', () => {
    const xpr = fixture('impl/runs_do_xpr.xml');
    assert.deepEqual(runDoXpr(xpr, 'impl_6'), { estrategia: 'Performance_ExtraTimingOpt', atual: true });
    assert.deepEqual(runDoXpr(xpr, 'impl_1'), { estrategia: 'Vivado Implementation Defaults', atual: false });
    assert.equal(runDoXpr(xpr, 'maior_esforco').estrategia, 'Performance_ExplorePostRoutePhysOpt');
    assert.deepEqual(runDoXpr(xpr, 'impl_99'), { atual: false });
});

test('vivado.log: etapas da síntese, da troca e da placa', () => {
    const etapas = (nome: string) => linhas(fixture(nome)).map(etapaVivado).filter(e => e);
    assert.deepEqual(etapas('synth/vivado.log'),
        ['synth_design', 'opt_design', 'place_design', 'route_design', 'report_methodology', 'report_power']);
    assert.deepEqual(etapas('trocar/vivado.log'), ['open_checkpoint', 'write_bitstream']);
    assert.deepEqual(etapas('placa/detect_vivado.log'), ['open_hw_manager', 'connect_hw_server']);
});
