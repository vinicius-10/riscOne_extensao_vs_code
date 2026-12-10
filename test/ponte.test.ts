// Cliente da ponte (src/ponte.ts) e parsers das respostas. Linhas de comando e respostas reais, capturadas
// nos testes da ponte com o Vivado 2025.2 (docs/planos/2026-12-10-testes-ponte.md).
import { strict as assert } from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { test } from 'node:test';
import { lerBatimento, respostaPonte, resultadoLote, runsDaResposta } from '../src/parse';
import { caminhoDaRun, comandoPonte, ehGui, etapaDaRun, fimDaRun, initComPonte, lerProcessos, pedir, Processo } from '../src/ponte';

const XPR = 'D:\\valuc\\tcc\\processador_riscV\\vivado\\processador_riscV.xpr';
const AGORA = 1_765_400_000_000;

const GUI: Processo = { pid: 33052, nome: 'vivado.exe', linha: '"D:/ProgramFiles/AMDVitis/2025.2/Vivado/bin/unwrapped/win64.o/vivado.exe"   -mode gui -source D:/valuc/tcc/riscv-vscode/tcl/ponte_vivado.tcl D:/valuc/tcc/processador_riscV/vivado/processador_riscV.xpr' };
const GUI_MENU: Processo = { pid: 4100, nome: 'vivado.exe', linha: '"D:/ProgramFiles/AMDVitis/2025.2/Vivado/bin/unwrapped/win64.o/vivado.exe"  ' };
const LOTE: Processo = { pid: 25424, nome: 'vivado.exe', linha: '"D:/ProgramFiles/AMDVitis/2025.2/Vivado/bin/unwrapped/win64.o/vivado.exe"   -log top_core.vdi -applog -product Vivado -messageDb vivado.pb -mode batch -source top_core.tcl -notrace' };
const TCL: Processo = { pid: 5000, nome: 'vivado.exe', linha: '"D:/ProgramFiles/AMDVitis/2025.2/Vivado/bin/unwrapped/win64.o/vivado.exe"   -mode tcl' };
const RUNME: Processo = { pid: 39688, nome: 'cmd.exe', linha: 'C:\\WINDOWS\\system32\\cmd.exe /c D:/valuc/tcc/processador_riscV/vivado/processador_riscV.runs/impl_6/runme.bat -quiet' };
const RUNDEF: Processo = { pid: 8364, nome: 'cscript.exe', linha: 'cscript  /nologo /E:JScript "D:\\valuc\\tcc\\processador_riscV\\vivado\\processador_riscV.runs\\impl_6\\\\rundef.js" -quiet' };
const bat = (pid: number, idade: number, projeto = 'D:/valuc/tcc/processador_riscV/vivado/processador_riscV.xpr') => ({ pid, projeto, hora: AGORA - idade });

test('ponte: batimento', () => {
    assert.deepEqual(lerBatimento('pid 33052\nprojeto D:/valuc/tcc/processador_riscV/vivado/processador_riscV.xpr\nhora 1765400000000\n'),
        { pid: 33052, projeto: 'D:/valuc/tcc/processador_riscV/vivado/processador_riscV.xpr', hora: 1765400000000 });
    assert.equal(lerBatimento('pid 1\n'), undefined);
});

test('ponte: respostas', () => {
    const estado = respostaPonte('ok\nsynth_1 status {synth_design Complete!} progress 100% needs_refresh 0\nimpl_6 status {Running route_design...} progress 50% needs_refresh 0\n');
    assert.equal(estado.ok, true);
    assert.deepEqual(estado.runs, [
        { run: 'synth_1', status: 'synth_design Complete!', progresso: 100, desatualizada: false },
        { run: 'impl_6', status: 'Running route_design...', progresso: 50, desatualizada: false },
    ]);
    const des = respostaPonte('erro synth_desatualizado synth_1 status {synth_design Complete!} progress 100% needs_refresh 1');
    assert.equal(des.ok, false);
    assert.equal(des.codigo, 'synth_desatualizado');
    assert.equal(des.runs[0].desatualizada, true);
    assert.equal(respostaPonte('ok lancado impl_6 status {Queued...} progress 0% needs_refresh 0').runs[0].status, 'Queued...');
    assert.equal(respostaPonte('erro tcl invalid command name "x"').codigo, 'tcl');
    assert.deepEqual(runsDaResposta('ok ponte 1 pid 1 projeto D:/x.xpr'), []);
    assert.equal(resultadoLote(['# launch_runs', 'RESULTADO erro falhou impl_6 status {route_design ERROR} progress 0% needs_refresh 0', 'INFO: exiting'])?.codigo, 'falhou');
    assert.equal(resultadoLote(['nada']), undefined);
});

