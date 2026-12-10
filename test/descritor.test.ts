// Descritor processador.json (formato proposto no plano, mudança 5) e decodificação da saída do PowerShell.
import { strict as assert } from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { test } from 'node:test';
import { CONTRATO_SEM_DESCRITOR, diferencaMemorias, lerDescritor, situacaoContrato, temRecurso } from '../src/descritor';
import { decodificarCp850, linhas } from '../src/parse';

const bytes = (nome: string) => fs.readFileSync(path.join(__dirname, '..', '..', 'test', 'fixtures', nome));
const fixture = (nome: string) => bytes(nome).toString('utf8');

test('descritor completo', () => {
    const { descritor, erro } = lerDescritor(fixture('descritor/completo.json'));
    assert.equal(erro, undefined);
    assert.equal(descritor!.nome, 'processador_riscV');
    assert.equal(descritor!.contrato, '1.0.0');
    assert.equal(descritor!.memorias!.imem.palavras, 1024);
    assert.equal(descritor!.pastas!.projetoVivado, 'vivado/processador_riscV.xpr');
    assert.deepEqual(situacaoContrato(descritor!.contrato), { bloqueado: false });
});

test('descritor real do processador (contrato 1.1.0, só nomes das memórias)', () => {
    const { descritor, erro } = lerDescritor(fixture('descritor/processador_1.1.json'));
    assert.equal(erro, undefined);
    assert.equal(descritor!.contrato, '1.1.0');
    assert.equal(descritor!.top, 'top_core');
    assert.equal(descritor!.memorias!.imem.arquivo, 'program_bytes.mem');
    assert.equal(descritor!.memorias!.imem.palavras, undefined);
    assert.equal(descritor!.pastas, undefined);
    assert.deepEqual(situacaoContrato(descritor!.contrato), { bloqueado: false });
});

test('descritor real do processador com pastas (contrato 1.4.0)', () => {
    const { descritor } = lerDescritor(fixture('descritor/processador_1.4.json'));
    assert.equal(descritor!.contrato, '1.4.0');
    assert.deepEqual(descritor!.pastas, { projetoVivado: 'vivado/processador_riscV.xpr', apps: 'software/apps' });
    assert.equal(temRecurso(descritor!.contrato, '1.3.0'), true);
});

test('descritor real do processador no contrato 1.7.0', () => {
    const { descritor } = lerDescritor(fixture('descritor/processador_1.7.json'));
    assert.equal(descritor!.contrato, '1.7.0');
    assert.deepEqual(situacaoContrato(descritor!.contrato), { bloqueado: false });
    assert.equal(temRecurso(descritor!.contrato, '1.6.0'), true);
});

test('descritor real no contrato 1.8.0: tamanho das memórias e bases que não servem para troca', () => {
    const { descritor } = lerDescritor(fixture('descritor/processador_1.8.json'));
    assert.deepEqual(situacaoContrato(descritor!.contrato), { bloqueado: false });
    assert.deepEqual(descritor!.memorias, {
        imem: { arquivo: 'program_bytes.mem', palavras: 1024 },
        dmem: { arquivo: 'data.mem', palavras: 256, pilhaMinima: 256 },
    });
    assert.equal(diferencaMemorias({ imem: 1024, dmem: 256 }, descritor), undefined);
    assert.equal(diferencaMemorias(undefined, descritor), undefined);                      // base de antes da 1.8.0
    assert.equal(diferencaMemorias({ imem: 2048, dmem: 256 }, undefined), undefined);      // sem descritor
    assert.equal(diferencaMemorias({ imem: 2048, dmem: 512 }, descritor),
        'IMEM 2048 palavras na base, 1024 no processador.json; DMEM 512 palavras na base, 256 no processador.json');
    assert.equal(diferencaMemorias({ imem: 1024, dmem: 512 }, lerDescritor(fixture('descritor/processador_1.7.json')).descritor), undefined);
});

test('descritor mínimo, com BOM, sem memórias nem pastas', () => {
    const { descritor, erro } = lerDescritor(fixture('descritor/minimo_com_bom.json'));
    assert.equal(erro, undefined);
    assert.equal(descritor!.memorias, undefined);
    assert.equal(descritor!.pastas, undefined);
});

test('descritor sem contrato ou com JSON inválido', () => {
    assert.match(lerDescritor(fixture('descritor/sem_contrato.json')).erro!, /falta o campo "contrato"/);
    assert.match(lerDescritor(fixture('descritor/virgula_sobrando.json')).erro!, /^JSON inválido/);
    assert.match(lerDescritor('[1, 2]').erro!, /não é um objeto/);
    assert.match(lerDescritor('{ "contrato": "1.0" }').erro!, /MAIOR\.MENOR\.CORREÇÃO/);
});

test('contrato com MAIOR diferente bloqueia', () => {
    const { descritor } = lerDescritor(fixture('descritor/maior_2.json'));
    const s = situacaoContrato(descritor!.contrato);
    assert.equal(s.bloqueado, true);
    assert.match(s.motivo!, /atualize a extensão/);
    assert.match(situacaoContrato('0.9.0').motivo!, /mais antigos/);
});

test('sem descritor = contrato de 09/12 (1.0.0)', () => {
    assert.deepEqual(situacaoContrato(CONTRATO_SEM_DESCRITOR), { bloqueado: false });
});

test('recursos por MENOR', () => {
    assert.equal(temRecurso('1.0.0', '1.0.0'), true);
    assert.equal(temRecurso('1.0.0', '1.1.0'), false); // MENOR menor: recurso desativado
    assert.equal(temRecurso('1.2.0', '1.1.0'), true);
    assert.equal(temRecurso('1.1.0', '1.1.1'), false);
    assert.equal(temRecurso('2.0.0', '1.1.0'), false);
});

test('saída do PowerShell redirecionado vem em CP850', () => {
    // acentos_cp850.txt: Write-Host, Write-Output e Write-Error com "ç" e "ã" (script UTF-8 com BOM).
    const ls = linhas(decodificarCp850(bytes('acentos_cp850.txt')));
    assert.equal(ls[0], 'run: maior_esforço');
    assert.equal(ls[1], 'saida: ação');
    assert.match(ls[2], / : erro: ç$/);
});
