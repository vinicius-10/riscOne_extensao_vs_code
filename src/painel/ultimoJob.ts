// Aba "Último job": o resultado do último job lido da saída com os parsers (ocupação do build_sw,
// testbenches do run_tb, troca, placa), o erro do PowerShell e as últimas linhas. Abre por "Ver resultado"
// nas notificações e pelo indicador de atividade parado; acompanha o próximo job enquanto aberta.
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { duracao, JobRunner, UltimoJob } from '../jobs';
import { erroBuildSw, erroPowerShell, ocupacaoBuildSw, resultadoPlaca, resultadoRunTb, resultadoTroca, timingDoResumo } from '../parse';
import { porcentagens, textoOcupacaoLongo, textoTiming } from '../textos';
import { esc, msg, pagina } from './comum';

export class PainelUltimoJob implements vscode.Disposable {
    private painel?: vscode.WebviewPanel;
    private mostrado?: UltimoJob;
    private readonly ouvinte: vscode.Disposable;

    constructor(private readonly raiz: string, private readonly jobs: JobRunner) {
        this.ouvinte = jobs.onMudou(() => { if (this.painel && jobs.ultimo !== this.mostrado) { this.desenhar(); } });
    }

    dispose() { this.ouvinte.dispose(); this.painel?.dispose(); }

    abrir() {
        if (!this.jobs.ultimo) { vscode.window.showInformationMessage('Nenhum job terminou nesta sessão.'); return; }
        if (this.painel) { this.painel.reveal(); this.desenhar(); return; }
        const p = vscode.window.createWebviewPanel('riscv.ultimoJob', 'Último job', vscode.ViewColumn.Active, { enableScripts: true });
        p.webview.onDidReceiveMessage(async (m: { tipo: string; arquivo?: string }) => {
            if (m.tipo === 'saida') { this.jobs.saida.show(); }
            else if (m.tipo === 'abrir' && m.arquivo) { await vscode.window.showTextDocument(vscode.Uri.file(m.arquivo), { viewColumn: vscode.ViewColumn.Beside }); }
            else if (m.tipo === 'gravar' && m.arquivo) { await vscode.commands.executeCommand('riscv.gravarBit', m.arquivo); }
        });
        p.onDidDispose(() => { this.painel = undefined; });
        this.painel = p;
        this.desenhar();
    }

    private desenhar() {
        const u = this.jobs.ultimo;
        if (!this.painel || !u) { return; }
        this.mostrado = u;
        this.painel.webview.html = pagina(this.painel.webview, 'Último job', this.corpo(u));
    }

    private corpo(u: UltimoJob): string {
        const texto = u.linhas.join('\n');
        const hora = (t: number) => new Date(t).toLocaleTimeString('pt-BR');
        const [icone, classe, estado] = u.cancelado ? ['⊘', 'aviso', 'cancelado'] : u.codigo === 0 ? ['✓', 'ok', 'código 0'] : ['✗', 'erro', `código ${u.codigo}`];
        const log = u.spec.log && path.resolve(this.raiz, u.spec.log);
        let h = `<h1><span class="${classe}">${icone}</span> ${esc(u.nome)} ${esc(u.spec.args.join(' '))}</h1>
<div class="sub">${estado} · ${duracao(u.segundos)} · ${hora(u.inicio)} → ${hora(u.fim)} · <code>${esc(u.spec.script)}</code></div>
<div class="barra"><button ${msg({ tipo: 'saida' })}>Ver a saída completa</button>
${log && fs.existsSync(log) ? `<button class="sec" ${msg({ tipo: 'abrir', arquivo: log })}>Abrir ${esc(u.spec.log)}</button>` : ''}</div>`;
        h += this.resultado(u, texto);
        const erro = u.codigo !== 0 && !u.cancelado ? erroPowerShell(texto) : undefined;
        if (erro) { h += `<h2>Erro do script</h2><pre class="erro">${esc(erro)}</pre>`; }
        h += `<h2>Últimas linhas</h2><pre>${esc(u.linhas.slice(-40).join('\n')) || '(sem saída)'}</pre>`;
        return h;
    }

