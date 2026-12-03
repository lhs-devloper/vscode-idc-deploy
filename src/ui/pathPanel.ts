import * as crypto from "crypto";
import * as vscode from "vscode";

export interface PathTarget {
  remotePath: string;
  isDirectory: boolean;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * 선택한 원격 항목의 전체 경로를 에디터 우측 패널에 크게 보여주고
 * 클릭 한 번으로 복사하게 해주는 Webview.
 */
export class PathPanel {
  private panel?: vscode.WebviewPanel;
  private current?: PathTarget;

  /** 패널을 열고(없으면 생성) 현재 대상으로 렌더 */
  show(target?: PathTarget): void {
    if (!this.panel) {
      this.panel = vscode.window.createWebviewPanel(
        "idcDeployPath",
        "IDC 경로",
        { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
        { enableScripts: true, retainContextWhenHidden: true }
      );
      this.panel.iconPath = new vscode.ThemeIcon("server");
      this.panel.onDidDispose(() => (this.panel = undefined));
      this.panel.webview.onDidReceiveMessage(async (msg) => {
        if (msg?.type === "copy" && typeof msg.text === "string") {
          await vscode.env.clipboard.writeText(msg.text);
          vscode.window.setStatusBarMessage(`$(copy) 복사됨: ${msg.text}`, 2500);
        }
      });
    }
    if (target) {
      this.current = target;
    }
    this.render();
    this.panel.reveal(vscode.ViewColumn.Beside, true);
  }

  /** 패널이 이미 열려 있으면 선택 변경 시 내용만 갱신 */
  update(target: PathTarget): void {
    this.current = target;
    if (this.panel) {
      this.render();
    }
  }

  private render(): void {
    if (!this.panel) {
      return;
    }
    const p = this.current?.remotePath ?? "";
    const isDir = this.current?.isDirectory ?? false;

    const segs = p.split("/").filter(Boolean);
    const crumbs: { label: string; path: string }[] = [];
    let acc = "";
    for (const s of segs) {
      acc += "/" + s;
      crumbs.push({ label: s, path: acc });
    }

    const nonce = crypto.randomBytes(16).toString("hex");
    const crumbHtml = crumbs
      .map(
        (c) =>
          `<button class="crumb" data-path="${escapeHtml(c.path)}" title="${escapeHtml(c.path)}">${escapeHtml(c.label)}</button>`
      )
      .join('<span class="sep">/</span>');

    this.panel.webview.html = `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';" />
<style>
  body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); padding: 16px; }
  .label { font-size: 12px; opacity: .7; margin-bottom: 6px; }
  .kind { display:inline-block; font-size:11px; padding:1px 8px; border-radius:10px;
          background: var(--vscode-badge-background); color: var(--vscode-badge-foreground); margin-bottom: 12px; }
  .path { font-family: var(--vscode-editor-font-family, monospace); font-size: 15px;
          background: var(--vscode-textBlockQuote-background); border: 1px solid var(--vscode-widget-border, transparent);
          border-radius: 6px; padding: 12px 14px; word-break: break-all; line-height: 1.5; user-select: all; }
  .row { display:flex; gap:8px; margin-top: 12px; flex-wrap: wrap; }
  button { font-family: inherit; cursor: pointer; border: none; border-radius: 5px;
           padding: 6px 12px; font-size: 12px;
           background: var(--vscode-button-background); color: var(--vscode-button-foreground); }
  button:hover { background: var(--vscode-button-hoverBackground); }
  .crumbs { margin-top: 20px; }
  .crumb { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground);
           padding: 3px 8px; font-size: 12px; }
  .crumb:hover { background: var(--vscode-button-hoverBackground); }
  .sep { opacity: .4; margin: 0 2px; }
  .hint { margin-top: 22px; font-size: 11px; opacity: .6; line-height: 1.6; }
  .empty { opacity:.6; font-size: 13px; margin-top: 8px; }
</style>
</head>
<body>
  ${
    p
      ? `
  <div class="kind">${isDir ? "📁 폴더" : "📄 파일"}</div>
  <div class="label">전체 경로 (클릭하면 복사)</div>
  <div class="path" id="fullpath" data-path="${escapeHtml(p)}" title="클릭하여 복사">${escapeHtml(p)}</div>
  <div class="row">
    <button id="copyBtn">📋 경로 복사</button>
  </div>
  <div class="crumbs">
    <div class="label">상위 경로 (각 단계 클릭 시 복사)</div>
    <div>${crumbHtml || '<span class="empty">/</span>'}</div>
  </div>
  <div class="hint">좌측 IDC 탭에서 파일/폴더를 클릭하면 이 패널이 그 경로로 바뀝니다.<br/>이 패널(탭)을 드래그해 화면 우측에 고정해두면 편합니다.</div>
  `
      : `<div class="empty">좌측 IDC 탭에서 항목을 선택하세요.</div>`
  }
<script nonce="${nonce}">
  const vscode = acquireVsCodeApi();
  function copy(text){ vscode.postMessage({ type: 'copy', text }); }
  const full = document.getElementById('fullpath');
  if (full) full.addEventListener('click', () => copy(full.dataset.path));
  const btn = document.getElementById('copyBtn');
  if (btn) btn.addEventListener('click', () => copy(full.dataset.path));
  document.querySelectorAll('.crumb').forEach(el => el.addEventListener('click', () => copy(el.dataset.path)));
</script>
</body>
</html>`;
  }
}