test('ponte: processos do CIM e GUI', () => {
    const p = lerProcessos('33052\tvivado.exe\t"D:/x/vivado.exe"   -mode gui\r\n39688\tcmd.exe\tC:\\WINDOWS\\system32\\cmd.exe /c a\tb\r\n\r\nlixo\n');
    assert.deepEqual(p.map(x => x.pid), [33052, 39688]);
    assert.equal(p[1].linha, 'C:\\WINDOWS\\system32\\cmd.exe /c a\tb');
    assert.equal(ehGui(GUI), true);
    assert.equal(ehGui(GUI_MENU), true);
    assert.equal(ehGui(LOTE), false);
    assert.equal(ehGui(TCL), false);
    assert.equal(ehGui(RUNME), false);
});

test('ponte: caminho da run', () => {
    const c = (procs: Processo[], bats: ReturnType<typeof bat>[], run = 'impl_6') => caminhoDaRun(procs, bats, XPR, run, AGORA);
    // Nada aberto: lote. Batimento de GUI fechada não conta.
    assert.deepEqual(c([], []), { tipo: 'lote' });
    assert.deepEqual(c([LOTE, TCL], [bat(999, 60000)]), { tipo: 'lote' });
    // Já rodando (de qualquer Vivado), pelo cmd do runme.bat ou pelo cscript do rundef.js.
    assert.deepEqual(c([GUI, RUNME], [bat(GUI.pid, 500)]), { tipo: 'recusa', motivo: 'ja_rodando', pids: [RUNME.pid] });
    assert.deepEqual(c([RUNDEF], []), { tipo: 'recusa', motivo: 'ja_rodando', pids: [RUNDEF.pid] });
    assert.deepEqual(c([GUI, RUNME], [bat(GUI.pid, 500)], 'impl_1'), { tipo: 'ponte', pid: GUI.pid });
    // Uma ponte viva no projeto (caminho com outras barras e maiúsculas).
    assert.deepEqual(c([GUI, LOTE], [bat(GUI.pid, 500, 'd:/VALUC/tcc/processador_riscV/vivado/processador_riscV.xpr')]), { tipo: 'ponte', pid: GUI.pid });
    // Ponte de outro projeto: essa GUI não atrapalha.
    assert.deepEqual(c([GUI], [bat(GUI.pid, 500, 'D:/outro/outro.xpr')]), { tipo: 'lote' });
    // GUI sem ponte: não se sabe o projeto dela.
    assert.deepEqual(c([GUI_MENU], []), { tipo: 'recusa', motivo: 'gui_sem_ponte', pids: [GUI_MENU.pid] });
    assert.deepEqual(c([GUI, GUI_MENU], [bat(GUI.pid, 500)]), { tipo: 'recusa', motivo: 'gui_sem_ponte', pids: [GUI_MENU.pid] });
    // Batimento velho de uma GUI viva: ocupada (não "sem ponte").
    assert.deepEqual(c([GUI], [bat(GUI.pid, 8000)]), { tipo: 'recusa', motivo: 'ponte_ocupada', pids: [GUI.pid] });
    // Duas GUIs com a ponte no mesmo projeto.
    assert.deepEqual(c([GUI, { ...GUI_MENU }], [bat(GUI.pid, 500), bat(GUI_MENU.pid, 9000)]), { tipo: 'recusa', motivo: 'duas_guis', pids: [GUI.pid, GUI_MENU.pid] });
});

/** Pasta temporária com uma ponte de mentira que reivindica (rename) e responde como a de verdade. */
function pontefalsa(opcoes: { reivindicar: boolean; responderApos?: number }) {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'ponte-'));
    const pasta = path.join(raiz, 'build', 'ponte_vivado');
    fs.mkdirSync(pasta, { recursive: true });
    const timer = setInterval(() => {
        if (!opcoes.reivindicar) { return; }
        for (const n of fs.readdirSync(pasta).filter(x => /^pedido-.*\.txt$/.test(x))) {
            const meu = path.join(pasta, `${n}.1234`);
            fs.renameSync(path.join(pasta, n), meu);
            const id = n.slice('pedido-'.length, -'.txt'.length);
            const linha = fs.readFileSync(meu, 'utf8').trim();
            if (opcoes.responderApos === undefined) { continue; }
            setTimeout(() => {
                fs.writeFileSync(path.join(pasta, `resposta-${id}.txt.tmp`), `ok eco ${linha}\n`);
                fs.renameSync(path.join(pasta, `resposta-${id}.txt.tmp`), path.join(pasta, `resposta-${id}.txt`));
                fs.unlinkSync(meu);
            }, opcoes.responderApos);
        }
    }, 50);
    return { raiz, pasta, fim: () => { clearInterval(timer); fs.rmSync(raiz, { recursive: true, force: true }); } };
}

