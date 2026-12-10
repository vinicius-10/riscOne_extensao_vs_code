// Testes dos parsers com saídas reais dos scripts (test/fixtures/, capturadas em 09/12/2026).
import { strict as assert } from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { test } from 'node:test';
import {
    areaDoUtil, erroBuildSw, erroPowerShell, etapasTcl, etapaVivado, lerExecucao, lerHistorico, linhas, ocupacaoBuildSw, parseNum,
    RE_GCC, RE_XVLOG, resultadoPlaca, resultadoRunTb, resultadoTroca, resumoDiretivas, runDoXpr, implsDoXpr,
    memoriasDoResumo, timingDoResumo, timingDoRpt,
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

test('run_tb (contrato 1.1.0): build_sw falhando vira BUILD com o erro e o script segue', () => {
    const r = resultadoRunTb(fixture('run_tb/build_falhou_1.1.txt'));
    assert.deepEqual(r.tbs.map(t => [t.nome, t.status]), [['tb_program', 'BUILD'], ['tb_alu', 'PASS']]);
    assert.deepEqual(r.tbs[0].detalhes, ['Programa nao encontrado: D:\\valuc\\tcc\\processador_riscV\\software\\apps\\nao_existe (use -List)']);
    assert.match(r.tbs[0].log!, /build\\sim\\tb_program\\build_sw\.txt$/);
    assert.deepEqual(r.resumo, { passaram: 1, total: 2 });
});

test('run_tb (contrato 1.1.0): erro do gcc no detalhe do BUILD', () => {
    const r = resultadoRunTb(fixture('run_tb/build_erro_gcc_1.1.txt'));
    assert.equal(r.tbs[0].status, 'BUILD');
    const g = RE_GCC.exec('    ' + r.tbs[0].detalhes[0]);
    assert.match(g![1], /^D:\\.*\\zz_teste_erro\\main\.c$/); // o recuo não entra no caminho
    assert.equal(g![4], 'error');
    assert.match(r.tbs[0].detalhes[1], /^falhou: riscv-none-elf-gcc\.exe /);
    assert.deepEqual(r.resumo, { passaram: 0, total: 1 });
    assert.deepEqual(resultadoRunTb(fixture('run_tb/program_pass.txt')).tbs.map(t => t.status), ['PASS']);
});

test('run_tb (contrato 1.0.0): build_sw falhando dentro do tb_program aborta o script (sem BUILD nem resumo)', () => {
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

test('trocar_programa e synth (contrato 1.1.0): build_sw falhando sai pelo Write-Error, sem Vivado', () => {
    for (const f of ['trocar/app_inexistente_1.1.txt', 'synth/app_inexistente_1.1.txt']) {
        const texto = fixture(f);
        assert.match(erroPowerShell(texto)!, /^build_sw\.ps1 nao_existe falhou \(ver D:\\.*\\build_sw\.txt\)$/);
        assert.ok(linhas(texto).includes('  Programa nao encontrado: D:\\valuc\\tcc\\processador_riscV\\software\\apps\\nao_existe (use -List)'));
        assert.equal(resultadoTroca(texto).bitstream, undefined);
    }
});

test('trocar_programa -CheckOnly: sem bitstream, com o tempo do Vivado', () => {
    const r = resultadoTroca(fixture('trocar/checkonly_ok.txt'));
    assert.match(r.base!, /sem_atrib_base\\top_core_routed\.dcp$/);
    assert.equal(r.bitstream, undefined);
    assert.equal(r.segundosVivado, 21.8);
});

test('programar_placa -Detect sem placa', () => {
    const r = resultadoPlaca(fixture('placa/detect_sem_placa.txt'));
    assert.match(r.semPlaca!, /^nenhum alvo JTAG/);
    assert.equal(r.concluido, undefined);
});

test('programar_placa -Detect com a placa (pelo Vivado) e com a chave POWER desligada', () => {
    const r = resultadoPlaca(fixture('placa/detect_com_placa.txt'));
    assert.equal(r.alvo, 'localhost:3121/xilinx_tcf/Digilent/210292BF6B0EA');
    assert.equal(r.dispositivo, 'xc7a100t_0');
    assert.deepEqual([r.concluido, r.segundos], ['encontrada', 16.7]);
    // Cabo ligado e chave em OFF, até o contrato 1.6.0: o open_hw_target falha e sai como "Vivado falhou"
    // (código 2), sem SEM_PLACA.
    const off = resultadoPlaca(fixture('placa/detect_chave_off_1.4.txt'));
    assert.equal(off.semPlaca, undefined);
    assert.equal(off.concluido, undefined);
    assert.ok(linhas(fixture('placa/detect_chave_off_1.4.txt')).some(l => /No devices detected on target/.test(l)));
    // Desde o 1.7.0: SEM_PLACA com a dica da chave POWER (código 3), também na gravação.
    for (const f of ['placa/detect_chave_off.txt', 'placa/base_chave_off.txt']) {
        const r = resultadoPlaca(fixture(f));
        assert.match(r.semPlaca!, /^nenhum dispositivo na cadeia JTAG de localhost:3121\/.*\(placa desligada\? confira a chave POWER\)$/);
        assert.equal(r.alvo, 'localhost:3121/xilinx_tcf/Digilent/210292BF6B0EA');
        assert.equal(r.concluido, undefined);
    }
});

test('programar_placa -Detect -Rapido (contrato 1.3.0)', () => {
    const com = resultadoPlaca(fixture('placa/rapido_com_placa.txt'));
    assert.equal(com.adaptador, 'USB\\VID_0403&PID_6010\\210292BF6B0E (Digilent USB Device)');
    assert.deepEqual([com.concluido, com.segundos, com.alvo], ['encontrada', 1.3, undefined]);
    const sem = resultadoPlaca(fixture('placa/rapido_sem_placa.txt'));
    assert.match(sem.semPlaca!, /^nenhum adaptador USB-JTAG da Digilent conectado/);
    assert.equal(sem.concluido, undefined);
    assert.equal(erroPowerShell(fixture('placa/rapido_sem_detect.txt')), 'Use -Rapido junto com -Detect');
});

test('caminhos configuráveis (contrato 1.2.0): erro com o caminho e a origem', () => {
    assert.equal(erroPowerShell(fixture('caminhos/projeto_invalido_variavel.txt')),
        'Projeto do Vivado nao encontrado: D:\\valuc\\tcc\\processador_riscV\\vivado\\nao_existe.xpr (de variavel RISCV_PROJETO_VIVADO)');
    assert.equal(erroPowerShell(fixture('caminhos/apps_invalida_descritor.txt')),
        'Pasta de apps nao encontrada: D:\\valuc\\tcc\\processador_riscV\\software\\nao_existe (de processador.json, pastas.apps)');
    assert.match(erroPowerShell(fixture('caminhos/apps_invalida_variavel.txt'))!, /^Pasta de apps nao encontrad[ao]: D:\\nao\\existe \(de variavel RISCV_PASTA_APPS\)$/);
    assert.ok(linhas(fixture('caminhos/build_sw_list_copia.txt')).includes('so_na_copia'));
});

test('registro de execução (contrato 1.4.0): terminado, código 3 e interrompido', () => {
    const tb = lerExecucao(fixture('execucoes/run_tb-32720.json'))!;
    assert.deepEqual([tb.script, tb.args, tb.pid, tb.log, tb.codigo], ['run_tb', ['-Testbench', 'tb_alu'], 32720, undefined, 0]);
    assert.equal(tb.fim!.getTime() - tb.inicio.getTime(), 5000);
    const placa = lerExecucao(fixture('execucoes/programar_placa-11904.json'))!;
    assert.match(placa.log!, /build\\placa\\vivado\.log$/);
    assert.equal(placa.codigo, 3);
    const morto = lerExecucao(fixture('execucoes/programar_placa-8152.json'))!;
    assert.deepEqual([morto.pid, morto.fim, morto.codigo], [8152, undefined, undefined]);
    // Lido no meio da escrita: vazio ou cortado.
    assert.equal(lerExecucao(''), undefined);
    assert.equal(lerExecucao(fixture('execucoes/run_tb-32720.json').slice(0, 60)), undefined);
    assert.ok(lerExecucao('\ufeff' + fixture('execucoes/run_tb-32720.json')));
});

test('synth -Bitstream (contrato 1.5.0) e programar_placa -Base (1.6.0)', () => {
    const texto = fixture('synth/bitstream.txt');
    assert.equal(timingDoResumo(texto)?.wns, -0.224);
    assert.match(resultadoTroca(texto).bitstream!, /^D:\\.*\\build\\synth\\teste_bitstream\\top_core\.bit$/);
    assert.ok(linhas(texto).some(l => /^Bitstream: .*top_core\.bit \(write_bitstream [\d.]+ s\)$/.test(l)));
    assert.equal(erroPowerShell(fixture('synth/bitstream_synthonly.txt')), '-Bitstream precisa do place e route: nao use junto com -SynthOnly');
    const g = resultadoPlaca(fixture('placa/base_gravada.txt'));
    assert.match(g.bitstream!, /build\\synth\\teste_bitstream\\top_core\.bit$/);
    assert.deepEqual([g.concluido, g.segundos, g.dispositivo], ['gravada', 16.3, 'xc7a100t_0']);
    assert.match(erroPowerShell(fixture('placa/base_inexistente.txt'))!,
        /^Bitstream nao encontrado: D:\\.*\\nao_existe\\top_core\.bit \(rode synth\.ps1 -Tag nao_existe -Bitstream\)$/);
    assert.match(erroPowerShell(fixture('placa/base_e_app.txt'))!, /-Base <tag> \(so um\)/);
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
    // Todas as implementações declaradas, com ou sem checkpoint (o synth_1 fica de fora).
    const impls = implsDoXpr(xpr);
    assert.deepEqual(impls.map(i => i.nome), ['impl_1', 'impl_6', 'maior_esforco']);
    assert.equal(impls[1].atual, true);
    assert.equal(impls[0].descricao, 'Default settings for Implementation.');
    // Cortado no meio da escrita (falta de energia enquanto o Vivado salvava): só as runs inteiras, sem erro.
    for (let n = 0; n <= xpr.length; n += 97) {
        const parte = implsDoXpr(xpr.slice(0, n)).map(i => i.nome);
        assert.deepEqual(parte, impls.map(i => i.nome).slice(0, parte.length));
    }
});

test('vivado.log: etapas da síntese, da troca e da placa', () => {
    const etapas = (nome: string) => linhas(fixture(nome)).map(etapaVivado).filter(e => e);
    assert.deepEqual(etapas('synth/vivado.log'),
        ['synth_design', 'opt_design', 'place_design', 'route_design', 'report_methodology', 'report_power']);
    assert.deepEqual(etapas('trocar/vivado.log'), ['open_checkpoint', 'write_bitstream']);
    assert.deepEqual(etapas('placa/detect_vivado.log'), ['open_hw_manager', 'connect_hw_server']);
});

test('memórias da base no resumo.txt e erro de tamanho (contrato 1.8.0)', () => {
    assert.deepEqual(memoriasDoResumo(fixture('memorias/resumo_1.8.txt')), { imem: 1024, dmem: 256 });
    assert.equal(timingDoResumo(fixture('memorias/resumo_1.8.txt'))?.wns, -0.224);
    assert.equal(memoriasDoResumo(fixture('synth/resumo.txt')), undefined);   // base de antes da 1.8.0
    assert.equal(erroPowerShell(fixture('memorias/run_tb_rtl_diferente.txt')),
        'Tamanho das memorias no RTL diferente do processador.json (imem 1024, dmem 512 palavras): DATA_MEM_DEPTH = 256 em core.sv, DATA_MEM_DEPTH = 256 em tb_core.sv');
});
