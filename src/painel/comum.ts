// Moldura dos painéis web (F3): HTML simples sem framework, cores do tema do VS Code e script com nonce.
import * as crypto from 'crypto';
import * as vscode from 'vscode';

export function esc(s: unknown): string {
    return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}

const CSS = `
body { font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); color: var(--vscode-foreground); padding: 0 16px 16px; }
h1 { font-size: 1.3em; font-weight: 600; margin: 14px 0 4px; }
h2 { font-size: 1.05em; font-weight: 600; margin: 18px 0 6px; }
.sub { color: var(--vscode-descriptionForeground); margin-bottom: 10px; }
.ok { color: var(--vscode-charts-green); } .erro { color: var(--vscode-charts-red); } .aviso { color: var(--vscode-charts-yellow); }
table { border-collapse: collapse; width: 100%; }
th, td { text-align: left; padding: 3px 8px; border-bottom: 1px solid var(--vscode-editorWidget-border, #8884); white-space: nowrap; }
td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; }
th { cursor: pointer; user-select: none; position: sticky; top: 0; background: var(--vscode-editor-background); }
tr:hover td { background: var(--vscode-list-hoverBackground); }
tr.sel td { background: var(--vscode-list-activeSelectionBackground); color: var(--vscode-list-activeSelectionForeground); }
td.quebra { white-space: normal; min-width: 22em; }
button { font-family: inherit; font-size: 0.95em; color: var(--vscode-button-foreground); background: var(--vscode-button-background); border: none; padding: 3px 9px; cursor: pointer; border-radius: 2px; }
button.sec { color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); }
button:hover { background: var(--vscode-button-hoverBackground); }
input, select { font-family: inherit; color: var(--vscode-input-foreground); background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, transparent); padding: 3px 6px; }
.barra { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; margin: 8px 0 10px; }
pre { font-family: var(--vscode-editor-font-family); font-size: var(--vscode-editor-font-size); background: var(--vscode-textCodeBlock-background); padding: 8px; overflow-x: auto; white-space: pre-wrap; }
.medidor { display: inline-block; width: 160px; height: 8px; background: var(--vscode-editorWidget-border, #8884); vertical-align: middle; margin: 0 8px; }
.medidor > span { display: block; height: 100%; background: var(--vscode-charts-blue); }
.medidor > span.cheio { background: var(--vscode-charts-red); }
a { color: var(--vscode-textLink-foreground); cursor: pointer; }
`;

/** Documento do painel: o script fala com a extensão por postMessage (vscode = acquireVsCodeApi()). */
export function pagina(webview: vscode.Webview, titulo: string, corpo: string, script = ''): string {
    const n = crypto.randomBytes(16).toString('base64');
    return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${n}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0"><title>${esc(titulo)}</title><style>${CSS}</style></head>
<body>${corpo}<script nonce="${n}">const vscode = acquireVsCodeApi();
document.addEventListener('click', e => { const a = e.target.closest('[data-msg]'); if (a) { vscode.postMessage(JSON.parse(a.dataset.msg)); } });
${script}</script></body></html>`;
}

/** Atributo data-msg de um botão ou link que pede uma ação à extensão. */
export function msg(m: object): string {
    return `data-msg="${esc(JSON.stringify(m))}"`;
}