test('ponte: pedido respondido', async () => {
    const p = pontefalsa({ reivindicar: true, responderApos: 50 });
    try {
        const r = await pedir(p.raiz, 'estado impl_6', { espera: 2000, total: 4000, intervalo: 20 });
        assert.equal(r.texto?.trim(), 'ok eco estado impl_6');
        assert.deepEqual(fs.readdirSync(p.pasta), [], 'resposta apagada, nada sobrando');
    } finally { p.fim(); }
});

test('ponte: ninguém pega o pedido', async () => {
    const p = pontefalsa({ reivindicar: false });
    try {
        const r = await pedir(p.raiz, 'ping', { espera: 200, total: 1000, intervalo: 20 });
        assert.deepEqual(r, { falha: 'ninguem' });
        assert.deepEqual(fs.readdirSync(p.pasta), [], 'pedido apagado');
    } finally { p.fim(); }
});

test('ponte: pedido pego e respondido depois da espera', async () => {
    const p = pontefalsa({ reivindicar: true, responderApos: 400 });
    try {
        const r = await pedir(p.raiz, 'rodar impl_6', { espera: 100, total: 3000, intervalo: 20 });
        assert.equal(r.texto?.trim(), 'ok eco rodar impl_6');
    } finally { p.fim(); }
});

test('ponte: pedido pego e nunca respondido', async () => {
    const p = pontefalsa({ reivindicar: true });
    try {
        const r = await pedir(p.raiz, 'ping', { espera: 100, total: 500, intervalo: 20 });
        assert.deepEqual(r, { falha: 'sem_resposta' });
    } finally { p.fim(); }
});

test('ponte: fim e etapa pela pasta da run', () => {
    const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'run-'));
    try {
        const inicio = Date.now();
        assert.equal(fimDaRun(pasta, inicio), undefined);
        assert.deepEqual(etapaDaRun(pasta, inicio), {});
        fs.writeFileSync(path.join(pasta, 'runme.log'), '\nCommand: opt_design\nalgo\nCommand: place_design -directive Explore\nPhase 1 Placer Initialization\n');
        assert.equal(etapaDaRun(pasta, inicio).etapa, 'place_design');
        // Marcador de uma execução anterior (data velha) não conta.
        const velho = path.join(pasta, '.vivado.end.rst');
        fs.writeFileSync(velho, '');
        const antes = new Date(inicio - 60000);
        fs.utimesSync(velho, antes, antes);
        assert.equal(fimDaRun(pasta, inicio), undefined);
        fs.writeFileSync(velho, '');
        assert.equal(fimDaRun(pasta, inicio), 'ok');
        fs.writeFileSync(path.join(pasta, '.vivado.error.rst'), '');
        assert.equal(fimDaRun(pasta, inicio), 'erro');
        // runme.log velho: é da execução passada.
        fs.utimesSync(path.join(pasta, 'runme.log'), antes, antes);
        assert.deepEqual(etapaDaRun(pasta, inicio), {});
    } finally { fs.rmSync(pasta, { recursive: true, force: true }); }
});

test('ponte: linha do Vivado_init.tcl (criar, já certa, trocar a antiga, manter o resto)', () => {
    const arq = 'C:\\Users\\x\\AppData\\Roaming\\Code\\User\\globalStorage\\vinicius-10.riscv-tcc\\ponte_vivado.tcl';
    const linha = 'catch {source {C:/Users/x/AppData/Roaming/Code/User/globalStorage/vinicius-10.riscv-tcc/ponte_vivado.tcl}}';
    assert.equal(comandoPonte('D:\\a b\\ponte_vivado.tcl'), 'source {D:/a b/ponte_vivado.tcl}');
    assert.equal(initComPonte('', arq), `${linha}\r\n`);
    assert.equal(initComPonte(`${linha}\r\n`, arq), undefined);
    assert.equal(initComPonte(`${linha}\n`, arq), undefined);
    const antigo = 'set_param general.maxThreads 8\r\ncatch {source {D:/valuc/tcc/riscv-vscode/tcl/ponte_vivado.tcl}}\r\n\r\n';
    assert.equal(initComPonte(antigo, arq), `set_param general.maxThreads 8\r\n${linha}\r\n`);
});
