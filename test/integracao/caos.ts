// Casos extremos (opt-in), comandados pelo test/integracao/caos.ps1: ele fecha ou mata este VS Code (ou
// tudo, como numa falta de energia) no meio de uma Nova base e abre outro, que conta o que encontrou.
// RISCV_CAOS escolhe o papel desta instância:
//   iniciar       começa a Nova base (synth.ps1 real, com .bit) e escreve o PID do job em $RISCV_MARCA
//                 quando o Vivado está numa etapa; espera ser fechada ou morta
//   matar_vivado  começa a Nova base, mata só o vivado.exe do job (o Vivado caiu) e anota a reação
//   depois        anota o que vê ao abrir (execuções de fora, fila, a base) e confere que a fila anda
// O relatório é escrito linha a linha em $RISCV_RELATORIO: a instância pode morrer a qualquer momento.
import * as cp from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import type { Api } from '../../src/extension';
import type { FimTerminal } from '../../src/execucoes';
import type { JobSpec } from '../../src/jobs';

const anotar = (s: string) => { fs.appendFileSync(process.env.RISCV_RELATORIO!, s + '\n'); console.log(s); };
const esperar = (ms: number) => new Promise(r => setTimeout(r, ms));
/** Espera a condição (de 500 em 500 ms); false se o tempo acabou. */
async function ate(cond: () => boolean, ms: number) {
    const t0 = Date.now();
    while (!cond()) {
        if (Date.now() - t0 > ms) { return false; }
        await esperar(500);
    }
    return true;
}
/** Processos abaixo de pid (uma consulta só ao Windows). */
function arvore(pid: number): { pid: number; nome: string }[] {
    const saida = cp.execFileSync('powershell.exe', ['-NoProfile', '-Command',
        'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) $($_.Name)" }'],
        { encoding: 'utf8', windowsHide: true });
    const filhos = new Map<number, { pid: number; nome: string }[]>();
    for (const l of saida.split(/\r?\n/)) {
        const [p, pai, nome] = l.trim().split(' ');
        if (p && pai) { filhos.set(Number(pai), [...(filhos.get(Number(pai)) ?? []), { pid: Number(p), nome }]); }
    }
    const todos: { pid: number; nome: string }[] = [];
    const pilha = [pid];
    while (pilha.length) {
        for (const f of filhos.get(pilha.pop()!) ?? []) { todos.push(f); pilha.push(f.pid); }
    }
    return todos;
}
const fim = (u?: FimTerminal) => u ? `${u.script} ${u.situacao}, código ${u.codigo ?? '-'}, ${u.segundos.toFixed(0)} s` : 'nenhum';

const detect: JobSpec = {
    script: 'scripts/programar_placa.ps1', args: ['-Detect'], vivado: true, ferramentas: ['vivado'], log: 'build/placa/vivado.log',
};