    /** Parte do resultado que depende do script. */
    private resultado(u: UltimoJob, texto: string): string {
        if (u.nome === 'build_sw') {
            const o = u.linhas.map(ocupacaoBuildSw).filter(x => x).pop();
            if (o) {
                const p = porcentagens(o);
                const medidor = (nome: string, v: number, detalhe: string) =>
                    `<div>${nome}<span class="medidor"><span class="${v >= 90 ? 'cheio' : ''}" style="width:${Math.min(v, 100)}%"></span></span>${v}% · ${esc(detalhe)}</div>`;
                const lst = path.join(this.raiz, 'software', 'build', o.app, `${o.app}.lst`);
                return `<h2>Ocupação de ${esc(o.app)}</h2>${medidor('IMEM', p.imem, `${o.codigo} de ${o.imem} B`)}
${medidor('DMEM', p.dmem, `dados+bss até 0x${o.fimDados.toString(16).toUpperCase()} de ${o.dmem} B`)}
<div class="sub">${esc(textoOcupacaoLongo(o))}</div>
${fs.existsSync(lst) ? `<a ${msg({ tipo: 'abrir', arquivo: lst })}>Abrir o disassembly (${esc(o.app)}.lst)</a>` : ''}`;
            }
            const e = erroBuildSw(texto);
            return e ? `<h2>Não compilou</h2><div class="erro">${esc(e.mensagem)}</div>` : '';
        }
        if (u.nome === 'run_tb') {
            const r = resultadoRunTb(texto);
            if (!r.tbs.length) { return ''; }
            const linhas = r.tbs.map(t => {
                const logTb = t.log && path.resolve(this.raiz, t.log);
                return `<tr><td>${esc(t.nome)}</td><td class="${t.status === 'PASS' ? 'ok' : 'erro'}">${t.status}</td>
<td class="quebra">${esc(t.detalhes.join('\n')).replace(/\n/g, '<br>')}</td>
<td>${logTb ? `<a ${msg({ tipo: 'abrir', arquivo: logTb })}>log</a>` : ''}</td></tr>`;
            }).join('');
            const resumo = r.resumo ? `${r.resumo.passaram}/${r.resumo.total} passaram` : 'o run_tb parou antes do resumo';
            return `<h2>Testbenches: ${resumo}</h2><table><thead><tr><th>Testbench</th><th>Status</th><th>Detalhes</th><th></th></tr></thead><tbody>${linhas}</tbody></table>`;
        }
        if (u.nome === 'trocar_programa') {
            const t = resultadoTroca(texto);
            const itens = [
                t.base && `Base: <code>${esc(path.relative(this.raiz, t.base))}</code>`,
                t.segundosVivado !== undefined && `Vivado (troca + write_bitstream): ${t.segundosVivado.toFixed(1).replace('.', ',')} s`,
                t.bitstream && `Bitstream: <code>${esc(path.relative(this.raiz, t.bitstream))}</code> <button ${msg({ tipo: 'gravar', arquivo: t.bitstream })}>Gravar na placa</button>`,
            ].filter(x => x);
            const falha = u.codigo !== 0 && !u.cancelado
                ? u.linhas.filter(l => /base nao bate|ERROR|CRITICAL|^\s+\| /.test(l)).slice(0, 12).join('\n') : '';
            return `<h2>Troca de programa</h2>${itens.map(i => `<div>${i}</div>`).join('')}${falha ? `<pre class="erro">${esc(falha)}</pre>` : ''}`;
        }
        if (u.nome === 'synth') {
            const t = timingDoResumo(texto);
            const bit = resultadoTroca(texto).bitstream;
            const itens = [
                t && `<span class="${t.wns >= 0 ? 'ok' : 'aviso'}">${esc(textoTiming(t))}</span>${t.wns < 0 ? ' (o timing não fecha no clock do projeto)' : ''}`,
                bit && `Bitstream: <code>${esc(path.relative(this.raiz, bit))}</code> <button ${msg({ tipo: 'gravar', arquivo: bit })}>Gravar na placa</button>`,
            ].filter(x => x);
            return itens.length ? `<h2>Síntese e implementação</h2>${itens.map(i => `<div>${i}</div>`).join('')}` : '';
        }
        if (u.nome === 'programar_placa') {
            const p = resultadoPlaca(texto);
            const itens = [
                p.concluido && `<span class="ok">Placa ${p.concluido}</span>${p.segundos !== undefined ? ` em ${p.segundos.toFixed(1).replace('.', ',')} s` : ''}`,
                p.semPlaca && `<span class="aviso">Placa não encontrada: ${esc(p.semPlaca)}</span>`,
                p.alvo && `Alvo JTAG: <code>${esc(p.alvo)}</code>`,
                p.dispositivo && `Dispositivo: ${esc(p.dispositivo)}`,
                p.bitstream && `Bitstream: <code>${esc(path.relative(this.raiz, p.bitstream))}</code>`,
            ].filter(x => x);
            return itens.length ? `<h2>Placa</h2>${itens.map(i => `<div>${i}</div>`).join('')}` : '';
        }
        return '';
    }
}