export async function run(): Promise<void> {
    const papel = process.env.RISCV_CAOS ?? '', tag = process.env.RISCV_TAG ?? 'caos';
    const p = `[${papel}]`;
    const api = (await vscode.extensions.getExtension('vinicius-10.riscv-tcc')!.activate()) as Api;
    const { jobs, estado, acoes, execucoes } = api;
    const raiz = vscode.workspace.workspaceFolders![0].uri.fsPath;
    const pasta = path.join(raiz, 'build', 'synth', tag);
    const conteudo = () => fs.existsSync(pasta) ? fs.readdirSync(pasta).join(', ') || '(vazia)' : '(sem pasta)';

    /** Pede um -Detect e diz se ele entrou na fila; devolve a promessa do job. */
    async function pedirDetect() {
        const t0 = Date.now();
        const job = jobs.run(detect);
        await esperar(1500);
        anotar(`${p} -Detect ${jobs.fila.length ? 'entrou na fila (espera o Vivado de fora)' : 'começou na hora'}`);
        return async () => {
            const r = await job;
            anotar(`${p} -Detect terminou: código ${r.codigo}, ${((Date.now() - t0) / 1000).toFixed(0)} s depois do pedido`);
        };
    }

    try {
        if (papel === 'iniciar' || papel === 'matar_vivado') {
            const nova = acoes.criarBase('leds', tag, [], true);
            const synth = () => jobs.ativos.find(j => j.nome === 'synth');
            if (!(await ate(() => !!synth()?.etapa, 180000))) { anotar(`${p} FALHA: o synth não chegou a uma etapa do Vivado`); return; }
            const pid = synth()!.proc!.pid!;
            anotar(`${p} synth rodando (powershell ${pid}), etapa ${synth()!.etapa}`);
            if (papel === 'iniciar') {
                fs.writeFileSync(process.env.RISCV_MARCA!, String(pid));
                await Promise.race([nova, esperar(20 * 60 * 1000)]);
                anotar(`${p} ATENÇÃO: a Nova base terminou antes de a instância ser fechada`);
                return;
            }
            await esperar(Number(process.env.RISCV_ATRASO ?? 60) * 1000);
            const vivados = arvore(pid).filter(x => x.nome.toLowerCase() === 'vivado.exe');
            anotar(`${p} na etapa ${synth()?.etapa}, mata só o Vivado (${vivados.map(v => v.pid).join(', ')})`);
            for (const v of vivados) { cp.execFileSync('taskkill', ['/PID', String(v.pid), '/F'], { windowsHide: true }); }
            const t0 = Date.now();
            const base = await nova;
            const u = jobs.ultimo!;
            anotar(`${p} a Nova base voltou em ${((Date.now() - t0) / 1000).toFixed(1)} s: ${base ? 'BASE CRIADA' : 'sem base'}; ` +
                `synth código ${u.codigo}; fim da saída: ${u.linhas.filter(l => l.trim()).slice(-2).map(l => l.trim()).join(' | ')}`);
            anotar(`${p} pasta da tag: ${conteudo()}; na lista de bases: ${estado.bases.some(b => b.nome === tag)}; ` +
                `"Criando" ainda na árvore: ${!!estado.criandoBase}`);
            await (await pedirDetect())();
            return;
        }
        if (papel !== 'depois') { anotar(`${p} FALHA: papel desconhecido`); return; }

        await esperar(12000); // a conferência pelo Windows (PID e criação) leva alguns segundos
        const dirExec = path.join(raiz, 'build', 'execucoes');
        const reg = fs.readdirSync(dirExec).filter(f => f.startsWith('synth-'))
            .map(f => ({ f, t: fs.statSync(path.join(dirExec, f)).mtimeMs })).sort((a, b) => b.t - a.t)[0];
        const texto = reg ? fs.readFileSync(path.join(dirExec, reg.f), 'utf8') : '';
        anotar(`${p} ao abrir: de fora rodando [${execucoes.rodando.map(r => `${r.exec.script} ${r.exec.pid} (${r.etapa ?? 'sem etapa'}` +
            `${r.orfaos ? `, Vivado órfão ${r.orfaos.join(', ')}` : ''})`).join('; ')}], ` +
            `último de fora: ${fim(execucoes.ultimo)}; jobs ativos ${jobs.ativos.length}, fila ${jobs.fila.length}`);
        anotar(`${p} registro ${reg?.f ?? '(nenhum)'}: ${/"fim"/.test(texto) ? 'com fim' : 'SEM fim'}; pasta da tag: ${conteudo()}; ` +
            `na lista de bases: ${estado.bases.some(b => b.nome === tag)}; "Criando" na árvore: ${!!estado.criandoBase}`);

        // Registros cortados no meio da escrita (a energia caiu enquanto o script gravava).
        const lixo = ['synth-4000000001.json', 'synth-4000000002.json'].map(f => path.join(dirExec, f));
        fs.writeFileSync(lixo[0], '{"script": "synth", "args": ["-Tag",');
        fs.writeFileSync(lixo[1], '');
        await esperar(3000);
        anotar(`${p} com registros cortados e vazios: de fora rodando ${execucoes.rodando.length}, a extensão responde`);
        lixo.forEach(f => fs.rmSync(f, { force: true }));

        const orfao = execucoes.vivadoRodando();
        const detectFim = await pedirDetect();
        if (orfao) {
            const ok = await ate(() => !execucoes.vivadoRodando(), 15 * 60 * 1000);
            anotar(`${p} o synth de fora ${ok ? 'terminou' : 'NÃO terminou em 15 min'}: ${fim(execucoes.ultimo)}`);
            const apareceu = await ate(() => estado.bases.some(b => b.nome === tag), 30000);
            const b = estado.bases.find(x => x.nome === tag);
            anotar(`${p} a base ${apareceu ? `apareceu sozinha na lista (WNS ${b?.timing?.wns ?? '?'}, .bit ${b?.bit ? 'sim' : 'não'})` : 'NÃO apareceu na lista (só com Atualizar)'}`);
            if (execucoes.ultimo?.situacao === 'orfao' && b) {
                const r = await execucoes.refazerResumo(tag); // o botão "Refazer o resumo" do aviso
                const comResumo = await ate(() => fs.existsSync(path.join(pasta, 'resumo.txt')), 10000);
                await esperar(1500); // o watcher do resumo.txt atualiza a lista
                const b2 = estado.bases.find(x => x.nome === tag);
                anotar(`${p} "Refazer o resumo" (synth.ps1 -ParseOnly): código ${r.codigo}; resumo.txt ${comResumo ? 'escrito' : 'NÃO escrito'}, ` +
                    `base com programa ${b2?.app ?? '?'} e WNS ${b2?.timing?.wns ?? '?'}`);
            }
        }
        await detectFim();
    } catch (e) {
        anotar(`${p} FALHA: ${(e as Error).message}`);
    } finally {
        if (papel !== 'iniciar') { fs.rmSync(pasta, { recursive: true, force: true }); }
    }
}
